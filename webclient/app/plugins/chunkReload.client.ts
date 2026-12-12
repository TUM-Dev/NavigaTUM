import { createChunkErrorReloader } from "~/utils/chunkReload";

function canRememberReload(): boolean {
  try {
    sessionStorage.setItem("navigatum:storage-probe", "");
    sessionStorage.removeItem("navigatum:storage-probe");
    return true;
  } catch {
    return false;
  }
}

export default defineNuxtPlugin((nuxtApp) => {
  const reloader = createChunkErrorReloader(() => {
    if (navigator.onLine && canRememberReload()) reloadNuxtApp({ ttl: 60_000 });
  });
  nuxtApp.hook("app:chunkError", ({ error }) => reloader.onChunkError(error));
  nuxtApp.hook("vue:error", (error) => reloader.onComponentError(error));
});
