<script setup lang="ts">
import { mdiMagnify, mdiMagnifyClose } from "@mdi/js";
import type { components } from "~/api_types";
import SearchResultRow from "~/components/SearchResultRow.vue";
import { clientOnlyRetries } from "~/composables/common";
import { categoriesForQuery, FILTER_QUERY_PARAM, type FilterId } from "~/composables/mapLayers";
import { useSearchDropdownNav } from "~/composables/searchDropdownNav";
import { type Facet, useStagedSearchFilters } from "~/composables/searchFilters";
import { entityPath } from "~/utils/entityPath";
import { LectureNavKey, type SearchResultEntry, tagSectionEntries } from "~/utils/lectureRow";
import type { SearchPick } from "~/utils/qualityReports";
import { SEARCH_HIGHLIGHT_POST, SEARCH_HIGHLIGHT_PRE } from "~/utils/searchHighlight";

type SearchResponse = components["schemas"]["SearchResponse"];
type UpcomingEvent = components["schemas"]["UpcomingEvent"];
type SectionFacet = SearchResponse["sections"][number]["facet"];

const searchBarFocused = defineModel<boolean>("searchBarFocused", {
  required: true,
});
const { t, locale } = useI18n({ useScope: "local" });
const localePath = useLocalePath();
const route = useRoute();
const router = useRouter();
const searchOutcome = useNuxtApp().$searchOutcome;
const filters = useStagedSearchFilters();
const query = ref(Array.isArray(route.query.q) ? (route.query.q[0] ?? "") : (route.query.q ?? ""));
const searchWrapper = ref<HTMLElement | null>(null);
const searchInput = useTemplateRef<HTMLTextAreaElement>("searchInput");
const { focused: wrapperFocused } = useFocusWithin(searchWrapper);

const sections = computed(() => data.value?.sections);
const shortcutCategories = computed(() => categoriesForQuery(query.value));
const nav = useSearchDropdownNav(sections, shortcutCategories);
const { expandedFacets, highlighted, highlightedEntry, lectureNav } = nav;
provide(LectureNavKey, lectureNav);

// Escape closes the dropdown but keeps focus in the field; typing or arrowing reopens it.
const dismissed = ref(false);
const dropdownOpen = computed(
  () => searchBarFocused.value && query.value.length !== 0 && !dismissed.value
);

watch(wrapperFocused, (isFocused) => {
  searchBarFocused.value = isFocused;
  if (isFocused) {
    highlighted.value = undefined;
    dismissed.value = false;
  }
});
watch(query, () => {
  nav.resetAll();
  dismissed.value = false;
});
watch(searchBarFocused, (focused) => {
  if (!focused) nav.clearLectureExpansion();
});
watch(dropdownOpen, (open, wasOpen) => {
  if (wasOpen && !open) searchOutcome?.closed();
});

function resultHighlighted(entry: SearchResultEntry): boolean {
  const current = highlightedEntry.value;
  return current?.kind === "result" && current.entry.id === entry.id;
}

function shortcutHighlighted(category: FilterId): boolean {
  const current = highlightedEntry.value;
  return current?.kind === "category_shortcut" && current.category === category;
}

const hasNoResults = computed(
  () => data.value?.sections.every((s) => s.estimatedTotalHits === 0) ?? false
);

// Results stream in while typing; a polite status lets screen-reader users know without moving focus.
const resultSummary = computed(() => {
  if (!dropdownOpen.value || !data.value) return "";
  if (hasNoResults.value) return t("no_results.title");
  const total = data.value.sections.reduce((sum, s) => sum + s.estimatedTotalHits, 0);
  const approximate = data.value.sections.some((s) => s.estimatedTotalHits > 20);
  return approximate ? t("approx_results", total) : t("results", total);
});

function resultPick(entry: SearchResultEntry): SearchPick | undefined {
  for (const section of data.value?.sections ?? []) {
    const position = tagSectionEntries(section).findIndex((e) => e.id === entry.id);
    if (position !== -1) return { kind: "result", id: entry.id, facet: section.facet, position };
  }
  return undefined;
}

function recordPick(pick: SearchPick | undefined): void {
  if (pick) searchOutcome?.picked(pick);
}

async function searchGo(cleanQuery: boolean): Promise<void> {
  if (query.value.length === 0) return;
  searchOutcome?.submitted();

  const target = router.resolve({
    path: localePath("/search"),
    query: { q: query.value, ...filters.buildQueryObject() },
  });
  await navigateTo(target.fullPath);
  if (cleanQuery) {
    query.value = "";
  }
  searchInput.value?.blur();
}

const SECTION_TYPE_FILTER = {
  sites: "site",
  buildings: "building",
  rooms: "room",
  pois: "poi",
  lectures: "lecture",
  addresses: undefined,
  events: undefined,
} as const satisfies Record<SectionFacet, Facet | undefined>;

function sectionSearchQuery(facet: SectionFacet) {
  const type = SECTION_TYPE_FILTER[facet];
  return { q: query.value, ...filters.buildQueryObject(), ...(type && { type: [type] }) };
}

function onSectionSearchFollowed(): void {
  searchOutcome?.submitted();
  closeSearchBar();
}

async function searchGoTo(entry: SearchResultEntry): Promise<void> {
  // Addresses have no entity page to jump to.
  if (entry.kind === "address") return;
  recordPick(resultPick(entry));
  // Lectures have no entity page; jump to the next occurrence's room instead.
  if (entry.kind === "lecture") {
    const room = entry.upcoming[0]?.room_code;
    if (!room) {
      await searchGo(false);
      return;
    }
    await navigateTo(localePath(entityPath(room, "room")));
    query.value = "";
    searchInput.value?.blur();
    return;
  }
  await navigateTo(localePath(entityPath(entry.id, entry.type)));
  query.value = "";
  searchInput.value?.blur();
}

async function goToEvent(event: UpcomingEvent): Promise<void> {
  recordPick({ kind: "event", id: event.room_code });
  await navigateTo(localePath(entityPath(event.room_code, "room")));
  query.value = "";
  searchInput.value?.blur();
}

async function goToCategory(category: FilterId): Promise<void> {
  recordPick({ kind: "category", id: category });
  await navigateTo({ path: localePath("/map"), query: { [FILTER_QUERY_PARAM]: category } });
  query.value = "";
  searchInput.value?.blur();
}

// #3324's retained focus otherwise keeps the dropdown open after navigation.
function onResultFollowed(pick: SearchPick | undefined): void {
  recordPick(pick);
  query.value = "";
  searchInput.value?.blur();
}

function closeSearchBar(): void {
  // Blur whichever descendant holds focus so useFocusWithin flips shut.
  const active = document.activeElement;
  if (active instanceof HTMLElement && searchWrapper.value?.contains(active)) {
    active.blur();
  }
}

onKeyStroke("Escape", () => {
  if (searchBarFocused.value) closeSearchBar();
});

function onKeyDown(e: KeyboardEvent): void {
  switch (e.key) {
    case "Escape":
      // The global handler below would blur the field and drop focus onto the page.
      e.stopPropagation();
      if (dropdownOpen.value) dismissed.value = true;
      else closeSearchBar();
      break;
    case "ArrowDown":
      e.preventDefault();
      dismissed.value = false;
      nav.arrowDown();
      break;
    case "ArrowUp":
      e.preventDefault();
      dismissed.value = false;
      nav.arrowUp();
      break;
    case "Enter": {
      e.preventDefault();
      const entry = highlightedEntry.value;
      if (!entry) {
        searchGo(false);
      } else if (entry.kind === "category_shortcut") {
        goToCategory(entry.category);
      } else if (entry.kind === "result") {
        searchGoTo(entry.entry);
      } else if (entry.kind === "event") {
        goToEvent(entry.event);
      } else {
        nav.revealMoreEvents(entry.lectureId);
      }
      break;
    }
    default:
      break;
  }
}

const runtimeConfig = useRuntimeConfig();
const url = computed(() => {
  const params = new URLSearchParams();
  params.append("q", query.value);
  params.append("lang", locale.value);
  params.append("pre_highlight", SEARCH_HIGHLIGHT_PRE);
  params.append("post_highlight", SEARCH_HIGHLIGHT_POST);
  filters.appendToParams(params);

  return `${runtimeConfig.public.apiURL}/api/search?${params.toString()}`;
});
const { data, error } = useFetch<SearchResponse>(url, {
  lazy: true,
  dedupe: "cancel",
  credentials: "omit",
  retry: clientOnlyRetries(120),
  retryDelay: 1000,
  onResponse({ request, response }) {
    const answeredQuery = new URL(String(request), window.location.origin).searchParams.get("q");
    const answeredSections: SearchResponse["sections"] | undefined = response._data?.sections;
    if (!dropdownOpen.value || !answeredQuery || !answeredSections) return;
    const results = answeredSections.reduce((sum, s) => sum + s.estimatedTotalHits, 0);
    searchOutcome?.answered(answeredQuery, results, filters.hasActiveFilters.value);
  },
});
</script>

<template>
  <!-- Below md the panel spans the whole header (`contents` leaves positioning to it); from md the
       wrapper is the positioning box, so the panel tracks the input group's width at any layout. -->
  <div ref="searchWrapper" class="contents md:relative md:block">
    <form action="/search" autocomplete="off" method="GET" role="search" class="flex flex-row" data-faro-user-action-name="search-bar" @submit.prevent="searchGo(false)">
      <div
        class="bg-zinc-200 dark:bg-zinc-700 border-zinc-500 flex flex-grow flex-row rounded-s-sm border focus-within:outline focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-blue-600 dark:focus-within:outline-blue-300"
      >
        <textarea
          id="search"
          ref="searchInput"
          v-model="query"
          cols="1"
          rows="1"
          :title="t('input.aria-searchlabel')"
          aria-autocomplete="both"
          aria-haspopup="false"
          autocapitalize="off"
          autocomplete="off"
          spellcheck="false"
          maxlength="2048"
          name="q"
          type="text"
          class="text-zinc-800 dark:text-zinc-100 flex-grow resize-none bg-transparent py-2.5 pe-5 ps-3 font-semibold placeholder:text-zinc-800 dark:placeholder:text-zinc-100 focus-within:placeholder:text-zinc-600 dark:focus-within:placeholder:text-zinc-300 placeholder:font-normal focus:outline-0"
          :placeholder="t('input.placeholder')"
          :aria-label="t('input.aria-searchlabel')"
          @keydown="onKeyDown"
        />
      </div>
      <button
        type="submit"
        class="bg-blue-500 dark:bg-blue-400 rounded-e-sm px-3 py-1 text-xs font-semibold shadow-sm hover:bg-blue-600 dark:hover:bg-blue-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 dark:focus-visible:outline-blue-300"
        :aria-label="t('input.aria-actionlabel')"
        :title="t('input.action')"
      >
        <MdiIcon :path="mdiMagnify" :size="28" class="text-zinc-100 dark:text-zinc-800 my-auto" />
      </button>
    </form>
    <p class="sr-only" role="status">{{ resultSummary }}</p>
    <!-- Autocomplete -->
    <ClientOnly>
      <div
        v-if="dropdownOpen"
        data-faro-user-action-name="search-dropdown"
        class="shadow-xl bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 absolute inset-x-0 top-3 mt-16 flex max-h-[calc(100vh-80px)] flex-col gap-4 overflow-auto border p-3.5 shadow-zinc-700/30 dark:shadow-zinc-200/30 md:top-full md:mt-2 md:rounded-sm"
      >
        <div class="flex flex-wrap items-center gap-2">
          <SearchFilterChips :filters="filters" />
          <div class="ms-auto">
            <SearchSortControl :filters="filters" />
          </div>
        </div>
        <!-- Keep the bar focused on tap so iOS Safari doesn't swallow the click (#3324). -->
        <ul v-if="shortcutCategories.length" class="flex flex-col gap-2" @mousedown.prevent>
          <SearchCategoryShortcut
            v-for="category in shortcutCategories"
            :key="category"
            :category="category"
            :highlighted="shortcutHighlighted(category)"
            @click="onResultFollowed({ kind: 'category', id: category })"
            @mouseover="highlighted = undefined"
          />
        </ul>
        <Toast v-if="error" id="search-error" level="error">
          <p class="text-md font-bold">{{ t("error.header") }}</p>
          <p class="text-sm">
            {{ t("error.reason") }}:<br />
            <code
              class="text-red-900 dark:text-red-50 bg-red-200 mb-1 mt-2 inline-flex max-w-full items-center space-x-2 overflow-auto rounded-md px-4 py-3 text-left font-mono text-xs dark:bg-red-900/20"
            >
              {{ error }}
            </code>
          </p>
          <p class="text-sm">{{ t("error.call_to_action") }}</p>
        </Toast>
        <template v-if="data">
          <div
            v-if="hasNoResults"
            class="flex flex-col items-center gap-1 px-2 py-6 text-center"
          >
            <MdiIcon :path="mdiMagnifyClose" :size="32" class="text-zinc-400 dark:text-zinc-500" />
            <p class="text-zinc-800 dark:text-zinc-100 text-sm font-semibold">{{ t("no_results.title") }}</p>
            <p class="text-zinc-500 dark:text-zinc-400 text-xs">
              {{ filters.hasActiveFilters.value ? t("no_results.hint_filtered") : t("no_results.hint") }}
            </p>
            <Btn
              v-if="filters.hasActiveFilters.value"
              variant="linkButton"
              size="sm"
              @click="filters.clearAll()"
            >
              {{ t("no_results.clear_filters") }}
            </Btn>
          </div>
          <section
            v-for="s in data.sections"
            v-else
            v-cloak
            :key="s.facet"
            class="flex flex-col gap-2"
            @mousedown.prevent
          >
            <template v-if="s.estimatedTotalHits > 0">
              <div class="flex items-baseline justify-between gap-3">
                <h2 class="text-md text-zinc-800 dark:text-zinc-100 font-semibold">{{ t(`sections.${s.facet}`) }}</h2>
                <span class="text-zinc-500 dark:text-zinc-400 text-sm">
                  {{
                    s.estimatedTotalHits > 20 ? t("approx_results", s.estimatedTotalHits) : t("results", s.estimatedTotalHits)
                  }}
                  <template v-if="s.n_visible === 0 && SECTION_TYPE_FILTER[s.facet]">
                    ·
                    <NuxtLinkLocale
                      :to="{ path: '/search', query: sectionSearchQuery(s.facet) }"
                      :aria-label="t('show_section_label', { section: t(`sections.${s.facet}`) })"
                      class="focusable text-blue-600 dark:text-blue-300 rounded-sm underline underline-offset-2 visited:text-blue-600 dark:visited:text-blue-300"
                      @click="onSectionSearchFollowed()"
                      >{{ t("show_section") }}</NuxtLinkLocale
                    >
                  </template>
                </span>
              </div>
              <ul class="flex flex-col gap-2">
                <template v-for="(e, i) in tagSectionEntries(s)" :key="e.id">
                  <SearchResultRow
                    v-if="expandedFacets.has(s.facet) || i < s.n_visible"
                    :highlighted="resultHighlighted(e)"
                    :item="e"
                    @click="onResultFollowed(resultPick(e))"
                    @mouseover="highlighted = undefined"
                  />
                </template>
              </ul>
              <Btn
                v-if="!expandedFacets.has(s.facet) && s.n_visible < s.entries.length"
                variant="linkButton"
                size="sm"
                class="self-start"
                @click="nav.expandFacet(s.facet)"
              >
                {{ t("show_hidden", s.entries.length - s.n_visible) }}
              </Btn>
            </template>
          </section>
        </template>
      </div>
    </ClientOnly>
  </div>
</template>

<i18n lang="yaml">
de:
  input:
    placeholder: Suche
    aria-actionlabel: Suche nach dem im Suchfeld eingetragenen Raum
    aria-searchlabel: Suchfeld
    action: Los
  show_hidden: +{count} ausgeblendet
  show_section: anzeigen
  show_section_label: "{section} in der Suche anzeigen"
  sections:
    sites: Standorte
    buildings: Gebäude
    rooms: Räume
    pois: POIs
    addresses: Adressen
    lectures: Vorlesungen
  results: 1 Ergebnis | {count} Ergebnisse
  approx_results: ca. {count} Ergebnisse
  no_results:
    title: Keine Ergebnisse gefunden
    hint: Versuche es mit anderen Suchbegriffen.
    hint_filtered: Keine Treffer mit den aktiven Filtern.
    clear_filters: Filter entfernen
  error:
    header: Bei der Suche ist ein Fehler aufgetreten
    reason: Der Grund für diesen Fehler ist
    call_to_action: Wenn dieses Problem weiterhin besteht, kontaktiere uns bitte über das Feedback-Formular.
en:
  input:
    placeholder: Search
    aria-actionlabel: Search for the room-query entered in the search field
    aria-searchlabel: Search-field
    action: Go
  show_hidden: +{count} hidden
  show_section: show
  show_section_label: Show {section} in the search
  sections:
    sites: Sites
    buildings: Buildings
    rooms: Rooms
    pois: POIs
    addresses: Addresses
    lectures: Lectures
  results: 1 result | {count} results
  approx_results: approx. {count} results
  no_results:
    title: No results found
    hint: Try different keywords.
    hint_filtered: No matches with the active filters.
    clear_filters: Clear filters
  error:
    header: Something went wrong while searching
    reason: Reason for this error is
    call_to_action: If this issue persists, please contact us via the feedback form.
</i18n>
