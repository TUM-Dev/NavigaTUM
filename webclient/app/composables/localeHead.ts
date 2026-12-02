// Layouts stay mounted when the preferences switch the locale on the client, so the head has to
// follow `useLocaleHead` reactively; a one-off snapshot would leave `<html lang>` on the old language
// and screen readers would keep pronouncing the page in it.
export function useLocaleHtmlHead(): void {
  const i18nHead = useLocaleHead({ dir: true, seo: true });
  useHead(() => ({
    htmlAttrs: {
      lang: i18nHead.value.htmlAttrs?.lang || "en",
    },
    link: [...(i18nHead.value.link || [])],
    meta: [...(i18nHead.value.meta || [])],
  }));
}
