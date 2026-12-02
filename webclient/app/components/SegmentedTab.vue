<script setup lang="ts">
// Shared styling for one button in a segmented control. Designed to sit inside a
// Headless UI `<RadioGroupOption as="template">`, which merges its ARIA and keyboard props onto
// the button via attribute fall-through. Only the box sizing (width and padding)
// varies between controls, so callers pass that as a `class` (e.g. `w-full px-3
// py-2`); the ring and selected/unselected styling is kept identical across the
// app so the controls never drift apart. The ring offset is focus-scoped: Tailwind 4
// paints an unscoped `ring-offset-*` permanently, which outlined every selected tab.
defineProps<{ selected: boolean }>();
</script>

<template>
  <button
    type="button"
    :class="[
      'rounded-md text-sm font-medium leading-5 transition-all',
      'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:focus-visible:ring-blue-300 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-zinc-800',
      selected
        ? 'bg-blue-500 dark:bg-blue-400 text-white dark:text-zinc-950 shadow-sm'
        : 'text-zinc-600 dark:text-zinc-300 hover:bg-white/70 dark:hover:bg-zinc-700 hover:text-zinc-800 dark:hover:text-zinc-100',
    ]"
  >
    <slot />
  </button>
</template>
