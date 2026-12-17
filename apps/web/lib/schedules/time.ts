/**
 * ⏰ When does a scheduled task run next? Wall-clock time in the user's time zone (e.g. 08:00
 * Asia/Kolkata every day / on Mon+Thu), turned into a UTC instant. Pure; no date library.
 */

export interface Recurrence {
  hour: number;
  minute: number;
  /** 0 = Sunday … 6 = Saturday; empty = every day. */
  days: number[];
  timeZone: string;
}

/** Wall-clock parts of an instant in a time zone. */
function zoned(at: Date, timeZone: string): { y: number; m: number; d: number; h: number; min: number; weekday: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { y: +get("year"), m: +get("month"), d: +get("day"), h: +get("hour"), min: +get("minute"), weekday };
}

/** UTC instant for a wall-clock time in a zone (handles DST by correcting once with the real offset). */
export function zonedToUtc(y: number, m: number, d: number, h: number, min: number, timeZone: string): Date {
  const guess = Date.UTC(y, m - 1, d, h, min);
  const offsetAt = (t: number) => {
    const z = zoned(new Date(t), timeZone);
    return Date.UTC(z.y, z.m - 1, z.d, z.h, z.min) - t;
  };
  const first = guess - offsetAt(guess);
  return new Date(guess - offsetAt(first));
}

/** The first run strictly after `after`. */
export function nextRun(r: Recurrence, after: Date): Date {
  const today = zoned(after, r.timeZone);
  for (let add = 0; add <= 8; add++) {
    const day = new Date(Date.UTC(today.y, today.m - 1, today.d + add));
    const weekday = day.getUTCDay();
    if (r.days.length && !r.days.includes(weekday)) continue;
    const at = zonedToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), r.hour, r.minute, r.timeZone);
    if (at.getTime() > after.getTime()) return at;
  }
  throw new Error("no next run within 8 days"); // unreachable with valid days
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const DAY_WORDS: [RegExp, number][] = [
  [/\b(sun(day)?|ravivar|itwar|रविवार)\b/i, 0],
  [/\b(mon(day)?|somvar|सोमवार)\b/i, 1],
  [/\b(tue(s(day)?)?|mangalvar|मंगलवार)\b/i, 2],
  [/\b(wed(nesday)?|budhvar|बुधवार)\b/i, 3],
  [/\b(thu(rs(day)?)?|guruvar|veervar|गुरुवार)\b/i, 4],
  [/\b(fri(day)?|shukravar|शुक्रवार)\b/i, 5],
  [/\b(sat(urday)?|shanivar|शनिवार)\b/i, 6],
];

/**
 * Pre-fills the task form from a sentence: "Har subah 8 baje meri news summary bhejo",
 * "every Monday at 9:30 pm", "roz shaam 7 baje". Returns null when no time is found.
 */
export function parseScheduleText(text: string): { hour: number; minute: number; days: number[] } | null {
  const t = text.toLowerCase();
  const m =
    /(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/.exec(t) ??
    /(\d{1,2})(?:[:.](\d{2}))?\s*(?:baje|बजे|o'?clock)/.exec(t) ??
    /\bat\s+(\d{1,2})(?:[:.](\d{2}))?\b/.exec(t);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  const ampm = m[3]?.replace(/\./g, "");
  if (ampm === "pm" && hour < 12) hour += 12;
  if (ampm === "am" && hour === 12) hour = 0;
  if (!ampm) {
    // "shaam 7 baje" / "raat 9 baje" / "evening" → PM; "subah" / "morning" stays AM.
    if (/(shaam|sham|raat|evening|night|शाम|रात|dopahar|afternoon)/.test(t) && hour < 12) hour += 12;
  }
  if (hour > 23 || minute > 59) return null;
  let days = DAY_WORDS.filter(([re]) => re.test(t)).map(([, d]) => d);
  if (/(weekdays?|working days|mon(day)?\s*(-|to|se)\s*fri(day)?)/.test(t)) days = [1, 2, 3, 4, 5];
  if (/(weekends?)/.test(t)) days = [0, 6];
  return { hour, minute, days };
}
