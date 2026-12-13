import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { CompanionEvent } from "./events";

export interface NativeCompanion {
  mount(options: { x: number; y: number; width: number; height: number; quality: string; animationsEnabled: boolean; reducedMotion: boolean }): Promise<void>;
  update(options: { x: number; y: number; width: number; height: number; visible: boolean; reducedMotion: boolean; animationsEnabled: boolean }): Promise<void>;
  dispatch(options: { event: CompanionEvent }): Promise<void>;
  touch(): Promise<void>;
  dispose(): Promise<void>;
  addListener(name: "companionError", listener: () => void): Promise<PluginListenerHandle>;
}
export const nativeCompanion = registerPlugin<NativeCompanion>("KhanehyarCompanion");
export const hasNativeCompanion = () => Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("KhanehyarCompanion");
