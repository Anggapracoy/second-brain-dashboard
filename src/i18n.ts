import { getLanguage } from "obsidian";

export type Lang = "auto" | "en" | "id";
let lang: Lang = "en";

export function setLang(l: Lang) {
  lang = l;
}

/** Pick the English or Indonesian text for the current language. */
export function t(en: string, id: string): string {
  const l = lang === "auto" ? getLanguage() : lang;
  return l === "id" ? id : en;
}

/** "6 days ago" in the plugin's language, which can differ from Obsidian's. */
export function relative(n: number, unit: "minute" | "hour" | "day" | "month" | "year"): string {
  if (unit === "day" && Math.abs(n) >= 45) return relative(Math.round(n / 30.44), "month");
  if (unit === "month" && Math.abs(n) >= 18) return relative(Math.round(n / 12), "year");
  return new Intl.RelativeTimeFormat(t("en", "id"), { numeric: "auto" }).format(n, unit);
}

export function since(ms: number): string {
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 1) return t("just now", "baru saja");
  return min < 60 ? relative(-min, "minute") : min < 1440 ? relative(-Math.round(min / 60), "hour") : relative(-Math.round(min / 1440), "day");
}

/** "1 project", "2 projects" in English; Indonesian needs no plural. */
export function count(n: number, one: string, many: string, id: string): string {
  return t(`${n} ${n === 1 ? one : many}`, `${n} ${id}`);
}
