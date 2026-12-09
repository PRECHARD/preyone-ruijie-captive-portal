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
    wifi: ['How do I reconnect after buying a voucher?', 'My voucher code is not working', 'What Wi-Fi packages are available?'],
    starlink: ['What Starlink plans do you offer?', 'How do I pay a Starlink invoice?', 'How do I contact support?'],
    pos: ['How do I sign in to the till?', 'I forgot my PIN', 'How do I contact support?'],
    invoice: ['How do I sign in to invoices?', 'What payment methods can customers use?', 'How do I contact support?'],
    app: ['What is the Preyone app gateway?', 'I cannot sign in', 'How do I contact support?'],
    transit: ['What is the transit staff portal?', 'How do I contact support?'],
    homeautomate: ['What is Preyone Home Automation?', 'How do I contact support?'],
    preyone: ['Which Preyone site should I use?', 'How do I buy a Wi-Fi voucher?', 'How do I contact support?'],
    all: ['How do I contact support?', 'Which Preyone site should I use?']
  };

  function apiUrl() {
    if (explicitApi) return explicitApi;
    var host = (location.hostname || '').toLowerCase();
    var sameStack = host === 'localhost' || host === '127.0.0.1' || /(^|\.)preyone\.com$/.test(host);
    if (sameStack && (location.protocol === 'http:' || location.protocol === 'https:')) {
      return location.origin + '/api/ai-support/chat';
    }
    if (script && script.src) return new URL('/api/ai-support/chat', script.src).toString();
    return '/api/ai-support/chat';
  }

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
    '.launcher{width:58px;height:58px;border:0;border-radius:50%;cursor:pointer;color:#041016;background:#00F0FF;',
    'box-shadow:0 0 0 1px rgba(0,240,255,.45),0 0 24px rgba(0,240,255,.45);display:flex;align-items:center;justify-content:center;}',
    '.launcher svg{width:26px;height:26px;fill:none;stroke:#041016;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;}',
    '.panel{position:absolute;right:0;bottom:72px;width:min(380px,calc(100vw - 32px));height:min(560px,calc(100vh - 120px));',
    'display:none;flex-direction:column;overflow:hidden;color:#f4f7fb;background:#0D0F18;',
    'border:1px solid rgba(255,255,255,.05);border-radius:18px;box-shadow:0 24px 60px rgba(0,0,0,.45),0 0 0 1px rgba(0,240,255,.08);}',
    '.panel.open{display:flex;}',
    '.head{display:flex;align-items:center;gap:10px;padding:14px 14px 12px;background:rgba(255,255,255,.03);border-bottom:1px solid rgba(255,255,255,.05);}',
    '.mark{width:34px;height:34px;border-radius:10px;background:#00F0FF;color:#041016;display:flex;align-items:center;justify-content:center;font-weight:800;}',
    '.head h2{margin:0;font-size:14px;letter-spacing:.2px;}',
    '.head p{margin:2px 0 0;font-size:11px;color:rgba(255,255,255,.62);}',
    '.grow{flex:1;}',
    '.icon-btn{border:0;background:transparent;color:#fff;cursor:pointer;font-size:18px;line-height:1;padding:4px;}',
    '.log{flex:1;overflow:auto;padding:14px;display:flex;flex-direction:column;gap:10px;}',
    '.bubble{max-width:88%;padding:10px 12px;border-radius:14px;font-size:13.5px;line-height:1.45;white-space:pre-wrap;word-break:break-word;}',
    '.bubble.user{align-self:flex-end;background:rgba(0,240,255,.14);border:1px solid rgba(0,240,255,.28);}',
    '.bubble.assistant{align-self:flex-start;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.05);}',
    '.sources{display:flex;flex-wrap:wrap;gap:4px;margin-top:8px;}',
    '.source{font-size:10px;color:#10B981;border:1px solid rgba(16,185,129,.35);border-radius:999px;padding:2px 7px;}',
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
  head.innerHTML = '<div class="mark">P</div><div class="grow"><h2>Preyone Support</h2><p>Answers only from Preyone records</p></div>';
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
  launcher.innerHTML = '<svg viewBox="0 0 24 24"><path d="M21 12a8.5 8.5 0 0 1-8.5 8.5c-1.3 0-2.5-.3-3.6-.8L3 21l1.4-5.6A8.5 8.5 0 1 1 21 12z"/></svg>';

  root.appendChild(panel);
  root.appendChild(launcher);

  var history = loadHistory();
  var busy = false;

  function bubble(role, text, sources) {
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
    return node;
  }

  function render() {
    log.textContent = '';
    if (!history.length) {
      var wrap = document.createElement('div');
      wrap.className = 'starters';
      (STARTERS[site] || STARTERS.preyone).forEach(function (question) {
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
      log.appendChild(bubble(item.role, item.content, item.sources));
    });
    if (busy) {
      var typing = document.createElement('div');
      typing.className = 'typing';
      typing.textContent = 'Checking Preyone records…';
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
      history.push({ role: 'assistant', content: body.reply || 'Please contact support on 0771327202.', sources: body.sources || [] });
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
})();
