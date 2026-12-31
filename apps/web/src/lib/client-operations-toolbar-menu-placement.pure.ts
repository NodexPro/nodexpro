/**
 * Viewport placement for Client Operations toolbar menus.
 * Geometry only — no domain meaning.
 */

export const CLIENT_OPERATIONS_REPORTS_MENU_WIDTH = 260;

export function placeClientOperationsToolbarMenu(input: {
  anchor: { left: number; right: number; top: number; bottom: number };
  popover: { width: number; height: number };
  viewport: { width: number; height: number };
  dir: 'rtl' | 'ltr';
  gap?: number;
}): { top: number; left: number } {
  const gap = input.gap ?? 4;
  const { anchor, popover, viewport } = input;
  let top = anchor.bottom + gap;
  if (top + popover.height > viewport.height - gap && anchor.top - popover.height - gap >= gap) {
    top = anchor.top - popover.height - gap;
  }
  const minTop = gap;
  const maxTop = Math.max(gap, viewport.height - popover.height - gap);
  top = Math.min(Math.max(minTop, top), maxTop);

  // RTL: grow into the workspace (right). LTR: grow into the workspace (left).
  let left = input.dir === 'rtl' ? anchor.left : anchor.right - popover.width;
  const minLeft = gap;
  const maxLeft = Math.max(gap, viewport.width - popover.width - gap);
  left = Math.min(Math.max(minLeft, left), maxLeft);
  return { top, left };
}

export function placeAnnualKpiYearMenu(input: {
  trigger: { left: number; right: number; top: number; bottom: number };
  menu: { width: number; height: number };
  viewport: { width: number; height: number };
  rtl?: boolean;
  gap?: number;
}): { top: number; left: number; maxHeight: number } {
  const gap = input.gap ?? 4;
  const { trigger, menu, viewport } = input;
  const spaceBelow = Math.max(0, viewport.height - trigger.bottom - gap);
  const spaceAbove = Math.max(0, trigger.top - gap);
  const preferBelow = spaceBelow >= Math.min(160, menu.height) || spaceBelow >= spaceAbove;
  const available = preferBelow ? spaceBelow : spaceAbove;
  const maxHeight = Math.max(80, Math.min(menu.height, available, viewport.height - gap * 2));
  const top = preferBelow
    ? trigger.bottom + gap
    : Math.max(gap, trigger.top - maxHeight - gap);
  const preferredLeft = input.rtl ? trigger.right - menu.width : trigger.left;
  const minLeft = gap;
  const maxLeft = Math.max(gap, viewport.width - menu.width - gap);
  const left = Math.min(Math.max(minLeft, preferredLeft), maxLeft);
  return { top, left, maxHeight };
}
