import { normalizePath } from "obsidian";
import { t } from "./i18n";

export interface Metric { key: string; label: string; min: number; max: number; unit: string }

/** Settings that widgets and note creation share. */
export type Schema = "default" | "super";
export type Space = "work" | "knowledge" | "personal";
export const defaults = {
  work: "work, career, client, office, kerja, karier, klien",
  personal: "personal, family, health, training, habits, fitness, pribadi, keluarga, kesehatan, latihan, kebiasaan",
  knowledge: "",
};
export const config = { ...defaults, root: "", metrics: "", schema: "default" as Schema };

/** Super Obsidian keeps notes flat in Sparks and files them with Category and Subjects. */
export const SUPER = { sparks: "01 Sparks", categories: "02 Categories", subjects: "03 Subjects", templates: "04 x/Templates", dashboards: "04 x/Dashboards" };
export const isSuper = () => config.schema === "super";

export const inRoot = (path: string) => normalizePath(config.root ? `${config.root}/${path}` : path);
export const templatesFolder = () => (isSuper() ? SUPER.templates : inRoot("Templates"));

export const defaultMetrics = () => [
  `log-day-rating | ${t("Day", "Hari")} | -2 | 2`,
  `log-sleep-hours | ${t("Sleep", "Tidur")} | 0 | 12 | ${t("h", "j")}`,
  `log-sleep-rating | ${t("Sleep score", "Kualitas tidur")} | -2 | 2`,
  `log-energy-rating | ${t("Energy", "Energi")} | -2 | 2`,
  `log-healthy-eating | ${t("Eating", "Makan")} | -2 | 2`,
].join("\n");

export function metrics(): Metric[] {
  return (config.metrics.trim() || defaultMetrics()).split("\n").map((line) => {
    const [key, label, min, max, unit] = line.split("|").map((x) => x.trim());
    const lo = Number(min), hi = Number(max);
    return { key, label: label || key, min: min && Number.isFinite(lo) ? lo : -2, max: max && Number.isFinite(hi) ? hi : 2, unit: unit || "" };
  }).filter((m) => m.key && m.max > m.min);
}

/** Ratings run through zero, so they get a sign. */
export const showMetric = (m: Metric, v: number) => {
  const n = Math.round(v * 10) / 10;
  return (m.min < 0 && n > 0 ? "+" : "") + n + m.unit;
};
