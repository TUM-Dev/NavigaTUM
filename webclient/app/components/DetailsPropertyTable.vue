<script setup lang="ts">
import { mdiInformation, mdiOpenInNew } from "@mdi/js";
import type { components } from "~/api_types";

type Props = components["schemas"]["PropsResponse"];

defineProps<{
  props: Props;
}>();
const { t } = useI18n({ useScope: "local" });
</script>

<template>
  <div v-if="props.links || props.computed" class="text-zinc-800 dark:text-zinc-100 flex flex-col gap-3">
    <p v-for="prop in props.computed" :key="prop.name" class="flex flex-col">
      <span class="text-zinc-500 dark:text-zinc-400 text-xs font-semibold uppercase tracking-wide">{{ prop.name }}</span>
      <span>{{ prop.text }}</span>
      <TinyModal v-if="prop.extra?.body" :content="prop.extra">
        <template #icon>
          <MdiIcon :path="mdiInformation" :size="16" />
        </template>
      </TinyModal>
    </p>
    <ul v-if="props.links" class="flex flex-col gap-1.5">
      <li v-for="link in props.links" :key="link.text">
        <!-- Outlined like the action tiles below: a filled grey button reads as disabled in dark mode. -->
        <Btn
          size="text-md gap-2.5 px-3 py-1.5 rounded-sm leading-snug print:!text-blue-500 dark:print:!text-blue-400"
          variant="border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-blue-600 dark:text-blue-300 visited:text-blue-600 dark:visited:text-blue-300 hover:border-blue-300 dark:hover:border-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900"
          :to="link.url"
        >
          <MdiIcon :path="mdiOpenInNew" :size="18" class="my-auto shrink-0" />
          {{ link.text }}
        </Btn>
      </li>
    </ul>
  </div>
  <div v-else>
    {{ t("no_information_known") }}
  </div>
</template>

<i18n lang="yaml">
de:
  links: Links
  no_information_known: Keine Informationen bekannt
en:
  links: Links
  no_information_known: No information known
</i18n>
