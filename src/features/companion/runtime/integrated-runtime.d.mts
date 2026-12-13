export class IntegratedCompanionRuntime {
  constructor(options: { canvas: HTMLCanvasElement; screenEffect: HTMLElement; assetBase: string; quality: string; transparent: boolean });
  activities: Array<{ id: string }>;
  init(): Promise<this>;
  dispatch(event: import("../model/events").CompanionEvent): void;
  setAnimationsEnabled(enabled: boolean): void;
  setReducedMotion(enabled: boolean): void;
  setVisible(visible: boolean): void;
  setOutfit(id: string): Promise<void>;
  startActivity(id: string): Promise<boolean>;
  playMotion(id: string): boolean;
  handleScreenTouch(event: PointerEvent): boolean;
  returnToIdle(): Promise<void>;
  dispose(): void;
  inspect(): Record<string, unknown>;
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
}
