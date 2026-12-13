/* Butoni "Shkarko aplikacionin" – instalimi si app në telefon, tablet dhe kompjuter. */
(function () {
  if (window.msoInstall || window.top !== window.self) return;
  var me = document.currentScript || document.querySelector('script[data-mso-install]');
  var opt = function (k, d) { return (me && me.getAttribute('data-' + k)) || d; };
  var standalone = window.navigator.standalone === true ||
    ['standalone', 'fullscreen', 'minimal-ui'].some(function (m) { return window.matchMedia && matchMedia('(display-mode: ' + m + ')').matches; }) ||
    document.referrer.indexOf('android-app://') === 0;
  var KEY = 'mso_install_hide', deferred = window.__msoBIP || null, root = null, shadow = null;
  var ua = navigator.userAgent;
  var ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  var android = /Android/.test(ua);

  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
  function sq() { return (opt('lang', '') || document.documentElement.lang || 'sq').toLowerCase().indexOf('sq') === 0; }
  function T() {
    return sq() ? {
      btn: 'Mbaje si APP', close: 'Mbyll', title: 'Shkarko si aplikacion', now: 'Instalo tani',
      done: 'Pas instalimit, ikona shfaqet te ekrani i pajisjes dhe hapet si aplikacion. Nëse e ke instaluar, hape nga ikona.',
      copy: 'Kopjo linkun', copied: 'Linku u kopjua',
      inapp: ['Kjo faqe është hapur brenda një aplikacioni tjetër.', 'Shtyp ⋯ dhe zgjidh “Hape në shfletues” (Safari ose Chrome), ose kopjo linkun.', 'Pastaj shtyp përsëri “Mbaje si APP”.'],
      iosSafari: ['Shtyp butonin Ndaje (katrori me shigjetë lart) poshtë ose sipër ekranit.', 'Zgjidh “Add to Home Screen” (Shto në ekranin bazë).', 'Shtyp “Add” (Shto).'],
      iosOther: ['Shtyp butonin Ndaje (katrori me shigjetë lart) pranë adresës.', 'Zgjidh “Add to Home Screen” (Shto në ekranin bazë).', 'Nëse nuk del, hape faqen në Safari dhe bëj të njëjtat hapa.'],
      samsung: ['Shtyp menynë ☰ poshtë.', 'Zgjidh “Shto faqen te” → “Ekrani bazë”.', 'Konfirmo me “Shto”.'],
      android: ['Shtyp menynë ⋮ të shfletuesit.', 'Zgjidh “Instalo aplikacionin” ose “Shto në ekranin kryesor”.', 'Konfirmo me “Instalo”.'],
      edge: ['Hap menynë ⋯ lart djathtas.', 'Zgjidh “Apps” → “Install this site as an app”.', 'Konfirmo me “Install”.'],
      chrome: ['Shtyp ikonën e instalimit në fund të shiritit të adresës, ose hap menynë ⋮.', 'Zgjidh “Cast, save and share” → “Install page as app”.', 'Konfirmo me “Install”.'],
      mac: ['Në Safari hap menynë “File”.', 'Zgjidh “Add to Dock”.', 'Konfirmo me “Add”.'],
      other: ['Ky shfletues nuk e instalon faqen si aplikacion.', 'Hape faqen në Chrome ose Edge.', 'Pastaj shtyp përsëri “Mbaje si APP”.']
    } : {
      btn: 'Get the app', close: 'Close', title: 'Install as an app', now: 'Install now',
      done: 'Once installed, the icon appears on your device and opens like an app. If you already installed it, open it from the icon.',
      copy: 'Copy link', copied: 'Link copied',
      inapp: ['This page is open inside another app.', 'Tap ⋯ and choose “Open in browser” (Safari or Chrome), or copy the link.', 'Then tap “Get the app” again.'],
      iosSafari: ['Tap the Share button (square with an up arrow).', 'Choose “Add to Home Screen”.', 'Tap “Add”.'],
      iosOther: ['Tap the Share button next to the address.', 'Choose “Add to Home Screen”.', 'If it is missing, open the page in Safari and repeat.'],
      samsung: ['Tap the ☰ menu.', 'Choose “Add page to” → “Home screen”.', 'Confirm with “Add”.'],
      android: ['Open the browser menu ⋮.', 'Choose “Install app” or “Add to Home screen”.', 'Confirm with “Install”.'],
      edge: ['Open the ⋯ menu.', 'Choose “Apps” → “Install this site as an app”.', 'Confirm with “Install”.'],
      chrome: ['Click the install icon in the address bar, or open the ⋮ menu.', 'Choose “Cast, save and share” → “Install page as app”.', 'Confirm with “Install”.'],
      mac: ['In Safari open the “File” menu.', 'Choose “Add to Dock”.', 'Confirm with “Add”.'],
      other: ['This browser cannot install the page as an app.', 'Open it in Chrome or Edge.', 'Then tap “Get the app” again.']
    };
  }
  function kind() {
    if (/FBAN|FBAV|FB_IAB|Instagram|musical_ly|BytedanceWebview|TikTok|Snapchat|; wv\)/.test(ua)) return 'inapp';
    if (ios) return /CriOS|FxiOS|EdgiOS|OPiOS|GSA/.test(ua) ? 'iosOther' : 'iosSafari';
    if (android) return /SamsungBrowser/.test(ua) ? 'samsung' : 'android';
    if (/Edg\//.test(ua)) return 'edge';
    if (/Chrome\//.test(ua)) return 'chrome';
    if (/Safari\//.test(ua) && /Macintosh/.test(ua)) return 'mac';
    return 'other';
  }

  function mount() {
    if (root) return;
    root = document.createElement('div');
    root.id = 'mso-install';
    shadow = root.attachShadow ? root.attachShadow({ mode: 'open' }) : root;
    var bottom = parseInt(opt('bottom', '16'), 10), mbottom = parseInt(opt('bottom-mobile', String(bottom)), 10);
    var color = opt('color', '#1f2a44'), side = opt('side', 'left') === 'right' ? 'right' : 'left';
    var css = document.createElement('style');
    css.textContent =
      '*{box-sizing:border-box;margin:0;padding:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;line-height:1.4;letter-spacing:normal;text-transform:none}' +
      '.pill{position:fixed;z-index:2147483000;' + side + ':12px;bottom:calc(' + bottom + 'px + env(safe-area-inset-bottom,0px));display:flex;align-items:center;background:' + color + ';color:#fff;border-radius:999px;box-shadow:0 6px 20px rgba(0,0,0,.28);border:1px solid rgba(255,255,255,.35)}' +
      '.pill button{background:none;border:0;color:inherit;cursor:pointer;font-size:12px}' +
      '.go{display:flex;align-items:center;gap:6px;padding:4px 4px 4px 5px;font-weight:600}' +
      '.go img{width:20px;height:20px;border-radius:6px;background:#fff}' +
      '.x{padding:4px 9px 4px 4px;opacity:.75;font-size:14px!important}' +
      '@media(max-width:768px){.pill{bottom:calc(' + mbottom + 'px + env(safe-area-inset-bottom,0px))}.go{font-size:11px!important}}' +
      '.back{position:fixed;inset:0;z-index:2147483001;background:rgba(0,0,0,.55);display:flex;align-items:flex-end;justify-content:center}' +
      '@media(min-width:600px){.back{align-items:center}}' +
      '.card{width:100%;max-width:420px;max-height:90vh;overflow:auto;background:#fff;color:#1b1b1b;border-radius:18px 18px 0 0;padding:18px 18px calc(18px + env(safe-area-inset-bottom,0px));text-align:left}' +
      '@media(min-width:600px){.card{border-radius:18px}}' +
      '.head{display:flex;gap:12px;align-items:center;margin-bottom:12px}.head img{width:56px;height:56px;border-radius:14px;border:1px solid #e5e5e5}' +
      '.head b{display:block;font-size:17px}.head span{font-size:13px;color:#666}' +
      'ol{padding-left:22px;font-size:15px}li{margin:7px 0}p{font-size:13px;color:#666;margin-top:10px}' +
      '.act{display:block;width:100%;margin-top:12px;padding:13px;border:0;border-radius:12px;font-size:15px;font-weight:700;cursor:pointer;background:' + color + ';color:#fff}' +
      '.act.alt{background:#eee;color:#222}';
    shadow.appendChild(css);
    document.body.appendChild(root);
  }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
  function icon() { var i = el('img'); i.src = opt('icon', '/favicon.ico'); i.alt = ''; return i; }
  function removePill() { var p = shadow && shadow.querySelector('.pill'); if (p) p.remove(); }
  function pill() {
    if (standalone || (own && nativeReady)) return;
    var until = +store(KEY) || 0;
    if (until > Date.now()) return;
    mount();
    if (shadow.querySelector('.pill')) return;
    var t = T(), p = el('div', 'pill'), go = el('button', 'go'), x = el('button', 'x', '×');
    go.type = x.type = 'button';
    go.appendChild(icon()); go.appendChild(el('span', '', t.btn));
    x.setAttribute('aria-label', t.close);
    go.onclick = install;
    x.onclick = function () { store(KEY, String(Date.now() + 14 * 864e5)); removePill(); };
    p.appendChild(go); p.appendChild(x); shadow.appendChild(p);
    /* Nuk mbulon kuti të tjera të faqes (p.sh. gjendjen e porosisë). */
    var avoid = opt('avoid', '');
    if (avoid) { var hide = function () { p.style.display = document.querySelector(avoid) ? 'none' : ''; }; hide(); setInterval(hide, 1000); }
  }
  function panel() {
    mount();
    var old = shadow.querySelector('.back'); if (old) old.remove();
    var t = T(), k = kind(), back = el('div', 'back'), card = el('div', 'card'), head = el('div', 'head'), name = el('div');
    card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true'); card.setAttribute('aria-label', t.title);
    name.appendChild(el('b', '', opt('name', document.title))); name.appendChild(el('span', '', t.title));
    head.appendChild(icon()); head.appendChild(name); card.appendChild(head);
    var ol = el('ol'); t[k].forEach(function (s) { ol.appendChild(el('li', '', s)); }); card.appendChild(ol);
    if (k !== 'inapp' && k !== 'other') card.appendChild(el('p', '', t.done));
    if (k === 'inapp' || k === 'other') {
      var c = el('button', 'act', t.copy); c.type = 'button';
      c.onclick = function () { if (navigator.clipboard) navigator.clipboard.writeText(location.origin + '/#shkarko').then(function () { c.textContent = t.copied; }); };
      card.appendChild(c);
    }
    var close = el('button', 'act alt', t.close); close.type = 'button';
    close.onclick = function () { back.remove(); };
    back.onclick = function (e) { if (e.target === back) back.remove(); };
    card.appendChild(close); back.appendChild(card); shadow.appendChild(back);
  }
  function install() {
    /* Ngjarja mund të jetë kapur nga kodi i hershëm në <head> (window.__msoBIP). */
    var d = deferred || window.__msoBIP;
    if (!d) return panel();
    deferred = null; window.__msoBIP = null;
    var shown;
    try { shown = d.prompt(); } catch (e) { return panel(); }
    if (shown && shown.catch) shown.catch(function () { panel(); });
    d.userChoice.then(function (r) { if (r && r.outcome === 'accepted') removePill(); }, function () {});
  }
  /* Linku …/#shkarko hap udhëzimet edhe nëse butoni është mbyllur. */
  function fromHash() {
    if (location.hash !== '#shkarko' || standalone) return;
    store(KEY, '0'); pill();
    if (deferred) { mount(); panelNow(); } else panel();
  }
  function panelNow() {
    panel();
    var t = T(), card = shadow.querySelector('.card'), b = el('button', 'act', t.now); b.type = 'button';
    b.onclick = function () { shadow.querySelector('.back').remove(); install(); };
    card.insertBefore(b, card.children[1]);
  }

  /* data-native="own": faqja ka banerin e vet për Android/Chrome, ndaj ky buton tërhiqet atje. */
  var own = opt('native', '') === 'own', nativeReady = !!deferred;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferred = window.__msoBIP = e; nativeReady = true; if (own) removePill(); });
  window.addEventListener('appinstalled', function () { deferred = window.__msoBIP = null; store(KEY, String(Date.now() + 365 * 864e5)); removePill(); });
  window.addEventListener('hashchange', fromHash);
  window.msoInstall = install;
  function start() { setTimeout(function () { pill(); fromHash(); }, 1200); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
