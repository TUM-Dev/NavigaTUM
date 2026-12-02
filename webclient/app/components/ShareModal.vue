<script setup lang="ts">
import { Tab, TabGroup, TabList, TabPanel, TabPanels } from "@headlessui/vue";
import { mdiClipboard, mdiClipboardCheck, mdiCodeTags, mdiQrcode, mdiShare } from "@mdi/js";
import type { UseShareOptions } from "@vueuse/core";
import { useClipboard, useShare } from "@vueuse/core";
import type { components } from "~/api_types";

const open = defineModel<boolean>("open", { required: true });

const props = defineProps<{
  readonly coords: components["schemas"]["Coordinate"];
  readonly name: string;
  readonly id: string;
}>();

const route = useRoute();
const clipboardSource = computed(() => `https://nav.tum.de${route.fullPath}`);
const { t } = useI18n({ useScope: "local" });
const {
  copy,
  copied,
  isSupported: clipboardIsSupported,
} = useClipboard({ source: clipboardSource });
const { share, isSupported: shareIsSupported } = useShare();
const runtimeConfig = useRuntimeConfig();

const shareOptions = () =>
  ({
    title: props.name,
    text: document.title,
    url: clipboardSource.value,
  }) as UseShareOptions;

const qrCodeUrl = computed(
  () => `${runtimeConfig.public.apiURL}/api/locations/${props.id}/qr-code`
);

const embedSnippet = computed(
  () =>
    `<iframe src="https://nav.tum.de/embed/${props.id}" width="560" height="420" title="${props.name}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="fullscreen; geolocation"></iframe>`
);
const {
  copy: copyEmbed,
  copied: embedCopied,
  isSupported: embedClipboardSupported,
} = useClipboard({ source: embedSnippet });

const embedDescriptionId = useId();

const tabs = [
  { key: "share", label: () => t("share"), icon: mdiShare },
  { key: "qr_code", label: () => t("qr_code"), icon: mdiQrcode },
  { key: "embed", label: () => t("embed"), icon: mdiCodeTags },
] as const;
</script>

<template>
  <ClientOnly>
    <LazyModal v-model="open" :title="t('share')">
      <TabGroup>
        <TabList class="mb-4 flex flex-wrap gap-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 p-1">
          <Tab v-for="tab in tabs" :key="tab.key" as="template" v-slot="{ selected }">
            <button
              type="button"
              :class="[
                'flex flex-1 items-center justify-center gap-1 rounded-md px-3 py-2 text-sm font-medium leading-5 transition-all',
                'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:focus-visible:ring-blue-300 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-zinc-800',
                selected
                  ? 'bg-white dark:bg-black text-zinc-700 dark:text-zinc-200 shadow'
                  : 'text-zinc-600 dark:text-zinc-400 hover:bg-white/60 dark:hover:bg-black/60 hover:text-zinc-700 dark:hover:text-zinc-200',
              ]"
            >
              <MdiIcon :path="tab.icon" :size="16" class="shrink-0" />
              <span class="truncate">{{ tab.label() }}</span>
            </button>
          </Tab>
        </TabList>
        <TabPanels>
          <TabPanel class="flex flex-col gap-4 rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2">
            <div class="flex flex-col gap-2">
              <Btn v-if="shareIsSupported" variant="primary" @click="share(shareOptions)">
                <MdiIcon :path="mdiShare" v-if="copied" :size="24" class="my-auto h-4 w-4" />
                {{ t("share_link") }}
              </Btn>
              <Btn v-if="clipboardIsSupported" variant="primary" @click="copy()">
                <MdiIcon
                  :path="copied ? mdiClipboardCheck : mdiClipboard"
                  :size="24"
                  class="my-auto h-4 w-4"
                />
                {{ copied ? t("copied") : t("copy_link") }}
              </Btn>
              <!-- Focus stays on the button, so its new label alone is not announced. -->
              <span class="sr-only" role="status">{{ copied ? t("copied") : "" }}</span>
            </div>
            <div class="flex flex-col gap-1">
              <h3 class="text-sm font-semibold text-zinc-600 dark:text-zinc-300">{{ t("open_in") }}</h3>
              <Btn
                variant="link"
                :to="`https://www.google.com/maps/search/?api=1&query=${coords.lat}%2C${coords.lon}`"
              >
                Google Maps
              </Btn>
              <Btn
                variant="link"
                :to="`https://www.openstreetmap.org/?mlat=${coords.lat}&mlon=${coords.lon}#map=17/${coords.lat}/${coords.lon}&layers=T`"
              >
                OpenStreetMap
              </Btn>
              <Btn variant="link" :to="`geo:${coords.lat},${coords.lon}`">
                {{ t("other_app") }}
              </Btn>
            </div>
          </TabPanel>
          <TabPanel class="rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2">
            <div class="flex justify-center">
              <img
                :src="qrCodeUrl"
                :alt="t('qr_code_alt')"
                width="500"
                height="500"
                class="bg-zinc-50 dark:bg-zinc-900 w-100 max-w-64"
              />
            </div>
          </TabPanel>
          <TabPanel class="flex flex-col gap-2 rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2">
            <p :id="embedDescriptionId" class="text-sm text-zinc-500 dark:text-zinc-400">{{ t("embed_description") }}</p>
            <textarea
              readonly
              :aria-label="t('embed_code')"
              :aria-describedby="embedDescriptionId"
              rows="3"
              class="focusable rounded-sm border border-zinc-300 dark:border-zinc-600 bg-zinc-50 dark:bg-zinc-900 p-2 font-mono text-xs text-zinc-700 dark:text-zinc-200"
              :value="embedSnippet"
              @focus="($event.target as HTMLTextAreaElement).select()"
            />
            <Btn v-if="embedClipboardSupported" variant="primary" @click="copyEmbed()">
              <MdiIcon
                :path="embedCopied ? mdiClipboardCheck : mdiClipboard"
                :size="24"
                class="my-auto h-4 w-4"
              />
              {{ embedCopied ? t("copied") : t("copy_embed") }}
            </Btn>
            <span class="sr-only" role="status">{{ embedCopied ? t("copied") : "" }}</span>
          </TabPanel>
        </TabPanels>
      </TabGroup>
    </LazyModal>
  </ClientOnly>
</template>

<i18n lang="yaml">
de:
  copied: Kopiert
  copy_link: Link kopieren
  copy_embed: Einbettungs-Code kopieren
  embed_code: Einbettungs-Code
  open_in: Öffnen in
  other_app: Andere App ...
  share: Teilen
  share_link: Teilen mit ...
  qr_code: QR-Code
  qr_code_alt: QR-Code für diese Seite
  embed: Einbetten
  embed_description: Diesen Ort als interaktive Karte auf deiner eigenen Seite einbetten.
en:
  copied: Copied
  copy_link: Copy link
  copy_embed: Copy embed code
  embed_code: Embed code
  open_in: Open in
  other_app: Other app ...
  share: Share
  share_link: Share with ...
  qr_code: QR Code
  qr_code_alt: QR code for this page
  embed: Embed
  embed_description: Embed this location as an interactive map on your own page.
</i18n>
