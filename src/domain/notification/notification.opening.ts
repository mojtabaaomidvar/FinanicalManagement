import type { AppNotification } from "./notification.types";

/** Opening one deadline must not acknowledge a later occurrence of that item. */
export function notificationOpeningKey(note: AppNotification): string {
  return `${note.id}:${note.dateIso ?? "undated"}`;
}
