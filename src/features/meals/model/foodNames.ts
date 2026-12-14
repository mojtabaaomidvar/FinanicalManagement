import corrections from "./foodAliases.json";

// Reviewed spellings and recipe aliases. Never rewrite a family's saved records.
const aliases = new Map(Object.entries(corrections));

export function foodName(raw: string): string {
  if (aliases.has(raw)) return aliases.get(raw)!;
  const name = raw.normalize("NFKC").replace(/[يى]/g, "ی").replace(/ك/g, "ک")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "").replace(/\s+/g, " ").trim()
    .replace(/بادنجان/g, "بادمجان").replace(/^اب[‌ ]?گوشت/, "آبگوشت").replace(/^اش /, "آش ").replace(/^اب /, "آب ")
    .replace(/چرخکرده/g, "چرخ کرده").replace(/کو کو /g, "کوکو ").replace(/زعفرونی/g, "زعفرانی")
    .replace(/^خوروش |^خورشت /, "خورش ").replace(/^خورش الو /, "خورش آلو ")
    .replace(/^((بهترین )?دستور پخت |روش تهیه |تهیه |بهترین |و آموزش پخت |3 نوع )/, "")
    .replace(/!|\( پخت آسان!? \)| با (دو|سه) دستور( پخت)?| در منزل$| در خانه$|^ساده ترین /g, "").trim()
    .replace(/ (?:فوق العاده آسان|فوق العاده|مخصوص|مجلسی|خانگی|خوشمزه|لذیذ|ویژه|ساده و سریع|ساده)(?= |$)/g, "")
    .replace(/^چلو خورش /, "خورش ").replace(/^(خورش .+) و برنج$/, "$1")
    .replace(/^(خورش )?ق[و]?رمه[‌ ]?سبزی( برنج)?$/, "قورمه‌سبزی")
    .replace(/ ومرغ/g, " و مرغ").replace(/ وماش/g, " و ماش").replace(/ وپیازچه/g, " و پیازچه");
  return aliases.get(name) ?? (name || raw);
}

export function foodKey(title: string) {
  return foodName(title).replace(/[\s‌‍-]/g, "").replace(/آ/g, "ا").toLowerCase();
}

export function isRecipe(title: string) {
  return !/^(انواع |چگونه |خواص |سه نوع |چند مدل |تزیین |تزئین |و نحوه |آموزش ژله تصویری|یک کرم خانگی برای تزیین)/.test(title);
}
