import test from 'node:test';
import assert from 'node:assert/strict';
import { safeExternalHttpUrl } from '../../src/shared/safe-http-url.pure.js';

test('safeExternalHttpUrl allows http(s), prefixes schemeless hosts, strips credentials', () => {
  assert.equal(safeExternalHttpUrl('https://books.example.com/app'), 'https://books.example.com/app');
  assert.equal(safeExternalHttpUrl('http://office.example.com'), 'http://office.example.com/');
  assert.equal(safeExternalHttpUrl('www.example.com/path'), 'https://www.example.com/path');
  assert.equal(
    safeExternalHttpUrl('https://user:secret@books.example.com/app'),
    'https://books.example.com/app',
  );
});

test('safeExternalHttpUrl rejects javascript, data, and other dangerous schemes', () => {
  assert.equal(safeExternalHttpUrl('javascript:alert(1)'), null);
  assert.equal(safeExternalHttpUrl('data:text/html,hi'), null);
  assert.equal(safeExternalHttpUrl('file:///etc/passwd'), null);
  assert.equal(safeExternalHttpUrl('vbscript:x'), null);
  assert.equal(safeExternalHttpUrl(''), null);
  assert.equal(safeExternalHttpUrl('not a url'), null);
});
