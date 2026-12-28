export const EXT = "brain";
export const COLS = 12;
export const MAX_ROWS = 24;

export interface WidgetConfig {
  id: string;
  type: string;
  title?: string;
  icon?: string;
  color?: string;
  /** Hide the card background and border. */
  plain?: boolean;
  /** Grow with the content instead of using a fixed height. */
  auto?: boolean;
  /** Width in columns, 2-12. */
  w: number;
  /** Height in rows. */
  h: number;
  /** Options that belong to the widget type. */
  opts: Record<string, any>;
}

export interface Dashboard {
  version: 1;
  widgets: WidgetConfig[];
}

export const newId = () => Math.random().toString(36).slice(2, 10);

const clamp = (n: unknown, min: number, max: number, fallback: number) => {
  const v = Math.round(Number(n));
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
};
export const clampW = (n: unknown) => clamp(n, 2, COLS, 4);
export const clampH = (n: unknown) => clamp(n, 1, MAX_ROWS, 4);

/** Parse a dashboard file. Throws when the content is not a dashboard. */
export function parseDashboard(text: string): Dashboard {
  if (!text.trim()) return { version: 1, widgets: [] };
  const raw = JSON.parse(text);
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.widgets)) {
    throw new Error('Missing "widgets" list');
  }
  if (raw.version !== undefined && raw.version !== 1) {
    throw new Error(`Unsupported dashboard version: ${raw.version}`);
  }
  const seen = new Set<string>();
  const widgets = raw.widgets.map((w: any): WidgetConfig => {
    if (!w || typeof w !== "object") throw new Error("Invalid widget entry");
    let id = typeof w.id === "string" && w.id ? w.id : newId();
    if (seen.has(id)) id = newId();
    seen.add(id);
    return {
      ...w,
      id,
      type: String(w.type ?? ""),
      w: clampW(w.w),
      h: clampH(w.h),
      opts: w.opts && typeof w.opts === "object" ? w.opts : {},
    };
  });
  return { ...raw, version: 1, widgets };
}

export const serializeDashboard = (d: Dashboard) => JSON.stringify(d, null, 2) + "\n";

const TASK = /^\s*(?:[-*+]|\d+[.)])\s+\[(.)\]/;

/** Toggle the nth checkbox in a Markdown text, ignoring fenced code. */
export function toggleNthTask(text: string, n: number): string {
  const lines = text.split("\n");
  let fence: string | null = null;
  let i = 0;
  for (let k = 0; k < lines.length; k++) {
    // Callouts and quotes can hold tasks too.
    const body = lines[k].replace(/^(\s*>)+ ?/, "");
    const f = body.match(/^\s*(```+|~~~+)/);
    if (f) {
      if (!fence) fence = f[1];
      else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      continue;
    }
    if (fence || !TASK.test(body)) continue;
    if (i++ === n) {
      lines[k] = toggleTaskLine(lines[k]);
      break;
    }
  }
  return lines.join("\n");
}

export const toggleTaskLine = (line: string) =>
  line.replace(/\[(.)\]/, (_, c: string) => (c === " " ? "[x]" : "[ ]"));

/** Read a due date from Tasks emoji or Dataview syntax. */
export function dueDate(line: string): string | null {
  const m = line.match(/(?:📅|📆|🗓)️?\s*(\d{4}-\d{2}-\d{2})|[[(]due::\s*(\d{4}-\d{2}-\d{2})[^\])]*[\])]/u);
  return m ? m[1] ?? m[2] : null;
}

/** The task text without its bullet, checkbox and due date. */
export const taskText = (line: string) =>
  line
    .replace(/^[\s>]*(?:[-*+]|\d+[.)])\s+\[.\]\s*/, "")
    .replace(/(?:📅|📆|🗓)️?\s*\d{4}-\d{2}-\d{2}/gu, "")
    .replace(/[[(]due::[^\])]*[\])]/g, "")
    .replace(/\s\^[\w-]+$/, "")
    .trim();
