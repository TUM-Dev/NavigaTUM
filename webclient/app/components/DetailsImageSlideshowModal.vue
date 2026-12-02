<script setup lang="ts">
import { usePreferredReducedMotion } from "@vueuse/core";
import "vue3-carousel/dist/carousel.css";
import { Carousel, type I18nKeys, Navigation, Pagination, Slide } from "vue3-carousel";
import type { components } from "~/api_types";

type ImageInfoResponse = components["schemas"]["ImageInfoResponse"];

const shownImage = defineModel<ImageInfoResponse>("shown_image");

const slideshowOpen = defineModel<boolean>("slideshow_open", {
  required: true,
});

const props = defineProps<{ imgs: readonly ImageInfoResponse[] }>();
const { t } = useI18n({ useScope: "local" });
const runtimeConfig = useRuntimeConfig();

// Autoplay stops once the user interacts with the carousel (keyboard focus, pointer, or touch),
// so the image they are looking at stays put (WCAG 2.2.2). It never starts under reduced motion.
const AUTOPLAY_MS = 10_000;
const reducedMotion = usePreferredReducedMotion();
const userTookOver = ref(false);
watch(slideshowOpen, (open) => {
  if (open) userTookOver.value = false;
});
const autoplay = computed(() =>
  reducedMotion.value === "reduce" || userTookOver.value ? 0 : AUTOPLAY_MS
);

interface OnSlideData {
  currentSlideIndex: number;
  prevSlideIndex: number;
  slidesCount: number;
}

function onSlide(slide: unknown): void {
  // destructured here to make ts happy
  const { currentSlideIndex } = slide as OnSlideData;
  shownImage.value = props.imgs[currentSlideIndex];
}

// vue3-carousel fills these `{placeholders}` itself, so they are passed through vue-i18n verbatim.
const carouselI18n = computed<Partial<Record<I18nKeys, string>>>(() => ({
  ariaGallery: t("carousel.gallery"),
  ariaNavigateToSlide: t("carousel.navigate_to_slide", { slideNumber: "{slideNumber}" }),
  ariaNextSlide: t("carousel.next_slide"),
  ariaPreviousSlide: t("carousel.previous_slide"),
  iconArrowLeft: t("carousel.previous_slide"),
  iconArrowRight: t("carousel.next_slide"),
  itemXofY: t("carousel.item_x_of_y", {
    currentSlide: "{currentSlide}",
    slidesCount: "{slidesCount}",
  }),
}));

interface SubTitle {
  title: string;
  url?: string | null;
  text: string;
}

const subtitles = computed<SubTitle[]>(() => {
  if (!shownImage.value) return [];
  return [
    { title: t("author"), ...shownImage.value.author },
    { title: t("license"), ...shownImage.value.license },
  ];
});
</script>

<template>
  <Modal v-model="slideshowOpen" :title="t('header')" class="!min-w-[60vw]">
    <div class="-mx-6 -mt-3" @focusin="userTookOver = true" @pointerdown="userTookOver = true">
      <Carousel
        :items-to-show="1.1"
        snap-align="center"
        :autoplay="autoplay"
        :pause-autoplay-on-hover="true"
        :i18n="carouselI18n"
        @slide-end="onSlide"
      >
        <Slide v-for="img in imgs" :key="img.name">
          <div itemscope itemtype="http://schema.org/ImageObject" class="w-full px-2">
            <!-- The box reserves its height before any pixels arrive, so the dialog opens at its final size
                 instead of growing when the photo lands; the blurred placeholder fills it meanwhile.
                 `sizes` follows the dialog (at least 60vw), so IPX serves a copy that is sharp but not the 3840px
                 original. -->
            <div class="bg-zinc-100 dark:bg-zinc-900 aspect-[3/2] max-h-[60vh] w-full overflow-hidden rounded-sm">
              <NuxtImg
                itemprop="contentUrl"
                :alt="t('image_alt')"
                :src="`${runtimeConfig.public.cdnURL}/cdn/lg/${img.name}`"
                sizes="100vw sm:640px md:800px lg:960px xl:1200px 2xl:1600px"
                densities="x1 x2"
                placeholder
                class="h-full w-full object-contain"
              />
            </div>
            <span class="hidden" itemprop="license">{{ img.license.url ?? img.license.text}}</span>
            <span class="hidden" itemprop="author">{{ img.author.url ?? img.author.text }}</span>
          </div>
        </Slide>
        <template #addons>
          <Navigation class="" />
          <Pagination />
        </template>
      </Carousel>
    </div>
    <div v-if="shownImage" class="pt-5">
      <div class="grid min-h-20 auto-cols-auto grid-cols-2 gap-5 text-center">
        <div v-for="(sub, i) in subtitles" :key="i" class="text-balance col-span-2 md:col-span-1">
          <h3 class="text-zinc-600 dark:text-zinc-300 text-sm font-semibold">
            {{ sub.title }}
          </h3>
          <div class="wrap- text-zinc-600 dark:text-zinc-300 text-sm" :class="[sub.text.length > 100 ? 'text-xs' : '']">
            <Btn v-if="sub.url" variant="link" size="-ps-1 !inline" :to="sub.url">
              {{ sub.text }}
            </Btn>
            <template v-else>{{ sub.text }}</template>
          </div>
        </div>
      </div>
    </div>
  </Modal>
</template>

<i18n lang="yaml">
de:
  author: Autor
  header: Bilder-Showcase
  image_alt: Ein Bild welches das Gebäude zeigt
  license: Lizenz
  source: Quelle
  carousel:
    gallery: Bildergalerie
    navigate_to_slide: "Zu Bild {slideNumber}"
    next_slide: Nächstes Bild
    previous_slide: Vorheriges Bild
    item_x_of_y: "Bild {currentSlide} von {slidesCount}"
en:
  author: Author
  header: Image Showcase
  image_alt: Image showing the building
  license: License
  source: Source
  carousel:
    gallery: Image gallery
    navigate_to_slide: "Go to image {slideNumber}"
    next_slide: Next image
    previous_slide: Previous image
    item_x_of_y: "Image {currentSlide} of {slidesCount}"
</i18n>
