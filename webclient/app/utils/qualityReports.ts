import type {
  EventEvent,
  ExceptionEvent,
  MeasurementEvent,
  Meta,
  TransportItem,
  TransportItemPayload,
} from "@grafana/faro-web-sdk";

const URL_QUERY_OR_FRAGMENT = /((?:https?:\/\/|\/)[^\s"'`<>?#]*)[?#][^\s"'`<>]*/g;
const TILE_PATH = /\/\d+\/\d+\/\d+(?=[/.\s"'`<>]|$)/g;
const COORDINATE_PAIR = /-?\d{1,3}\.\d+\s*,\s*-?\d{1,3}\.\d+/g;

export function scrubText(text: string): string {
  return text
    .replace(URL_QUERY_OR_FRAGMENT, "$1")
    .replace(TILE_PATH, "/{z}/{x}/{y}")
    .replace(COORDINATE_PAIR, "[coordinates]");
}

const EMAIL_ADDRESS =
  /[^\s@,;:()<>[\]"']+(?:@|\s*[([]at[)\]]\s*)[^\s@,;:()<>[\]"']+\.[^\s@,;:()<>[\]"']+/giu;
const TUM_ID = /(?<![\p{L}\p{N}])[a-z]{2}\d{2}[a-z]{3}(?![\p{L}\p{N}])/giu;
const PHONE_OR_LONG_NUMBER =
  /(?<![\p{L}\p{N}])(?:\+\d(?:[\s/()-]*\d){6,}|\(?0(?:[\s/()-]*\d){9,}|\d{7,}(?![\p{L}\p{N}]))/gu;
const WHITESPACE = /\s+/;
const MAX_QUERY_WORDS = 8;
const MAX_QUERY_LENGTH = 80;

function scrubSearchQuery(query: string): string {
  if (
    [...query].length > MAX_QUERY_LENGTH ||
    query.trim().split(WHITESPACE).length > MAX_QUERY_WORDS
  )
    return "[long text]";
  return scrubText(query)
    .replace(EMAIL_ADDRESS, "[email]")
    .replace(TUM_ID, "[TUM ID]")
    .replace(PHONE_OR_LONG_NUMBER, "[number]");
}

export const SEARCH_OUTCOME_EVENT = "search_outcome";
const SEARCH_OUTCOME_ATTRIBUTES = [
  "outcome",
  "query",
  "results",
  "pick_kind",
  "pick_id",
  "pick_facet",
  "pick_position",
] as const;
const FRUSTRATION_PREFIX = "faro.frustration.";
const FRUSTRATION_ATTRIBUTES = [
  "target",
  "userActionName",
  "clickCount",
  "clientX",
  "clientY",
] as const;
export const WEB_VITALS_MEASUREMENT = "web-vitals";

/**
 * Faro's `ignoreErrors`: neither reported nor counted towards an error click.
 *
 * FullCalendar 7 re-renders inside its ResizeObserver callback, so switching views or months (most
 * often on phones, from the list to the week view) resizes elements it has already measured. The
 * browser reports that as this error and delivers the remaining sizes on the next frame, so the
 * calendar still lays out correctly (https://github.com/fullcalendar/fullcalendar/issues/8082). The
 * message has no stack, so this also hides loops in our own observers, whose notifications the
 * browser likewise defers to the next frame.
 */
export const IGNORED_ERRORS: readonly RegExp[] = [
  /^ResizeObserver loop completed with undelivered notifications\./,
];

export const MAP_NAMES = [
  "details",
  "browse",
  "event-preview",
  "indoor",
  "location-picker",
  "location-picker-modal",
] as const;
export type MapName = (typeof MAP_NAMES)[number];

function isMapName(value: string | undefined): value is MapName {
  return MAP_NAMES.includes(value as MapName);
}

function pickFields<T extends object>(
  source: T | undefined,
  keys: readonly (keyof T)[]
): Partial<T> {
  const result: Partial<T> = {};
  for (const key of keys) {
    if (source?.[key] !== undefined) result[key] = source[key];
  }
  return result;
}

function pickStrings(
  source: Record<string, string> | undefined,
  keys: readonly string[]
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const key of keys) {
    const value = source?.[key];
    if (value !== undefined) result[key] = value;
  }
  return result;
}

function scrubMeta(meta: Meta): Meta {
  return {
    app: pickFields(meta.app, ["name", "version"]),
    browser: pickFields(meta.browser, ["name", "version", "os", "mobile"]),
    page: { id: meta.page?.id, attributes: pickStrings(meta.page?.attributes, ["language"]) },
    session: { id: meta.session?.id },
  };
}

function scrubException(payload: ExceptionEvent): ExceptionEvent {
  return {
    type: scrubText(payload.type),
    value: scrubText(payload.value),
    timestamp: payload.timestamp,
    stacktrace: payload.stacktrace && {
      frames: payload.stacktrace.frames.map((frame) => ({
        filename: scrubText(frame.filename),
        function: scrubText(frame.function),
        lineno: frame.lineno,
        colno: frame.colno,
      })),
    },
    ...(isMapName(payload.context?.map) && { context: { map: payload.context.map } }),
  };
}

function scrubEvent(payload: EventEvent): EventEvent | null {
  if (payload.name === SEARCH_OUTCOME_EVENT) {
    const attributes = pickStrings(payload.attributes, SEARCH_OUTCOME_ATTRIBUTES);
    if (attributes.query !== undefined) attributes.query = scrubSearchQuery(attributes.query);
    return { name: payload.name, timestamp: payload.timestamp, attributes };
  }
  if (!payload.name.startsWith(FRUSTRATION_PREFIX)) return null;
  const attributes = pickStrings(payload.attributes, FRUSTRATION_ATTRIBUTES);
  // Clicks on the WebGL map rarely change the DOM, so they would all look like dead clicks.
  if (payload.name === `${FRUSTRATION_PREFIX}dead_click` && attributes.target === "canvas")
    return null;
  return { name: payload.name, timestamp: payload.timestamp, attributes };
}

function scrubMeasurement(payload: MeasurementEvent): MeasurementEvent | null {
  if (payload.type !== WEB_VITALS_MEASUREMENT) return null;
  return {
    type: payload.type,
    values: payload.values,
    timestamp: payload.timestamp,
    context: pickStrings(payload.context, ["page"]),
  };
}

function scrubPayload(item: TransportItem): TransportItemPayload | null {
  switch (item.type as string) {
    case "exception":
      return scrubException(item.payload as ExceptionEvent);
    case "event":
      return scrubEvent(item.payload as EventEvent);
    case "measurement":
      return scrubMeasurement(item.payload as MeasurementEvent);
    default:
      return null;
  }
}

/** Faro's `beforeSend`: only what the privacy policy lists leaves the browser, and nothing if scrubbing fails. */
export function scrubTransportItem(item: TransportItem): TransportItem | null {
  try {
    const payload = scrubPayload(item);
    return payload ? { type: item.type, payload, meta: scrubMeta(item.meta) } : null;
  } catch {
    return null;
  }
}

export type SearchPick =
  | { kind: "result"; id: string; facet: string; position: number }
  | { kind: "event"; id: string }
  | { kind: "category"; id: string };

export type SearchOutcome =
  | { outcome: "picked"; query: string; results: number; pick: SearchPick }
  | { outcome: "submitted" | "abandoned"; query: string; results: number };

interface AnsweredSearch {
  query: string;
  results: number;
}

/**
 * One report per search: from the first answered query until a pick, a submit, or the dropdown closing.
 * Deleting characters keeps the longer query as the one that was abandoned, since that is what the user gave up on.
 */
export function createSearchOutcomeTracker(report: (outcome: SearchOutcome) => void) {
  let latest: AnsweredSearch | undefined;
  let abandonCandidate: AnsweredSearch | undefined;
  let filtered = false;

  function reset(): void {
    latest = undefined;
    abandonCandidate = undefined;
    filtered = false;
  }

  return {
    answered(query: string, results: number, withFilters: boolean): void {
      if (query.length === 0) return;
      latest = { query, results };
      filtered ||= withFilters;
      const isDeletion = abandonCandidate?.query.startsWith(query) ?? false;
      if (!isDeletion) abandonCandidate = latest;
    },
    picked(pick: SearchPick): void {
      if (latest && !filtered) report({ outcome: "picked", ...latest, pick });
      reset();
    },
    submitted(): void {
      if (latest && !filtered) report({ outcome: "submitted", ...latest });
      reset();
    },
    closed(): void {
      if (abandonCandidate && !filtered) report({ outcome: "abandoned", ...abandonCandidate });
      reset();
    },
  };
}

export function searchOutcomeAttributes(outcome: SearchOutcome): Record<string, string> {
  const attributes: Record<string, string> = {
    outcome: outcome.outcome,
    query: outcome.query,
    results: String(outcome.results),
  };
  if (outcome.outcome === "picked") {
    attributes.pick_kind = outcome.pick.kind;
    attributes.pick_id = outcome.pick.id;
    if (outcome.pick.kind === "result") {
      attributes.pick_facet = outcome.pick.facet;
      attributes.pick_position = String(outcome.pick.position);
    }
  }
  return attributes;
}
