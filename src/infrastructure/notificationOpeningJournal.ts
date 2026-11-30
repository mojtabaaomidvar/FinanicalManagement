/** Member-scoped receipt metadata only; no reminder text, amounts or credentials. */
export interface OpeningJournal { opened: string[]; pending: string[] }
const fallback = new Map<string, OpeningJournal>();
const empty = (): OpeningJournal => ({ opened: [], pending: [] });
const key = (scope: string) => `khaneyar.notification-openings.v1:${scope}`;
const clean = (value: unknown): string[] => Array.isArray(value)
  ? [...new Set(value.filter((item): item is string => typeof item === "string" && item.length > 0 && item.length <= 200))] : [];

export function readOpeningJournal(scope: string): OpeningJournal {
  if (!scope) return empty();
  const pendingWrite = fallback.get(scope);
  if (pendingWrite) return { opened: [...pendingWrite.opened], pending: [...pendingWrite.pending] };
  try {
    const raw = localStorage.getItem(key(scope));
    if (raw) {
      const value = JSON.parse(raw) as Partial<OpeningJournal> | null;
      if (value && typeof value === "object") return { opened: clean(value.opened), pending: clean(value.pending) };
    }
  } catch { /* Restricted storage must not prevent the original reminder action. */ }
  return empty();
}

function save(scope: string, value: OpeningJournal): OpeningJournal {
  if (!scope) return empty();
  try {
    localStorage.setItem(key(scope), JSON.stringify(value));
    fallback.delete(scope);
  } catch { fallback.set(scope, value); }
  return value;
}

export function recordOpening(scope: string, openingKey: string): OpeningJournal {
  const current = readOpeningJournal(scope);
  return save(scope, { opened: [...new Set([...current.opened, openingKey])],
    pending: [...new Set([...current.pending, openingKey])] });
}

export function confirmOpening(scope: string, openingKey: string): OpeningJournal {
  const current = readOpeningJournal(scope);
  return save(scope, { opened: [...new Set([...current.opened, openingKey])],
    pending: current.pending.filter(item => item !== openingKey) });
}

export function mergeOpenings(scope: string, opened: string[]): OpeningJournal {
  const current = readOpeningJournal(scope);
  const received = new Set(clean(opened));
  return save(scope, { opened: [...new Set([...current.opened, ...received])],
    pending: current.pending.filter(item => !received.has(item)) });
}
