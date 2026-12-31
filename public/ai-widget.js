/**
 * Preyone AI support widget. Zero dependencies. Shadow DOM so host CSS cannot leak in.
 *
 * <script src="https://app.preyone.com/ai-widget.js" data-site="wifi" async></script>
 */
(function () {
  if (window.__PREYONE_AI_WIDGET__) return;
  window.__PREYONE_AI_WIDGET__ = true;

  var script = document.currentScript;
  var site = (script && script.getAttribute('data-site')) || 'preyone';
  var explicitApi = script && script.getAttribute('data-api');
  var storageKey = 'preyone-ai:' + site;

  var STARTERS = {
    wifi: ['How do I reconnect after buying a voucher?', 'My voucher code is not working', 'What Wi-Fi packages are available?', 'How do I buy a voucher?'],
    starlink: ['What Starlink plans do you offer?', 'How much is Residential Lite?', 'How do I pay my Starlink bill?', 'Contact Starlink support'],
    pos: ['How do I sign in to the till?', 'I forgot my PIN', 'How do I close a shift?', 'Contact support'],
    invoice: ['Create an invoice', 'Draft a quote', 'How do I record a payment?', 'Help with an invoice field'],
    app: ['What is the Preyone app gateway?', 'I cannot sign in', 'Which module do I need?', 'Contact support'],
    transit: ['What is the transit staff portal?', 'Where do I sign in?', 'Help with my shift', 'How do I contact support?'],
    homeautomate: ['What is Preyone Home Automation?', 'Help with a device or scene', 'Where do I start?', 'How do I contact support?'],
    preyone: ['Which Preyone service do I need?', 'How do I buy Wi-Fi?', 'What Starlink plans are available?', 'Contact support'],
    all: ['How do I contact support?', 'Which Preyone site should I use?']
  };
  var PROFILE_DEFAULTS = {
    wifi: { name: 'UltraNet Wi-Fi Assistant', role: 'Wi-Fi voucher & captive portal help' },
    starlink: { name: 'Starlink Support Assistant', role: 'Plans, billing & Preyone Payment' },
    pos: { name: 'POS Assistant', role: 'Till, shifts & staff help' },
    invoice: { name: 'Invoice Assistant', role: 'Draft invoices & workspace help' },
    app: { name: 'Preyone App Assistant', role: 'Gateway & workspace access' },
    transit: { name: 'Transit Assistant', role: 'Staff portal & shift help' },
    homeautomate: { name: 'Home Automation Assistant', role: 'Smart home dashboard help' },
    preyone: { name: 'Preyone Guide', role: 'Find the right Preyone service' },
    all: { name: 'Preyone Assistant', role: 'Preyone support' }
  };
  var profile = PROFILE_DEFAULTS[site] || PROFILE_DEFAULTS.preyone;

  function logoUrls() {
    var primary = null;
    try {
      if (script && script.src) primary = new URL('/boot-mark.png', script.src).toString();
    } catch (err) { /* fall through */ }
    if (!primary) primary = location.origin + '/boot-mark.png';
    return { primary: primary, fallback: 'https://preyone.com/boot-mark.png' };
  }

  function logoMark(sizeClass) {
    var urls = logoUrls();
    return '<span class="markbox ' + sizeClass + '" aria-hidden="true">'
      + '<span class="ring"></span>'
      + '<span class="core"><img class="logo-img" src="' + urls.primary + '" data-fallback-src="' + urls.fallback + '" alt="" decoding="async"><span class="fallback">P</span></span>'
      + '</span>';
  }

  function apiBase() {
    if (explicitApi) return explicitApi.replace(/\/chat$/, '');
    var host = (location.hostname || '').toLowerCase();
    var sameStack = host === 'localhost' || host === '127.0.0.1' || /(^|\.)preyone\.com$/.test(host);
    if (sameStack && (location.protocol === 'http:' || location.protocol === 'https:')) return location.origin + '/api/ai-support';
    if (script && script.src) return new URL('/api/ai-support', script.src).toString();
    return '/api/ai-support';
  }
  function apiUrl() { return apiBase() + '/chat'; }
  function profileUrl() { return apiBase() + '/profile?site_id=' + encodeURIComponent(site); }

  function loadHistory() {
    try {
      var parsed = JSON.parse(sessionStorage.getItem(storageKey) || '[]');
      return Array.isArray(parsed) ? parsed.slice(-30) : [];
    } catch (err) {
      return [];
    }
  }

  function saveHistory(items) {
    try { sessionStorage.setItem(storageKey, JSON.stringify(items.slice(-30))); } catch (err) { /* private mode */ }
  }

  var host = document.createElement('div');
  host.id = 'preyone-ai-widget';
  var root = host.attachShadow({ mode: 'open' });
  document.body.appendChild(host);

  var style = document.createElement('style');
  style.textContent = [
    ':host{all:initial;position:fixed;right:20px;bottom:20px;z-index:2147483000;font-family:Inter,Segoe UI,system-ui,sans-serif;}',
    '.launcher{position:relative;width:58px;height:58px;border:0;border-radius:50%;cursor:pointer;background:transparent;padding:0;display:block;transition:transform .25s ease;}',
    '.launcher:hover{transform:translateY(-3px) scale(1.06);}',
    '.launcher:focus-visible{outline:2px solid #00F0FF;outline-offset:3px;}',
    '.markbox{position:relative;border-radius:50%;flex:none;display:block;}',
    '.markbox--lg{width:58px;height:58px;}',
    '.markbox--sm{width:36px;height:36px;}',
    '.ring{position:absolute;inset:0;border-radius:50%;background:conic-gradient(from 0deg,#00F0FF,#7BE0FF,#6A0DAD,#FF00FF,#00F0FF);animation:py-spin 5s linear infinite;box-shadow:0 0 18px rgba(0,212,255,.30),0 10px 28px rgba(0,0,0,.45);}',
    '.core{position:absolute;inset:3px;border-radius:50%;background:#05060F;display:flex;align-items:center;justify-content:center;overflow:hidden;}',
    '.markbox--sm .core{inset:2px;}',
    '.core img{display:block;width:58%;height:58%;object-fit:contain;animation:py-pulse 1.5s ease-in-out infinite;}',
    '.fallback{display:none;color:#00F0FF;font-weight:800;line-height:1;}',
    '.markbox--lg .fallback{font-size:24px;}',
    '.markbox--sm .fallback{font-size:16px;}',
    '.markbox.no-logo img{display:none;}',
    '.markbox.no-logo .fallback{display:block;}',
    '.pill{position:absolute;right:72px;top:50%;transform:translateY(-50%) translateX(6px);opacity:0;pointer-events:none;transition:opacity .18s ease,transform .18s ease;background:rgba(13,15,24,.92);border:1px solid rgba(255,255,255,.08);color:#fff;font-size:12px;font-weight:600;padding:7px 12px;border-radius:999px;white-space:nowrap;backdrop-filter:blur(8px);}',
    '.launcher:hover .pill,.launcher:focus-visible .pill{opacity:1;transform:translateY(-50%) translateX(0);}',
    '@keyframes py-spin{to{transform:rotate(360deg)}}',
    '@keyframes py-pulse{0%,100%{opacity:.65}50%{opacity:1}}',
    '@media (prefers-reduced-motion:reduce){.ring,.core img{animation:none}}',
    '.panel{position:absolute;right:0;bottom:72px;width:min(380px,calc(100vw - 32px));height:min(560px,calc(100vh - 120px));',
    'display:none;flex-direction:column;overflow:hidden;color:#f4f7fb;background:#0D0F18;',
    'border:1px solid rgba(255,255,255,.05);border-radius:18px;box-shadow:0 24px 60px rgba(0,0,0,.45),0 0 0 1px rgba(0,240,255,.08);}',
    '.panel.open{display:flex;}',
    '.head{display:flex;align-items:center;gap:10px;padding:14px 14px 12px;background:rgba(255,255,255,.03);border-bottom:1px solid rgba(255,255,255,.05);}',
    '.markbox--sm .ring{box-shadow:0 0 10px rgba(0,212,255,.22);}',
    '.head h2{margin:0;font-size:14px;letter-spacing:.2px;}',
    '.head p{margin:2px 0 0;font-size:11px;color:rgba(255,255,255,.62);}',
    '.grow{flex:1;}',
    '.icon-btn{border:0;background:transparent;color:#fff;cursor:pointer;font-size:18px;line-height:1;padding:4px;}',
    '.log{flex:1;overflow:auto;padding:14px;display:flex;flex-direction:column;gap:10px;}',
    '.bubble{max-width:88%;padding:10px 12px;border-radius:14px;font-size:13.5px;line-height:1.45;white-space:pre-wrap;word-break:break-word;}',
    '.bubble.user{align-self:flex-end;background:rgba(0,240,255,.14);border:1px solid rgba(0,240,255,.28);}',
    '.bubble.assistant{align-self:flex-start;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.05);}',
    '.meta{font-size:10px;color:rgba(255,255,255,.45);margin:-4px 0 2px 2px;}',
    '.sources{display:flex;flex-wrap:wrap;gap:4px;margin-top:8px;}',
    '.source{font-size:10px;color:#10B981;border:1px solid rgba(16,185,129,.35);border-radius:999px;padding:2px 7px;}',
    '.action{margin-top:10px;padding:10px;border-radius:12px;background:rgba(0,240,255,.06);border:1px solid rgba(0,240,255,.18);}',
    '.action-title{font-size:12px;font-weight:700;color:#00F0FF;margin-bottom:6px;}',
    '.action pre{margin:0;white-space:pre-wrap;font:inherit;font-size:12px;color:rgba(255,255,255,.82);}',
    '.action-btn{margin-top:8px;border:0;border-radius:10px;background:#00F0FF;color:#041016;font-weight:700;padding:8px 12px;cursor:pointer;font:inherit;font-size:12px;}',
    '.action-btn:disabled{opacity:.5;cursor:default;}',
    '.action-status{margin-top:6px;font-size:11px;color:rgba(255,255,255,.72);}',
    '.starters{display:flex;flex-direction:column;gap:8px;}',
    '.starter{text-align:left;cursor:pointer;color:#f4f7fb;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);border-radius:12px;padding:9px 10px;font:inherit;font-size:13px;}',
    '.starter:hover{border-color:rgba(0,240,255,.45);}',
    '.composer{display:flex;gap:8px;padding:12px;border-top:1px solid rgba(255,255,255,.05);}',
    'textarea{flex:1;resize:none;min-height:42px;max-height:96px;border-radius:12px;border:1px solid rgba(255,255,255,.08);background:rgba(255,255,255,.04);color:#fff;padding:10px;font:inherit;font-size:13px;}',
    'textarea:focus{outline:1px solid #00F0FF;}',
    '.send{border:0;border-radius:12px;background:#00F0FF;color:#041016;font-weight:700;padding:0 14px;cursor:pointer;}',
    '.send:disabled{opacity:.5;cursor:default;}',
    '.foot{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 12px 12px;font-size:11px;color:rgba(255,255,255,.5);}',
    '.wa{color:#10B981;text-decoration:none;font-weight:700;}',
    '.typing{font-size:12px;color:rgba(255,255,255,.55);}'
  ].join('');
  root.appendChild(style);

  var panel = document.createElement('section');
  panel.className = 'panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Preyone support chat');

  var head = document.createElement('div');
  head.className = 'head';
  head.innerHTML = logoMark('markbox--sm') + '<div class="grow"><h2 id="py-title">Preyone Support</h2><p id="py-sub">Answers only from Preyone records</p></div>';
  var close = document.createElement('button');
  close.className = 'icon-btn';
  close.type = 'button';
  close.setAttribute('aria-label', 'Close chat');
  close.textContent = '×';
  head.appendChild(close);

  var log = document.createElement('div');
  log.className = 'log';

  var composer = document.createElement('form');
  composer.className = 'composer';
  var input = document.createElement('textarea');
  input.rows = 1;
  input.maxLength = 1000;
  input.placeholder = 'Ask about this site…';
  input.setAttribute('aria-label', 'Message');
  var send = document.createElement('button');
  send.className = 'send';
  send.type = 'submit';
  send.textContent = 'Send';
  composer.appendChild(input);
  composer.appendChild(send);

  var foot = document.createElement('div');
  foot.className = 'foot';
  var powered = document.createElement('span');
  powered.textContent = 'Powered by Preyone AI';
  var wa = document.createElement('a');
  wa.className = 'wa';
  wa.href = 'https://wa.me/263771327202';
  wa.target = '_blank';
  wa.rel = 'noopener noreferrer';
  wa.textContent = 'WhatsApp support';
  foot.appendChild(powered);
  foot.appendChild(wa);

  panel.appendChild(head);
  panel.appendChild(log);
  panel.appendChild(composer);
  panel.appendChild(foot);

  var launcher = document.createElement('button');
  launcher.className = 'launcher';
  launcher.type = 'button';
  launcher.setAttribute('aria-label', 'Open Preyone support chat');
  launcher.innerHTML = logoMark('markbox--lg') + '<span class="pill">Preyone AI</span>';

  root.appendChild(panel);
  root.appendChild(launcher);

  // Logo: try the widget host's boot-mark, then preyone.com, then the P fallback.
  var logoImgs = root.querySelectorAll('.logo-img');
  for (var li = 0; li < logoImgs.length; li++) {
    (function (img) {
      function onError() {
        var fallbackSrc = img.getAttribute('data-fallback-src');
        if (fallbackSrc && img.src !== fallbackSrc) {
          img.src = fallbackSrc;
          return;
        }
        var mark = img.closest ? img.closest('.markbox') : null;
        if (mark) mark.classList.add('no-logo');
      }
      img.addEventListener('error', onError);
      if (img.complete && img.naturalWidth === 0 && img.src) onError();
    })(logoImgs[li]);
  }

  // Stack above an existing floating WhatsApp button instead of colliding with it.
  function viewportSize() {
    // clientWidth/clientHeight exclude the scrollbar; rect coordinates live in
    // that same space. innerWidth would push the widget a scrollbar-width left.
    var rootEl = document.documentElement;
    return {
      width: (rootEl && rootEl.clientWidth) || window.innerWidth,
      height: (rootEl && rootEl.clientHeight) || window.innerHeight
    };
  }

  function findWhatsAppFab() {
    if (typeof document === 'undefined' || !document.querySelectorAll) return null;
    var vp = viewportSize();
    var nodes = document.querySelectorAll('.whatsapp-fab, a[href*="wa.me"], a[href*="api.whatsapp.com"]');
    var best = null;
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var rect = el.getBoundingClientRect();
      if (!rect || rect.width < 32 || rect.height < 32) continue;
      if (window.getComputedStyle(el).position !== 'fixed') continue;
      if (rect.top < vp.height * 0.5) continue;
      if (rect.left < vp.width * 0.5) continue;
      if (!best || rect.bottom > best.bottom) best = rect;
    }
    return best;
  }

  function placeWidget() {
    try {
      var fab = findWhatsAppFab();
      if (!fab) {
        host.style.bottom = '';
        host.style.right = '';
        return;
      }
      var vp = viewportSize();
      host.style.bottom = Math.round(vp.height - fab.top + 14) + 'px';
      host.style.right = Math.max(0, Math.round(vp.width - fab.right)) + 'px';
    } catch (err) { /* page torn down — nothing to place */ }
  }

  placeWidget();
  [300, 1000, 2000, 4000].forEach(function (delay) { setTimeout(placeWidget, delay); });
  window.addEventListener('resize', placeWidget);
  if (typeof MutationObserver !== 'undefined' && document.body) {
    var observer = new MutationObserver(function () { placeWidget(); });
    observer.observe(document.body, { childList: true, subtree: true });
    setTimeout(function () { observer.disconnect(); }, 6000);
  }

  var history = loadHistory();
  var busy = false;

  function titleEl(){ return root.getElementById('py-title'); }
  function subEl(){ return root.getElementById('py-sub'); }
  function applyProfile(p){
    if(!p) return;
    profile = { name: p.name || profile.name, role: p.role || profile.role, greeting: p.greeting || profile.greeting, starters: p.starters || profile.starters, canCreateInvoice: !!p.canCreateInvoice };
    var t = titleEl(); if (t) t.textContent = profile.name;
    var sub = subEl(); if (sub) sub.textContent = profile.role || 'Preyone support';
  }
  function loadProfile(){
    fetch(profileUrl(), { headers: { 'Accept': 'application/json' } }).then(function(r){ return r.json(); }).then(function(p){ if(p && p.name){ applyProfile(p); render(); } }).catch(function(){});
  }

  function getAuthToken(){
    try {
      // Invoice uses gateway_token/admin_token; admin uses admin_token.
      return localStorage.getItem('gateway_token') || localStorage.getItem('admin_token') || '';
    } catch (e) { return ''; }
  }

  function actionCard(action){
    var wrap = document.createElement('div');
    wrap.className = 'action';
    var t = document.createElement('div');
    t.className = 'action-title';
    t.textContent = action.label || 'Proposed action';
    wrap.appendChild(t);
    var pre = document.createElement('pre');
    pre.textContent = summarizeDraftClient(action.draft);
    wrap.appendChild(pre);
    var status = document.createElement('div');
    status.className = 'action-status';
    if (action.type === 'create_invoice_draft') {
      var missing = (action.missing || []);
      if (missing.length === 0) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'action-btn';
        btn.textContent = action.draft && action.draft.docType === 'quote' ? 'Create quote' : 'Create invoice';
        btn.addEventListener('click', function(){ createInvoice(action, btn, status); });
        wrap.appendChild(btn);
      } else {
        status.textContent = 'Missing: ' + missing.join(', ') + '. Reply with the missing details and I will update the draft.';
      }
    }
    wrap.appendChild(status);
    return wrap;
  }

  function summarizeDraftClient(d){
    if(!d) return '';
    var total = 0;
    var lines = [];
    lines.push((d.docType === 'quote' ? 'Quote' : 'Invoice') + ' draft');
    lines.push('Customer: ' + (d.customerName || '(missing)'));
    lines.push('Currency: ' + (d.currency || 'USD'));
    if (d.issueDate) lines.push('Date: ' + d.issueDate);
    if (d.dueDate) lines.push('Due: ' + d.dueDate);
    lines.push('');
    lines.push('Items:');
    var items = d.items || [];
    if (!items.length) { lines.push('- (no items yet)'); }
    for (var i=0;i<items.length;i++){
      var it = items[i]; var qty = Number(it.qty||0); var price = Number(it.price||0); total += qty*price;
      lines.push((i+1)+'. '+it.description+' � '+qty+' x '+(d.currency||'USD')+' '+price.toFixed(2));
    }
    lines.push('');
    lines.push('Total: ' + (d.currency||'USD') + ' ' + total.toFixed(2));
    return lines.join('\n');
  }

  function createInvoice(action, btn, status){
    var token = getAuthToken();
    if (!token) { status.textContent = 'Sign in to the workspace first, then I can create it for you.'; return; }
    var d = action.draft || {};
    var items = (d.items || []).map(function(it){ return { description: String(it.description||'').trim(), qty: Number(it.qty||1), price: Number(it.price||0) }; }).filter(function(it){ return it.description; });
    if (!d.customerName || !items.length) { status.textContent = 'The draft is missing customer or items.'; return; }
    btn.disabled = true; status.textContent = 'Creating...';
    fetch(location.origin + '/api/pos/documents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
      body: JSON.stringify({
        docType: d.docType === 'quote' ? 'quote' : 'invoice',
        status: 'draft',
        currency: d.currency || 'USD',
        issueDate: d.issueDate || undefined,
        dueDate: d.dueDate || undefined,
        customer: { name: d.customerName },
        items: items
      })
    }).then(function(r){ return r.json().catch(function(){ return {}; }).then(function(body){ return { ok:r.ok, status:r.status, body:body }; }); })
      .then(function(res){
        if(!res.ok){
          var msg = (res.body && (res.body.error || res.body.message)) || ('Request failed ('+res.status+')');
          if (res.status === 401 || res.status === 403) msg += ' � please sign in again.';
          status.textContent = msg;
          btn.disabled = false;
          return;
        }
        var doc = res.body || {};
        var num = doc.doc_number || doc.docNumber || doc.id || '';
        status.textContent = (d.docType === 'quote' ? 'Quote' : 'Invoice') + ' created' + (num ? (': ' + num) : '') + '. Open it in the workspace to review/send.';
        btn.textContent = 'Created';
        history.push({ role:'assistant', content: (d.docType === 'quote' ? 'Quote' : 'Invoice') + ' created' + (num ? (' ('+num+')') : '') + ' for ' + d.customerName + '. You can open it in the workspace to review or send.' });
        saveHistory(history);
        render();
      }).catch(function(){
        status.textContent = 'Could not create the document. Check your connection and sign-in, then try again.';
        btn.disabled = false;
      });
  }

  function bubble(role, text, sources, action) {
    var node = document.createElement('div');
    node.className = 'bubble ' + role;
    node.textContent = text;
    if (sources && sources.length) {
      var row = document.createElement('div');
      row.className = 'sources';
      sources.forEach(function (source) {
        var chip = document.createElement('span');
        chip.className = 'source';
        chip.textContent = source.title;
        row.appendChild(chip);
      });
      node.appendChild(row);
    }
    if (action && role === 'assistant') node.appendChild(actionCard(action));
    return node;
  }

  function render() {
    log.textContent = '';
    if (!history.length) {
      var intro = document.createElement('div');
      intro.className = 'meta';
      intro.textContent = profile.greeting || ('Ask me about ' + site + '.');
      log.appendChild(intro);
      var wrap = document.createElement('div');
      wrap.className = 'starters';
      (profile.starters || STARTERS[site] || STARTERS.preyone).forEach(function (question) {
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'starter';
        button.textContent = question;
        button.addEventListener('click', function () { ask(question); });
        wrap.appendChild(button);
      });
      log.appendChild(wrap);
      return;
    }
    history.forEach(function (item) {
      log.appendChild(bubble(item.role, item.content, item.sources, item.action));
    });
    if (busy) {
      var typing = document.createElement('div');
      typing.className = 'typing';
      typing.textContent = 'Checking Preyone records�';
      log.appendChild(typing);
    }
    log.scrollTop = log.scrollHeight;
  }

  function ask(text) {
    var message = (text || '').trim();
    if (!message || busy) return;
    history.push({ role: 'user', content: message });
    saveHistory(history);
    input.value = '';
    busy = true;
    send.disabled = true;
    render();
    var prior = history.slice(0, -1).map(function (item) {
      return { role: item.role, content: item.content };
    });
    fetch(apiUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: message, site_id: site, history: prior })
    }).then(function (response) {
      return response.json().then(function (body) {
        if (!response.ok) throw new Error(body.error || 'Request failed');
        return body;
      });
    }).then(function (body) {
      if (body.profile) applyProfile(body.profile);
      history.push({ role: 'assistant', content: body.reply || 'Please contact support on 0771327202.', sources: body.sources || [], action: body.action || null });
    }).catch(function () {
      history.push({
        role: 'assistant',
        content: 'I could not reach Preyone support just now. Please message us on WhatsApp or call 0771327202.'
      });
    }).then(function () {
      busy = false;
      send.disabled = false;
      saveHistory(history);
      render();
      input.focus();
    });
  }

  function setOpen(open) {
    panel.classList.toggle('open', open);
    launcher.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      render();
      input.focus();
    }
  }

  launcher.addEventListener('click', function () { setOpen(!panel.classList.contains('open')); });
  close.addEventListener('click', function () { setOpen(false); });
  composer.addEventListener('submit', function (event) {
    event.preventDefault();
    ask(input.value);
  });
  input.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      ask(input.value);
    }
  });
  root.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') setOpen(false);
  });

  applyProfile(profile);
  loadProfile();
})();
