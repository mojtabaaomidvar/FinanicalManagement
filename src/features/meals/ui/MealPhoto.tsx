import rice from "./rice.jpg";
import tea from "./tea.jpg";

export function hasMealPhoto(title?: string) {
  const name = title?.normalize("NFKC").replace(/[\s‌]/g, "").replace(/[يى]/g, "ی").replaceAll("ك", "ک");
  return Boolean(name && ((name.includes("عدس") && name.includes("پلو")) || name.includes("چای")));
}

export function MealPhoto({ title, className }: { title?: string; className: string }) {
  const name = title?.normalize("NFKC").replace(/[\s‌]/g, "").replace(/[يى]/g, "ی").replaceAll("ك", "ک");
  const src = name && name.includes("عدس") && name.includes("پلو") ? rice
    : name?.includes("چای") ? tea : undefined;
  if (!src) return null;
  return <img className={className} src={src} alt="" loading="lazy" />;
}
