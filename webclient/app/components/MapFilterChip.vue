<script setup lang="ts">
import { mdiCheck } from "@mdi/js";

// One chip design for the whole filter panel: the filter toggles ("filter", filled when on) and
// each filter's options ("option", outlined like the free-room selects). A native input inside
// keeps checkbox/radio semantics and keyboard handling; the label is only its skin.
withDefaults(
  defineProps<{
    selected: boolean;
    type?: "checkbox" | "radio";
    /** Radio group name; required for `type="radio"`. */
    name?: string;
    variant?: "filter" | "option";
    icon?: string;
  }>(),
  { type: "checkbox", name: undefined, variant: "option", icon: undefined }
);
defineEmits<(e: "change") => void>();
</script>

<template>
  <label
    class="has-[:focus-visible]:ring-blue-500 dark:has-[:focus-visible]:ring-blue-400 inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-3 text-sm font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-offset-1 sm:min-h-10 dark:has-[:focus-visible]:ring-offset-zinc-900"
    :class="
      variant === 'filter'
        ? selected
          ? 'bg-blue-600 dark:bg-blue-500 text-white dark:text-zinc-950'
          : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700'
        : selected
          ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-600 dark:border-blue-400 text-blue-800 dark:text-blue-200 border'
          : 'bg-white dark:bg-zinc-800 border-zinc-300 dark:border-zinc-600 text-zinc-800 dark:text-zinc-100 hover:border-zinc-400 dark:hover:border-zinc-500 border'
    "
  >
    <input :type="type" :name="name" class="sr-only" :checked="selected" @change="$emit('change')" />
    <MdiIcon v-if="icon" :path="icon" :size="18" />
    <MdiIcon v-else-if="selected" :path="mdiCheck" :size="16" />
    <slot />
  </label>
</template>
