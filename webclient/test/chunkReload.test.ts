import { describe, expect, it, vi } from "vitest";
import { createChunkErrorReloader } from "~/utils/chunkReload";

function setup() {
  const reload = vi.fn();
  return { reload, reloader: createChunkErrorReloader(reload) };
}

describe("createChunkErrorReloader", () => {
  it("reloads when a failed chunk breaks a component", () => {
    const { reload, reloader } = setup();
    const error = new TypeError("Failed to fetch dynamically imported module");
    reloader.onChunkError(error);
    expect(reload).not.toHaveBeenCalled();
    reloader.onComponentError(error);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("reloads regardless of which hook reports the error first", () => {
    const { reload, reloader } = setup();
    const error = new TypeError("Importing a module script failed.");
    reloader.onComponentError(error);
    reloader.onChunkError(error);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("does not reload for a failed prefetch that no component needed", () => {
    const { reload, reloader } = setup();
    for (let i = 0; i < 20; i++)
      reloader.onChunkError(new TypeError("Failed to fetch dynamically imported module"));
    expect(reload).not.toHaveBeenCalled();
  });

  it("does not reload for component errors unrelated to chunks", () => {
    const { reload, reloader } = setup();
    reloader.onComponentError(new Error("Cannot read properties of undefined"));
    reloader.onChunkError(new TypeError("Failed to fetch dynamically imported module"));
    expect(reload).not.toHaveBeenCalled();
  });

  it("does not reload twice for the same error", () => {
    const { reload, reloader } = setup();
    const error = new TypeError("error loading dynamically imported module");
    reloader.onChunkError(error);
    reloader.onComponentError(error);
    reloader.onComponentError(error);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("ignores errors that are not objects", () => {
    const { reload, reloader } = setup();
    for (const error of ["Load failed", undefined, null, 42]) {
      expect(() => reloader.onChunkError(error)).not.toThrow();
      expect(() => reloader.onComponentError(error)).not.toThrow();
    }
    expect(reload).not.toHaveBeenCalled();
  });
});
