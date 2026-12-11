// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: "2026-01-01",
  runtimeConfig: {
    public: {
      calendarURL: "https://nav.tum.de",
      apiURL: "https://nav.tum.de",
      cdnURL: "https://nav.tum.de",
      feedbackURL: "https://nav.tum.de",
      faroURL: "https://nav.tum.de/api/faro/collect",
      appVersion: "dev",
    },
  },
  modules: [
    "@nuxtjs/i18n",
    "@nuxtjs/tailwindcss",
    "@nuxtjs/color-mode",
    "@vueuse/nuxt",
    "@nuxt/content",
    "@nuxt/image",
    // @nuxtjs/mdc (pulled in by @nuxt/content) seeds optimizeDeps.include with
    // nested `@nuxtjs/mdc > <pkg>` hints that Vite 8 cannot resolve, emitting a
    // noisy "Unresolvable optimizeDeps.include entries" warning on every cold
    // start. Those are pre-bundling perf hints only - module resolution at
    // import time is unaffected, so dropping the unresolvable ones is a no-op
    // beyond silencing the warning. Listed last so this runs after mdc pushes
    // them.
    (_options, nuxt) => {
      nuxt.hook("vite:extendConfig", (config) => {
        if (config.optimizeDeps?.include) {
          config.optimizeDeps.include = config.optimizeDeps.include.filter(
            (entry) => !entry.startsWith("@nuxtjs/mdc > ")
          );
        }
      });
    },
  ],
  css: ["~/assets/css/main.css"],
  app: {
    head: {
      charset: "utf-8",
      viewport: "width=device-width, initial-scale=1",
      link: [
        {
          rel: "search",
          title: "searchTitle",
          type: "application/opensearchdescription+xml",
          href: "/.well-known/opensearchdescription.xml",
        },
        {
          rel: "apple-touch-icon",
          sizes: "180x180",
          href: "/favicons/apple-touch-icon.png",
        },
        {
          rel: "icon",
          type: "image/png",
          sizes: "32x32",
          href: "/favicons/favicon-32x32.png",
        },
        {
          rel: "icon",
          type: "image/png",
          sizes: "16x16",
          href: "/favicons/favicon-16x16.png",
        },
        { rel: "manifest", href: "/site.webmanifest" },
        {
          rel: "mask-icon",
          href: "/favicons/safari-pinned-tab.svg",
          color: "#0065bd",
        },
        {
          rel: "me",
          href: "https://chaos.social/@CommanderStorm",
        },
      ],
      meta: [
        // Browser fetch() cannot set User-Agent (forbidden header per Fetch spec).
        // Pinning the default referrer policy guarantees cross-origin requests
        // (e.g. Transitous /stoptimes) carry `Referer: https://nav.tum.de/`, which
        // the upstream policy accepts as a User-Agent replacement provided contact
        // info is on the site - see content/{en,de}/about/imprint.md.
        { name: "referrer", content: "strict-origin-when-cross-origin" },
        { name: "fediverse:creator", content: "@CommanderStorm@chaos.social" },
        { name: "msapplication-TileColor", content: "#0065bd" },
        { name: "theme-color", content: "#ffffff" },
        {
          name: "author",
          content: "OpenSource @ TUM e.V. partnering with TUM IT Management",
        },
        {
          name: "copyright",
          content: "GNU General Public License v3.0. Images may be licensed differently.",
        },
        { name: "robots", content: "index, follow" },
        { name: "rating", content: "safe for kids" },
        { name: "og:url", content: "https://nav.tum.de" },
        { name: "og:image:alt", content: "Navigatum Logo" },
        { name: "og:image:width", content: "1200" },
        { name: "og:image:height", content: "630" },
        { name: "og:image:mime", content: "image/png" },
        { name: "og:site_name", content: "NavigaTUM" },
      ],
      script: [
        {
          innerHTML: `{
"@context": "https://schema.org",
"@type": "WebSite",
"url": "https://nav.tum.de/",
"potentialAction": [
  {
    "@type": "SearchAction",
    "target": {
      "@type": "EntryPoint",
      "urlTemplate": "https://nav.tum.de/search?q={search_term_string}"
    },
    "query-input": "required name=search_term_string"
  }
]
}`,
          type: "application/ld+json",
        },
        {
          innerHTML: `{
"@context": "https://schema.org",
"@type": "Organization",
"url": "https://nav.tum.de/",
"logo": "https://nav.tum.de/logos/org_logo.svg"
}`,
          type: "application/ld+json",
        },
      ],
    },
  },
  i18n: {
    baseUrl: "https://nav.tum.de",
    strategy: "prefix_except_default",
    locales: [
      {
        code: "en",
        language: "en-US",
        iso: "en-US",
      },
      {
        code: "de",
        language: "de-DE",
        iso: "de-DE",
      },
    ],
    defaultLocale: "de",
    detectBrowserLanguage: {
      useCookie: true,
      cookieKey: "lang",
      cookieCrossOrigin: false,
      redirectOn: "root", // only redirect if somebody visits / to have better SEO
    },
  },
  devtools: { enabled: true },
  colorMode: {
    storageKey: "theme",
    preference: "system",
    fallback: "light",
  },
  content: {
    database: {
      type: "sqlite",
      filename: "/tmp/content.sqlite",
    },
  },
  nitro: {
    compressPublicAssets: {
      gzip: true,
      brotli: true,
    },
  },
  routeRules: {
    "/": { prerender: true },
    "/about/**": { prerender: true },
    "/en/about/**": { prerender: true },
    "/view/**": { swr: 3600 },
    "/campus/**": { swr: 3600 },
    "/site/**": { swr: 3600 },
    "/building/**": { swr: 3600 },
    "/room/**": { swr: 3600 },
    "/poi/**": { swr: 3600 },
    "/en/view/**": { swr: 3600 },
    "/en/campus/**": { swr: 3600 },
    "/en/site/**": { swr: 3600 },
    "/en/building/**": { swr: 3600 },
    "/en/room/**": { swr: 3600 },
    "/en/poi/**": { swr: 3600 },
    "/navigate": { swr: 3600 },
    "/en/navigate": { swr: 3600 },
    "/embed/**": {
      swr: 3600,
      headers: {
        "X-Frame-Options": "",
        "Content-Security-Policy": "frame-ancestors *",
      },
    },
    "/en/embed/**": {
      swr: 3600,
      headers: {
        "X-Frame-Options": "",
        "Content-Security-Policy": "frame-ancestors *",
      },
    },
  },
  typescript: {
    typeCheck: false, // we already typecheck in CI => no need to
    strict: true,
  },
  sourcemap: {
    server: false,
    client: true,
  },
  image: {
    domains: ["nav.tum.de"],
  },
  build: {
    transpile: [
      "sharp", // sharp somehow has problems when not transpiled causing "module not transpiled" errors
    ],
  },
});
