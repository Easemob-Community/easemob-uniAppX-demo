export function overlayState(): { card: any; style: Record<string, string>; duration: string; failed: boolean; avatarFailed: boolean }
export function overlayController(state: ReturnType<typeof overlayState>, canvas: () => any,
  tick: (callback: () => void) => void, nativeWindow?: any): {
    activate(value: boolean): void
    dispose(): void
    bindError(event: any): void
    start(event: any): void
    move(event: any): void
    end(): void
    click(type: string): void
  }
