<script setup lang="ts">
defineEmits<{ retry: [] }>();
const { t } = useI18n({ useScope: "local" });
const id = useId();
</script>

<template>
  <div class="absolute inset-0 z-10 flex items-center justify-center">
    <Toast :id="id" level="error" class="mx-2">
      <p class="flex flex-wrap items-baseline justify-center gap-x-2 gap-y-1 text-center">
        <span>{{ t("load_failed") }}</span>{{ " " }}
        <button
          type="button"
          class="cursor-pointer rounded-sm font-semibold underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current"
          @click="$emit('retry')"
        >
          {{ t("retry") }}
        </button>
      </p>
    </Toast>
  </div>
</template>

<i18n lang="yaml">
de:
  load_failed: Die Karte konnte nicht geladen werden.
  retry: Erneut versuchen
en:
  load_failed: The map could not be loaded.
  retry: Try again
</i18n>
