// Failed link prefetches also emit chunk errors; only a chunk that a component needed breaks the page.
export function createChunkErrorReloader(reload: () => void) {
  const chunkErrors = new WeakSet<object>();
  const componentErrors = new WeakSet<object>();

  const pairWith = (seen: WeakSet<object>, other: WeakSet<object>) => (error: unknown) => {
    if (typeof error !== "object" || error === null) return;
    if (other.delete(error)) reload();
    else seen.add(error);
  };

  return {
    onChunkError: pairWith(chunkErrors, componentErrors),
    onComponentError: pairWith(componentErrors, chunkErrors),
  };
}
