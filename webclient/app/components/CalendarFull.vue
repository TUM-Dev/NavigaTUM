<script setup lang="ts">
import type { CalendarOptions, EventInput, EventSourceFuncInfo } from "@fullcalendar/vue3";
import FullCalendar from "@fullcalendar/vue3";
import dayGridPlugin from "@fullcalendar/vue3/daygrid";
import listPlugin from "@fullcalendar/vue3/list";
import deLocale from "@fullcalendar/vue3/locales/de";
import enLocale from "@fullcalendar/vue3/locales/en-gb";
import classicThemePlugin from "@fullcalendar/vue3/themes/classic";
import timeGridPlugin from "@fullcalendar/vue3/timegrid";
import "@fullcalendar/vue3/skeleton.css";
import "@fullcalendar/vue3/themes/classic/theme.css";
import "@fullcalendar/vue3/themes/classic/palette.css";
import type { components, operations } from "~/api_types";

type CalendarResponse =
  operations["calendar_handler"]["responses"][200]["content"]["application/json"];
type CalendarBody = operations["calendar_handler"]["requestBody"]["content"]["application/json"];
type CalendarLocationResponse = components["schemas"]["CalendarLocationResponse"];

const earliest_last_sync = defineModel<Date | null>("earliest_last_sync");

const locations = defineModel<Map<string, CalendarLocationResponse>>("locations");

const props = defineProps<{ showing: readonly string[] }>();
const tumonlineEventUrl =
  "https://campus.tum.de/tumonline/ee/ui/ca2/app/desktop/#/pl/ui/$ctx/!wbTermin.wbEdit?pTerminNr=";
const runtimeConfig = useRuntimeConfig();
const { locale } = useI18n({ useScope: "local" });
const colorMode = useColorMode();
// Below `md` the week grid cuts titles to a few letters, and FullCalendar's ResizeObserver loops on every open.
const initialView = useMediaQuery("(width < 48rem)").value ? "listWeek" : "timeGridWeek";

// FullCalendar 7 colours events through `color` and `contrastColor` only. It ignores the v6
// `backgroundColor`/`borderColor`/`textColor` props, which left every event in its default blue.
interface Color {
  color: string;
  contrastColor: string;
}

function colorForType(
  entry_type: "lecture" | "exercise" | "exam" | "barred" | "other"
): Color | Record<string, never> {
  switch (entry_type) {
    case "lecture":
      return {
        color: "#93bae6",
        contrastColor: "#13243e",
      };
    case "exam":
      return {
        color: "#e6bbe2",
        contrastColor: "#3f1837",
      };
    case "exercise":
      return {
        color: "#fdba74",
        contrastColor: "#431407",
      };
    case "other":
      return {
        color: "#d4d4d8",
        contrastColor: "#09090b",
      };
    case "barred":
      return {
        color: "#fca5a5",
        contrastColor: "#450a0a",
      };
    default:
      return {};
  }
}

async function fetchEvents(arg: EventSourceFuncInfo): Promise<EventInput[]> {
  const body: CalendarBody = {
    start_after: arg.startStr,
    end_before: arg.endStr,
    ids: props.showing,
  };
  const url = `${runtimeConfig.public.calendarURL}/api/calendar`;
  const data = await $fetch<CalendarResponse>(url, {
    method: "POST",
    body: body,
    credentials: "omit",
    retry: 120,
    retryDelay: 1000,
    headers: { "Content-Type": "application/json" },
  });
  extractInfos(data);

  const items: EventInput[] = [];
  const show_room_names = Object.keys(data).length > 1;
  for (const [k, v] of Object.entries(data)) {
    items.push(
      ...v.events.map((e) => {
        const title = locale.value === "de" ? e.title_de : e.title_en;
        const color = colorForType(e.entry_type);
        return {
          id: e.id.toString(),
          title: show_room_names ? `${k} ${title}` : title,
          start: new Date(e.start_at),
          end: new Date(e.end_at),
          ...color,
        };
      })
    );
  }
  return items;
}

function extractInfos(data: CalendarResponse): void {
  let last_sync: Date | null = null;
  for (const d of Object.values(data)) {
    if (d.location.last_calendar_scrape_at) {
      const sync = new Date(d.location.last_calendar_scrape_at);
      if (last_sync === null || sync < last_sync) {
        last_sync = sync;
      }
    }
  }
  earliest_last_sync.value = last_sync;
  const tempLocationMap = new Map<string, CalendarLocationResponse>();
  for (const [key, v] of Object.entries(data)) {
    tempLocationMap.set(key, v.location);
  }
  locations.value = tempLocationMap;
}

const calendarOptions = computed<CalendarOptions>(() => ({
  plugins: [classicThemePlugin, timeGridPlugin, dayGridPlugin, listPlugin],
  initialView,
  weekends: true,
  events: fetchEvents,
  eventClass: "calendar-event",
  headerToolbar: {
    left: "prev,next",
    center: "title",
    right: "dayGridMonth,timeGridWeek,timeGridDay,listWeek",
  },
  locale: locale.value === "de" ? deLocale : enLocale,
  // The locale's hints ("Monatsansicht") would replace the visible text ("Monat") as the
  // button's name, which voice-control users cannot say (WCAG 2.5.3).
  viewHint: (viewButtonText: string) => viewButtonText,
  colorScheme: colorMode.value === "dark" ? "dark" : "light",
  height: 700,
  // like '14:30'
  views: {
    dayGridMonth: { displayEventEnd: false },
    timeGridDay: { displayEventEnd: false },
    timeGridWeek: { displayEventEnd: false },
    list: { displayEventEnd: true },
  },
  eventTimeFormat: {
    hour: "2-digit",
    minute: "2-digit",
    meridiem: false,
  },
}));
</script>

<template>
  <div class="flex max-h-[700px] min-h-[700px] grow flex-col">
    <FullCalendar :options="calendarOptions">
      <template #eventContent="arg">
        <NuxtLink
          :to="tumonlineEventUrl + arg.event.id"
          external
          class="flex gap-1 overflow-x-auto overflow-y-auto"
          :class="['listWeek', 'timeGridWeek', 'timeGridDay'].includes(arg.view.type) ? 'flex-col' : 'flex-row'"
        >
          <template v-if="arg.view.type == 'timeGridWeek' || arg.view.type == 'timeGridDay'">
            <span class="font-medium">{{ arg.event.title }}</span>
            <span class="font-normal opacity-80">{{ arg.timeText }}{{ calendarEventEndLabel(arg.event.end) }}</span>
          </template>
          <template v-else-if="arg.view.type == 'listWeek'">
            <span class="font-medium">{{ arg.event.title }}</span>
            <span class="font-normal opacity-80">{{ arg.timeText }}</span>
          </template>
          <template v-else>
            <span class="font-normal opacity-80">{{ arg.timeText }}</span>
            <span class="font-medium">{{ arg.event.title }}</span>
          </template>
        </NuxtLink>
      </template>
    </FullCalendar>
  </div>
</template>
