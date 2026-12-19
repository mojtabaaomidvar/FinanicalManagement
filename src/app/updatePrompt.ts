/* پنجرهٔ به‌روزرسانی فقط در حافظهٔ همین باز بودن برنامه نگه داشته می‌شود؛
   بستن آن برای نشست فعلی است و با باز شدن دوبارهٔ برنامه یا پایان انتظار
   نسخهٔ تازه، دوباره فعال می‌شود. */

export interface UpdatePromptState {
  dismissed: boolean;
}

export const initialUpdatePromptState: UpdatePromptState = { dismissed: false };

export type UpdatePromptEvent = { type: "dismiss" } | { type: "ready"; ready: boolean };

export function shouldShowUpdatePrompt(updateReady: boolean, state: UpdatePromptState): boolean {
  return updateReady && !state.dismissed;
}

export function reduceUpdatePrompt(state: UpdatePromptState, event: UpdatePromptEvent): UpdatePromptState {
  if (event.type === "dismiss") {
    return state.dismissed ? state : { dismissed: true };
  }
  if (event.ready) return state;
  return state.dismissed ? initialUpdatePromptState : state;
}
