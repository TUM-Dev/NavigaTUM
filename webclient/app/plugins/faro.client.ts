import {
  ErrorsInstrumentation,
  FrustrationInstrumentation,
  faro,
  initializeFaro,
} from "@grafana/faro-web-sdk";
import type { RouteLocationNormalizedGeneric } from "vue-router";
import { type Metric, onCLS, onFCP, onINP, onLCP, onTTFB } from "web-vitals";
import {
  createSearchOutcomeTracker,
  IGNORED_ERRORS,
  SEARCH_OUTCOME_EVENT,
  scrubTransportItem,
  searchOutcomeAttributes,
  WEB_VITALS_MEASUREMENT,
} from "~/utils/qualityReports";

function pageKind(route: RouteLocationNormalizedGeneric): string {
  return String(route.name ?? "unknown").split("___")[0] ?? "unknown";
}

export default defineNuxtPlugin((nuxtApp) => {
  const { faroURL, appVersion } = useRuntimeConfig().public;
  // Cross-origin, the reports would be blocked by CORS and ad blockers anyway, so dev, CI, and forks send nothing.
  if (new URL(faroURL, window.location.href).origin !== window.location.origin) {
    return { provide: { searchOutcome: createSearchOutcomeTracker(() => {}) } };
  }

  initializeFaro({
    url: faroURL,
    app: { name: "navigatum-webclient", version: appVersion },
    instrumentations: [new ErrorsInstrumentation(), new FrustrationInstrumentation()],
    sessionTracking: { enabled: false },
    ignoreErrors: [...IGNORED_ERRORS],
    beforeSend: scrubTransportItem,
    preventGlobalExposure: true,
  });
  faro.api.setSession({ id: crypto.randomUUID() });

  const router = useRouter();
  const setPage = (route: RouteLocationNormalizedGeneric) =>
    faro.api.setPage({ id: pageKind(route), attributes: { language: nuxtApp.$i18n.locale.value } });
  setPage(router.currentRoute.value);
  router.afterEach(setPage);

  // Nuxt handles errors thrown in components itself, so they never reach `window.onerror`.
  nuxtApp.hook("vue:error", (error) => {
    faro.api.pushError(error instanceof Error ? error : new Error(String(error)));
  });

  const landingPage = pageKind(router.currentRoute.value);
  const pushVital = (metric: Metric) =>
    faro.api.pushMeasurement(
      { type: WEB_VITALS_MEASUREMENT, values: { [metric.name.toLowerCase()]: metric.value } },
      { context: { page: landingPage } }
    );
  for (const onVital of [onCLS, onFCP, onINP, onLCP, onTTFB]) onVital(pushVital);

  return {
    provide: {
      searchOutcome: createSearchOutcomeTracker((outcome) =>
        faro.api.pushEvent(SEARCH_OUTCOME_EVENT, searchOutcomeAttributes(outcome))
      ),
    },
  };
});
