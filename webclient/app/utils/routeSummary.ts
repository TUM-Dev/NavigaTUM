interface Translate {
  (key: string, plural: number): string;
  (key: string, list: unknown[]): string;
}

export function routeDuration(t: Translate, seconds: number): string {
  const whole = Math.round(seconds);
  return whole >= 60 ? t("minutes", Math.ceil(whole / 60)) : t("seconds", whole);
}

export function routeDistance(t: Translate, meters: number): string {
  const whole = Math.round(meters);
  return whole >= 1000 ? t("kilometers", [(whole / 1000).toFixed(1)]) : t("meters", whole);
}

export function routeMeters(t: Translate, meters: number): string {
  return t("meters", Math.round(meters));
}
