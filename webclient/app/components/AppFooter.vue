<script setup lang="ts">
import { mdiHeart } from "@mdi/js";
import { useFeedback } from "~/composables/feedback";

const props = defineProps<{ class?: string }>();
const feedback = useFeedback();
// If we do not include the image here like this, vite/rollup is unable to load it
const colorMode = useColorMode();
const { t, locale } = useI18n({ useScope: "local" });
const tumLogo = computed(
  () => `/logos/tum_${colorMode.value === "dark" ? "dark" : "light"}_${locale.value}.svg`
);
const navigation = computed(() => [
  {
    name: t("sourcecode.text"),
    href: "https://github.com/TUM-Dev/navigatum",
  },
  {
    name: t("api.text"),
    href: "https://nav.tum.de/api",
  },
  {
    name: t("about.text"),
    href: t("about.link"),
  },
  {
    name: t("privacy.text"),
    href: t("privacy.link"),
  },
  {
    name: t("imprint.text"),
    href: t("imprint.link"),
  },
]);
</script>

<template>
  <footer data-cy="main-footer" class="bg-zinc-100 dark:bg-zinc-800 print:!hidden" :class="props.class">
    <div class="mx-auto max-w-7xl overflow-hidden px-6 py-10 sm:py-14 lg:px-8">
      <nav class="-mb-6 columns-2 text-center sm:columns-3 sm:justify-center sm:space-x-12 md:flex" :aria-label="t('footer_nav')">
        <div v-for="item in navigation" :key="item.name" class="pb-1 text-sm leading-6 sm:pb-6">
          <Btn variant="link" :to="item.href">{{ item.name }}</Btn>
        </div>
        <div class="pb-1 text-sm leading-6 sm:pb-6">
          <Btn
            variant="link"
            @click="
              () => {
                feedback.open = true;
                feedback.data = {
                  category: 'general',
                  subject: '',
                  body: '',
                };
              }
            "
          >
            {{ t("feedback.text") }}
          </Btn>
        </div>
      </nav>
      <div class="mt-10 flex justify-center space-x-10 text-center">
        <p class="text-zinc-600 dark:text-zinc-300 text-center text-xs">
          <!-- The slogan stays English in every locale. -->
          <Btn to="https://tum.dev" variant="link" size="md" class="!text-sm font-bold" lang="en">
            <I18nT keypath="madewithlove">
              <template #heart>
                <MdiIcon :path="mdiHeart" :size="24" class="text-red-500 dark:text-red-600" />
                <span class="sr-only">{{ t("love") }}</span>
              </template>
            </I18nT>
          </Btn>
        </p>
      </div>
      <div class="mt-10 flex justify-center space-x-10 text-center">
        <Btn to="https://tum.de" variant="rounded-xl pt-2 pb-4 px-4 focusable" size="sm">
          <p class="text-zinc-600 dark:text-zinc-300 text-center text-xs">
            {{ t("official_roomfinder") }}<br />
            <img
              :alt="t('tum_logo_alt')"
              :src="tumLogo"
              width="200"
              height="80"
              loading="lazy"
            />
          </p>
        </Btn>
      </div>
    </div>
  </footer>
</template>

<i18n lang="yaml">
de:
  about:
    link: /about/ueber-uns
    text: Über uns
  api:
    link: /api
    text: API
  feedback:
    text: Feedback senden
  footer_nav: Fußzeilennavigation
  imprint:
    link: /about/impressum
    text: Impressum
  language: Sprache
  love: love
  official_roomfinder: Offizieller Roomfinder
  privacy:
    link: /about/datenschutz
    text: Datenschutz
  sourcecode:
    text: Quellcode
  theme: Theme
  tum_logo_alt: Technische Universität München
  madewithlove: Made with {heart} by OpenSource {'@'} TUM e.V.
en:
  about:
    link: /en/about/about-us
    text: About us
  api:
    link: /en/api
    text: API
  feedback:
    text: Feedback
  footer_nav: Footer navigation
  imprint:
    link: /en/about/imprint
    text: Imprint
  language: Language
  love: love
  official_roomfinder: Official roomfinder
  privacy:
    link: /en/about/privacy
    text: Privacy
  sourcecode:
    text: Source code
  theme: Theme
  tum_logo_alt: Technical University of Munich
  madewithlove: Made with {heart} by OpenSource {'@'} TUM e.V.
</i18n>
