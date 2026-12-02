import type { Ref } from "vue";

// Modals teleport to <body>, so they render as siblings of the app root and stack in open order.
// Only the topmost one may react to Escape or keep Tab inside itself, otherwise closing a nested
// modal (e.g. the location picker inside the edit form) also closes its parent and loses its input.
const openModals = ref<symbol[]>([]);

function syncDocument(): void {
  const anyOpen = openModals.value.length > 0;
  document.body.classList.toggle("overflow-y-hidden", anyOpen);
  // `inert` hides the page behind the modal from assistive tech and removes it from the tab order.
  document.getElementById("__nuxt")?.toggleAttribute("inert", anyOpen);
}

const TABBABLE = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "iframe",
  "[contenteditable='true']",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

export function tabbablesWithin(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    (el) => el.tabIndex >= 0 && !el.closest("[inert]") && el.getClientRects().length > 0
  );
}

export function useModalStack(isOpen: Ref<boolean>) {
  const token = Symbol("modal");
  const isTopmost = computed(() => openModals.value.at(-1) === token);
  let returnFocusTo: HTMLElement | null = null;

  function remove(): void {
    if (!openModals.value.includes(token)) return;
    openModals.value = openModals.value.filter((t) => t !== token);
    syncDocument();
    // Give focus back to whatever opened the modal so keyboard users keep their place.
    if (returnFocusTo?.isConnected) returnFocusTo.focus({ preventScroll: true });
    returnFocusTo = null;
  }

  if (import.meta.client) {
    watch(
      isOpen,
      (open) => {
        if (open && !openModals.value.includes(token)) {
          returnFocusTo =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
          openModals.value = [...openModals.value, token];
          syncDocument();
        } else if (!open) {
          remove();
        }
      },
      { immediate: true }
    );
    onBeforeUnmount(remove);
  }

  return { isTopmost };
}
