import rice from "./rice.jpg";
import tea from "./tea.jpg";
import { mealPhotos } from "./mealPhotos";

function photoFor(title?: string) {
  if (!title) return;
  const name = title.normalize("NFKC").replace(/[\s‌]/g, "").replace(/[يى]/g, "ی").replaceAll("ك", "ک").replaceAll("آ", "ا");
  if (/^(عدسپلو|پلوباعدس)/.test(name)) return rice;
  if (/^چای(سیاه|ایرانی|دمکرده|زعفرانی)?$/.test(name)) return tea;
  return mealPhotos.find(photo => photo.match.test(name))?.src;
}

export function hasMealPhoto(title?: string) {
  return Boolean(photoFor(title));
}

export function MealPhoto({ title, className }: { title?: string; className: string }) {
  const src = photoFor(title);
  if (!src) return null;
  return <img className={className} src={src} alt="" loading="lazy" />;
}
