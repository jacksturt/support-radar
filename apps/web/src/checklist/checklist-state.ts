// A tiny external store over localStorage, read with useSyncExternalStore, so
// marks survive reloads and stay in sync across tabs with no mount-effect
// flash. State is per browser: nothing here is shared or synced.

/** The three independent things a run of an item can be marked with. */
export type ItemFlag = "checked" | "failed" | "weird";
export type ItemStatus = Partial<Record<ItemFlag, boolean>>;
export type ChecklistState = Record<string, ItemStatus>;

const STORAGE_KEY = "support-radar:checklist:v1";
const EMPTY: ChecklistState = {};
const listeners = new Set<() => void>();
let cache: ChecklistState | null = null;

const read = (): ChecklistState => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as ChecklistState) : EMPTY;
  } catch {
    return EMPTY;
  }
};

const write = (next: ChecklistState) => {
  cache = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // storage unavailable (private mode / quota): state lives in memory for this tab
  }
  listeners.forEach((l) => l());
};

// Another tab changed the list: drop the cache and re-read.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key !== STORAGE_KEY) return;
    cache = null;
    listeners.forEach((l) => l());
  });
}

export const getChecklistSnapshot = (): ChecklistState => (cache ??= read());

export const subscribeToChecklist = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Flags are independent: an item can be both "failed" and "weird". */
export const toggleItemFlag = (id: string, flag: ItemFlag) => {
  const current = getChecklistSnapshot();
  const status = current[id] ?? {};
  write({ ...current, [id]: { ...status, [flag]: !status[flag] } });
};

export const clearChecklist = () => write(EMPTY);
