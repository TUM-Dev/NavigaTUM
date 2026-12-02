<script setup lang="ts">
import {
  mdiAccountGroup,
  mdiAccountMultiple,
  mdiBike,
  mdiBriefcase,
  mdiBus,
  mdiCar,
  mdiCheck,
  mdiEye,
  mdiImageFilterHdr,
  mdiMonitor,
  mdiMoonWaningCrescent,
  mdiMotorbike,
  mdiRoadVariant,
  mdiSchool,
  mdiSpeedometer,
  mdiTune,
  mdiWalk,
  mdiWheelchairAccessibility,
  mdiWhiteBalanceSunny,
} from "@mdi/js";
import type { SegmentedOption } from "~/components/SegmentedRadioGroup.vue";
import { type EatApiLocale, labelText } from "~/utils/eatApiLabels";
import {
  allergenIcon,
  MENSA_PRICE_ROLES,
  type MensaPriceRole,
  SELECTABLE_ALLERGENS,
} from "~/utils/mensaMenu";
import { preferredScrollBehavior } from "~/utils/motion";

const colorMode = useColorMode();
const { t, locale } = useI18n({ useScope: "local" });
const { preferences, updatePreference } = useUserPreferences();
const { priceRole, allergenWarnings } = useMensaPreferences();
const { isOpen, pendingSection } = usePreferencesPopup();

const labelLocale = computed<EatApiLocale>(() => (locale.value === "de" ? "de" : "en"));

const mensaRoleIcons: Record<MensaPriceRole, string> = {
  students: mdiSchool,
  staff: mdiBriefcase,
  guests: mdiAccountGroup,
};

const switchLocalePath = useSwitchLocalePath();

const allergenSection = ref<HTMLElement | null>(null);
const allergenHeadingId = useId();

function toggleAllergen(code: string): void {
  const next = new Set(allergenWarnings.value);
  if (next.has(code)) next.delete(code);
  else next.add(code);
  allergenWarnings.value = SELECTABLE_ALLERGENS.filter((allergen) => next.has(allergen));
}

type RoutingPreferences = ReturnType<typeof useUserPreferences>["preferences"]["value"];
type ColorModePreference = "system" | "light" | "dark";

// Each setting is a segmented radio group; the models write straight through to its store.
function preferenceModel<K extends keyof RoutingPreferences>(key: K) {
  return computed<RoutingPreferences[K]>({
    get: () => preferences.value[key],
    set: (value) => updatePreference(key, value),
  });
}
const routeCosting = preferenceModel("route_costing");
const pedestrianType = preferenceModel("pedestrian_type");
const bicycleType = preferenceModel("bicycle_type");
const ptwType = preferenceModel("ptw_type");
const theme = computed<ColorModePreference>({
  get: () => colorMode.preference as ColorModePreference,
  set: (value) => {
    colorMode.preference = value;
  },
});
const language = computed<"de" | "en">({
  get: () => (locale.value === "de" ? "de" : "en"),
  set: (value) => {
    locale.value = value;
  },
});

const themeOptions = computed<SegmentedOption<ColorModePreference>[]>(() => [
  { value: "system", label: t("theme.system"), icon: mdiMonitor },
  { value: "light", label: t("theme.light"), icon: mdiWhiteBalanceSunny },
  { value: "dark", label: t("theme.dark"), icon: mdiMoonWaningCrescent },
]);
const languageOptions: SegmentedOption<"de" | "en">[] = [
  { value: "de", label: "Deutsch", lang: "de" },
  { value: "en", label: "English", lang: "en" },
];
const priceRoleOptions = computed<SegmentedOption<MensaPriceRole>[]>(() =>
  MENSA_PRICE_ROLES.map((role) => ({
    value: role,
    label: t(`mensaRole.${role}`),
    icon: mensaRoleIcons[role],
  }))
);
const transportOptions = computed<SegmentedOption<RoutingPreferences["route_costing"]>[]>(() => [
  { value: "pedestrian", label: t("transport.pedestrian"), icon: mdiWalk },
  { value: "bicycle", label: t("transport.bicycle"), icon: mdiBike },
  { value: "motorcycle", label: t("transport.motorcycle"), icon: mdiMotorbike },
  { value: "car", label: t("transport.car"), icon: mdiCar },
  { value: "public_transit", label: t("transport.publicTransit"), icon: mdiBus },
]);
const pedestrianOptions = computed<SegmentedOption<RoutingPreferences["pedestrian_type"]>[]>(() => [
  { value: "standard", label: t("pedestrian.standard"), icon: mdiAccountMultiple },
  { value: "wheelchair", label: t("pedestrian.wheelchair"), icon: mdiWheelchairAccessibility },
  { value: "blind", label: t("pedestrian.blind"), icon: mdiEye },
]);
const bicycleOptions = computed<SegmentedOption<RoutingPreferences["bicycle_type"]>[]>(() => [
  { value: "hybrid", label: t("bicycle.hybrid"), icon: mdiBike },
  { value: "road", label: t("bicycle.road"), icon: mdiSpeedometer },
  { value: "cross", label: t("bicycle.cross"), icon: mdiRoadVariant },
  { value: "mountain", label: t("bicycle.mountain"), icon: mdiImageFilterHdr },
]);
const ptwOptions = computed<SegmentedOption<RoutingPreferences["ptw_type"]>[]>(() => [
  { value: "motorcycle", label: t("ptw.motorcycle"), icon: mdiMotorbike },
  { value: "moped", label: t("ptw.moped"), icon: mdiBike },
]);

const HEADING = "text-lg font-semibold text-zinc-800 dark:text-zinc-100";
const HELP = "text-sm text-zinc-600 dark:text-zinc-300 mb-4";
const LIST = "flex space-x-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 p-1";

// Deep-linked opens (from the menu) scroll to the section; wait a tick for the lazy modal to mount.
watch(isOpen, async (open) => {
  if (!open || pendingSection.value !== "allergens") return;
  await nextTick();
  allergenSection.value?.scrollIntoView({ behavior: preferredScrollBehavior(), block: "start" });
  pendingSection.value = null;
});

watch(locale, async (value) => {
  await updateLocale(value as "de" | "en");
});

async function updateLocale(value: "de" | "en") {
  await navigateTo(switchLocalePath(value));
}
</script>

<template>
  <div>
    <!-- Trigger button; overridable via the `trigger` slot. -->
    <slot name="trigger" :open="() => (isOpen = true)">
      <button
        id="preferences"
        type="button"
        aria-haspopup="dialog"
        class="focusable relative flex rounded-full bg-transparent p-2 text-sm ring-2 ring-white/0 dark:ring-white/0 hover:bg-zinc-200 dark:hover:bg-zinc-700 hover:ring-white/20 dark:hover:ring-white/20 focus:outline-none focus:ring-white/100 dark:focus:ring-white/100"
        @click="isOpen = true"
      >
        <span class="absolute -inset-1.5" />
        <span class="sr-only">{{ t("open") }}</span>
        <MdiIcon :path="mdiTune" :size="28" class="text-zinc-900 dark:text-zinc-50" />
      </button>
    </slot>

    <!-- Modal Dialog -->
    <ClientOnly>
      <LazyModal v-model="isOpen" :title="t('preferences')" class="bg-white dark:bg-black" @close="isOpen = false">
        <div class="space-y-8">
          <SegmentedRadioGroup
            v-model="theme"
            :label="t('theme')"
            :label-class="`${HEADING} mb-4`"
            :options="themeOptions"
            :list-class="LIST"
            option-class="w-full py-2.5 px-3"
          />

          <SegmentedRadioGroup
            v-model="language"
            :label="t('language')"
            :label-class="`${HEADING} mb-4`"
            :options="languageOptions"
            :list-class="LIST"
            option-class="w-full py-2.5 px-3"
          />

          <SegmentedRadioGroup
            v-model="priceRole"
            :label="t('mensaPriceRole')"
            :label-class="`${HEADING} mb-2`"
            :description="t('mensaPriceRole.help')"
            :description-class="HELP"
            :options="priceRoleOptions"
            :list-class="LIST"
            option-class="w-full py-3 px-4"
          />

          <!-- Mensa Allergy Warnings Setting -->
          <div ref="allergenSection" role="group" :aria-labelledby="allergenHeadingId">
            <h3 :id="allergenHeadingId" class="text-lg font-semibold text-zinc-800 dark:text-zinc-100 mb-2">{{ t("allergyWarnings") }}</h3>
            <p class="text-sm text-zinc-600 dark:text-zinc-300 mb-4">{{ t("allergyWarnings.help") }}</p>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="code in SELECTABLE_ALLERGENS"
                :key="code"
                type="button"
                :aria-pressed="allergenWarnings.includes(code)"
                class="focusable inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium ring-1 transition-colors"
                :class="
                  allergenWarnings.includes(code)
                    ? 'bg-red-100 text-red-800 ring-red-300 dark:bg-red-900/40 dark:text-red-200 dark:ring-red-800'
                    : 'bg-zinc-100 text-zinc-600 ring-transparent hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700'
                "
                @click="toggleAllergen(code)"
              >
                <MdiIcon :path="allergenIcon(code)" :size="16" class="shrink-0" aria-hidden="true" />
                {{ labelText(code, labelLocale) }}
                <MdiIcon
                  v-if="allergenWarnings.includes(code)"
                  :path="mdiCheck"
                  :size="15"
                  class="shrink-0"
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>

          <SegmentedRadioGroup
            v-model="routeCosting"
            :label="t('preferredTransportMode')"
            :label-class="`${HEADING} mb-2`"
            :description="t('preferredTransportMode.help')"
            :description-class="HELP"
            :options="transportOptions"
            list-class="flex flex-wrap gap-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 p-2"
            option-class="px-4 py-3"
            content-class="flex items-center gap-2"
            :icon-size="20"
          />

          <div>
            <SegmentedRadioGroup
              v-model="pedestrianType"
              :label="t('pedestrianType')"
              :label-class="`${HEADING} mb-2`"
              :description="t('pedestrianType.help')"
              :description-class="HELP"
              :options="pedestrianOptions"
              :list-class="LIST"
              option-class="w-full py-3 px-4"
            />
            <Toast
              v-if="preferences.pedestrian_type === 'blind'"
              id="pedestrian-blind-fallback"
              level="info"
              class="mt-3"
              :msg="t('pedestrian.blindFallback')"
            />
          </div>

          <SegmentedRadioGroup
            v-model="bicycleType"
            :label="t('bicycleType')"
            :label-class="`${HEADING} mb-2`"
            :description="t('bicycleType.help')"
            :description-class="HELP"
            :options="bicycleOptions"
            list-class="grid grid-cols-4 gap-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 p-2"
            option-class="px-3 py-3"
          />

          <SegmentedRadioGroup
            v-model="ptwType"
            :label="t('ptwType')"
            :label-class="`${HEADING} mb-2`"
            :description="t('ptwType.help')"
            :description-class="HELP"
            :options="ptwOptions"
            :list-class="LIST"
            option-class="w-full py-3 px-4"
          />
        </div>
      </LazyModal>
    </ClientOnly>
  </div>
</template>

<i18n lang="yaml">
de:
  preferences: Präferenzen
  open: Einstellungsmenü öffnen
  language: Sprache
  theme: Design
  theme.system: System
  theme.dark: Dunkel
  theme.light: Hell
  mensaPriceRole: Mensa-Preisgruppe
  mensaPriceRole.help: Bestimmt, welcher Preis im Speiseplan hervorgehoben wird.
  mensaRole.students: Studierende
  mensaRole.staff: Bedienstete
  mensaRole.guests: Gäste
  allergyWarnings: Allergiewarnungen
  allergyWarnings.help: Gerichte mit den ausgewählten Allergenen werden im Speiseplan rot hervorgehoben.
  preferredTransportMode: Bevorzugtes Verkehrsmittel
  preferredTransportMode.help: Dies wird als Standard für die Navigation verwendet.
  transport.pedestrian: Zu Fuß
  transport.bicycle: Fahrrad
  transport.motorcycle: Motorrad
  transport.car: Auto
  transport.publicTransit: Öffentliche Verkehrsmittel
  pedestrianType: Fußgänger-Typ
  pedestrianType.help: Wählen Sie dies, falls Sie Barrierefreiheit benötigen wie Ansagen oder Aufzüge.
  pedestrian.standard: Standard
  pedestrian.blind: Blind
  pedestrian.blindFallback: Für öffentliche Verkehrsmittel unterstützt die Routing-Engine noch kein blindengerechtes Routing. Diese Routen werden derzeit wie normales Gehen berechnet.
  pedestrian.wheelchair: Rollstuhl
  bicycleType: Fahrrad-Typ
  bicycleType.help: Dies beeinflusst welche Wege für Sie ausgewählt werden. Rennräder meiden unbefestigte Wege.
  bicycle.road: Rennrad
  bicycle.hybrid: Standard
  bicycle.cross: Crossrad
  bicycle.mountain: Mountainbike
  ptwType: Zweirad-Typ
  ptwType.help: Dies beeinflusst welche Straßen Sie befahren dürfen und Ihre Geschwindigkeitsbegrenzungen.
  ptw.motorcycle: Motorrad
  ptw.moped: Moped
en:
  preferences: Preferences
  open: Open preferences menu
  language: Language
  theme: Theme
  theme.system: System
  theme.dark: Dark
  theme.light: Light
  mensaPriceRole: Canteen price group
  mensaPriceRole.help: Determines which price is highlighted in the menu.
  mensaRole.students: Students
  mensaRole.staff: Staff
  mensaRole.guests: Guests
  allergyWarnings: Allergy warnings
  allergyWarnings.help: Dishes containing the selected allergens are highlighted in red in the menu.
  preferredTransportMode: Preferred Transport Mode
  preferredTransportMode.help: This will be used as the default for navigation.
  transport.pedestrian: Walking
  transport.bicycle: Bicycle
  transport.motorcycle: Motorcycle
  transport.car: Car
  transport.publicTransit: Transit
  pedestrianType: Pedestrian Type
  pedestrianType.help: Select this if you need accessibility features like narration or elevators.
  pedestrian.standard: Standard
  pedestrian.blind: Blind
  pedestrian.blindFallback: The routing engine does not support blind-specific routing for public transit yet. Those routes are currently calculated as standard walking.
  pedestrian.wheelchair: Wheelchair
  bicycleType: Bicycle Type
  bicycleType.help: This affects which paths are selected for you. Road bikes avoid unpaved paths.
  bicycle.road: Road
  bicycle.hybrid: Standard
  bicycle.cross: Cross
  bicycle.mountain: Mountain
  ptwType: Two-Wheeler Type
  ptwType.help: This affects which roads you can use and your speed limits.
  ptw.motorcycle: Motorcycle
  ptw.moped: Moped
</i18n>
