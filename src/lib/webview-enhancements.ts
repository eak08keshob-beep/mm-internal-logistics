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
 * 2. Installs a same-origin Stale-While-Revalidate fetch cache (L1 RAM + L2 Cache API) for read-only /api/* and exact-keyed Next.js RSC navigations, with automatic invalidation on mutations, sync clicks, or logout.
 * 3. Pre-warms heavy dashboard endpoints and route prefetches in the background after landing.
 * 4. Measures CSS `env(safe-area-inset-bottom)` so React Native never double-pads bottom space.
 * 5. Watches DOM & SPA route transitions to report `hasTabBar`, active `pathname`, and role-permitted tabs.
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

  // ---- Stale-While-Revalidate Fetch Accelerator & Pre-Warmer ----
  var API_CACHE_NAME = 'mm-api-swr-v1';
  var API_TTL_MS = 120000;
  var RSC_TTL_MS = 90000;
  var REVALIDATE_AFTER_MS = 8000;
  var MAX_ENTRIES = 45;

  var ramApiCache = new Map();
  var rscCache = new Map();
  var inFlightRevalidate = new Map();
  var bypassUntil = 0;
  var activeNavCount = 0;
  var warmedOnce = false;

  function postNavBusy(busy) {
    if (window.ReactNativeWebView) {
      try {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: '__mm_nav_state', busy: !!busy }));
      } catch (e) {}
    }
  }

  function wipeAllCaches() {
    ramApiCache.clear();
    rscCache.clear();
    bypassUntil = Date.now() + 3000;
    try {
      if (window.caches) window.caches.delete(API_CACHE_NAME).catch(function () {});
    } catch (e) {}
  }

  function invalidateForMutation() {
    ramApiCache.clear();
    rscCache.clear();
    bypassUntil = Date.now() + 3000;
    try {
      if (window.caches) window.caches.delete(API_CACHE_NAME).catch(function () {});
    } catch (e) {}
  }

  function normalizeHeaders(input, init) {
    var out = {};
    function absorb(h) {
      if (!h) return;
      if (typeof h.forEach === 'function') {
        h.forEach(function (v, k) { out[String(k).toLowerCase()] = String(v); });
      } else if (Array.isArray(h)) {
        for (var i = 0; i < h.length; i++) {
          if (h[i] && h[i].length >= 2) out[String(h[i][0]).toLowerCase()] = String(h[i][1]);
        }
      } else if (typeof h === 'object') {
        var keys = Object.keys(h);
        for (var j = 0; j < keys.length; j++) out[keys[j].toLowerCase()] = String(h[keys[j]]);
      }
    }
    if (typeof Request !== 'undefined' && input instanceof Request) absorb(input.headers);
    if (init && init.headers) absorb(init.headers);
    return out;
  }

  function isExcludedApiPath(pathname, search) {
    if (
      pathname.indexOf('/api/auth') === 0 ||
      pathname.indexOf('/api/logistics/login') === 0 ||
      pathname.indexOf('/api/logistics/logout') === 0 ||
      pathname.indexOf('/api/logistics/session') === 0 ||
      pathname.indexOf('/api/stream') === 0 ||
      pathname.indexOf('/api/events') === 0
    ) {
      return true;
    }
    if (search && (search.indexOf('refresh=') !== -1 || search.indexOf('live=') !== -1)) return true;
    return false;
  }

  function stripRscParam(search) {
    if (!search) return '';
    try {
      var sp = new URLSearchParams(search);
      sp.delete('_rsc');
      var s = sp.toString();
      return s ? '?' + s : '';
    } catch (e) {
      return search;
    }
  }

  function pruneMap(map) {
    if (map.size <= MAX_ENTRIES) return;
    var firstKey = map.keys().next().value;
    if (firstKey !== undefined) map.delete(firstKey);
  }

  function buildResponseFromEntry(entry) {
    return new Response(entry.buf.slice(0), {
      status: entry.status,
      statusText: entry.statusText,
      headers: new Headers(entry.headersArr),
    });
  }

  function extractHeadersArray(res) {
    var arr = [];
    res.headers.forEach(function (v, k) { arr.push([k, v]); });
    return arr;
  }

  if (typeof window.fetch === 'function') {
    var origFetch = window.fetch.bind(window);

    function saveApiL2(cacheUrl, resClone) {
      try {
        if (!window.caches) return;
        window.caches.open(API_CACHE_NAME).then(function (cache) {
          var headers = new Headers(resClone.headers);
          headers.set('x-mm-cached-at', String(Date.now()));
          headers.delete('cache-control');
          var wrapped = new Response(resClone.body, {
            status: resClone.status,
            statusText: resClone.statusText,
            headers: headers,
          });
          cache.put(cacheUrl, wrapped).catch(function () {});
        }).catch(function () {});
      } catch (e) {}
    }

    function readApiL2(cacheUrl) {
      try {
        if (!window.caches) return Promise.resolve(null);
        return window.caches.open(API_CACHE_NAME).then(function (cache) {
          return cache.match(cacheUrl);
        }).then(function (match) {
          if (!match) return null;
          var ts = Number(match.headers.get('x-mm-cached-at') || '0');
          if (!ts || Date.now() - ts > 180000) return null;
          return { res: match, ts: ts };
        }).catch(function () { return null; });
      } catch (e) {
        return Promise.resolve(null);
      }
    }

    function networkFetchAndStoreApi(key, urlHref, inputForFetch, initForFetch) {
      if (inFlightRevalidate.has(key)) return inFlightRevalidate.get(key);
      var p = origFetch(inputForFetch, initForFetch).then(function (res) {
        if (res.status === 401 || res.status === 403 || (res.url && res.url.indexOf('/login') !== -1)) {
          wipeAllCaches();
          return res;
        }
        var ct = (res.headers.get('content-type') || '').toLowerCase();
        if (res.ok && ct.indexOf('text/event-stream') === -1) {
          var cloneForL2 = res.clone();
          res.clone().arrayBuffer().then(function (buf) {
            pruneMap(ramApiCache);
            ramApiCache.set(key, {
              buf: buf,
              status: res.status,
              statusText: res.statusText,
              headersArr: extractHeadersArray(res),
              ts: Date.now(),
            });
            saveApiL2(urlHref, cloneForL2);
          }).catch(function () {});
        }
        return res;
      }).finally(function () {
        inFlightRevalidate.delete(key);
      });
      inFlightRevalidate.set(key, p);
      return p;
    }

    function networkFetchAndStoreRsc(rscKey, urlHref, inputForFetch, initForFetch, trackBusy) {
      if (inFlightRevalidate.has('rsc:' + rscKey)) return inFlightRevalidate.get('rsc:' + rscKey);
      if (trackBusy) {
        activeNavCount++;
        postNavBusy(true);
      }
      var p = origFetch(inputForFetch, initForFetch).then(function (res) {
        if (res.status === 401 || res.status === 403 || (res.url && res.url.indexOf('/login') !== -1)) {
          wipeAllCaches();
          return res;
        }
        if (res.ok) {
          res.clone().arrayBuffer().then(function (buf) {
            pruneMap(rscCache);
            rscCache.set(rscKey, {
              buf: buf,
              status: res.status,
              statusText: res.statusText,
              headersArr: extractHeadersArray(res),
              ts: Date.now(),
            });
          }).catch(function () {});
        }
        return res;
      }).finally(function () {
        inFlightRevalidate.delete('rsc:' + rscKey);
        if (trackBusy) {
          activeNavCount = Math.max(0, activeNavCount - 1);
          if (activeNavCount === 0) postNavBusy(false);
        }
      });
      inFlightRevalidate.set('rsc:' + rscKey, p);
      return p;
    }

    window.fetch = function (input, init) {
      try {
        var rawUrl = typeof input === 'string' ? input : (input && input.url ? input.url : '');
        var u = new URL(rawUrl, window.location.origin);
        var method = ((init && init.method) || (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET') || 'GET').toUpperCase();

        if (u.origin !== window.location.origin) {
          return origFetch(input, init);
        }

        if (method !== 'GET') {
          if (u.pathname.indexOf('/api/logistics/logout') === 0) {
            wipeAllCaches();
          } else {
            invalidateForMutation();
          }
          return origFetch(input, init);
        }

        var reqHeaders = normalizeHeaders(input, init);
        var accept = (reqHeaders['accept'] || '').toLowerCase();
        if (accept.indexOf('text/event-stream') !== -1) {
          return origFetch(input, init);
        }

        var now = Date.now();
        var allowCache = now >= bypassUntil;

        // 1. Accelerate read-only /api/* GET calls with SWR (L1 RAM + L2 Cache API)
        if (u.pathname.indexOf('/api/') === 0 && !isExcludedApiPath(u.pathname, u.search)) {
          var apiKey = u.pathname + u.search;
          if (allowCache) {
            var hit = ramApiCache.get(apiKey);
            if (hit && now - hit.ts < API_TTL_MS) {
              if (now - hit.ts > REVALIDATE_AFTER_MS) {
                origFetch(u.href, { method: 'GET', credentials: 'include' }).then(function (bgRes) {
                  if (bgRes.ok) {
                    var cl = bgRes.clone();
                    bgRes.clone().arrayBuffer().then(function (buf) {
                      pruneMap(ramApiCache);
                      ramApiCache.set(apiKey, {
                        buf: buf,
                        status: bgRes.status,
                        statusText: bgRes.statusText,
                        headersArr: extractHeadersArray(bgRes),
                        ts: Date.now(),
                      });
                      saveApiL2(u.href, cl);
                    }).catch(function () {});
                  }
                }).catch(function () {});
              }
              return Promise.resolve(buildResponseFromEntry(hit));
            }
            return readApiL2(u.href).then(function (l2) {
              if (l2) {
                if (now - l2.ts > REVALIDATE_AFTER_MS) {
                  origFetch(u.href, { method: 'GET', credentials: 'include' }).then(function (bgRes) {
                    if (bgRes.ok) {
                      var cl = bgRes.clone();
                      bgRes.clone().arrayBuffer().then(function (buf) {
                        pruneMap(ramApiCache);
                        ramApiCache.set(apiKey, {
                          buf: buf,
                          status: bgRes.status,
                          statusText: bgRes.statusText,
                          headersArr: extractHeadersArray(bgRes),
                          ts: Date.now(),
                        });
                        saveApiL2(u.href, cl);
                      }).catch(function () {});
                    }
                  }).catch(function () {});
                }
                return l2.res;
              }
              return networkFetchAndStoreApi(apiKey, u.href, input, init);
            });
          }
          return networkFetchAndStoreApi(apiKey, u.href, input, init);
        }

        // 2. Accelerate exact-keyed Next.js RSC navigations (zero hydration tree mismatch)
        var isRscNav = reqHeaders['rsc'] === '1' && reqHeaders['next-router-prefetch'] !== '1' && u.pathname !== '/login';
        if (isRscNav) {
          var rscKey =
            u.pathname +
            stripRscParam(u.search) +
            '||' +
            (reqHeaders['next-router-state-tree'] || '') +
            '||' +
            (reqHeaders['next-url'] || '');
          if (allowCache) {
            var rscHit = rscCache.get(rscKey);
            if (rscHit && now - rscHit.ts < RSC_TTL_MS) {
              if (now - rscHit.ts > REVALIDATE_AFTER_MS) {
                var bgHeaders = Object.assign({}, reqHeaders);
                origFetch(u.href, { method: 'GET', headers: bgHeaders, credentials: 'include' }).then(function (bgRes) {
                  if (bgRes.ok) {
                    bgRes.clone().arrayBuffer().then(function (buf) {
                      pruneMap(rscCache);
                      rscCache.set(rscKey, {
                        buf: buf,
                        status: bgRes.status,
                        statusText: bgRes.statusText,
                        headersArr: extractHeadersArray(bgRes),
                        ts: Date.now(),
                      });
                    }).catch(function () {});
                  }
                }).catch(function () {});
              }
              return Promise.resolve(buildResponseFromEntry(rscHit));
            }
          }
          return networkFetchAndStoreRsc(rscKey, u.href, input, init, true);
        }
      } catch (e) {}

      return origFetch(input, init);
    };

    document.addEventListener('click', function (ev) {
      var target = ev.target && ev.target.closest ? ev.target.closest('button') : null;
      if (target) {
        var txt = (target.textContent || '').trim();
        if (/sync|refresh|reload/i.test(txt)) {
          invalidateForMutation();
        }
      }
    }, true);
  }

  function warmWorkspace(pathname) {
    if (warmedOnce) return;
    if (!pathname || pathname === '/login' || pathname.indexOf('/shop') === 0 || pathname.indexOf('/contractor') === 0) return;
    warmedOnce = true;

    setTimeout(function () {
      var warmDocs = ['/', '/shipments', '/jobs', '/stock', '/stock/devices'];
      var head = document.head || document.documentElement;
      if (head) {
        for (var i = 0; i < warmDocs.length; i++) {
          var href = warmDocs[i];
          if (href === pathname) continue;
          if (!document.querySelector('link[data-mm-prefetch="' + href + '"]')) {
            var ln = document.createElement('link');
            ln.rel = 'prefetch';
            ln.as = 'document';
            ln.href = href;
            ln.setAttribute('data-mm-prefetch', href);
            head.appendChild(ln);
          }
        }
      }

      var warmApis = [
        '/api/logistics/me',
        '/api/sheets',
        '/api/cancelled',
        '/api/stock/devices',
        '/api/part-requests',
      ];
      warmApis.forEach(function (apiPath, idx) {
        setTimeout(function () {
          if (window.location.pathname === '/login') return;
          if (ramApiCache.has(apiPath)) return;
          fetch(apiPath, { method: 'GET', credentials: 'include' }).catch(function () {});
        }, 180 * idx);
      });
    }, 550);
  }

  // ---- Layout & Safe-Area Probe ----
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
    if (pathname === '/login') {
      wipeAllCaches();
      warmedOnce = false;
    } else {
      warmWorkspace(pathname);
    }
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
      postNavBusy(true);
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
