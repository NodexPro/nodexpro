/**
 * Physical column-resize delta for Client Operations headers.
 * Excel: the user grabs the trailing (inline-end) border of one column.
 * Dual start+end handles on every header share a border with the neighbor and
 * invert the wrong column — keep a single inline-end handle.
 */

export type ClientOperationsResizeHandleEdge = 'inline-start' | 'inline-end';
export type ClientOperationsResizeDirection = 'rtl' | 'ltr';

/**
 * Positive return value means the column should grow.
 * When the handle sits on the physical right edge, moving the pointer right grows the column.
 */
export function computeClientOperationsColumnResizeDelta(input: {
  startClientX: number;
  currentClientX: number;
  handleEdge: ClientOperationsResizeHandleEdge;
  direction: ClientOperationsResizeDirection;
}): number {
  const physicalDelta = input.currentClientX - input.startClientX;
  const handleIsPhysicalRight =
    (input.handleEdge === 'inline-start' && input.direction === 'rtl') ||
    (input.handleEdge === 'inline-end' && input.direction === 'ltr');
  const delta = handleIsPhysicalRight ? physicalDelta : -physicalDelta;
  // Avoid signed zero (-0) which breaks strict equality checks.
  return delta === 0 ? 0 : delta;
}

/** Spreadsheet CSS places the only handle at inset-inline-end (Excel trailing edge). */
export const CLIENT_OPERATIONS_RESIZE_HANDLE_EDGE: ClientOperationsResizeHandleEdge = 'inline-end';

export function sumClientOperationsSpreadsheetColumnWidths(widths: readonly number[]): number {
  let total = 0;
  for (const width of widths) {
    if (Number.isFinite(width) && width > 0) total += width;
  }
  return total;
}
