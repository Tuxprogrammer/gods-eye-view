/**
 * Mobile Context page: upstream's whole Context panel (#global-context-panel,
 * ContextView.vue): Inspect with the picked item's card (and its COCKPIT
 * entry), the lists, Nearby, Space Missions, the radio stations and the
 * camera list. The node is the SAME one the desktop right rail owns (moved,
 * never cloned), so ContextView keeps rendering and binding it; the rail
 * itself stays hidden on a phone (mobile-chrome.css).
 *
 * Radio and the cameras have no pages of their own: upstream keeps them in
 * Context's Inspect view, shown while their layers are on (Layers page).
 *
 * The panel renders its body only while expanded (panel chrome state), so
 * showing the page expands it; a desktop full-height column is undone. A pick on the map asks upstream's shell to
 * reveal Context; forkMobileShell.js turns that into this page, peeking.
 */
import { t } from '../../../i18n/index.js';
import { registerMobilePage } from '../sheet.js';
import { movePanel } from '../portal.js';
import { usePanelChromeStore } from '../../stores/panelChrome.js';
import { applicationPinia } from '../../vueRuntime.js';
import { UI_MODE_EVENT } from '../../mobileMode.js';

const PANEL_ID = 'global-context-panel';
const byId = (id) => document.getElementById(id);

let page = null;

/** The picked item's name, when Inspect shows one. */
function summary() {
  const title = document
    .querySelector('#entity-card .entity-card__title')
    ?.textContent?.trim();
  return title || t('Picked items, lists, radio, cameras');
}

/**
 * Context expanded to a full-height column on the desktop stays so across a
 * switch to the phone UI: ContextView undocks only for upstream's phone shell
 * (body.mobile-shell) and Cockpit. Docked, it keeps the other docked views
 * stowed, and its dock control is hidden in the sheet (mobile-context.css),
 * so the page presses that control itself.
 */
function undock() {
  if (!document.body.classList.contains('context-docked')) return;
  byId(PANEL_ID)
    ?.querySelector(
      ".context-dock-btn[aria-pressed='true']:not(.context-search-toggle)",
    )
    ?.click();
}

function expand() {
  undock();
  const chrome = usePanelChromeStore(applicationPinia());
  if (chrome.panels[PANEL_ID]?.collapsed !== false)
    chrome.act('toggle', PANEL_ID);
}

function mount(container) {
  container.classList.add('m-context');
  const panel = byId(PANEL_ID);
  if (!panel) {
    const note = document.createElement('p');
    note.className = 'm-meta';
    note.textContent = t('Context is unavailable.');
    container.append(note);
    return undefined;
  }
  movePanel(panel, container, 'context-panel');
  return undefined;
}

export function install() {
  if (page) return page;
  page = registerMobilePage({
    id: 'context',
    title: t('Context'),
    icon: '🌐',
    order: 50,
    summary,
    mount,
    onShow: expand,
  });
  undock();
  window.addEventListener(UI_MODE_EVENT, (event) => {
    if (event?.detail?.mode === 'mobile') undock();
  });
  const panel = byId(PANEL_ID);
  if (panel && typeof MutationObserver === 'function') {
    // The tile names the picked item; the card comes and goes inside. Lists
    // in the panel change often, so the tile refreshes at most twice a second.
    let pending = 0;
    const refresh = () => {
      if (pending) return;
      pending = setTimeout(() => {
        pending = 0;
        page.notify();
      }, 500);
    };
    new MutationObserver(refresh).observe(panel, {
      childList: true,
      subtree: true,
    });
  }
  return page;
}
