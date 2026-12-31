import { RestClient, type ReqOpts } from "./restClient";
import type { TokenProvider } from "../repositories/sessionRepository";
import type { ShoppingOfflineEngine } from "../offline/shoppingOffline";
import { RESOURCE_DEFINITIONS, resourceRows, resourceVersion, sameResourceVersion, type ResourceName, type ResourceRow } from "../../domain/shopping/resourceSync";
import { AppError, isAppError } from "../../shared/lib/appError";

/** Adapter at the repository boundary. Sensitive/subresource APIs keep their original transport. */
export class LocalFirstClient extends RestClient {
  override readonly localFirst: boolean = true;
  constructor(private readonly sessionTokens: TokenProvider, private readonly engine: ShoppingOfflineEngine) { super(sessionTokens); }

  private async context(opts?: ReqOpts) {
    const token = opts && "bearer" in opts ? opts.bearer ?? null : await this.sessionTokens.getToken();
    return { ticket: await this.engine.scopeTicket(token), opts: { ...opts, bearer: token } };
  }

  private async current(ticket: string | null) {
    if (ticket !== await this.engine.scopeTicket()) throw new AppError("SESSION_EXPIRED", "نشست تغییر کرده است؛ اطلاعات قبلی نمایش داده نشد.");
  }

  private resource(path: string) {
    const match = /^\/(transactions|bills|events|vehicles|pets|equipment|activities|goals|children)(?:\/([0-9a-f-]{36}))?(?:\?base_revision=\d+)?$/i.exec(path);
    return match ? { name: match[1] as ResourceName, id: match[2] } : null;
  }

  override async get<T>(path: string, opts?: ReqOpts): Promise<T> {
    const context = await this.context(opts), ticket = context.ticket;
    const references = { "/accounts": "accounts", "/auth/members": "members", "/custom-categories": "categories", "/subcategories": "subcategories" } as const;
    const reference = references[path as keyof typeof references];
    const resource = this.resource(path);
    if (resource?.id && ["goals", "activities"].includes(resource.name) && ticket) {
      const state = await this.engine.readState(); await this.current(ticket);
      if (state.offline || state.pending.some(entry => entry.operation.entity_id === resource.id)) {
        const row = resourceRows(resource.name, state.view.resources?.[resource.name]).find(row => row.id === resource.id);
        if (row) return row as T;
      }
    }
    if (!reference && (!resource || resource.id)) return super.get<T>(path, opts);
    if (!ticket) return super.get<T>(path, context.opts);
    const state = await this.engine.readState();
    await this.current(ticket);
    if (reference) {
      const profileEpoch = reference === "members" ? await this.engine.resourceEpoch("profiles") : undefined;
      if (state.offline) {
        const value = state.view.references?.[reference];
        if (value === undefined) throw new AppError("NETWORK", "این اطلاعات هنوز روی دستگاه ذخیره نشده است.");
        return value as T;
      }
      let value: T;
      try { value = await super.get<T>(path, context.opts); }
      catch (error) {
        await this.current(ticket);
        if (isAppError(error) && error.code === "NETWORK" && state.view.references?.[reference] !== undefined)
          return state.view.references[reference] as T;
        throw error;
      }
      await this.engine.rememberReference(reference, value, ticket, profileEpoch);
      await this.current(ticket);
      return ((await this.engine.readState()).view.references?.[reference] ?? value) as T;
    }
    if (!resource) return super.get<T>(path, context.opts);
    if ((state.offline || state.pending.some(entry => entry.operation.kind === "resource.write" && entry.operation.payload.resource === resource.name))
      && state.view.resources?.[resource.name] !== undefined) return state.view.resources[resource.name] as T;
    const unavailable = () => new AppError("NETWORK", "اطلاعات این بخش هنوز روی این دستگاه ذخیره نشده است؛ یک‌بار با اینترنت آن را باز کنید.");
    if (state.offline) {
      const stored = await this.engine.readResource(resource.name);
      if (stored === undefined) throw unavailable();
      return stored as T;
    }
    const epoch = await this.engine.resourceEpoch(resource.name);
    let value: T;
    try {
      // A due occurrence or its asset selectors can be loading at disconnect. Reuse
      // the normal scoped fallback even before the engine observes the event.
      if (["transactions", "vehicles", "equipment"].includes(resource.name) && globalThis.navigator?.onLine === false)
        throw unavailable();
      value = await super.get<T>(path, context.opts);
    }
    catch (error) {
      await this.current(ticket);
      const stored = await this.engine.readResource(resource.name);
      if (isAppError(error) && error.code === "NETWORK" && stored !== undefined) return stored as T;
      throw error;
    }
    await this.engine.rememberResource(resource.name, value, ticket, epoch);
    await this.current(ticket);
    return (await this.engine.readResource(resource.name) ?? value) as T;
  }

  private async write<T>(method: "POST" | "PATCH" | "DELETE", path: string, body?: unknown, opts?: ReqOpts): Promise<T> {
    const resource = path === "/members/me" && method === "PATCH" ? { name: "profiles" as const, id: (await this.engine.readState()).scope?.memberId } : this.resource(path);
    if (opts?.serverConfirmation || !resource || (method !== "POST" && !resource.id) || (method === "POST" && resource.id)) {
      return method === "POST" ? super.post<T>(path, body, opts) : method === "PATCH" ? super.patch<T>(path, body, opts) : super.del<T>(path, opts, body);
    }
    const context = await this.context(opts), ticket = context.ticket;
    const state = await this.engine.readState();
    await this.current(ticket);
    if (!ticket) throw new AppError("SESSION_EXPIRED", "نشست معتبر برای ذخیرهٔ محلی در دسترس نیست؛ فرم را نگه دارید.");
    if (!state.scope || !state.storageAvailable) throw new AppError("SERVER", "ذخیره‌سازی پایدار آماده نیست؛ اطلاعات فرم حفظ شد.");
    const stored = state.view.resources?.[resource.name];
    const before = resourceRows(resource.name, stored).find(row => row.id === resource.id);
    if (method !== "POST" && opts?.expectedResource && (!before || !sameResourceVersion(opts.expectedResource, resourceVersion(resource.name, before))))
      throw new AppError("CONFLICT", "این مورد پس از بازشدن فرم تغییر کرده است؛ اطلاعات فرم را با نسخهٔ تازه بررسی کنید.");
    // Explicit server-dependent contexts (family wallets and system receipts) keep their confirmation policy.
    if (resource.name === "transactions" && before && (before.source_kind || (before.family_wallet_ids as unknown[])?.length)) {
      return method === "PATCH" ? super.patch<T>(path, body, context.opts) : super.del<T>(path, context.opts, body);
    }
    if (method === "DELETE") {
      const revision = /[?&]base_revision=(\d+)/.exec(path)?.[1];
      if (before && revision !== undefined && Number(revision) !== before.revision)
        throw new AppError("CONFLICT", "این مورد پس از بازشدن فرم تغییر کرده است؛ نسخهٔ تازه را بررسی کنید.");
      // Existing UI confirmation is required; queue acceptance is still only local, not server success.
      await this.engine.enqueueResource(resource.name, method, resource.id!, {}, null, ticket, before ? resourceVersion(resource.name, before) : null);
      return undefined as T;
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new AppError("SERVER", "اطلاعات فرم معتبر نیست.");
    const values = body as Record<string, unknown>;
    if (resource.name === "profiles" && values.theme != null) return super.patch<T>(path, body, context.opts);
    const cleanValues = resource.name === "profiles" ? Object.fromEntries(Object.entries(values).filter(([key]) => key !== "theme")) : values;
    const expectedRevision = values.base_revision ?? /[?&]base_revision=(\d+)/.exec(path)?.[1];
    if (before && expectedRevision !== undefined && Number(expectedRevision) !== before.revision)
      throw new AppError("CONFLICT", "این مورد پس از بازشدن فرم تغییر کرده است؛ اطلاعات فرم را با نسخهٔ تازه بررسی کنید.");
    const permitted = [...RESOURCE_DEFINITIONS[resource.name].fields, "base_revision", "require_available_balance", "bank_sms", "sms_id", "entry_label"];
    if (Object.keys(cleanValues).some(key => !permitted.includes(key))) throw new AppError("SERVER", "این نوع تغییر باید با تأیید سرور انجام شود.");
    const id = resource.id ?? crypto.randomUUID();
    const stamp = new Date().toISOString();
    const optimistic: ResourceRow = {
      ...(before ?? {}), ...cleanValues, id, created_at: before?.created_at ?? stamp, updated_at: stamp,
      family_id: state.scope.familyId, created_by: before?.created_by ?? state.scope.memberId,
      owner_id: before?.owner_id ?? state.scope.memberId,
      ...(["vehicles", "pets", "equipment", "activities", "goals", "children"].includes(resource.name) ? { revision: Number(before?.revision ?? 0) + 1 } : {}),
      can_edit: before?.can_edit ?? true, can_delete: before?.can_delete ?? true,
      participant_ids: values.participant_ids ?? before?.participant_ids ?? [],
      ...(resource.name === "transactions" ? { photos: before?.photos ?? [], handled_occurrences: before?.handled_occurrences ?? [], source_kind: null,
        entry_source: before?.entry_source ?? "unknown",
        allocation_excluded: Boolean(before?.allocation_excluded || values.bank_sms || values.sms_id),
        allocations: Array.isArray(values.allocations) ? values.allocations.map(share => {
          const kind = share.asset_kind === "vehicle" ? "vehicles" : "equipment";
          const asset = resourceRows(kind, state.view.resources?.[kind]).find(row => row.id === share.asset_id);
          return { ...share, asset_title: asset?.title ?? "", asset_exists: Boolean(asset) };
        }) : before?.allocations ?? [],
      } : {}),
      ...(resource.name === "bills" ? { state: before?.state ?? "unpaid", transaction_id: before?.transaction_id ?? null } : {}),
      ...(resource.name === "events" ? { member_id: before?.member_id ?? state.scope.memberId, for_member_id: before?.for_member_id ?? null,
        kind: "event", revision: Number(before?.revision ?? 0) + 1 } : {}),
      sync_status: "pending",
    };
    for (const privateKey of ["bank_sms", "sms_id", "entry_label", "require_available_balance", "base_revision"]) delete optimistic[privateKey];
    await this.engine.enqueueResource(resource.name, method, id, cleanValues, optimistic, ticket, before ? resourceVersion(resource.name, before) : null);
    if (resource.name === "profiles") {
      const own = (state.view.references?.members as ResourceRow[] | undefined)?.find(row => row.id === state.scope!.memberId);
      return { ...own, ...optimistic } as T;
    }
    return optimistic as T;
  }

  override post<T>(path: string, body?: unknown, opts?: ReqOpts): Promise<T> { return this.write<T>("POST", path, body, opts); }
  override patch<T>(path: string, body?: unknown, opts?: ReqOpts): Promise<T> { return this.write<T>("PATCH", path, body, opts); }
  override del<T>(path: string, opts?: ReqOpts, body?: unknown): Promise<T> { return this.write<T>("DELETE", path, body, opts); }
}
