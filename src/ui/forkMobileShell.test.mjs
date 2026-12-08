// The fork's phone UI and upstream's phone shell never run together.
import test from 'node:test';
import assert from 'node:assert/strict';
import { initMobileShell } from './forkMobileShell.js';
import { UI_MODE_EVENT } from './mobileMode.js';

function harness(mode) {
  const listeners = new Map();
  const dispatched = [];
  const win = {
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: (type) => listeners.delete(type),
    dispatchEvent: (event) => dispatched.push(event),
  };
  const doc = { documentElement: { dataset: { ui: mode } }, defaultView: win };
  const shells = [];
  const sheets = [];
  const initShell = () => {
    const shell = {
      destroyed: false,
      sharedCollapsed: (id) => `shared:${id}`,
      setSheet: (sheet) => sheets.push(sheet),
      getSheet: () => 'layers',
      destroy() {
        this.destroyed = true;
      },
    };
    shells.push(shell);
    return shell;
  };
  const flip = (next) => {
    doc.documentElement.dataset.ui = next;
    listeners.get(UI_MODE_EVENT)?.();
  };
  const api = initMobileShell({ documentRef: doc }, { initShell });
  return { api, shells, flip, listeners, dispatched, sheets };
}

test('the fork phone UI keeps upstream’s shell off', () => {
  const { api, shells } = harness('mobile');
  assert.equal(shells.length, 0);
  assert.equal(api.sharedCollapsed('data-panel'), undefined);
  assert.equal(api.getSheet(), null);
});

test('desktop runs upstream’s shell and passes its API through', () => {
  const { api, shells } = harness('desktop');
  assert.equal(shells.length, 1);
  assert.equal(api.sharedCollapsed('data-panel'), 'shared:data-panel');
  assert.equal(api.getSheet(), 'layers');
});

test('a mode flip swaps them, and destroy releases everything', () => {
  const { api, shells, flip, listeners } = harness('desktop');
  flip('mobile');
  assert.equal(shells[0].destroyed, true);
  flip('desktop');
  assert.equal(shells.length, 2);
  api.destroy();
  assert.equal(shells[1].destroyed, true);
  assert.equal(listeners.has(UI_MODE_EVENT), false);
});

test('with the fork UI on, a reveal opens the fork page: Context peeking', () => {
  const { api, dispatched } = harness('mobile');
  api.setSheet('context');
  api.setSheet('layers');
  api.setSheet('more');
  assert.deepEqual(
    dispatched.map((event) => [event.type, event.detail]),
    [
      ['gev:mobile-open', { page: 'context', peek: true }],
      ['gev:mobile-open', { page: 'layers' }],
    ],
  );
});

test('on desktop a reveal goes to upstream’s shell only', () => {
  const { api, dispatched, sheets } = harness('desktop');
  api.setSheet('context');
  assert.deepEqual(sheets, ['context']);
  assert.deepEqual(dispatched, []);
});

test('a reveal reaches the fork page at any width while the fork UI is on', async () => {
  const { forkPhoneUiOn } = await import('./forkMobileShell.js');
  const { StyleManager } = await import('./applicationShell.js');
  assert.equal(forkPhoneUiOn({ documentElement: { dataset: {} } }), false);
  assert.equal(forkPhoneUiOn({}), false);
  const run = (ui) => {
    const sheets = [];
    const saved = globalThis.document;
    const savedMatchMedia = globalThis.matchMedia;
    globalThis.document = {
      documentElement: { dataset: { ui } },
      getElementById: () => null,
    };
    // A landscape phone or a tablet: wider than upstream's phone query.
    globalThis.matchMedia = () => ({ matches: false });
    try {
      StyleManager.prototype.revealPanel.call(
        { _mobileShell: { setSheet: (sheet) => sheets.push(sheet) } },
        'global-context-panel',
      );
    } finally {
      globalThis.document = saved;
      globalThis.matchMedia = savedMatchMedia;
    }
    return sheets;
  };
  assert.deepEqual(run('mobile'), ['context']);
  assert.deepEqual(run('desktop'), []);
});

test('Escape while the fork sheet is open is left to the sheet, not a panel', async () => {
  const { PanelChrome } = await import('./panelChrome.js');
  const saved = globalThis.document;
  globalThis.document = {
    body: { hasAttribute: () => false },
    documentElement: { hasAttribute: (name) => name === 'data-mobile-sheet' },
  };
  try {
    const inSheet = { key: 'Escape', target: {} };
    assert.equal(
      PanelChrome.prototype._collapsePanelOnEscape.call({}, inSheet, 'x'),
      false,
    );
  } finally {
    globalThis.document = saved;
  }
});
