import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');

test('Drive button sits next to the profile chrome and is not a Client Operations module', () => {
  const header = read('../src/templates/template-1/components/AppHeader.tsx');
  const sidebar = read('../src/templates/template-1/components/SidebarAccountBlock.tsx');
  const layout = read('../src/templates/template-1/TemplateLayout.tsx');
  const launch = read('../src/components/drive/NodexProDriveLaunch.tsx');
  assert.match(header, /NodexProDriveLaunch/);
  assert.match(sidebar, /NodexProDriveLaunch/);
  assert.match(layout, /showDrive=/);
  assert.match(launch, /data-testid="nodexpro-drive-open"/);
  assert.match(launch, /orgDriveInstaller/);
  assert.doesNotMatch(launch, /\/m\/client-operations/);
  assert.doesNotMatch(launch, /pointer-events:\s*none/);
});

test('Drive modal does not invent a fake download when the installer is unavailable', () => {
  const launch = read('../src/components/drive/NodexProDriveLaunch.tsx');
  assert.match(launch, /chrome\.installer_available && orgId/);
  assert.match(launch, /downloadInstaller/);
});

test('Drive UI keeps Arial via inherited typography and compact buttons', () => {
  const css = read('../src/styles/nx-drive-launch.css');
  const launch = read('../src/components/drive/NodexProDriveLaunch.tsx');
  assert.doesNotMatch(css, /Inter|Heebo|Roboto|system-ui/);
  assert.match(launch, /nx-btn-taxes-compact/);
  assert.match(css, /border-radius: 6px/);
});
