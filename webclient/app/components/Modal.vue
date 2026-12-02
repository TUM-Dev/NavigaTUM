<script setup lang="ts">
import { mdiClose } from "@mdi/js";
import { onKeyStroke } from "@vueuse/core";
import { tabbablesWithin, useModalStack } from "~/composables/modalStack";

export interface Props {
  title: string;
  disableClose?: boolean;
  chromeless?: boolean;
  class?: string;
  // Chromeless modals render no title, so they name the dialog via an element in their slot.
  labelledby?: string;
}
const isOpen = defineModel<boolean>({ required: true });

const props = withDefaults(defineProps<Props>(), {
  class: "",
});
const emit = defineEmits(["close"]);

const { t } = useI18n({ useScope: "local" });
const titleId = useId();
const dialog = ref<HTMLElement | null>(null);
const { isTopmost } = useModalStack(isOpen);

// Move focus into the dialog so screen readers announce it and Tab starts inside it.
watch(dialog, (el) => {
  if (!el) return;
  const preferred = el.querySelector<HTMLElement>("[autofocus]");
  (preferred ?? el).focus({ preventScroll: true });
});

onKeyStroke("Escape", () => {
  if (isOpen.value && isTopmost.value) close();
});

function trapTab(event: KeyboardEvent): void {
  if (event.key !== "Tab" || !dialog.value || !isTopmost.value) return;
  const tabbables = tabbablesWithin(dialog.value);
  const first = tabbables[0];
  const last = tabbables.at(-1);
  if (!first || !last) {
    event.preventDefault();
    return;
  }
  const active = document.activeElement;
  if (event.shiftKey && (active === first || active === dialog.value)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

function close() {
  if (props.disableClose) return;
  emit("close");
  isOpen.value = false;
}
</script>

<template>
  <ClientOnly>
    <Teleport to="body">
      <Transition
        enter-from-class="opacity-0"
        leave-to-class="opacity-0"
        enter-active-class="transition duration-100"
        leave-active-class="transition duration-100"
      >
        <div
          v-if="isOpen"
          ref="dialog"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="props.chromeless ? props.labelledby : props.title ? titleId : undefined"
          tabindex="-1"
          class="fixed inset-0 z-50 flex h-screen w-full items-center justify-center outline-none backdrop-blur-sm backdrop-brightness-95"
          :class="{ 'p-4': props.chromeless }"
          @click.self="close"
          @keydown="trapTab"
        >
          <slot v-if="props.chromeless" />
          <div v-else class="relative flex max-h-screen w-full max-w-2xl flex-col rounded-md shadow-2xl" :class="props.class">
            <div class="bg-zinc-200 dark:bg-zinc-700 flex w-full flex-row justify-between rounded-t-md p-5">
              <h2 v-if="props.title" :id="titleId" class="text-zinc-800 dark:text-zinc-100 text-lg font-semibold">{{ props.title }}</h2>
              <button
                v-if="!props.disableClose"
                type="button"
                :aria-label="t('close')"
                class="focusable text-zinc-800 dark:text-zinc-100 mx-4 my-2 text-xl"
                @click.prevent="close"
              >
                <MdiIcon :path="mdiClose" :size="16" />
              </button>
            </div>
            <div class="bg-white text-zinc-600 dark:text-zinc-300 max-h-screen w-full overflow-auto rounded-b-md p-6 dark:bg-zinc-800">
              <slot />
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </ClientOnly>
</template>

<i18n lang="yaml">
de:
  close: Modal schließen
en:
  close: close modal
</i18n>
