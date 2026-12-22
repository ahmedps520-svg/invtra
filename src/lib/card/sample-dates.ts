/**
 * Dates printed on the sample invitations (galleries, demos, share images). They move on by
 * themselves, so a sample never shows a date that has passed.
 */

export interface SampleDate {
  en: string;
  ar: string;
}

const DAY = 86_400_000;

/**
 * How long before its date a sample moves to the next one. Longer than a sample image may be
 * kept by the server and the browser together (three weeks, see src/app/samples).
 */
const LEAD_DAYS = 45;

const WEEKDAYS = {
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  ar: ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"],
};
const MONTHS = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  ar: ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"],
};
const arabicDigits = (n: number | string) => String(n).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);

/** Written out here rather than with Intl, so the server and every browser print the same words. */
function write(d: Date): SampleDate {
  const [day, date, month, year] = [d.getUTCDay(), d.getUTCDate(), d.getUTCMonth(), d.getUTCFullYear()];
  return {
    en: `${WEEKDAYS.en[day]}, ${date} ${MONTHS.en[month]} ${year}`,
    ar: `${WEEKDAYS.ar[day]}، ${arabicDigits(date)} ${MONTHS.ar[month]} ${arabicDigits(year)}`,
  };
}

/** The second Saturday of a month (0 = January). */
function secondSaturday(year: number, month: number): Date {
  const first = new Date(Date.UTC(year, month, 1));
  return new Date(first.getTime() + (((6 - first.getUTCDay() + 7) % 7) + 7) * DAY);
}

/** The samples' day: the next second Saturday of June or December that is comfortably ahead. */
export function sampleDay(now: Date = new Date()): Date {
  const earliest = now.getTime() + LEAD_DAYS * DAY;
  const year = now.getUTCFullYear();
  const days = [secondSaturday(year, 5), secondSaturday(year, 11), secondSaturday(year + 1, 5), secondSaturday(year + 1, 11)];
  return days.find((d) => d.getTime() >= earliest)!;
}

/** A Friday in the middle of each Ramadan (Umm al-Qura calendar). */
const RAMADAN_FRIDAYS = ["2027-02-26", "2028-02-11", "2029-02-02", "2030-01-25", "2031-01-17", "2031-12-26", "2032-12-24"];

/** The Ramadan samples' day: this year's until it has passed, then the next. */
export function ramadanSampleDay(now: Date = new Date()): Date {
  const next = RAMADAN_FRIDAYS.map((d) => new Date(`${d}T00:00:00Z`)).find((d) => d.getTime() + DAY > now.getTime());
  return next ?? sampleDay(now);
}

/** "Saturday, 12 June 2027" / "السبت، ١٢ يونيو ٢٠٢٧" */
export const sampleDate = (now?: Date): SampleDate => write(sampleDay(now));
export const ramadanSampleDate = (now?: Date): SampleDate => write(ramadanSampleDay(now));

/** "12 · 06 · 2027" / "١٢ · ٠٦ · ٢٠٢٧" */
export function sampleDateShort(lang: "en" | "ar", now?: Date): string {
  const d = sampleDay(now);
  const pad = (n: number) => String(n).padStart(2, "0");
  const short = `${pad(d.getUTCDate())} · ${pad(d.getUTCMonth() + 1)} · ${d.getUTCFullYear()}`;
  return lang === "ar" ? arabicDigits(short) : short;
}
