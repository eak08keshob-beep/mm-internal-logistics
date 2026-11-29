export interface TabNavItem {
  href: string
  label: string
}

export const DEFAULT_WORKSPACE_TABS: TabNavItem[] = [
  { href: '/', label: 'Home' },
  { href: '/shipments', label: 'Shipments' },
  { href: '/jobs', label: 'Repairs' },
]

// Routes where the workspace bottom bar should not appear (auth, kiosk, shop, public portals, print sheets)
const NON_WORKSPACE_PREFIXES = [
  '/login',
  '/clock/kiosk',
  '/contractor',
  '/complaint-intake',
  '/shop',
  '/device-labels',
  '/outsource-labels',
]

export function isWorkspaceRoute(pathname: string): boolean {
  if (!pathname) return false
  return !NON_WORKSPACE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  )
}

/**
 * Generates the WebView runtime enhancement script:
 * 1. Injects responsive mobile CSS fixes (PartsDock z-index below drawer, compact pill, overflow protection, Shipments toolbar wrap).
 * 2. Measures Android WebView CSS `env(safe-area-inset-bottom)` so React Native never double-pads bottom space.
 * 3. Watches DOM & SPA route transitions to report `hasTabBar`, active `pathname`, and role-permitted tabs.
 * 4. Opens the Hub drawer automatically when navigated back via fallback "Menu" tap.
 */
export function buildPreloadedScript(
  pushPayload: { token: string; platform: string } | null,
): string {
  const pushLine = pushPayload
    ? `window.__MM_PUSH_TOKEN__ = ${JSON.stringify(pushPayload)};`
    : ''

  return `
(function () {
  ${pushLine}
  if (window.__MM_ENHANCE_INSTALLED__) {
    if (typeof window.__MM_SYNC_LAYOUT__ === 'function') window.__MM_SYNC_LAYOUT__();
    return;
  }
  window.__MM_ENHANCE_INSTALLED__ = true;

  var STYLE_ID = 'mm-mobile-responsive-fixes';
  var CSS_TEXT = [
    '@media (max-width: 1023px) {',
    '  html, body { overflow-x: clip !important; }',
    '  button[aria-label^="Show part requests"] {',
    '    z-index: 25 !important;',
    '    right: 0.75rem !important;',
    '    bottom: calc(4.5rem + env(safe-area-inset-bottom, 0px)) !important;',
    '    padding: 0.375rem 0.65rem !important;',
    '    font-size: 0.75rem !important;',
    '    line-height: 1rem !important;',
    '    gap: 0.375rem !important;',
    '    max-width: calc(100vw - 1.5rem) !important;',
    '  }',
    '  div:has(> a[href="/shipments/outbound"]) {',
    '    flex-wrap: wrap !important;',
    '  }',
    '  html.mm-native-tabbar main {',
    '    padding-bottom: 1.5rem !important;',
    '  }',
    '  html.mm-native-tabbar button[aria-label^="Show part requests"],',
    '  html.mm-native-tabbar aside[aria-label="My part requests"] {',
    '    bottom: 0.75rem !important;',
    '  }',
    '}',
  ].join('\\n');

  function ensureStyles() {
    var parent = document.head || document.documentElement;
    if (!parent) return;
    if (!document.getElementById(STYLE_ID)) {
      var style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = CSS_TEXT;
      parent.appendChild(style);
    }
  }

  function measureSafeBottom() {
    if (!document.body) return null;
    var probe = document.createElement('div');
    probe.style.cssText =
      'position:fixed;bottom:0;left:0;height:0;padding-bottom:env(safe-area-inset-bottom,0px);pointer-events:none;visibility:hidden;';
    document.body.appendChild(probe);
    var val = parseFloat(window.getComputedStyle(probe).paddingBottom) || 0;
    probe.remove();
    return val;
  }

  function readQuickNav() {
    var nav = document.querySelector('nav[aria-label="Quick navigation"]');
    if (!nav) return { hasTabBar: false, tabs: null };
    var rect = nav.getBoundingClientRect();
    var visible = rect.height > 10 && window.getComputedStyle(nav).display !== 'none';
    if (!visible) return { hasTabBar: false, tabs: null };
    var links = nav.querySelectorAll('a[href]');
    var tabs = [];
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
      var href = a.getAttribute('href') || '';
      var label = (a.textContent || '').trim();
      if (href && label) tabs.push({ href: href, label: label });
    }
    return { hasTabBar: true, tabs: tabs.length ? tabs : null };
  }

  function tryOpenPendingMenu(nav) {
    try {
      if (window.sessionStorage.getItem('__mm_open_menu') === '1' && nav) {
        var menuBtn = nav.querySelector('button');
        if (menuBtn) {
          window.sessionStorage.removeItem('__mm_open_menu');
          menuBtn.click();
        }
      }
    } catch (e) {}
  }

  var lastSig = '';
  var syncTimer = null;

  function syncLayout() {
    ensureStyles();
    var safeBottom = measureSafeBottom();
    var navInfo = readQuickNav();
    var pathname = window.location.pathname || '/';
    var nav = document.querySelector('nav[aria-label="Quick navigation"]');
    if (navInfo.hasTabBar) {
      document.documentElement.classList.remove('mm-native-tabbar');
      tryOpenPendingMenu(nav);
    } else {
      document.documentElement.classList.add('mm-native-tabbar');
    }
    var payload = {
      type: '__mm_layout_state',
      pathname: pathname,
      hasTabBar: navInfo.hasTabBar,
      safeBottom: safeBottom,
      tabs: navInfo.tabs,
    };
    var sig = JSON.stringify(payload);
    if (sig !== lastSig && window.ReactNativeWebView) {
      lastSig = sig;
      window.ReactNativeWebView.postMessage(sig);
    }
  }

  function scheduleSync() {
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(syncLayout, 40);
  }

  window.__MM_SYNC_LAYOUT__ = function () {
    lastSig = '';
    syncLayout();
  };

  window.__MM_NAVIGATE__ = function (href, openMenuAfter) {
    try {
      if (openMenuAfter) {
        window.sessionStorage.setItem('__mm_open_menu', '1');
      } else {
        window.sessionStorage.removeItem('__mm_open_menu');
      }
    } catch (e) {}
    var existing = document.querySelector('a[href="' + href + '"]');
    if (existing) {
      existing.click();
    } else {
      window.location.assign(href);
    }
  };

  var origPush = history.pushState;
  history.pushState = function () {
    var ret = origPush.apply(this, arguments);
    scheduleSync();
    return ret;
  };
  var origReplace = history.replaceState;
  history.replaceState = function () {
    var ret = origReplace.apply(this, arguments);
    scheduleSync();
    return ret;
  };
  window.addEventListener('popstate', scheduleSync);

  function attachObserver() {
    syncLayout();
    if (!document.body) return;
    if (!window.__MM_MUTATION_OBS__) {
      var obs = new MutationObserver(scheduleSync);
      obs.observe(document.body, { childList: true, subtree: true });
      window.__MM_MUTATION_OBS__ = obs;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', attachObserver);
  } else {
    attachObserver();
  }
  window.addEventListener('load', syncLayout);
})();
true;
`
}
