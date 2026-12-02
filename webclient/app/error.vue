<script setup lang="ts">
import { mdiArrowRight } from "@mdi/js";
import type { NuxtError } from "#app";

// url is set by Nuxt at runtime but missing from NuxtError.
const props = defineProps<{
  error?: NuxtError & { url?: string };
}>();

const is404 = computed(() => props.error?.statusCode === 404);

const route = useRoute();
const feedback = useFeedback();
const { t } = useI18n({ useScope: "local" });

const currentPath = computed(() => props.error?.url || route.fullPath);

const pageTitle = computed(() =>
  is404.value
    ? `${t("title_404")} - NavigaTUM`
    : `${props.error?.statusCode || t("title_generic")} - NavigaTUM`
);

useSeoMeta({
  robots: "noindex, nofollow",
  title: pageTitle,
});
</script>

<template>
  <!-- Pinned to the default layout: the failing route's own layout (e.g. the fullscreen detail
       layout) has no header offset, so the illustration would slide under the fixed header. -->
  <NuxtLayout name="default">
    <div class="mx-auto max-w-xl pt-6" v-if="is404">
      <img src="./assets/404_navigatum.svg" :alt="t('img_alt')" />
      <div class="flex flex-col items-center gap-1 p-5 text-center">
        <h1 class="text-zinc-800 dark:text-zinc-100 text-xl font-semibold text-balance">{{ t("header") }}</h1>
        <p class="text-md text-zinc-600 dark:text-zinc-300">{{ t("description") }}</p>
      </div>
      <div class="flex flex-row items-center justify-evenly">
        <div class="flex flex-row flex-wrap items-center justify-center gap-4">
          <Btn to="/" variant="primary">
            {{ t("go_home") }}
          </Btn>
          <Btn
            variant="linkButton"
            @click="
              () => {
                feedback.open = true;
                feedback.data = {
                  category: 'bug',
                  subject: `404 on \`${currentPath}\``,
                  body: t('got_here'),
                };
              }
            "
          >
            {{ t("call_to_action") }}
            <MdiIcon :path="mdiArrowRight" :size="16" class="mt-0.5" />
          </Btn>
        </div>
      </div>
    </div>
    <div v-else class="mx-auto max-w-xl pt-4">
      <div class="flex flex-col items-center gap-4 p-5">
        <h1 class="text-zinc-800 dark:text-zinc-100 text-xl font-bold">{{ error?.statusCode || t("title_generic") }}</h1>
        <p class="text-md text-zinc-600 dark:text-zinc-300">{{ error?.statusMessage || t("generic_error") }}</p>
        <p v-if="error?.message" class="text-sm text-zinc-500 dark:text-zinc-400 mt-2">
          {{ error.message }}
        </p>
        <Btn @click="clearError({ redirect: '/' })" variant="primary" class="mt-4">
          {{ t("go_home") }}
        </Btn>
      </div>
    </div>
  </NuxtLayout>
</template>

<i18n lang="yaml">
de:
  description: Dies könnte sein, weil wir einen Fehler gemacht haben.
  got_here: "Ich habe diesen Fehler so gefunden:\r\n1. ..."
  header: Die angeforderte Seite wurde nicht gefunden.
  img_alt: Illustration einer männlichen Person, die auf großen '404'-Buchstaben sitzt und einer weiblichen person vor dem TUM Hauptgebäude
  go_home: Zur Startseite
  call_to_action: Feedback geben
  generic_error: Ein Fehler ist aufgetreten.
  title_404: 404 - Seite nicht gefunden
  title_generic: Fehler
en:
  description: This could be because we made a mistake.
  got_here: "I have found the error by:\r\n1. ..."
  header: The requested page could not be found.
  img_alt: illustration of a female and male person sitting on large '404'-letters in front of the tum main building
  go_home: Go home
  call_to_action: Give feedback
  generic_error: An error occurred.
  title_404: 404 - Page not found
  title_generic: Error
</i18n>
