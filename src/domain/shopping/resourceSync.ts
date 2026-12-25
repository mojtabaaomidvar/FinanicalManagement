/** Public DTO projections admitted to the existing encrypted household outbox.
 * This list is transport policy, not a second implementation of domain rules.
 */
export type ResourceName = "transactions" | "bills" | "events" | "vehicles" | "pets" | "equipment" | "activities" | "goals" | "children" | "profiles";
export type ResourceRow = Record<string, unknown> & { id: string };
export interface ResourceDefinition { collection: string | null; fields: readonly string[] }
export const RESOURCE_DEFINITIONS: Record<ResourceName, ResourceDefinition> = {
  transactions: { collection: null, fields: ["member_id", "type", "amount", "category", "date", "time", "note", "account_id", "to_account_id", "subcategory_id", "repeat", "repeat_end", "payment_method", "transfer_fee_method", "allocations"] },
  bills: { collection: null, fields: ["kind", "title", "amount", "due_date", "bill_no", "payment_no", "note"] },
  events: { collection: null, fields: ["title", "date", "note", "member_id", "for_member_id"] },
  vehicles: { collection: "vehicles", fields: ["title", "brand", "model", "plate", "purchase_date", "odometer", "insurance_until", "inspection_until", "document_id", "service_task_id", "service_due_date", "service_due_odometer", "service_reminder_enabled"] },
  pets: { collection: "pets", fields: ["name", "species", "breed", "birth_date"] },
  equipment: { collection: null, fields: ["title", "brand", "model", "purchase_date", "warranty_until", "warranty_document_id", "service_task_id", "service_due_date", "service_reminder_enabled"] },
  activities: { collection: "activities", fields: ["title", "date", "note", "location", "status", "participant_ids", "reminder_enabled"] },
  goals: { collection: "goals", fields: ["title", "kind", "target_date", "note", "status", "reminder_enabled"] },
  children: { collection: "children", fields: ["name", "birth_date"] },
  profiles: { collection: null, fields: ["name", "gender", "birth_date", "avatar_url"] },
};
export type ResourceSnapshots = Partial<Record<ResourceName, unknown>>;
export interface ResourceWrite {
  resource: ResourceName;
  method: "POST" | "PATCH" | "DELETE";
  body: Record<string, unknown>;
  /** Exact editable fields seen by this actor; server compares them while locked. */
  expected: Record<string, unknown> | null;
  optimistic: ResourceRow | null;
}

export function resourceRows(resource: ResourceName, value: unknown): ResourceRow[] {
  const key = RESOURCE_DEFINITIONS[resource].collection;
  const list = key ? (value as Record<string, unknown> | null)?.[key] : value;
  return Array.isArray(list) ? list.filter((row): row is ResourceRow => !!row && typeof row === "object" && typeof row.id === "string") : [];
}

export function replaceResourceRows(resource: ResourceName, value: unknown, rows: ResourceRow[]): unknown {
  const key = RESOURCE_DEFINITIONS[resource].collection;
  return key ? { ...(value as Record<string, unknown> ?? {}), [key]: rows } : rows;
}

export function resourceVersion(resource: ResourceName, row: ResourceRow): Record<string, unknown> {
  return Object.fromEntries([...RESOURCE_DEFINITIONS[resource].fields, "revision"].map(key => [key, row[key] ?? (key === "allocations" ? [] : null)]));
}

export function sameResourceVersion(left: Record<string, unknown> | null, right: Record<string, unknown> | null): boolean {
  const stable = (value: unknown): string => JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
  return stable(left) === stable(right);
}

export function projectResource(resource: ResourceName, value: unknown, id: string, write: ResourceWrite): unknown {
  const rows = resourceRows(resource, value);
  return replaceResourceRows(resource, value, write.method === "DELETE" ? rows.filter(row => row.id !== id)
    : rows.some(row => row.id === id) ? rows.map(row => row.id === id ? write.optimistic! : row) : [write.optimistic!, ...rows]);
}

/** Only fields already exposed by the canonical public DTO enter local storage. */
export function sanitizeResource(resource: ResourceName, value: unknown): unknown {
  const fields = new Set([...RESOURCE_DEFINITIONS[resource].fields,
    "id", "family_id", "member_id", "owner_id", "created_by", "created_at", "updated_at", "revision",
    "can_edit", "can_delete", "can_view_history", "sync_status", "age_years", "status", "kind", "activity_status", "reminder_enabled",
    "state", "paid_at", "paid_by_member_id", "transaction_id", "source_kind", "account_reference_state",
    "family_wallet_ids", "transfer_fee_rial", "transfer_fee_for_id", "recurring_source_id", "recurring_due_date"]);
  const rows = resourceRows(resource, value).map(row => {
    const projected = Object.fromEntries(Object.entries(row).filter(([key]) => fields.has(key))) as ResourceRow;
    if (resource === "transactions") {
      // Read-only metadata must stay out of the server's editable version projection.
      projected.entry_source = row.entry_source ?? "unknown";
      projected.allocation_excluded = row.allocation_excluded === true;
      projected.allocations = Array.isArray(row.allocations) ? row.allocations.map(share => ({
        id: share.id, asset_kind: share.asset_kind, asset_id: share.asset_id, asset_title: share.asset_title,
        asset_exists: share.asset_exists, amount: share.amount,
      })) : [];
      projected.handled_occurrences = Array.isArray(row.handled_occurrences) ? [...row.handled_occurrences] : [];
      projected.photos = Array.isArray(row.photos) ? row.photos.map(photo => ({ id: photo.id, url: photo.url, caption: photo.caption ?? null })) : [];
      const plan = row.recurring_plan as Record<string, unknown> | null;
      projected.recurring_plan = plan ? { amount: plan.amount, category: plan.category, note: plan.note, start_date: plan.start_date, revision: plan.revision } : null;
    }
    return projected;
  });
  const collection = RESOURCE_DEFINITIONS[resource].collection;
  return collection ? { [collection]: rows, can_create: (value as { can_create?: boolean })?.can_create === true } : rows;
}

export function sanitizeReferences(source: Record<string, unknown> | undefined) {
  const fields: Record<string, string[]> = {
    accounts: "id family_id member_id title kind bank card_number initial_balance created_at sms_enabled".split(" "),
    members: "id family_id name role phone gender birth_date avatar_url status membership_state theme relation currency created_at".split(" "),
    categories: "id family_id type name created_at".split(" "),
    subcategories: "id family_id category name created_at".split(" "),
  };
  return Object.fromEntries(Object.entries(source ?? {}).filter(([key, value]) => key in fields && Array.isArray(value))
    .map(([key, value]) => [key, (value as Record<string, unknown>[]).map(row => Object.fromEntries(Object.entries(row).filter(([name]) => fields[key].includes(name))))]));
}
