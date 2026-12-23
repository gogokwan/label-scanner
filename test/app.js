(function () {
  'use strict';
  var APP_VERSION = '測試 v5.3';
  // 測試版用自己的儲存位置，不會讀取或改動正式 App 的舊記錄
  var K = { settings: 'wmsTest.settings.v1', queue: 'wmsTest.queue.v1', hist: 'wmsTest.history.v1', docs: 'wmsTest.docs.v5', shared: 'wmsTest.shared.v5' };
  // 名單功能和出倉（待到倉、未有名單、配對、匯入、已出倉）。Jason 2026-12-23 要求暫時收起，只記錄掃描。改為 true 就會恢復，資料沒有刪除
  var LISTS = false;
  function load(key, fallback) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
  }
  function save(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; } }
  var settings = load(K.settings, {}); if (!settings.batch) settings.batch = '第1批';
  var queue = load(K.queue, []), hist = load(K.hist, []);
  // 2026-12-23 清除過掃描資料：之前的手機記錄和未送出的掃描都不再使用
  var RESET_AT = 1798000800000, isNew = function (x) { return x.ts >= RESET_AT; };
  if (!queue.every(isNew)) { queue = queue.filter(isNew); save(K.queue, queue); }
  if (!LISTS) queue.forEach(function (q) { if (q.op === 'scan') { q.rec = true; delete q.confirm; } });
  if (!hist.every(isNew)) { hist = hist.filter(isNew); save(K.hist, hist); }
  var store = load(K.docs, null) || { docs: {}, last: { c: 0, g: 0 } };   // 資料庫內容的副本，只用來顯示
  var db = Object.assign({ cartons: [], groups: [], totals: null, settings: {}, imports: [], exceptions: [], folder: '' }, load(K.shared, {}));
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});

  // ---------- 工具 ----------
  var $ = function (id) { return document.getElementById(id); };
  function pad(n) { return String(n).padStart(2, '0'); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var toastTimer;
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2500);
  }

  // ---------- 聲音和震動 ----------
  // 大聲、清楚：方波、全音量、2.7–3.4 kHz（手機喇叭最響、倉庫噪音中最易聽到）
  // iPhone：設定為「播放」模式，靜音掣開著也會發聲（iOS 16.4 以上）
  var audioCtx = null, master = null;
  function ensureAudio() {
    if (!audioCtx) {
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      master = audioCtx.createGain();
      master.gain.value = 1.0;
      master.connect(audioCtx.destination);
    }
    if (audioCtx.state !== 'running') audioCtx.resume().catch(function () {});
    return audioCtx;
  }
  // 在任何點擊時解鎖聲音（iPhone 需要使用者先點擊一次）
  ['touchstart', 'pointerdown', 'keydown'].forEach(function (ev) {
    document.addEventListener(ev, function () { try { ensureAudio(); } catch (e) {} }, { passive: true });
  });
  var SOUNDS = {
    tick: { type: 'square',   tones: [[2200, 0.04]] },                              // 已收到，處理中
    out:  { type: 'square',   tones: [[1500, 0.09], [2100, 0.09], [3000, 0.18]] },   // 已出倉：三聲上升
    nolist: { type: 'square', tones: [[2700, 0.10], [1900, 0.22]] },                 // 未有名單：高低兩聲
    ok:   { type: 'square',   tones: [[2700, 0.10], [3400, 0.16]] },               // 成功：高音「嗶-嗶」
    warn: { type: 'square',   tones: [[1800, 0.16], [1800, 0.16], [1800, 0.16]] }, // 已掃過：三聲中音
    bad:  { type: 'sawtooth', tones: [[420, 0.25], [320, 0.35]] }                  // 錯誤：低音「嘟-嘟」
  };
  function beep(kind) {
    try {
      var ctx = ensureAudio(), snd = SOUNDS[kind] || SOUNDS.bad;
      var t = ctx.currentTime + 0.02;
      snd.tones.forEach(function (tone) {
        var o = ctx.createOscillator(), g = ctx.createGain(), d = tone[1];
        o.type = snd.type; o.frequency.value = tone[0];
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(1.0, t + 0.006);
        g.gain.setValueAtTime(1.0, t + d - 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d);
        o.connect(g); g.connect(master); o.start(t); o.stop(t + d + 0.01);
        t += d + 0.05;
      });
    } catch (e) { /* 沒有聲音也照常運作 */ }
    if (kind === 'tick') return;
    if (navigator.vibrate) navigator.vibrate(kind === 'ok' || kind === 'out' ? 150 : kind === 'warn' ? [150, 80, 150, 80, 150] : [300, 100, 300]);
    var f = $('flash');
    f.style.background = kind === 'ok' ? 'rgba(34,197,94,.45)' : kind === 'out' ? 'rgba(37,99,235,.45)' : kind === 'nolist' ? 'rgba(249,115,22,.45)' : kind === 'warn' ? 'rgba(234,179,8,.45)' : 'rgba(239,68,68,.45)';
    f.style.opacity = 1; setTimeout(function () { f.style.opacity = 0; }, 250);
  }

  // ---------- 顯示結果 ----------
  function showResult(kind, t1, t2, extraHtml) {
    var el = $('result');
    el.className = 'result ' + (kind || '');
    el.innerHTML = '<div class="t1">' + esc(t1) + '</div><div class="t2">' + esc(t2 || '') + '</div>' +
      (extraHtml ? '<div class="extra">' + extraHtml + '</div>' : '');
  }


  var ST = { EXP: '待到倉', ARR: '已到倉', ARRN: '已到倉（未有名單）', DIS: '已出倉', VOID: '已撤銷' };
  var COLS = ['key', 'tracking', 'piece', 'courier', 'customer', 'remark', 'status', 'arrAt', 'arrBy', 'disAt', 'disBy', 'source', 'listed', 'group', 'sscc', 'alias', 'arrMs'];
  function unpack(a) { var o = {}; COLS.forEach(function (c, i) { o[c] = a[i] || ''; }); return o; }
  function canon(s) { return String(s).toUpperCase().replace(/\s+/g, '').replace(/-0*(\d+)$/, '-$1'); }
  function newId() { var a = new Uint32Array(3); crypto.getRandomValues(a); return Date.now().toString(36) + '-' + Array.from(a, function (x) { return x.toString(36); }).join(''); }
  // 悉尼時間（手機可能設定為香港時間）
  function sydney(ms) {
    var p = {}; new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
      .formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = x.value; });
    return p.year + '-' + p.month + '-' + p.day + ' ' + (p.hour === '24' ? '00' : p.hour) + ':' + p.minute + ':' + p.second;
  }
  var cartons = new Map(), known = new Set();
  function indexDb() {
    var v = WmsCore.view(store.docs, Date.now()); db.cartons = v.cartons; db.groups = v.groups; db.totals = v.totals;
    cartons = new Map(); known = new Set();
    db.cartons.forEach(function (a) { var o = unpack(a); cartons.set(o.key, o); addKnown(o); });
    db.groups.forEach(function (g) { known.add(canon(g.code)); if (g.alias) known.add(canon(g.alias)); });
  }
  function addKnown(o) { known.add(canon(o.key)); if (o.alias) known.add(canon(o.alias)); }
  indexDb();
  function isListed(t) { return known.has(canon(t)); }
  function accept(t) { return LabelRules.classify(t).ok || isListed(t); }

  // ---------- 連線設定（打開設定連結一次，之後會記住） ----------
  function readSyncLink(scanned) {
    var h = (typeof scanned === 'string' ? scanned : location.hash).replace(/&amp;/gi, '&').replace(/%26/g, '&').replace(/%3D/gi, '='), url = '', key = '', m;
    if (!/^#(s|sync)=/.test(h)) return;
    // 新連結：#s=<部署ID>.<密碼>；舊連結：#sync=<網址>&key=<密碼>。複製時多了的符號（例如 )、*、空格）會略過
    if ((m = h.match(/^#s=([\w-]+)\.([A-Za-z0-9]+)/))) { url = 'https://script.google.com/macros/s/' + m[1] + '/exec'; key = m[2]; }
    else if ((m = h.match(/^#sync=([^&]+)&key=([A-Za-z0-9]+)/))) { try { url = decodeURIComponent(m[1]); } catch (e) { url = ''; } key = m[2]; }
    if (!url || key.length !== 40) { history.replaceState(null, '', location.pathname); setTimeout(function () { beep('bad'); showResult('bad', '設定連結不完整', '', '請重新掃描 QR code，或完整複製連結再打開。'); }, 300); return; }
    settings.url = url; settings.key = key.toLowerCase(); save(K.settings, settings);
    history.replaceState(null, '', location.pathname);
    askSetup(); if (!settings.operator) setTimeout(openSettings, 400);
    settings.fb = null; if (link) { link.close(); link = null; } setTimeout(function () { refresh(); pump(); }, 300);
  }
  window.addEventListener('hashchange', readSyncLink);
  // 未設定的手機（包括 iPhone 加到主畫面後，資料和 Safari 分開）：直接在 App 內掃設定 QR
  function askSetup() {
    if (settings.url) { $('camIdle').innerHTML = '按「開始掃描」開啟相機<br>把標籤條碼放在畫面中間'; showResult('', '準備就緒', '—'); return; }
    $('camIdle').innerHTML = '按「開始掃描」<br>然後掃「設定 QR」'; showResult('bad', '這部手機未設定', '請按「開始掃描」，掃一次「設定 QR」', '設定後才可以記錄掃描');
  }
  function post(body, ms) {
    if (!settings.url) return Promise.reject(new Error('未連接'));
    body.key = settings.key;
    var ac = new AbortController(), t = setTimeout(function () { ac.abort(); }, ms || 40000);
    return fetch(settings.url, { method: 'POST', body: JSON.stringify(body), redirect: 'follow', signal: ac.signal })
      .then(function (r) { return r.json(); })
      .then(function (r) { if (!r || !r.ok) throw new Error(r && r.error === 'key' ? '密碼不正確，請重新打開設定連結' : r && r.error === 'busy' ? '試算表忙碌' : r && r.error || '連線失敗'); return r; })
      .finally(function () { clearTimeout(t); });
  }

  // ---------- 資料庫連線（狀態由資料庫決定，試算表是副本） ----------
  var link = null, linking = null;
  function getLink() {
    if (link) return Promise.resolve(link);
    return linking || (linking = (settings.fb ? Promise.resolve() : post({ op: 'config' }).then(function (r) {
      settings.fb = r.firebase; save(K.settings, settings); db.folder = r.folder || ''; saveShared(); toast('已連接測試資料庫');
    })).then(function () {
      return (link = WmsDb.open(settings.fb, settings.key, WmsCore, {
        docs: function (docs, last) { Object.assign(store.docs, docs); store.last = last; changed(); },
        exceptions: function (l) { db.exceptions = l.map(function (d) { var v = JSON.parse(d); return { at: v[0], content: v[1], reason: v[2], by: v[4] }; }).sort(function (a, b) { return a.at < b.at ? 1 : -1; }); saveShared(); changed(); },
        shared: function (id, v) { db[id] = v; saveShared(); changed(); },
        error: function (e) { console.warn(e); if (e.code === 'permission-denied') toast('密碼不正確，請重新打開設定連結'); }
      }, { last: store.last, set: db.settings }));
    }).finally(function () { linking = null; }));
  }
  function saveShared() { save(K.shared, { settings: db.settings, imports: db.imports, exceptions: db.exceptions, folder: db.folder }); }
  var cTimer, sTimer;
  function changed() {   // 很多改動一起到時，只重畫一次
    if (!cTimer) cTimer = setTimeout(function () { cTimer = null; indexDb(); renderAll(); }, 60);
    clearTimeout(sTimer); sTimer = setTimeout(saveDocs, 800);
  }
  function saveDocs() { save(K.docs, store); }
  window.addEventListener('pagehide', saveDocs);
  function limit(p, ms) { return new Promise(function (ok, no) { var t = setTimeout(function () { var e = new Error('資料庫沒有回應'); e.name = 'AbortError'; no(e); }, ms); p.then(function (v) { clearTimeout(t); ok(v); }, function (e) { clearTimeout(t); no(e); }); }); }
  function why(e) { return navigator.onLine === false ? '沒有網絡' : e.code === 'permission-denied' ? '密碼不正確，請重新打開設定連結' : e.name === 'AbortError' ? '資料庫沒有回應' : e.message === 'Failed to fetch' || /unavailable|network-request-failed/.test(e.code || '') ? '未能連線' : e.message; }
  // 掃描後請 Google 把改動抄到試算表（不用等它，每 5 分鐘也會自動抄一次）
  var pTimer; function copySoon() { clearTimeout(pTimer); pTimer = setTimeout(function () { if (queue.length) return copySoon(); post({ op: 'sync' }, 60000).catch(function (e) { console.warn('sync', e.message); }); }, 2500); }

  // ---------- 掃描送出（一個一個按次序，由資料庫決定結果） ----------
  var sending = false, sendErr = '';
  function enqueue(it, label) {
    it.id = newId(); it.ts = Date.now(); return put(it, label);
  }
  function put(it, label) {
    if (!LISTS && it.op === 'scan') it.rec = true;
    it.by = settings.operator; it.batch = settings.batch;
    if (navigator.onLine === false) it.offline = true;
    queue.push(it);
    if (!save(K.queue, queue)) { queue.pop(); beep('bad'); showResult('bad', '手機空間不足，未能記錄', label); return null; }
    hist.unshift({ id: it.id, op: it.op, code: label, ts: it.ts, kind: 'busy' }); hist = hist.slice(0, 200); save(K.hist, hist);
    renderHist(); syncUi(); pump(); return it;
  }
  function histOf(id) { return hist.find(function (h) { return h.id === id; }); }
  function pump() {
    if (sending || !queue.length) { syncUi(); return; }
    if (!settings.url) { sendErr = '未連接'; syncUi(); return; }
    if (navigator.onLine === false) { goOffline('沒有網絡'); return; }
    sending = true; syncUi();
    var it = queue[0], t0 = performance.now();
    limit(getLink().then(function (l) { return l.run(it); }), 15000).then(function (r) {
      sendErr = ''; lastMs = Math.round(performance.now() - t0);
      queue = queue.filter(function (q) { return q.id !== it.id; }); save(K.queue, queue);
      if (r.docs) Object.assign(store.docs, r.docs);
      onResult(it, r); save(K.hist, hist); sending = false; renderHist(); syncUi(); changed(); copySoon(); if (queue.length) pump();
    }).catch(function (e) { console.warn(e); sending = false; goOffline(why(e)); });
  }
  var lastMs = 0;
  function goOffline(msg) {
    sendErr = msg; var ch = false;
    queue.forEach(function (q) { if (!q.offline) { q.offline = true; ch = true; } var h = histOf(q.id); if (h && h.kind !== 'wait') { h.kind = 'wait'; ch = true; } });
    if (ch) { save(K.queue, queue); save(K.hist, hist); }
    if (lastShown && queue.some(function (q) { return q.id === lastShown; })) { var q = histOf(lastShown); showResult('warn', '待確認', q ? q.code : '', '未送到資料庫（' + esc(msg) + '），仍未記錄到系統。連線後會自動送出。'); lastShown = ''; beep('warn'); }
    renderHist(); syncUi();
  }
  setInterval(pump, 6000);
  window.addEventListener('online', function () { pump(); refresh(); });
  window.addEventListener('offline', function () { if (queue.length) goOffline('沒有網絡'); else syncUi(); });
  function syncUi() {
    var el = $('syncState'), n = queue.length;
    el.className = 'sync ' + (!settings.url || sendErr && n ? 'err' : n ? 'wait' : 'ok');
    el.textContent = !settings.url ? '⚠ 未連接，請先打開設定連結' : n ? (sending ? '☁️ 處理中 ' + n + ' 個…' : '☁️ 待確認 ' + n + ' 個' + (sendErr ? '（' + sendErr + '）' : '…')) : navigator.onLine === false ? '☁️ 沒有網絡，掃描會先存在手機' : '☁️ 已全部儲存' + (lastMs ? '（上次 ' + (lastMs / 1000).toFixed(1) + ' 秒）' : '');
  }

  var VIEW = {   // 顏色、標題、聲音
    arrived: ['ok', '已到倉', 'ok'], arrivedNoList: ['nolist', '已到倉（未有名單）', 'nolist'], dispatched: ['out', '已出倉', 'out'],
    already: ['warn', '已出倉（之前已出）', 'warn'], confirm: ['warn', '確定出倉？', 'warn'], dup: ['warn', '這箱已到倉', 'warn'], short: ['warn', '未到齊，未出倉', 'warn'],
    needQty: ['warn', '請先確認箱數', 'warn'], noneLeft: ['warn', '已到的箱已全部出倉', 'warn'], changed: ['warn', '沒有更改', 'warn'], bad: ['bad', '異常', 'bad'],
    undone: ['warn', '已撤銷', 'ok'], mode: ['ok', '已切換', 'ok'], qty: ['ok', '已確認箱數', 'ok'], matched: ['ok', '已配對', 'ok'],
    busy: ['busy', '處理中'], wait: ['warn', '待確認'], declined: ['ok', '已到倉（不出倉）']
  };
  if (!LISTS) {
    VIEW.arrivedNoList = VIEW.arrived = ['ok', '已記錄', 'ok']; VIEW.dup = ['warn', '之前已掃描', 'warn']; VIEW.dispatched = VIEW.already = VIEW.declined = VIEW.asked = VIEW.arrived;
    $('nav').children[1].textContent = '記錄'; $('tArr').nextElementSibling.textContent = '已記錄'; $('fDate').setAttribute('aria-label', '掃描日期');
    document.body.classList.add('nolists'); $('stockList').closest('section').after($('excList').closest('section'), $('clearBtn'));
  }
  function stName(c) { return LISTS ? c.status : '已記錄'; }
  function applyCarton(a) { if (!a) return; var o = unpack(a); cartons.set(o.key, o); addKnown(o); }
  function onResult(it, r) {
    applyCarton(r.carton); (r.changed || []).forEach(applyCarton);
    if (it.op === 'match' && r.kind === 'matched') cartons.delete(it.from);
    if (r.group) { var i = db.groups.findIndex(function (g) { return g.code === r.group.code; }), g = i < 0 ? {} : db.groups[i]; for (var k in r.group) g[k] = r.group[k]; if (i < 0) { g.courier = r.courier; db.groups.push(g); } known.add(canon(g.code)); }
    var h = histOf(it.id), c = r.carton ? unpack(r.carton) : null, v = VIEW[r.kind] || VIEW.bad;
    if (h) { h.kind = r.kind; h.key = r.key; h.at = r.at; h.msg = r.msg; h.why = r.why; h.item = r.kind === 'confirm' ? it : undefined; }
    if (r.kind === 'undone') hist.forEach(function (x) { if (x.id === it.ref) x.undone = true; });
    var label = r.key && canon(r.key) !== canon(it.code || '') && !(it.sscc) ? r.key : (it.sscc ? it.code + '（箱碼尾 ' + it.sscc.slice(-6) + '）' : r.key || (h && h.code) || it.code || '');
    var extra = [];
    if (r.kind === 'already') extra.push('出倉時間：' + esc(r.disAt) + (r.disBy ? '　' + esc(r.disBy) : ''));
    else if (r.kind === 'arrived' || r.kind === 'dispatched' || r.kind === 'arrivedNoList') extra.push([c && c.courier, c && c.customer, r.at && r.at.slice(11)].filter(Boolean).map(esc).join('　'));
    else if (!LISTS && r.kind === 'dup' && c) extra.push('第一次掃描：' + esc(c.arrAt + '　' + c.arrBy));
    else if (LISTS || r.kind !== 'undone') extra.push(esc(r.msg || ''));
    if (r.group && !LISTS) extra.push('這個單號共記錄 ' + r.group.arrived + ' 箱');
    else if (r.group) extra.push('到倉 ' + r.group.arrived + (r.group.qty ? ' / ' + r.group.qty : '') + '　出倉 ' + r.group.dispatched);
    lastShown = '';
    showResult(v[0], v[1], label, extra.join('<br>')); beep(v[2]);
    if (r.kind === 'confirm') askOut(it, r, label);
  }
  // 確定出倉？
  var asks = [], asking = false;
  function askOut(it, r, label) { asks.push({ it: it, r: r, label: label }); nextAsk(); }
  function nextAsk() {
    if (asking || !asks.length) return;
    if (dialogOpen()) { setTimeout(nextAsk, 500); return; }
    var a = asks.shift(), d = $('outDlg'), why = a.r.why || [], cc = (db.settings.confirmMinutes || 10); asking = true; paused = true;
    $('outCode').textContent = a.label;
    $('outTitle').textContent = why.indexOf('nolist') >= 0 ? '未有名單，確定出倉？' : '確定出倉？';
    $('outWhy').textContent = (why.indexOf('nolist') >= 0 ? '⚠ 這箱還沒有名單。' : '') + (why.indexOf('recent') >= 0 ? '到倉不足 ' + cc + ' 分鐘（' + (a.r.arrAt || '').slice(11) + ' 到倉），可能是重複掃描。' : '');
    d.onclose = function () {
      asking = false; paused = false; seen[holdKey(a.it)] = Date.now();
      if (d.returnValue === 'yes') confirmOut(a.it.id, a.it); else { var h = histOf(a.it.id); if (h) { h.kind = 'declined'; delete h.item; save(K.hist, hist); renderHist(); } showResult('ok', '已到倉（沒有出倉）', a.label); }
      nextAsk();
    };
    d.returnValue = ''; d.showModal();
  }
  function confirmOut(id, it) {
    var h = histOf(id); if (h) { h.kind = 'asked'; delete h.item; }
    var n = {}; ['op', 'code', 'main', 'group', 'tracking', 'piece', 'courier', 'anon', 'sscc', 'single', 'source'].forEach(function (k) { if (it[k] !== undefined) n[k] = it[k]; });
    n.confirm = true; n.id = newId(); n.ts = it.offline ? it.ts : Date.now();
    put(n, h ? h.code : it.code); lastShown = n.id; showResult('busy', '處理中', h ? h.code : it.code);
  }

  // ---------- 掃描 ----------
  var seen = {}, lastOkAt = 0, lastPriorityAt = 0, lastMsgKey = '', lastMsgAt = 0, lastShown = '', tgeModeUntil = 0, TGE_PREFIX = '906503000';
  // 等資料庫回覆時，先顯示手機已有的資料（只供參考，不是結果）
  function hint(it) {
    if (!LISTS) return '';
    var k = canon(it.code), c = null; cartons.forEach(function (x) { if (canon(x.key) === k) c = x; });
    return c ? '名單資料：' + esc([c.status, c.customer].filter(Boolean).join('　')) : isListed(it.code) ? '在名單內' : '不在名單內';
  }
  function holdKey(it) { return it.sscc || canon(it.code); }
  function submit(it, source) {
    if (!settings.operator) { openSettings(); return; }
    var k = holdKey(it), now = Date.now(), gap = source === 'camera' ? (it.anon ? 2500 : 4000) : source === 'manual' ? 0 : 1000, was = seen[k] || 0;
    // 同一張標籤一直在鏡頭前，只算一次
    if (source !== 'manual') seen[k] = now;
    if (now - was < gap) return;
    it.op = 'scan'; it.source = { camera: '相機', scanner: '掃描槍', manual: '手動' }[source] || source;
    var label = it.sscc ? it.code + '（箱碼尾 ' + it.sscc.slice(-6) + '）' : it.code;
    if (enqueue(it, label)) { var h = histOf(it.id); if (h && h.kind === 'busy') { lastShown = it.id; showResult('busy', '處理中', label, hint(it)); beep('tick'); } else if (h && h.kind === 'wait') { showResult('warn', '待確認', label, '沒有網絡，仍未記錄到系統。連線後會自動送出。'); beep('warn'); } }
  }
  function handleScan(raw, source) {
    var now = Date.now(), cam = source === 'camera', su = String(raw).match(/#(?:s|sync)=\S+/);
    if (su) {
      if (cam && now - (seen.setup || 0) < 5000) { seen.setup = now; return true; }
      seen.setup = now; if (scanning) stopCamera(); readSyncLink(su[0]); if (settings.url) { beep('ok'); toast('設定完成'); } return true;
    }
    if (!settings.url) { if (!cam || now - lastMsgAt > 3000) { lastMsgAt = now; beep('bad'); askSetup(); } return false; }
    var r = LabelRules.classify(raw);
    if (r.ok) {
      if (cam && !r.priority && now - lastPriorityAt < 5000) return true;   // 同一件貨上的其他物流標籤
      if (r.priority) lastPriorityAt = now;
      lastOkAt = now; tgeModeUntil = 0; $('cam').classList.remove('qr');
      if (mainWatch && r.main === mainWatch.main) mainWatch = null;
      var s = r.company === 'Team Global Express' && String(raw).trim().match(/^\(?00\)?(\d{18})\s/);
      submit({ code: r.code, main: r.piece ? r.main : '', tracking: r.record || r.main, piece: r.piece || '', courier: r.company, sscc: s ? s[1] : '',
        anon: !!r.ocrCarton || (r.company === 'Team Global Express' && !s) }, source);
      return true;
    }
    if (isListed(raw)) { lastOkAt = now; var lk = canon(raw), lg = ''; cartons.forEach(function (c) { if (canon(c.key) === lk || canon(c.alias || '-') === lk) lg = c.group; }); submit({ code: String(raw).trim().toUpperCase(), courier: '', group: lg }, source); return true; }
    if (cam && now - lastOkAt < 3000) return false;
    var ml = LabelRules.mainLabel(raw);
    if (ml) { onMainLabel(ml, source, now); return false; }
    var key = r.reason + '|' + raw;
    if (cam && key === lastMsgKey && now - lastMsgAt < 3000) return false;
    lastMsgKey = key; lastMsgAt = now;
    if (r.reason === 'unknown') {
      var text = String(raw).trim().slice(0, 80);
      if (!cam) { submit({ code: text, courier: '' }, source); return false; }
      beep('bad');
      showResult('bad', r.hint, text, '<button class="btn small" id="forceBtn">記錄到「異常」</button>');
      $('forceBtn').onclick = function () { submit({ code: text, courier: '' }, 'manual'); };
    } else if (/Team Global/.test(r.hint)) {
      tgeModeUntil = now + 8000; $('cam').classList.add('qr');
      showResult('warn', '請掃 QR code', 'Team Global：把 QR code 移到方框內，靠近一點', '<button class="btn small" id="tgeManualBtn">讀不到？手動輸入 Connote</button>');
      $('tgeManualBtn').onclick = function () { openManual(TGE_PREFIX); };
    } else { beep('bad'); showResult('bad', '掃錯條碼', String(raw).slice(0, 40), esc(r.hint)); }
    return false;
  }

  // ---------- 主單標籤（沒有件數）：Crazy、華鑫 ----------
  var mainWatch = null, declinedMains = {}, singleOpen = false;
  function piecesOf(main) { var p = canon(main) + '-', o = []; cartons.forEach(function (c) { if (canon(c.key).indexOf(p) === 0 && c.status !== ST.VOID) o.push(c); }); return o; }
  function onMainLabel(info, source, now) {
    if (singleOpen) return;
    var main = info.main, co = info.company, ps = piecesOf(main), one = canon(main + '-' + info.single), cam = source === 'camera';
    if (cam && now - (seen[one] || 0) < 4000) { seen[one] = now; return; }
    if (ps.length > 1 || (ps.length === 1 && canon(ps[0].key) !== one) || declinedMains[main]) {
      if (cam && lastMsgKey === 'cm|' + main && now - lastMsgAt < 3000) return;
      lastMsgKey = 'cm|' + main; lastMsgAt = now; beep('bad');
      showResult('bad', '請掃件數條碼', main, co + '：這張單有多箱，請掃 ' + esc(info.example)); return;
    }
    var go = function () { mainWatch = null; submit({ code: main + '-' + info.single, main: main, tracking: main, piece: info.single, courier: co, single: true }, source); };
    if (!cam) { if (info.auto || ps.length === 1) go(); else askSingle(info, go); return; }
    // 先等 1.5 秒：如果鏡頭同時看到件數條碼，會優先用件數條碼
    if (!mainWatch || mainWatch.main !== main || now - mainWatch.last > 2000) {
      mainWatch = { main: main, since: now, last: now }; showResult('warn', co + ' 主單條碼', main, '如有件數條碼（' + esc(info.example) + '）請掃件數條碼'); return;
    }
    mainWatch.last = now;
    if (now - mainWatch.since >= 1500) { if (info.auto || ps.length === 1) go(); else askSingle(info, go); }
  }
  function askSingle(info, go) {
    mainWatch = null; singleOpen = true; paused = true; beep('warn');
    $('singleTitle').textContent = info.company + '：這張單只有 1 箱？'; $('singleCode').textContent = info.main; $('singleExample').textContent = info.example;
    var d = $('singleDlg');
    d.onclose = function () {
      singleOpen = false; paused = false;
      if (d.returnValue === 'yes') go(); else if (d.returnValue === 'no') { declinedMains[info.main] = true; showResult('warn', '請掃件數條碼', info.main + info.example); }
    };
    d.returnValue = ''; d.showModal();
  }

  // ---------- 畫面：掃描 ----------
  function tagOf(kind) { var v = VIEW[kind] || ['', '']; return '<span class="tag ' + v[0] + '">' + esc(v[1]) + '</span>'; }
  function renderHist() {
    $('list').innerHTML = hist.slice(0, 80).map(function (h) {
      var act = LISTS && h.kind === 'confirm' && h.item ? '<button class="btn small" data-out="' + esc(h.id) + '">出倉</button>'
        : !h.undone && h.op === 'scan' && /^(arrived|arrivedNoList|dispatched)$/.test(h.kind) ? '<button class="del" data-undo="' + esc(h.id) + '" aria-label="撤銷">×</button>' : '';
      return '<div class="item"><div><div class="code">' + esc(h.key && !/箱碼尾/.test(h.code) ? h.key : h.code) + '</div><div class="meta">' +
        (h.undone ? '<span class="tag">已撤銷這次</span>' : LISTS && h.kind === 'asked' ? '<span class="tag">已回覆</span>' : tagOf(h.kind)) + ' ' + esc((h.at || sydney(h.ts)).slice(5, 19)) + (LISTS && h.op !== 'scan' && h.msg ? '<br>' + esc(h.msg) : '') + '</div></div>' + act + '</div>';
    }).join('') || '<div class="empty">未有掃描</div>';
  }
  $('list').addEventListener('click', function (e) {
    var o = e.target.closest('[data-out]'), u = e.target.closest('[data-undo]'), h;
    if (o && (h = histOf(o.dataset.out)) && h.item) confirmBox('確定出倉？', h.code, function () { confirmOut(h.id, h.item); });
    if (u && (h = histOf(u.dataset.undo))) confirmBox('撤銷這次掃描？', (h.key || h.code) + (LISTS ? '：' + (h.kind === 'dispatched' ? '由「已出倉」改回「已到倉」' : '撤銷到倉') + '。箱的資料會保留。' : ' 會由記錄中移除。'), function () {
      enqueue({ op: 'undo', cartonKey: h.key, ref: h.id, group: (cartons.get(h.key) || {}).group || '' }, h.key);
    });
  });
  function renderTotals() {
    var t = db.totals || {}, f = function (x) { return x == null ? '–' : x; };
    $('tExp').textContent = f(t.expected); $('tArr').textContent = LISTS || t.arrived == null ? f(t.arrived) : t.arrived + t.dispatched; $('tDis').textContent = f(t.dispatched); $('tBad').textContent = (db.exceptions || []).length;
    $('tNo').textContent = LISTS && t.nolist ? '已到倉之中，' + t.nolist + ' 箱未有名單' : '';
    $('batchChip').textContent = (settings.operator || '未填人員') + ' · ' + settings.batch;
  }

  // ---------- 畫面：庫存 ----------
  var quick = '', view = 'scan';
  function isIn(c) { return c.status === ST.ARR || c.status === ST.ARRN; }
  function stTag(c) { return '<span class="tag ' + (!LISTS || c.status === ST.ARR ? 'ok' : c.status === ST.ARRN ? 'nolist' : c.status === ST.DIS ? 'out' : '') + '">' + esc(stName(c)) + '</span>' + (LISTS && c.status === ST.DIS && c.listed !== '有名單' ? ' <span class="tag nolist">未有名單</span>' : ''); }
  function filtered() {
    var q = $('fText').value.toUpperCase().replace(/\s+/g, ''), cu = $('fCust').value, d = $('fDate').value, o = [];
    cartons.forEach(function (c) {
      if (!LISTS && (c.status === ST.EXP || c.status === ST.VOID)) return;
      if (quick === 'exp' ? c.status !== ST.EXP : quick === 'in' ? !isIn(c) : quick === 'nolist' ? c.listed === '有名單' || c.status === ST.VOID : quick === 'out' ? c.status !== ST.DIS : false) return;
      if (q && [c.key, c.tracking, c.alias, c.sscc].join('|').toUpperCase().indexOf(q) < 0) return;
      if (cu && c.customer !== cu) return;
      if (d && c.arrAt.slice(0, 10) !== d && c.disAt.slice(0, 10) !== d) return;
      o.push(c);
    });
    return o;
  }
  function cartonHtml(c) {
    return '<div class="item"><div><div class="code">' + esc(c.sscc && c.sscc === c.key ? c.tracking + '（' + c.key + '）' : c.key) + '</div><div class="meta">' + stTag(c) + ' ' + esc([c.courier, c.customer, c.piece && '件 ' + c.piece].filter(Boolean).join(' · ')) +
      (c.arrAt ? '<br>' + (LISTS ? '到倉 ' : '') + esc(c.arrAt + ' ' + c.arrBy) : '') + (c.disAt ? '<br>出倉 ' + esc(c.disAt + ' ' + c.disBy) : '') + (c.alias && canon(c.alias) !== canon(c.key) ? '<br>標籤號碼 ' + esc(c.alias) : '') + (c.remark ? '<br>' + esc(c.remark) : '') + '</div></div></div>';
  }
  function renderStock() {
    [].forEach.call($('quick').children, function (b) { b.classList.toggle('on', b.dataset.q === quick); });
    var cs = {}, cur = $('fCust').value; cartons.forEach(function (c) { if (c.customer) cs[c.customer] = 1; });
    $('fCust').innerHTML = '<option value="">全部客戶</option>' + Object.keys(cs).sort().map(function (x) { return '<option' + (x === cur ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('');
    var list = filtered(), q = $('fText').value.toUpperCase().trim();
    $('stockInfo').textContent = '共 ' + list.length + ' 箱' + (list.length > 200 ? '，顯示首 200 箱' : '');
    $('stockList').innerHTML = list.slice(0, 200).map(cartonHtml).join('') || '<div class="empty">沒有符合的箱</div>';
    var gs = db.groups.filter(function (g) { return g.state === '已確認' && g.dispatched < g.qty && (!q || g.code.indexOf(q) >= 0); });
    $('groupCard').hidden = !LISTS || !gs.length;
    $('groupList').innerHTML = gs.slice(0, 50).map(function (g) {
      return '<div class="item"><div><div class="code">' + esc(g.code) + '</div><div class="meta">' + esc([g.courier, g.customer].filter(Boolean).join(' · ')) + '<br>預計 ' + g.qty + '　已到 ' + g.arrived + '　已出 ' + g.dispatched + '　未到 ' + g.missing + '<br>現在掃描 = <b>' + esc(g.missing || g.mode === '出倉' ? g.mode : '出倉') + '</b></div></div>' +
        (g.missing && g.mode !== '出倉' && g.inStock ? '<button class="btn small primary" data-mode="出倉" data-g="' + esc(g.code) + '">開始出倉</button>' : g.missing && g.mode === '出倉' ? '<button class="btn small" data-mode="到倉" data-g="' + esc(g.code) + '">切換回到倉</button>' : '') + '</div>';
    }).join('');
  }
  $('groupList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-g]'); if (!b) return;
    var g = db.groups.find(function (x) { return x.code === b.dataset.g; }), out = b.dataset.mode === '出倉';
    confirmBox(out ? '開始出倉？' : '切換回到倉？', g.code + '：預計 ' + g.qty + ' 箱，已到 ' + g.arrived + ' 箱，未到 ' + g.missing + ' 箱，已出 ' + g.dispatched + ' 箱。' + (out ? '未到的箱會保留為「待到倉」。之後每掃一次 = 出倉一箱。' : '之後每掃一次 = 到倉一箱。'), function () {
      enqueue({ op: 'mode', code: g.code, mode: b.dataset.mode, arrived: g.arrived, dispatched: g.dispatched }, g.code + ' ' + (out ? '開始出倉' : '切換回到倉'));
    });
  });
  $('quick').onclick = function (e) { if (e.target.dataset.q != null) { quick = e.target.dataset.q; renderStock(); } };
  ['fText', 'fCust', 'fDate'].forEach(function (i) { $(i).addEventListener('input', renderStock); });

  // ---------- 畫面：待跟進 ----------
  var pickL = '', pickR = '';
  function lateOnes() { var h = Number(db.settings.followupHours || 24) * 36e5, now = Date.now(); return Array.from(cartons.values()).filter(function (c) { return c.listed !== '有名單' && (isIn(c) || c.status === ST.DIS) && now - Number(c.arrMs) >= h; }); }
  function dist(a, b) {
    var p = [], i, j; for (j = 0; j <= b.length; j++) p[j] = j;
    for (i = 1; i <= a.length; i++) { var prev = p[0]; p[0] = i; for (j = 1; j <= b.length; j++) { var t = p[j]; p[j] = Math.min(p[j] + 1, p[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; } }
    return p[b.length];
  }
  // 同條碼的單只顯示一行
  function sides(test) {
    var g = {}, o = [];
    cartons.forEach(function (c) { if (!test(c)) return; if (c.group && !c.piece && c.sscc !== c.key) { if (g[c.group]) { g[c.group].n++; return; } o.push(g[c.group] = { key: c.key, text: c.group, n: 1, c: c, multi: true }); } else o.push({ key: c.key, text: c.key, n: 1, c: c }); });
    return o;
  }
  function pickHtml(x, on, near) { return '<button class="pick' + (on ? ' on' : '') + '" data-k="' + esc(x.key) + '"><b>' + esc(x.text) + (x.multi ? '（' + x.n + ' 箱）' : '') + '</b>' + (near ? '<span class="tag warn">相似</span> ' : '') + esc([x.c.courier, x.c.customer].filter(Boolean).join(' · ')) + '</button>'; }
  function renderFollow() {
    var ask = db.groups.filter(function (g) { return g.state === '待確認箱數'; }), late = lateOnes();
    $('followDot').hidden = !(ask.length + late.length); $('followDot').textContent = ask.length + late.length;
    if (view !== 'follow' && (LISTS || view !== 'stock')) return;
    $('qtyCard').hidden = !ask.length;
    if (!$('qtyList').contains(document.activeElement)) $('qtyList').innerHTML = ask.map(function (g) {
      return '<div class="item"><div><div class="code">' + esc(g.code) + '</div><div class="meta">名單寫 ' + g.qty + ' 箱，已掃到倉 ' + g.arrived + ' 箱' + (g.arrived > g.qty ? '<br><b>已到多過名單</b>' : '') + '</div><input class="qtyIn" inputmode="numeric" value="' + Math.max(g.qty, g.arrived) + '" aria-label="總箱數"></div><button class="btn small primary" data-g="' + esc(g.code) + '">確認箱數</button></div>';
    }).join('');
    $('lateTitle').textContent = '未有名單超過 ' + (db.settings.followupHours || 24) + ' 小時（' + late.length + '）';
    $('lateList').innerHTML = late.slice(0, 200).map(cartonHtml).join('') || '<div class="empty">沒有</div>';
    var L = sides(function (c) { return c.listed !== '有名單' && (isIn(c) || c.status === ST.DIS); }), R = sides(function (c) { return c.listed === '有名單' && c.status === ST.EXP; });
    if (!L.some(function (x) { return x.key === pickL; })) pickL = ''; if (!R.some(function (x) { return x.key === pickR; })) pickR = '';
    $('pairL').innerHTML = L.slice(0, 200).map(function (x) { return pickHtml(x, x.key === pickL); }).join('') || '<div class="empty">沒有</div>';
    var l = L.find(function (x) { return x.key === pickL; }), q = $('pairQ').value.toUpperCase().replace(/\s+/g, '');
    if (q) R = R.filter(function (x) { return x.text.toUpperCase().indexOf(q) >= 0; });
    if (l) { R = R.filter(function (x) { return !!x.multi === !!l.multi; }); R.forEach(function (x) { x.d = Math.abs(x.text.length - l.text.length) > 3 ? 99 : dist(canon(l.text), canon(x.text)); }); R.sort(function (a, b) { return a.d - b.d; }); }
    $('pairR').innerHTML = R.slice(0, 200).map(function (x) { return pickHtml(x, x.key === pickR, x.d <= 3); }).join('') || '<div class="empty">沒有</div>';
    $('pairBtn').disabled = !(pickL && pickR);
    $('excList').innerHTML = (db.exceptions || []).map(function (x) { return '<div class="item"><div><div class="code">' + esc(x.content) + '</div><div class="meta">' + esc(x.reason + ' · ' + x.at + ' ' + x.by) + '</div></div></div>'; }).join('') || '<div class="empty">沒有異常</div>';
  }
  $('qtyList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-g]'); if (!b) return; var n = parseInt(b.parentNode.querySelector('input').value, 10);
    if (!(n >= 1)) { toast('請輸入箱數'); return; }
    confirmBox('確認箱數', b.dataset.g + ' 總共 ' + n + ' 箱？', function () { enqueue({ op: 'qty', code: b.dataset.g, qty: n }, b.dataset.g + ' 確認 ' + n + ' 箱'); });
  });
  $('pairL').onclick = function (e) { var b = e.target.closest('.pick'); if (b) { pickL = b.dataset.k; pickR = ''; renderFollow(); } };
  $('pairR').onclick = function (e) { var b = e.target.closest('.pick'); if (b) { pickR = b.dataset.k; renderFollow(); } };
  $('pairQ').oninput = renderFollow;
  $('pairBtn').onclick = function () { var a = pickL, b = pickR; confirmBox('確認配對？', '標籤 ' + a + ' = 名單 ' + b, function () { enqueue({ op: 'match', from: a, to: b, fromGroup: (cartons.get(a) || {}).group || '', toGroup: (cartons.get(b) || {}).group || '' }, a + ' → ' + b); pickL = pickR = ''; }); };

  // ---------- 畫面：匯入 ----------
  function renderImport() {
    $('importList').innerHTML = (db.imports || []).map(function (x) {
      return '<div class="item"><div><div class="code">' + esc(x.file) + '</div><div class="meta"><span class="tag ' + (x.result === '完成' ? 'ok' : x.result === '失敗' ? 'bad' : 'warn') + '">' + esc(x.result) + '</span> ' + esc(x.at + ' ' + x.by) + '<br>新增 ' + esc(x.added) + '　對上已到貨 ' + esc(x.matched) + '　略過 ' + esc(x.skipped) + '　失敗 ' + esc(x.failed) + '</div>' + (x.reasons ? '<div class="reasons">' + esc(x.reasons) + '</div>' : '') + '</div></div>';
    }).join('') || '<div class="empty">未有匯入</div>';
    $('folderBtn').hidden = !/^https:\/\/drive\.google\.com\//.test(db.folder || '');
  }
  $('folderBtn').onclick = function () { window.open(db.folder, '_blank', 'noopener'); };
  $('importBtn').onclick = function () {
    var b = this; b.disabled = true; $('importMsg').textContent = '正在匯入…';
    post({ op: 'import', by: settings.operator }, 180000).then(function (r) { var n = r.imported || []; $('importMsg').textContent = n.length ? n.map(function (x) { return x.file + '：' + x.result + '，新增 ' + (x.added || 0) + ' 箱'; }).join('；') : '沒有新檔案'; })
      .catch(function (e) { $('importMsg').textContent = '匯入未能確認：' + (e.message === 'Failed to fetch' ? '沒有網絡' : e.message) + '。請稍後看匯入記錄。'; }).finally(function () { b.disabled = false; });
  };

  // ---------- 資料更新 ----------
  // 改動會即時送到；回到 App 時確認連線和時間
  function refresh() {
    if (!settings.url || navigator.onLine === false) return Promise.resolve();
    return limit(getLink().then(function (l) { return l.clock(); }), 15000).catch(function (e) { console.warn(e); if (e.code === 'permission-denied' || /密碼/.test(e.message)) toast(why(e)); });
  }
  setInterval(function () { if (!document.hidden) refresh(); }, 300000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { refresh(); pump(); } else saveDocs(); });
  $('refreshBtn').onclick = function () { refresh().then(function () { toast('已更新'); }); };
  function renderAll() { renderHist(); renderTotals(); syncUi(); renderFollow(); if (view === 'stock') renderStock(); if (view === 'import') renderImport(); }
  $('nav').onclick = function (e) {
    var b = e.target.closest('button'); if (!b) return; view = b.dataset.v;
    [].forEach.call($('nav').children, function (x) { x.classList.toggle('on', x === b); });
    ['scan', 'stock', 'follow', 'import'].forEach(function (v) { $('v-' + v).hidden = v !== view; });
    if (view !== 'scan' && scanning) stopCamera();
    renderAll(); if (view === 'scan') wedgeFocus();
  };

  // ---------- 對話框 ----------
  function confirmBox(title, text, onOk) {
    $('confirmTitle').textContent = title; $('confirmText').textContent = text;
    var d = $('confirmDlg'); d.onclose = function () { if (d.returnValue === 'ok') onOk(); }; d.returnValue = ''; d.showModal();
  }
  function openSettings() {
    if (dialogOpen()) return;
    $('opInput').value = settings.operator || ''; $('batchInput').value = settings.batch;
    $('minInput').value = db.settings.confirmMinutes || ''; $('hourInput').value = db.settings.followupHours || '';
    var d = $('settingsDlg');
    d.onclose = function () {
      if (d.returnValue !== 'save') return;
      settings.operator = $('opInput').value.trim(); settings.batch = $('batchInput').value.trim() || settings.batch; save(K.settings, settings); renderTotals();
      var m = $('minInput').value.trim(), h = $('hourInput').value.trim(), p = {};
      if (/^\d+$/.test(m) && m !== db.settings.confirmMinutes) p.confirmMinutes = m; if (/^\d+$/.test(h) && h !== db.settings.followupHours) p.followupHours = h;
      if (Object.keys(p).length) limit(getLink().then(function (l) { return l.saveSettings(p); }), 15000).then(function () { toast('已儲存設定'); }).catch(function () { toast('共用設定未能儲存，請檢查網絡'); });
    };
    d.returnValue = ''; d.showModal();
  }
  $('settingsBtn').onclick = $('batchChip').onclick = openSettings;
  $('testSoundBtn').onclick = function () { (LISTS ? ['ok', 'out', 'nolist', 'warn', 'bad'] : ['ok', 'warn', 'bad']).forEach(function (k, i) { setTimeout(function () { beep(k); }, i * 1100); }); };
  // 按鍵盤的「前往／Enter」等於按「儲存」或「送出」（瀏覽器預設會按了「取消」）
  ['settingsDlg', 'manualDlg'].forEach(function (id) {
    $(id).addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); e.target.blur(); $(id).querySelector('[value=save]').click(); } });
  });
  $('manualBtn').onclick = function () { openManual(''); };
  function openManual(prefill) {
    $('manualInput').value = prefill || ''; $('manualDetect').textContent = prefill ? '請輸入標籤上 CONNOTE # 的餘下數字' : '';
    var d = $('manualDlg');
    d.onclose = function () { var v = $('manualInput').value.trim().toUpperCase(); if (d.returnValue === 'save' && v) handleScan(v, 'manual'); };
    d.returnValue = ''; d.showModal(); setTimeout(function () { $('manualInput').focus(); }, 50);
  }
  $('manualInput').addEventListener('input', function () {
    var v = this.value.trim().toUpperCase(), r = LabelRules.classify(v), ok = r.ok || isListed(v), ml = LabelRules.mainLabel(v);
    $('manualDetect').style.color = ok || ml ? 'var(--ok)' : 'var(--bad)'; $('manualDetect').textContent = !v ? '' : r.ok ? '✓ ' + r.company : ok ? '✓ 可以記錄' : ml ? '✓ ' + ml.company : '✗ ' + r.hint;
  });
  $('clearBtn').onclick = function () {
    if (navigator.onLine === false) { toast('沒有網絡，未能更新'); return; }
    // 只清除測試版自己的快取；未送出的掃描會保留
    Promise.all([window.caches ? caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k.indexOf('wms-test-') === 0; }).map(function (k) { return caches.delete(k); })); }) : 0]).then(function () { location.replace(location.pathname + '?r=' + Date.now()); });
  };

  // ---------- 匯出 Excel ----------
  $('exportBtn').onclick = function () {
    var list = filtered(); if (!list.length) { toast('沒有資料可以匯出'); return; }
    exportExcel(list).catch(function (e) { toast('匯出失敗：' + e.message); });
  };
  async function exportExcel(list) {
    if (!window.ExcelJS) throw new Error('Excel 元件未載入，請重新開啟 App');
    var head = ['箱鍵', '單號', '件號', '物流公司', '客戶', '狀態', '到倉時間', '到倉人員', '出倉時間', '出倉人員', '名單', '來源檔案', '備註'];
    var rows = list.map(function (c) { return [c.key, c.tracking, c.piece, c.courier, c.customer, stName(c), c.arrAt, c.arrBy, c.disAt, c.disBy, c.listed, c.source, c.remark]; });
    var keep = LISTS ? null : [0, 1, 2, 3, 4, 6, 7, 12], name = LISTS ? '庫存' : '掃描記錄', wid = [28, 26, 8, 20, 18, 20, 20, 12, 20, 12, 10, 24, 24];
    if (keep) { var cut = function (r) { return keep.map(function (i) { return r[i]; }); }; head[6] = '掃描時間'; head[7] = '掃描人員'; head = cut(head); wid = cut(wid); rows = rows.map(cut); }
    var wb = new ExcelJS.Workbook(), ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = head.map(function (h, i) { return { header: h, width: wid[i], style: { numFmt: '@' } }; });
    ws.getRow(1).eachCell(function (c) { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } }; });
    rows.forEach(function (r) { ws.addRow(r); }); ws.autoFilter = { from: 'A1', to: 'ABCDEFGHIJKLM'[head.length - 1] + (rows.length + 1) };
    var buf = await wb.xlsx.writeBuffer(), n = sydney(Date.now()), fname = name + '_' + n.slice(0, 10) + '_time-' + n.slice(11, 13) + n.slice(14, 16) + '.xlsx';
    var blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), file; try { file = new File([blob], fname, { type: blob.type }); } catch (e) { file = null; }
    showSaveDlg(blob, file, fname, head, rows);
  }
  // 匯出方式：分享 / 下載 / 下載方法二（data URL）/ 複製為文字
  function showSaveDlg(blob, file, fname, head, rows) {
    var d = $('saveDlg'), msg = $('saveMsg');
    $('saveName').textContent = fname; msg.textContent = '';
    var canShare = !!(file && navigator.canShare && navigator.share && navigator.canShare({ files: [file] }));
    $('saveShare').hidden = !canShare;
    $('saveShare').onclick = function () {
      navigator.share({ files: [file], title: fname }).then(function () {
        msg.textContent = '✓ 已分享'; toast('已匯出 ' + rows.length + ' 筆');
      }).catch(function (e) { if (!e || e.name !== 'AbortError') msg.textContent = '分享失敗：' + (e && e.message || e) + '，請試「下載」。'; });
    };
    $('saveDl').onclick = function () {
      try {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = fname;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
        msg.textContent = '已開始下載。請在通知欄或「檔案管理 → Download」找 ' + fname + '。沒有下載到請試「方法二」。';
      } catch (e) { msg.textContent = '下載失敗：' + e.message + '，請試「方法二」。'; }
    };
    $('saveDl2').onclick = function () {
      var r = new FileReader();
      r.onload = function () {
        try {
          var a = document.createElement('a');
          a.href = r.result; a.download = fname; a.target = '_blank';
          document.body.appendChild(a); a.click(); a.remove();
          msg.textContent = '已用方法二下載。如果打開了一個新頁面，請在該頁按「下載」或長按選擇「儲存」。';
        } catch (e) { msg.textContent = '方法二失敗：' + e.message + '，請試「複製為文字」。'; }
      };
      r.readAsDataURL(blob);
    };
    $('saveCopy').onclick = function () {
      var lines = [head].concat(rows).map(function (r) { return r.map(function (v) { return String(v == null ? '' : v).replace(/[\t\r\n]/g, ' '); }).join('\t'); });
      var text = lines.join('\n');
      var done = function () { msg.textContent = '✓ 已複製 ' + rows.length + ' 筆。可以直接貼到微信 / 電郵，或貼到 Excel 會自動分欄。'; };
      var fallback = function () {
        var ta = document.createElement('textarea');
        ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
        d.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
        var ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
        ta.remove();
        if (ok) done(); else msg.textContent = '這部手機不允許自動複製。';
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback);
      else fallback();
    };
    $('saveClose').onclick = function () { d.close(); };
    d.showModal();
  }

  // ---------- 相機掃描 ----------
  var stream = null, track = null, scanning = false, busy = false, torchOn = false, paused = false;

  // ---------- 掃描槍模式（手機內置掃描頭 / 藍牙掃描槍，鍵盤輸出 + Enter） ----------
  var wedgeBuf = '', wedgeTimer = null;
  function wedgeSetUi() {
    var on = !!settings.wedge;
    $('wedgeBtn').classList.toggle('on', on);
    $('wedgeBtn').textContent = on ? '🔫 掃描槍：開' : '🔫 掃描槍';
    $('wedgeBar').hidden = !on;
    if (on) wedgeFocus();
  }
  function dialogOpen() { return !!document.querySelector('dialog[open]'); }
  function wedgeFocus() {
    if (!settings.wedge || dialogOpen()) return;
    var a = document.activeElement;
    if (a && a !== document.body && a.id !== 'wedgeInput' && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
    try { $('wedgeInput').focus({ preventScroll: true }); } catch (e) { $('wedgeInput').focus(); }
  }
  function wedgeSubmit(text) {
    text = String(text || '').replace(/[\r\n\t]/g, '').trim();
    $('wedgeInput').value = ''; wedgeBuf = '';
    if (text.length < 4 || dialogOpen()) return;
    $('wedgeState').textContent = '最後掃描：' + (/#(s|sync)=/.test(text) ? '設定 QR' : text);   // 不顯示密碼
    handleScan(text, 'scanner');
  }
  $('wedgeBtn').onclick = function () {
    settings.wedge = !settings.wedge; save(K.settings, settings); wedgeSetUi();
    toast(settings.wedge ? '已開啟掃描槍模式：按掃描掣即可' : '已關閉掃描槍模式');
  };
  // 掃描頭把號碼「打字」到輸入框，最後加 Enter
  $('wedgeInput').addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.keyCode === 13 || e.key === 'Tab') { e.preventDefault(); wedgeSubmit($('wedgeInput').value || wedgeBuf); return; }
    if (e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { wedgeBuf += e.key; clearTimeout(wedgeTimer); wedgeTimer = setTimeout(function () { var t = $('wedgeInput').value || wedgeBuf; if (t) wedgeSubmit(t); }, 300); }
  });
  // 沒有 Enter 結尾的掃描頭：停止輸入 300ms 後自動處理
  $('wedgeInput').addEventListener('input', function () {
    clearTimeout(wedgeTimer);
    var v = $('wedgeInput').value;
    if (/[\r\n]/.test(v)) { wedgeSubmit(v); return; }
    wedgeTimer = setTimeout(function () { if ($('wedgeInput').value) wedgeSubmit($('wedgeInput').value); }, 300);
  });
  $('wedgeInput').addEventListener('focus', function () { $('wedgeBar').classList.remove('off'); $('wedgeState').textContent = $('wedgeState').textContent.replace('⚠ 請點一下這裡，再按掃描掣', '等待掃描…'); });
  $('wedgeInput').addEventListener('blur', function () {
    setTimeout(function () {
      if (!settings.wedge) return;
      wedgeFocus();
      if (document.activeElement !== $('wedgeInput')) { $('wedgeBar').classList.add('off'); $('wedgeState').textContent = '⚠ 請點一下這裡，再按掃描掣'; }
    }, 200);
  });
  $('wedgeBar').addEventListener('click', wedgeFocus);
  // 輸入框沒有焦點時（例如藍牙掃描槍）：直接收鍵盤輸入
  document.addEventListener('keydown', function (e) {
    if (!settings.wedge || dialogOpen()) return;
    var a = document.activeElement;
    if (a && a.id === 'wedgeInput') return;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
    if (e.key === 'Enter') { if (wedgeBuf) { e.preventDefault(); wedgeSubmit(wedgeBuf); } return; }
    if (e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      wedgeBuf += e.key; clearTimeout(wedgeTimer);
      wedgeTimer = setTimeout(function () { if (wedgeBuf) wedgeSubmit(wedgeBuf); }, 300);
    }
  });
  // 對話框關閉後回到掃描槍輸入
  document.addEventListener('close', function () { setTimeout(function () { if (document.activeElement === $('wedgeInput')) $('wedgeInput').blur(); wedgeFocus(); }, 100); }, true);
  setTimeout(wedgeSetUi, 0);
  var canvas = document.createElement('canvas');
  var ctx = canvas.getContext('2d', { willReadFrequently: true });
  var readerReady = null;

  function prepareReader() {
    if (!readerReady) {
      readerReady = ZXingWASM.prepareZXingModule({
        overrides: {
          locateFile: function (path, prefix) {
            return path.endsWith('.wasm') ? new URL('../vendor/zxing_reader.wasm', location.href).href : prefix + path;
          }
        },
        fireImmediately: true
      });
    }
    return readerReady;
  }

  var READ_OPTS = {
    formats: ['Code128', 'QRCode', 'DataMatrix', 'Code39', 'ITF', 'EAN13', 'PDF417'],
    tryHarder: true, tryRotate: true, tryInvert: false, tryDownscale: true,
    maxNumberOfSymbols: 4, textMode: 'HRI'
  };

  async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showResult('bad', '這個瀏覽器不支援相機', '請用 Chrome（Android）或 Safari（iPhone）開啟');
      return;
    }
    try {
      $('scanBtn').disabled = true;
      await prepareReader();
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1440 } }
      });
      var v = $('video');
      v.srcObject = stream; await v.play();
      track = stream.getVideoTracks()[0];
      try {
        var caps = track.getCapabilities ? track.getCapabilities() : {};
        if (caps.focusMode && caps.focusMode.indexOf('continuous') >= 0) {
          track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(function () {});
        }
        $('torchBtn').hidden = !caps.torch;
        zoomSteps = [];
        if (caps.zoom && caps.zoom.max > 1) {
          [1, 1.5, 2, 3].forEach(function (z) { if (z >= caps.zoom.min && z <= caps.zoom.max) zoomSteps.push(z); });
        }
        zoomIdx = 0;
        $('zoomBtn').hidden = zoomSteps.length < 2;
        $('zoomBtn').textContent = '🔍 1x';
      } catch (e) { $('torchBtn').hidden = true; $('zoomBtn').hidden = true; }
      scanning = true;
      $('cam').classList.add('on'); $('camIdle').style.display = 'none';
      $('scanBtn').textContent = '停止掃描'; $('scanBtn').classList.remove('primary'); $('scanBtn').classList.add('dark');
      showResult('', '掃描中…', settings.url ? '對準條碼' : '對準「設定 QR」');
      loop();
    } catch (e) {
      console.error(e);
      var msg = e && e.name === 'NotAllowedError' ? '請在瀏覽器設定允許使用相機' : (e && e.message) || '未知錯誤';
      showResult('bad', '無法開啟相機', msg);
      stopCamera();
    } finally {
      $('scanBtn').disabled = false;
    }
  }

  function stopCamera() {
    scanning = false;
    if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
    stream = null; track = null; torchOn = false;
    $('video').srcObject = null;
    $('cam').classList.remove('on'); $('camIdle').style.display = '';
    $('torchBtn').hidden = true; $('zoomBtn').hidden = true;
    tgeModeUntil = 0; $('cam').classList.remove('qr');
    $('scanBtn').textContent = '開始掃描'; $('scanBtn').classList.add('primary'); $('scanBtn').classList.remove('dark');
  }

  // 每一格畫面輪流用不同方法讀取：
  // 一般模式：全部格式（快）與高解像度 QR 交替；Team Global 模式：只讀 QR，多種處理方法
  var QR_ONLY = { formats: ['QRCode'], tryHarder: true, tryRotate: true, tryInvert: false, tryDownscale: true, maxNumberOfSymbols: 2, textMode: 'HRI' };
  function opts(base, extra) { var o = {}; for (var k in base) o[k] = base[k]; for (var j in extra) o[j] = extra[j]; return o; }
  var LINEAR = opts(READ_OPTS, { formats: ['Code128', 'Code39', 'ITF', 'EAN13'] });
  var MATRIX = opts(READ_OPTS, { formats: ['QRCode', 'DataMatrix', 'PDF417'] });
  // 全部用原始解像度（長而密的條碼如 FBA、WKY 縮細後會讀不到）；中間裁切 = 等於放大
  var PASSES_NORMAL = [
    { maxW: 2560, crop: 1, o: LINEAR },
    { maxW: 2560, crop: 1, o: MATRIX },
    { maxW: 2560, crop: 0.65, o: READ_OPTS },
    { maxW: 2560, crop: 0.5, o: LINEAR },
    { maxW: 2560, crop: 1, o: opts(QR_ONLY, { binarizer: 'GlobalHistogram' }) }
  ];
  var PASSES_TGE = [
    { maxW: 2560, crop: 1, o: QR_ONLY },
    { maxW: 2560, crop: 0.65, o: opts(QR_ONLY, { tryDenoise: true }) },
    { maxW: 2560, crop: 1, o: opts(QR_ONLY, { binarizer: 'GlobalHistogram' }) },
    { maxW: 2560, crop: 0.5, o: QR_ONLY }
  ];
  var passNo = 0;


  function grab(v, maxW, crop) {
    var vw = v.videoWidth, vh = v.videoHeight;
    var sw = vw * crop, sh = vh * crop, sx = (vw - sw) / 2, sy = (vh - sh) / 2;
    var scale = Math.min(1, maxW / Math.max(sw, sh));
    canvas.width = Math.round(sw * scale); canvas.height = Math.round(sh * scale);
    ctx.drawImage(v, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    return ctx.getImageData(0, 0, canvas.width, canvas.height);
  }

  async function loop() {
    if (!scanning) return;
    var v = $('video');
    if (!busy && !paused && v.readyState >= 2 && v.videoWidth) {
      busy = true;
      try {
        var tge = Date.now() < tgeModeUntil;
        if (!tge) $('cam').classList.remove('qr');
        var list = tge ? PASSES_TGE : PASSES_NORMAL;
        var pass = list[passNo++ % list.length];
        var frame = grab(v, pass.maxW, pass.crop);
        var results = await ZXingWASM.readBarcodes(frame, pass.o);
        var gotGood = false;
        if (window.DEBUG_SCAN) console.log('pass', list.indexOf(pass), canvas.width + 'x' + canvas.height, (results || []).map(function (r) { return r.format + ':' + r.text.slice(0, 30); }).join(' | '));
        if (results && results.length) {
          // 一張標籤可能有多個條碼：優先處理符合規則的那個
          var texts = results.filter(function (r) { return r.isValid !== false && r.text; }).map(function (r) { return r.text; });
          var good = texts.filter(function (t) { return accept(t); });
          // 同一畫面有多個單號：只記錄優先級最高的（例如 WKY…-001 優先於 Hunter 標籤）
          var top = Math.max.apply(null, good.map(function (t) { return LabelRules.classify(t).priority || 0; }).concat([0]));
          if (top > 0) good = good.filter(function (t) { return (LabelRules.classify(t).priority || 0) === top; });
          gotGood = good.length > 0;
          if (good.length) good.forEach(function (t) { handleScan(t, 'camera'); });
          else if (texts.length) handleScan(texts[0], 'camera');
        }
        // 讀不到：用後備讀取器讀印得不好的條碼（斷線、油墨擴散），所有標籤適用
        // 只接受符合物流公司規則的號碼；先找有件數 / 正確的單號，找不到才找主單條碼
        if (!gotGood && pass === PASSES_NORMAL[0] && window.C128Fix && scanning && !paused) {
          var fx = C128Fix.decode(frame, accept, 150) ||
                   C128Fix.decode(frame, function (t) { return !!LabelRules.mainLabel(t); }, 80);
          if (fx) handleScan(fx, 'camera');
        }
      } catch (e) { console.error(e); }
      busy = false;
    }
    setTimeout(loop, 60);
  }

  $('scanBtn').onclick = function () {
    // 在使用者點擊時啟動聲音（iPhone 需要）
    try { ensureAudio(); } catch (e) {}
    if (scanning) stopCamera(); else startCamera();
  };
  $('torchBtn').onclick = function () {
    if (!track) return;
    torchOn = !torchOn;
    track.applyConstraints({ advanced: [{ torch: torchOn }] }).catch(function () { toast('這部手機不支援電筒'); });
  };
  var zoomSteps = [], zoomIdx = 0;
  $('zoomBtn').onclick = function () {
    if (!track || zoomSteps.length < 2) return;
    zoomIdx = (zoomIdx + 1) % zoomSteps.length;
    var z = zoomSteps[zoomIdx];
    track.applyConstraints({ advanced: [{ zoom: z }] })
      .then(function () { $('zoomBtn').textContent = '🔍 ' + z + 'x'; })
      .catch(function () { toast('這部手機不支援放大'); });
  };
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && scanning) stopCamera();
  });



  // ---------- 啟動 ----------
  $('verTag').textContent = APP_VERSION;
  readSyncLink(); renderAll(); refresh(); pump();
  if (!settings.url) askSetup(); else if (!settings.operator) setTimeout(openSettings, 400);
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(function (e) { console.warn('SW', e); });
  setTimeout(function () { prepareReader().catch(function () {}); }, 500);
})();
