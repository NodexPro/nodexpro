/**
 * Viewport placement for Client Operations overlays.
 * Geometry only — no domain meaning.
 */

export function placeClientOperationsQuickProfilePopover(input: {
  anchor: { left: number; right: number; top: number; bottom: number };
  popover: { width: number; height: number };
  viewport: { width: number; height: number };
  gap?: number;
}): { top: number; left: number } {
  const gap = input.gap ?? 8;
  const { anchor, popover, viewport } = input;
  const minLeft = gap;
  const maxLeft = Math.max(gap, viewport.width - popover.width - gap);
  const preferredLeft = anchor.left - popover.width - gap;
  const flipRight = anchor.right + gap;
  let left = preferredLeft;
  if (preferredLeft < minLeft) {
    const rightFits = flipRight + popover.width <= viewport.width - gap;
    left = rightFits ? flipRight : minLeft;
  }
  left = Math.min(Math.max(minLeft, left), maxLeft);

  const minTop = gap;
  const maxTop = Math.max(gap, viewport.height - popover.height - gap);
  let top = anchor.top;
  if (top > maxTop) top = maxTop;
  if (top < minTop) top = minTop;
  return { top, left };
}

export type AnnualKpiYearMenuBox = { left: number; right: number; top: number; bottom: number };
export type AnnualKpiYearMenuSize = { width: number; height: number };
export type AnnualKpiYearMenuViewport = { width: number; height: number };
export type AnnualKpiYearMenuPlacement = { top: number; left: number; maxHeight: number };

/** Place the annual KPI year menu in the viewport so a bottom toolbar cannot clip years. */
export function placeAnnualKpiYearMenu(input: {
  trigger: AnnualKpiYearMenuBox;
  menu: AnnualKpiYearMenuSize;
  viewport: AnnualKpiYearMenuViewport;
  rtl: boolean;
  gap?: number;
  viewportMargin?: number;
}): AnnualKpiYearMenuPlacement {
  const gap = input.gap ?? 4;
  const margin = input.viewportMargin ?? 8;
  const { trigger, menu, viewport, rtl } = input;
  const minLeft = margin;
  const maxLeft = Math.max(margin, viewport.width - menu.width - margin);
  let left = rtl ? trigger.left : trigger.right - menu.width;
  left = Math.min(Math.max(minLeft, left), maxLeft);

  const below = trigger.bottom + gap;
  const fitsBelow = below + menu.height <= viewport.height - margin;
  let top = fitsBelow ? below : trigger.top - gap - menu.height;
  const minTop = margin;
  const maxTop = Math.max(margin, viewport.height - menu.height - margin);
  top = Math.min(Math.max(minTop, top), maxTop);
  const maxHeight = Math.max(0, viewport.height - margin - top);
  return { top, left, maxHeight };
}
