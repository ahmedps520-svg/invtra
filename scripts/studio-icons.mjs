// Writes src/lib/canvas/icons-data.ts: Studio's line icons, on a 24 × 24 grid.
// Most come from Lucide (ISC licence, already a dependency); a few are INVTRA's own.
// usage: node scripts/studio-icons.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";

const DIR = path.join(process.cwd(), "node_modules/lucide-react/dist/esm/icons");

/** key, English, Arabic, extra search words, Lucide icon (or markup of our own). */
const ICONS = [
  ["calendar", "Calendar", "تقويم", "date day التاريخ اليوم", "calendar-days"],
  ["clock", "Clock", "ساعة", "time hour الوقت", "clock"],
  ["pin", "Map pin", "دبوس الموقع", "location place venue address map المكان العنوان خريطة", "map-pin"],
  ["map", "Map", "خريطة", "location directions الموقع", "map"],
  ["directions", "Directions", "اتجاهات", "location map route الموقع", "navigation"],
  ["hall", "Hall or hotel", "قاعة أو فندق", "venue building place المكان", "hotel"],
  ["door", "Doors open", "الاستقبال", "reception welcome entrance door باب الدخول", "door-open"],
  ["rings", "Rings", "خواتم", "wedding zaffa engagement marriage الزفة زواج خطوبة خاتم", `<circle cx="8.6" cy="15" r="6"/><circle cx="15.4" cy="15" r="6"/><path d="m6.4 5.4 1.1-2h2.2l1.1 2L8.6 8.8z"/>`],
  ["dinner", "Dinner", "عشاء", "food meal buffet cutlery طعام بوفيه", "utensils"],
  ["dallah", "Arabic coffee pot", "دلة قهوة", "coffee hospitality dallah قهوة ضيافة", `<path d="M7.9 9.6h7.2l1.6 8.6a2.3 2.3 0 0 1-2.3 2.8H8.6a2.3 2.3 0 0 1-2.3-2.8z"/><path d="M8.6 9.6c0-2.4 1.4-3.4 2.9-4.4 1.5 1 2.9 2 2.9 4.4"/><path d="M11.5 5.2V3"/><path d="M7.6 11.6C5.6 11 4.2 9.4 2.8 7.2"/><path d="M15.4 11c3.1-1.2 5.4.5 4.9 3.3-.4 2-1.9 3.1-3.8 3.2"/>`],
  ["cup", "Coffee cup", "فنجان", "tea drinks قهوة شاي", "coffee"],
  ["cake", "Cake", "كعكة", "birthday dessert ميلاد حلى", "cake"],
  ["music", "Music", "موسيقى", "song dj party أغاني", "music"],
  ["party", "Celebration", "احتفال", "confetti party zaffa الزفة فرح", "party-popper"],
  ["bell", "Bell", "جرس", "reminder تذكير", "bell"],
  ["car", "Car", "سيارة", "valet parking صف السيارات", "car"],
  ["parking", "Parking", "مواقف", "car valet سيارات", "circle-parking"],
  ["gift", "Gift", "هدية", "present هدايا", "gift"],
  ["dress", "Dress", "فستان", "dress code women ladies لباس نساء سيدات", `<path d="M9 3l.9 3.6L7.7 10 4.6 20.2c2.3.9 4.8 1.3 7.4 1.3s5.1-.4 7.4-1.3L16.3 10l-2.2-3.4L15 3"/><path d="M9.9 6.6c1.3.9 2.9.9 4.2 0"/><path d="M7.7 10c2.7 1 5.9 1 8.6 0"/>`],
  ["bow-tie", "Bow tie", "ربطة عنق", "dress code formal men suit لباس رسمي رجال", `<path d="M10 10.4 4.6 7.2a1 1 0 0 0-1.6.8v8a1 1 0 0 0 1.6.8l5.4-3.2"/><path d="m14 10.4 5.4-3.2a1 1 0 0 1 1.6.8v8a1 1 0 0 1-1.6.8L14 13.6"/><rect x="10" y="9.6" width="4" height="4.8" rx="1.2"/>`],
  ["camera", "Camera", "كاميرا", "photo picture تصوير صور", "camera"],
  ["no-camera", "No photos", "ممنوع التصوير", "camera off photography كاميرا صور", "camera-off"],
  ["no-phones", "No phones", "ممنوع الجوال", "mobile off هاتف جوالات", `<circle cx="12" cy="12" r="9.8"/><rect x="9" y="6.4" width="6" height="11.2" rx="1.3"/><path d="M5.1 5.1l13.8 13.8"/>`],
  ["no-children", "No children", "ممنوع اصطحاب الأطفال", "adults only kids أطفال", `<circle cx="12" cy="12" r="9.8"/><circle cx="12" cy="7.9" r="1.9"/><path d="M8.6 11.7h6.8"/><path d="M12 11.7v3.1l-2 3.4"/><path d="m12 14.8 2 3.4"/><path d="M5.1 5.1l13.8 13.8"/>`],
  ["baby", "Baby", "طفل", "newborn child مولود أطفال", "baby"],
  ["guests", "Guests", "الضيوف", "people family عائلة", "users"],
  ["phone", "Phone", "هاتف", "call contact اتصال تواصل", "phone"],
  ["message", "Message", "رسالة", "rsvp whatsapp chat تأكيد الحضور", "message-circle"],
  ["envelope", "Envelope", "ظرف", "mail invitation دعوة بريد", "mail"],
  ["ticket", "Entry card", "بطاقة الدخول", "ticket admit pass تذكرة", "ticket"],
  ["heart", "Heart", "قلب", "love حب", "heart"],
  ["sparkles", "Sparkles", "بريق", "stars shine نجوم", "sparkles"],
  ["star", "Star", "نجمة", "نجوم", "star"],
  ["crown", "Crown", "تاج", "queen bride عروس", "crown"],
  ["gem", "Gem", "ألماسة", "diamond crystal ماس كريستال", "gem"],
  ["chandelier", "Chandelier", "ثريا", "crystal light hall كريستال", `<path d="M12 2v4.4"/><path d="M12 6.4C6.8 6.6 4 9 4 12.6"/><path d="M12 6.4c5.200.2 8 2.600 8 6.200"/><path d="M12 6.4v6.200"/><path d="M2.300 12.600h3.400M10.300 12.600h3.400M18.300 12.600h3.400"/><path d="m4 15.200-1 1.900 1 1.900 1-1.900zM12 15.200l-1.200 2.700 1.200 2.700 1.200-2.700zM20 15.200l-1 1.900 1 1.900 1-1.900z"/>`],
  ["rose", "Rose", "وردة", "flower flowers زهرة ورود", "rose"],
  ["leaf", "Leaf", "ورقة شجر", "green garden outdoor حديقة", "leaf"],
  ["candle", "Flame", "شعلة", "candle fire شمعة", "flame"],
  ["moon", "Crescent moon", "هلال", "ramadan eid night رمضان عيد", "moon-star"],
  ["sun", "Sun", "شمس", "day morning صباح نهار", "sun"],
  ["mosque", "Mosque", "مسجد", "prayer nikah ramadan عقد قران صلاة رمضان", `<path d="M2.500 21.500h19"/><path d="M5 21.500v-8.200h14v8.200"/><path d="M12 4.200c3.200 2.200 5.200 4 5.200 6.500 0 1-.3 1.900-.9 2.600H7.700a4 4 0 0 1-.9-2.600c0-2.500 2-4.300 5.200-6.500z"/><path d="M12 4.200V2.200"/><path d="M10 21.500v-3a2 2 0 0 1 4 0v3"/>`],
  ["book", "Book", "كتاب", "quran read قرآن", "book-open"],
  ["graduation", "Graduation cap", "قبعة تخرج", "graduate school تخرج", "graduation-cap"],
  ["plane", "Plane", "طائرة", "travel flight سفر", "plane"],
  ["bed", "Stay", "إقامة", "hotel room sleep فندق", "bed-double"],
];

const rows = [];
for (const [key, en, ar, words, src] of ICONS) {
  let markup = src;
  if (!src.startsWith("<")) {
    const text = readFileSync(path.join(DIR, `${src}.mjs`), "utf8");
    if (!/const __iconData/.test(text)) throw new Error(`${src}: unexpected file (an alias?)`);
    const { __iconData } = await import(pathToFileURL(path.join(DIR, `${src}.mjs`)).href);
    markup = __iconData.node
      .map(([tag, a]) => `<${tag} ${Object.entries(a).filter(([k]) => k !== "key").map(([k, v]) => `${k}="${v}"`).join(" ")}/>`)
      .join("");
  }
  // Only plain drawing tags and attributes: this markup goes into cards as is.
  if (!/^(<(path|circle|rect|line|ellipse|polyline|polygon)( [a-z0-9]+="[^"<>&]*")+\/>)+$/.test(markup)) throw new Error(`${key}: unexpected markup ${markup}`);
  rows.push(`  { key: ${JSON.stringify(key)}, en: ${JSON.stringify(en)}, ar: ${JSON.stringify(ar)}, words: ${JSON.stringify(words)}, d: ${JSON.stringify(markup).replace(/\\"/g, "'")} },`);
}
writeFileSync(
  "src/lib/canvas/icons-data.ts",
  `// Generated by scripts/studio-icons.mjs — do not edit by hand.
// Icons from Lucide (https://lucide.dev), ISC License, Copyright (c) Lucide Icons and Contributors:
// permission to use, copy, modify and distribute with this notice. rings, dallah, dress, bow-tie,
// no-phones, no-children, chandelier and mosque are INVTRA's own.

/** key, names, search words and the drawing (outlines on a 24 × 24 grid). */
export const ICON_ROWS = [
${rows.join("\n")}
] as const;
`,
);
console.log(`${rows.length} icons`);
