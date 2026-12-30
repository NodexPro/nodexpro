import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  placeAnnualKpiYearMenu,
  placeClientOperationsQuickProfilePopover,
} from '../src/lib/client-operations-quick-profile-placement.pure';

const dir = dirname(fileURLToPath(import.meta.url));

const popover = { width: 360, height: 420 };

test('opens to the left of the client-name cell when there is room', () => {
  const pos = placeClientOperationsQuickProfilePopover({
    anchor: { left: 900, right: 1100, top: 120, bottom: 148 },
    popover,
    viewport: { width: 1440, height: 900 },
  });
  assert.equal(pos.left, 900 - 360 - 8);
  assert.ok(pos.left + popover.width <= 900);
  assert.equal(pos.top, 120);
});

test('flips to the right of the name when the left side cannot fit', () => {
  const pos = placeClientOperationsQuickProfilePopover({
    anchor: { left: 40, right: 180, top: 80, bottom: 108 },
    popover,
    viewport: { width: 1440, height: 900 },
  });
  assert.equal(pos.left, 180 + 8);
  assert.ok(pos.left >= 180);
});

test('clamps inside the viewport and does not cover the name when left is preferred', () => {
  const pos = placeClientOperationsQuickProfilePopover({
    anchor: { left: 1280, right: 1420, top: 820, bottom: 848 },
    popover,
    viewport: { width: 1440, height: 900 },
  });
  assert.ok(pos.left >= 8);
  assert.ok(pos.left + popover.width <= 1440 - 8);
  assert.ok(pos.top >= 8);
  assert.ok(pos.top + popover.height <= 900 - 8);
  assert.ok(pos.left + popover.width <= 1280);
});

const yearMenu = { width: 76, height: 72 };

test('opens below the year trigger when the viewport has room', () => {
  const pos = placeAnnualKpiYearMenu({
    trigger: { left: 900, right: 976, top: 40, bottom: 58 },
    menu: yearMenu,
    viewport: { width: 1280, height: 800 },
    rtl: false,
  });
  assert.equal(pos.top, 62);
  assert.equal(pos.left, 900);
  assert.ok(pos.top + yearMenu.height < 800);
});

test('flips above the trigger when a bottom toolbar would clip the last year', () => {
  const pos = placeAnnualKpiYearMenu({
    trigger: { left: 900, right: 976, top: 740, bottom: 758 },
    menu: yearMenu,
    viewport: { width: 1280, height: 800 },
    rtl: false,
  });
  assert.equal(pos.top, 740 - 4 - 72);
  assert.ok(pos.top + yearMenu.height <= 740);
  assert.ok(pos.top >= 8);
});

test('aligns the year menu to the trigger end in LTR and to the start edge in RTL', () => {
  const trigger = { left: 80, right: 180, top: 40, bottom: 58 };
  const ltr = placeAnnualKpiYearMenu({
    trigger,
    menu: yearMenu,
    viewport: { width: 390, height: 800 },
    rtl: false,
  });
  const rtl = placeAnnualKpiYearMenu({
    trigger,
    menu: yearMenu,
    viewport: { width: 390, height: 800 },
    rtl: true,
  });
  assert.equal(ltr.left, 104);
  assert.equal(rtl.left, 80);
});

test('open year list is a body portal with fixed stacking, not clipped by sheet overflow', () => {
  const viewSource = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  const cssSource = readFileSync(
    join(dir, '../src/styles/nx-client-operations-spreadsheet.css'),
    'utf8',
  );
  assert.match(viewSource, /placeAnnualKpiYearMenu/);
  assert.match(viewSource, /createPortal\(/);
  assert.match(viewSource, /data-testid="client-operations-annual-kpi-year-menu"/);
  assert.match(viewSource, /document\.body/);
  const yearMenuCss = cssSource.slice(
    cssSource.indexOf('.nx-co-sheet__reporting-kpi-year-menu {'),
    cssSource.indexOf('.nx-co-sheet__reporting-kpi-year-option {'),
  );
  assert.match(yearMenuCss, /position:\s*fixed/);
  assert.match(yearMenuCss, /z-index:\s*1300/);
  assert.doesNotMatch(yearMenuCss, /position:\s*absolute/);
  assert.doesNotMatch(viewSource, /ANNUAL_KPI_FIRST_TAX_YEAR/);
});
