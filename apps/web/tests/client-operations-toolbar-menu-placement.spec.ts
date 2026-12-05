import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLIENT_OPERATIONS_REPORTS_MENU_WIDTH,
  placeClientOperationsToolbarMenu,
} from '../src/lib/client-operations-toolbar-menu-placement.pure.js';

test('RTL reports menu opens under a left-edge button without leaving the viewport', () => {
  const placed = placeClientOperationsToolbarMenu({
    anchor: { left: 8, right: 38, top: 10, bottom: 40 },
    popover: { width: CLIENT_OPERATIONS_REPORTS_MENU_WIDTH, height: 120 },
    viewport: { width: 1440, height: 900 },
    dir: 'rtl',
  });
  assert.equal(placed.left, 8);
  assert.equal(placed.top, 44);
  assert.ok(placed.left + CLIENT_OPERATIONS_REPORTS_MENU_WIDTH <= 1440 - 4);
});

test('LTR reports menu stays inside the viewport at the right edge', () => {
  const placed = placeClientOperationsToolbarMenu({
    anchor: { left: 1402, right: 1432, top: 10, bottom: 40 },
    popover: { width: CLIENT_OPERATIONS_REPORTS_MENU_WIDTH, height: 120 },
    viewport: { width: 1440, height: 900 },
    dir: 'ltr',
  });
  assert.equal(placed.left, 1172);
  assert.ok(placed.left >= 4);
  assert.ok(placed.left + CLIENT_OPERATIONS_REPORTS_MENU_WIDTH <= 1436);
});
