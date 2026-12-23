import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { browserLocalStorage } from "../app/utils/browserStorage";

// Safari's behaviour when the user blocks website data.
function blockedWindow() {
  return {
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    get localStorage(): Storage {
      throw new DOMException("The operation is insecure.", "SecurityError");
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("browserLocalStorage", () => {
  it("returns the storage where the browser allows it", () => {
    const storage = { getItem: () => null } as unknown as Storage;
    vi.stubGlobal("window", { localStorage: storage });
    expect(browserLocalStorage()).toBe(storage);
  });

  it("returns one storage for the page where the browser blocks it", () => {
    vi.stubGlobal("window", blockedWindow());
    const storage = browserLocalStorage();
    storage?.setItem("key", "value");
    expect(browserLocalStorage()?.getItem("key")).toBe("value");
  });

  it("returns nothing during server-side rendering", () => {
    expect(browserLocalStorage()).toBeUndefined();
  });
});

describe("useMensaPreferences", () => {
  it("keeps a choice for the page where the browser blocks storage", async () => {
    // VueUse decides whether it runs in a browser when it is first imported, and Vue creates an
    // element then. Node only has a `Storage` class with Web Storage enabled; as in a browser,
    // the page storage is no instance of it.
    vi.stubGlobal("window", blockedWindow());
    vi.stubGlobal("document", { createElement: () => ({}) });
    vi.stubGlobal("Storage", class {});
    vi.resetModules();
    const { useMensaPreferences } = await import("../app/composables/useMensaPreferences");

    const roleSelect = useMensaPreferences();
    expect(roleSelect.priceRole.value).toBe("students");
    expect(roleSelect.allergenWarnings.value).toEqual([]);

    roleSelect.priceRole.value = "staff";
    await nextTick();
    expect(useMensaPreferences().priceRole.value).toBe("staff");
  });
});
