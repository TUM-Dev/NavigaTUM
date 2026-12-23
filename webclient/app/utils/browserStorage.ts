let pageStorage: Storage | undefined;

/**
 * The browser's `localStorage`. Safari throws a `SecurityError` on reading it when the user blocks
 * website data; there, a storage that lasts until the page is left takes its place, so whatever
 * shares a key still sees the same values. During server-side rendering there is none, which keeps
 * one request's values from reaching another.
 */
export function browserLocalStorage(): Storage | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.localStorage;
  } catch {
    pageStorage ??= memoryStorage();
    return pageStorage;
  }
}

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, String(value)),
  };
}
