/** Tiny wake registry so intake enqueue can nudge the existing document worker without import cycles. */

let wakeHandler: (() => void) | null = null;

export function registerDocumentProcessingWake(handler: () => void): void {
  wakeHandler = handler;
}

export function requestDocumentProcessingWake(): void {
  wakeHandler?.();
}
