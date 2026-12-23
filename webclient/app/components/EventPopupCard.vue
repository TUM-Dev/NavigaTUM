<script setup lang="ts">
import { mdiMapMarkerOutline, mdiOpenInNew } from "@mdi/js";

const props = defineProps<{
  readonly name: string;
  readonly description: string;
  readonly imageUrl: string;
  readonly imageAuthor: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly location: string;
  readonly organizer: string;
  readonly link: string;
  /** Lets a surrounding dialog name itself after the event. */
  readonly headingId?: string;
}>();

const { locale, t } = useI18n({ useScope: "local" });

const TZ = "Europe/Berlin";

function berlinDateKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

const timeRange = computed(() => {
  const isDe = locale.value === "de";
  const bcp47 = isDe ? "de-DE" : "en-GB";
  const start = new Date(props.startsAt);
  const end = new Date(props.endsAt);
  const time = new Intl.DateTimeFormat(bcp47, {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const date = new Intl.DateTimeFormat(bcp47, {
    timeZone: TZ,
    day: "numeric",
    month: isDe ? "long" : "short",
  });
  if (berlinDateKey(start) === berlinDateKey(end)) {
    return `${date.format(start)}, ${time.format(start)}-${time.format(end)}`;
  }
  return `${date.format(start)}, ${time.format(start)} - ${date.format(end)}, ${time.format(end)}`;
});

const badge = computed(() => {
  const start = Date.parse(props.startsAt);
  const end = Date.parse(props.endsAt);
  const now = Date.now();
  return now >= start && now <= end
    ? {
        label: t("badge_now"),
        class: "bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-200",
      }
    : {
        label: t("badge_soon"),
        class: "bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200",
      };
});
</script>

<template>
  <article
    class="bg-white text-zinc-800 dark:bg-zinc-800 dark:text-zinc-100 w-72 max-w-full overflow-hidden rounded-sm shadow-lg"
  >
    <figure class="bg-zinc-200 dark:bg-zinc-700">
      <img
        :src="props.imageUrl"
        :alt="t('image_alt', [props.name])"
        loading="lazy"
        class="block aspect-video h-auto w-full object-cover"
      />
      <figcaption
        v-if="props.imageAuthor"
        class="text-zinc-600 dark:text-zinc-300 px-2.5 pt-1.5 text-xs"
      >
        {{ t("photo_by") }}: <span>{{ props.imageAuthor }}</span>
        •
        <NuxtLink
          to="https://creativecommons.org/licenses/by/4.0/"
          target="_blank"
          external
          class="focusable hover:underline"
        >
          CC BY 4.0
        </NuxtLink>
      </figcaption>
    </figure>
    <div class="p-2.5">
      <header class="mb-2 flex flex-wrap items-start justify-between gap-2">
        <h3 :id="props.headingId" class="text-base font-semibold leading-tight">{{ props.name }}</h3>
        <span
          :class="[badge.class, 'inline-flex shrink-0 rounded-sm px-2 py-0.5 text-xs font-medium']"
        >
          {{ badge.label }}
        </span>
      </header>
      <p class="text-zinc-600 dark:text-zinc-300 mb-2 text-sm">
        <time :datetime="props.startsAt">{{ timeRange }}</time>
      </p>
      <p
        v-if="props.location"
        class="text-zinc-600 dark:text-zinc-300 mb-2 flex items-start gap-1 text-sm"
      >
        <MdiIcon :path="mdiMapMarkerOutline" :size="16" class="mt-0.5 shrink-0" />
        <span class="sr-only">{{ t("location") }}:</span>
        <span>{{ props.location }}</span>
      </p>
      <!-- Campus-Backend descriptions run to several paragraphs; scrolling keeps the card on screen. -->
      <p
        class="text-zinc-700 dark:text-zinc-200 max-h-20 overflow-y-auto text-sm whitespace-pre-line"
      >
        {{ props.description }}
      </p>
      <footer
        v-if="props.organizer || props.link"
        class="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm"
      >
        <span v-if="props.organizer" class="text-zinc-600 dark:text-zinc-300">
          {{ t("organised_by", [props.organizer]) }}
        </span>
        <NuxtLink
          v-if="props.link"
          :to="props.link"
          target="_blank"
          external
          class="text-blue-600 dark:text-blue-300 focusable inline-flex items-center gap-1 hover:underline"
        >
          {{ t("more_info") }}
          <MdiIcon :path="mdiOpenInNew" :size="14" />
        </NuxtLink>
      </footer>
    </div>
  </article>
</template>

<i18n lang="yaml">
de:
  image_alt: "Bild zur Veranstaltung '{0}'"
  location: "Ort"
  organised_by: "Veranstaltet von {0}"
  more_info: "Mehr erfahren"
  badge_now: "Gerade aktiv"
  badge_soon: "Beginnt bald"
  photo_by: "Foto"
en:
  image_alt: "Photo for the event '{0}'"
  location: "Location"
  organised_by: "Organised by {0}"
  more_info: "More info"
  badge_now: "Happening now"
  badge_soon: "Starting soon"
  photo_by: "Photo"
</i18n>
