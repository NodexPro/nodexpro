import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLIENT_OPERATIONS_REPORTS_MENU_WIDTH,
  placeAnnualKpiYearMenu,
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

test('annual KPI year menu flips above the toolbar and keeps every year reachable', () => {
  const below = placeAnnualKpiYearMenu({
    trigger: { left: 200, right: 260, top: 40, bottom: 58 },
    menu: { width: 88, height: 280 },
    viewport: { width: 1440, height: 900 },
    rtl: true,
  });
  assert.equal(below.top, 62);
  assert.equal(below.left, 172);
  assert.ok(below.maxHeight >= 160);

  const above = placeAnnualKpiYearMenu({
    trigger: { left: 200, right: 260, top: 820, bottom: 838 },
    menu: { width: 88, height: 280 },
    viewport: { width: 1440, height: 900 },
    rtl: true,
  });
  assert.ok(above.top + above.maxHeight <= 820);
  assert.ok(above.maxHeight >= 80);
  assert.ok(above.top >= 4);
});
