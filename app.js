(function () {
  'use strict';

  // ---------- 儲存 ----------
  var KEY_RECORDS = 'labelScanner.records.v1';
  var KEY_SETTINGS = 'labelScanner.settings.v1';

  function load(key, fallback) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
    catch (e) { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { toast('⚠ 儲存失敗：手機空間不足？請先匯出並清除記錄'); return false; }
  }

  var records = load(KEY_RECORDS, []);
  var settings = load(KEY_SETTINGS, { operator: '', batch: '第1批' });
  if (!settings.batch) settings.batch = '第1批';

  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(function () {});
  }

  function persist() { return save(KEY_RECORDS, records); }
  function codeIndex() {
    var m = new Map();
    records.forEach(function (r, i) { if (r.status === '正常') m.set(r.key || r.code, i); });
    return m;
  }
  var codes = codeIndex();

  // ---------- 工具 ----------
  var $ = function (id) { return document.getElementById(id); };
  function pad(n) { return String(n).padStart(2, '0'); }
  function fmtDate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function fmtTime(d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); }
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
    if (navigator.vibrate) navigator.vibrate(kind === 'ok' ? 150 : kind === 'warn' ? [150, 80, 150, 80, 150] : [300, 100, 300]);
    var f = $('flash');
    f.style.background = kind === 'ok' ? 'rgba(34,197,94,.45)' : kind === 'warn' ? 'rgba(234,179,8,.45)' : 'rgba(239,68,68,.45)';
    f.style.opacity = 1; setTimeout(function () { f.style.opacity = 0; }, 250);
  }

  // ---------- 顯示結果 ----------
  function showResult(kind, t1, t2, extraHtml) {
    var el = $('result');
    el.className = 'result ' + (kind || '');
    el.innerHTML = '<div class="t1">' + esc(t1) + '</div><div class="t2">' + esc(t2 || '') + '</div>' +
      (extraHtml ? '<div class="extra">' + extraHtml + '</div>' : '');
  }

  // ---------- 記錄 ----------
  function addRecord(company, code, status, note, ref, piece, key) {
    var now = new Date();
    var rec = {
      id: now.getTime() + '-' + Math.random().toString(36).slice(2, 7),
      ts: now.toISOString(), date: fmtDate(now), time: fmtTime(now),
      batch: settings.batch, operator: settings.operator,
      company: company, code: code, piece: piece || '', key: key || code, ref: ref || '', status: status, note: note || ''
    };
    records.push(rec);
    if (!persist()) { records.pop(); return null; }
    if (status === '正常') codes.set(rec.key, records.length - 1);
    syncQueueAdd(rec);
    render();
    return rec;
  }

  // ---------- 自動上傳到 Google 試算表 ----------
  // 設定方法：在手機打開 App 連結 #sync=<上傳網址>&key=<密碼>（只需一次，之後會記住）
  var KEY_OUTBOX = 'labelScanner.outbox.v1';
  var outbox = load(KEY_OUTBOX, { add: {}, del: [] });
  if (!outbox.add) outbox.add = {}; if (!outbox.del) outbox.del = [];
  function readSyncLink() {
    var m = location.hash.match(/sync=([^&]+)&key=([^&]+)/);
    if (!m) return;
    settings.syncUrl = decodeURIComponent(m[1]); settings.syncKey = decodeURIComponent(m[2]);
    save(KEY_SETTINGS, settings);
    // 已設定之前的記錄也上傳
    records.forEach(function (r) { outbox.add[r.id] = r; });
    save(KEY_OUTBOX, outbox);
    history.replaceState(null, '', location.pathname);
    setTimeout(function () { toast('已設定自動上傳到 Google 試算表'); syncSoon(); }, 800);
  }
  readSyncLink();
  window.addEventListener('hashchange', readSyncLink);
  function syncQueueAdd(rec) {
    if (!settings.syncUrl) return;
    outbox.add[rec.id] = rec; save(KEY_OUTBOX, outbox); syncSoon();
  }
  function syncQueueDel(ids) {
    if (!settings.syncUrl) return;
    ids.forEach(function (id) {
      if (outbox.add[id]) delete outbox.add[id]; else outbox.del.push(id);
    });
    save(KEY_OUTBOX, outbox); syncSoon();
  }
  var syncBusy = false, syncTimer = null, syncErr = '';
  function syncSoon() { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 800); syncUi(); }
  function syncPending() { return Object.keys(outbox.add).length + outbox.del.length; }
  function syncUi() {
    var el = $('syncState'); if (!el) return;
    if (!settings.syncUrl) { el.hidden = true; return; }
    el.hidden = false;
    var n = syncPending();
    el.className = 'sync ' + (n ? (syncErr ? 'err' : 'wait') : 'ok');
    el.textContent = n ? ('☁️ 待上傳 ' + n + ' 筆' + (syncErr ? '（' + syncErr + '）' : '…')) : '☁️ 已全部上傳到 Google 試算表';
  }
  function syncNow() {
    if (!settings.syncUrl || syncBusy) return;
    var ids = Object.keys(outbox.add).slice(0, 200), dels = outbox.del.slice(0, 200);
    if (!ids.length && !dels.length) { syncErr = ''; syncUi(); return; }
    if (navigator.onLine === false) { syncErr = '沒有網絡'; syncUi(); return; }
    syncBusy = true;
    var body = JSON.stringify({ key: settings.syncKey, device: settings.operator || '',
      add: ids.map(function (id) { return outbox.add[id]; }), del: dels });
    fetch(settings.syncUrl, { method: 'POST', body: body, redirect: 'follow' })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (!res || !res.ok) throw new Error(res && res.error || '上傳失敗');
        (res.done || []).forEach(function (id) { delete outbox.add[id]; });
        outbox.del = outbox.del.filter(function (id) { return dels.indexOf(id) < 0; });
        save(KEY_OUTBOX, outbox); syncErr = '';
      })
      .catch(function (e) { syncErr = navigator.onLine === false ? '沒有網絡' : '稍後重試'; console.warn('sync', e); })
      .then(function () { syncBusy = false; syncUi(); if (syncPending() && !syncErr) syncSoon(); });
  }
  setInterval(syncNow, 15000);
  window.addEventListener('online', syncSoon);
  setTimeout(syncSoon, 1500);

  var lastPriorityAt = 0;
  var lastOkCode = '', lastOkAt = 0, lastMsgKey = '', lastMsgAt = 0;

  function handleScan(raw, source) {
    var now = Date.now();
    var r = LabelRules.classify(raw);

    if (r.ok) {
      // 啟順：條碼沒有箱號（每箱一樣），按掃描次數記錄
      if (r.ocrCarton) { onCartonLabel(r, source); return true; }
      // 同一個條碼仍在鏡頭前：不重複提示
      if (r.code === lastOkCode && now - lastOkAt < 4000 && source === 'camera') {
        lastOkAt = now; if (r.priority) lastPriorityAt = now;   // 仍在鏡頭前：延長時間
        return true;
      }
      // 剛記錄了優先標籤（如 WKY…-001）：5 秒內忽略同一件貨上的其他物流標籤，避免重複計算
      if (source === 'camera' && !r.priority && now - lastPriorityAt < 5000) return true;
      if (r.priority) lastPriorityAt = now;
      var fixedSingle = r.piece ? dropAutoSingle(r) : false;
      if (codes.has(r.code)) {
        lastOkCode = r.code; lastOkAt = now;
        var idx = codes.get(r.code);
        var prev = records[idx];
        beep('warn');
        showResult('warn', '⚠ 已掃過（第 ' + (idx + 1) + ' 筆，' + prev.time + '）', r.code);
        return true;
      }
      lastOkCode = r.code; lastOkAt = now;
      tgeModeUntil = 0; $('cam').classList.remove('qr');
      if (mainWatch && r.main === mainWatch.main) mainWatch = null;
      if (r.needsRef) {
        // T6：需要另外輸入 Customer Ref
        beep('ok');
        openRefDialog(r.company, r.code, '', scanning);
        return true;
      }
      addRecord(r.company, r.record || r.main, '正常', '', '', r.piece, r.code);
      beep('ok');
      showResult('ok', '✓ ' + r.company + (r.piece ? '　第 ' + parseInt(r.piece, 10) + ' 件' : ''), r.record || r.main,
        fixedSingle ? '<span class="hint">已改正：這張單有多箱，之前的「單箱」記錄已刪除</span>' : '');
      return true;
    }

    // 錯誤的條碼或未知格式：不自動記錄
    // 剛成功掃描（標籤仍在鏡頭前）：同一張標籤上的其他條碼不提示，避免蓋住綠色結果
    if (source === 'camera' && now - lastOkAt < 3000) return false;
    var ml = LabelRules.mainLabel(raw);
    if (ml) { onMainLabel(ml, source, now); return false; }
    var key = r.reason + '|' + raw;
    if (source === 'camera' && key === lastMsgKey && now - lastMsgAt < 3000) return false;
    lastMsgKey = key; lastMsgAt = now;
    if (!/Team Global/.test(r.hint)) beep('bad');
    if (r.reason === 'unknown') {
      pendingUnknown = String(raw).slice(0, 80);
      showResult('bad', '✗ ' + r.hint, pendingUnknown,
        '<button class="btn small danger" id="forceBtn">仍然記錄（標示為異常）</button>');
      $('forceBtn').onclick = function () {
        if (!pendingUnknown) return;
        addRecord('未知', pendingUnknown, '異常', '無法辨認的條碼格式');
        showResult('bad', '已記錄為異常', pendingUnknown);
        pendingUnknown = '';
      };
    } else if (/Team Global/.test(r.hint)) {
      // 認出 Team Global 標籤，但未讀到 QR code：轉為 QR 專用模式
      var wasOn = now < tgeModeUntil;
      tgeModeUntil = now + 8000;
      $('cam').classList.add('qr');
      showResult('warn', 'Team Global：請把 QR code 移到方框內，靠近一點', '正在讀取 QR code…',
        '<button class="btn small" id="tgeManualBtn">讀不到？手動輸入 Connote</button>');
      $('tgeManualBtn').onclick = function () { openManual(TGE_PREFIX); };
      return false;
    } else {
      showResult('bad', '✗ ' + r.hint, String(raw).slice(0, 40));
    }
    return false;
  }
  var tgeModeUntil = 0;
  var TGE_PREFIX = '906503000';
  var pendingUnknown = '';

  // ---------- 主單標籤（沒有件數）：Crazy、華鑫 ----------
  // 多箱的單：要掃每一箱的件數標籤；只有 1 箱的單：只有主單標籤，員工確認後記錄為第 1 件
  var mainWatch = null, declinedMains = {}, singleOpen = false;
  function hasPieces(info) {
    return records.some(function (x) { return x.company === info.company && (x.code === info.main || String(x.code).indexOf(info.main + '-') === 0) && x.status === '正常' && x.note !== AUTO_NOTE; });
  }
  function onMainLabel(info, source, now) {
    if (singleOpen) return;
    var main = info.main, co = info.company;
    // 剛記錄了這張單（標籤仍在鏡頭前）：不再重複處理
    if (source === 'camera' && main === lastOkCode && now - lastOkAt < 4000) { lastOkAt = now; return; }
    if (hasPieces(info)) {
      if (source === 'camera' && lastMsgKey === 'cm|' + main && now - lastMsgAt < 3000) return;
      lastMsgKey = 'cm|' + main; lastMsgAt = now;
      showResult('warn', co + '：這張單已記錄件數標籤，不用掃主單標籤', main);
      return;
    }
    if (source !== 'camera') { if (info.auto) autoSingle(info); else askSingle(info); return; }
    if (declinedMains[main]) {
      if (lastMsgKey === 'cm|' + main && now - lastMsgAt < 3000) return;
      lastMsgKey = 'cm|' + main; lastMsgAt = now;
      beep('bad'); showResult('bad', co + '：請掃有件數的條碼（' + info.example + '）', main);
      return;
    }
    // 先等 1.5 秒：如果鏡頭同時看到件數條碼，會優先記錄件數條碼，不會彈出詢問
    if (!mainWatch || mainWatch.main !== main || now - mainWatch.last > 2000) {
      mainWatch = { main: main, since: now, last: now };
      showResult('warn', co + ' 主單條碼', '如有件數條碼（' + info.example + '）請掃件數條碼');
      return;
    }
    mainWatch.last = now;
    if (now - mainWatch.since >= 1500) { if (info.auto) autoSingle(info); else askSingle(info); }
  }
  // 華鑫：沒有件數的條碼 = 只有 1 箱，直接記錄（如之後掃到同一單的件數條碼，會自動刪除這筆）
  var AUTO_NOTE = '單箱（沒有件數條碼）';
  function autoSingle(info) {
    var main = info.main, co = info.company, key = main + '-' + info.single;
    mainWatch = null;
    lastOkCode = main; lastOkAt = Date.now();
    if (codes.has(key)) {
      var idx = codes.get(key);
      beep('warn'); showResult('warn', '⚠ 已掃過（第 ' + (idx + 1) + ' 筆，' + records[idx].time + '）', main);
      return;
    }
    addRecord(co, main, '正常', AUTO_NOTE, '', info.single, key);
    beep('ok'); showResult('ok', '✓ ' + co + '　單箱（1/1）', main);
  }
  // 掃到件數條碼時：如果同一單之前被當成單箱自動記錄（其實是多箱單的上方條碼），刪除那筆
  function dropAutoSingle(r) {
    var gone = records.filter(function (x) { return x.company === r.company && x.code === r.main && x.note === AUTO_NOTE; });
    records = records.filter(function (x) { return gone.indexOf(x) < 0; });
    if (gone.length) { persist(); codes = codeIndex(); syncQueueDel(gone.map(function (x) { return x.id; })); render(); return true; }
    return false;
  }
  function askSingle(info) {
    var main = info.main, co = info.company;
    mainWatch = null; singleOpen = true; paused = true;
    beep('warn');
    $('singleTitle').textContent = co + '：這張單只有 1 箱？';
    $('singleCode').textContent = main;
    $('singleExample').textContent = info.example;
    var d = $('singleDlg');
    d.onclose = function () {
      singleOpen = false; paused = false;
      lastOkCode = main; lastOkAt = Date.now();   // 關閉後同一張標籤短時間內不再詢問
      if (d.returnValue === 'yes') {
        var key = main + '-' + info.single;
        if (codes.has(key)) {
          var idx = codes.get(key);
          beep('warn'); showResult('warn', '⚠ 已掃過（第 ' + (idx + 1) + ' 筆，' + records[idx].time + '）', main);
          return;
        }
        addRecord(co, main, '正常', '單箱（主單標籤）', '', info.single, key);
        beep('ok'); showResult('ok', '✓ ' + co + '　單箱（1/1）', main);
      } else {
        declinedMains[main] = true;
        showResult('warn', co + '：請掃每一箱的件數條碼', main + info.example);
      }
    };
    d.returnValue = ''; d.showModal();
  }

  // ---------- 畫面 ----------
  function render() {
    var batchRecs = records.filter(function (r) { return r.batch === settings.batch; });
    $('batchChip').textContent = settings.batch + (settings.operator ? ' · ' + settings.operator : '');
    $('statBatch').textContent = batchRecs.length;
    $('statAll').textContent = records.length;
    $('statBad').textContent = records.filter(function (r) { return r.status !== '正常'; }).length;

    var counts = {};
    batchRecs.forEach(function (r) { counts[r.company] = (counts[r.company] || 0) + 1; });
    $('companyChips').innerHTML = Object.keys(counts).map(function (k) {
      return '<span>' + esc(k) + ' ' + counts[k] + '</span>';
    }).join('');

    $('listInfo').textContent = '本批 · 最新在上';
    var html = '';
    for (var i = records.length - 1, shown = 0; i >= 0 && shown < 200; i--) {
      var r = records[i];
      if (r.batch !== settings.batch) continue;
      shown++;
      html += '<div class="item' + (r.status !== '正常' ? ' abn' : '') + '">' +
        '<div class="no">' + (batchRecs.indexOf(r) + 1) + '</div>' +
        '<div><div class="code">' + esc(r.code) + (r.piece ? ' <small>件 ' + esc(r.piece) + '</small>' : '') + '</div>' +
        '<div class="meta">' + esc(r.company) + (r.ref ? ' · Ref ' + esc(r.ref) : '') + ' · ' + esc(r.time) + (r.status !== '正常' ? ' · ' + esc(r.status) : '') + '</div></div>' +
        '<button class="del" data-id="' + esc(r.id) + '" aria-label="刪除">×</button></div>';
    }
    $('list').innerHTML = html || '<div class="empty">本批未有記錄</div>';
  }

  $('list').addEventListener('click', function (e) {
    var b = e.target.closest('.del'); if (!b) return;
    var rec = records.find(function (r) { return r.id === b.dataset.id; });
    if (!rec) return;
    confirmBox('刪除記錄', '刪除「' + rec.code + '」？', function () {
      records = records.filter(function (r) { return r.id !== rec.id; });
      persist(); codes = codeIndex(); syncQueueDel([rec.id]); render(); toast('已刪除');
    });
  });

  // ---------- 對話框 ----------
  function confirmBox(title, text, onOk) {
    $('confirmTitle').textContent = title; $('confirmText').textContent = text;
    var d = $('confirmDlg');
    d.onclose = function () { if (d.returnValue === 'ok') onOk(); };
    d.returnValue = ''; d.showModal();
  }

  function openSettings() {
    $('opInput').value = settings.operator; $('batchInput').value = settings.batch;
    var d = $('settingsDlg');
    d.onclose = function () {
      if (d.returnValue !== 'save') return;
      settings.operator = $('opInput').value.trim();
      settings.batch = $('batchInput').value.trim() || settings.batch;
      save(KEY_SETTINGS, settings); render();
    };
    d.returnValue = ''; d.showModal();
  }
  $('settingsBtn').onclick = openSettings;
  $('testSoundBtn').onclick = function (e) {
    e.preventDefault();
    beep('ok'); setTimeout(function () { beep('warn'); }, 900); setTimeout(function () { beep('bad'); }, 1900);
  };
  $('batchChip').onclick = openSettings;

  $('newBatchBtn').onclick = function () {
    var m = settings.batch.match(/^(.*?)(\d+)(\D*)$/);
    var next = m ? m[1] + (parseInt(m[2], 10) + 1) + m[3] : settings.batch + '-2';
    $('opInput').value = settings.operator; $('batchInput').value = next;
    var d = $('settingsDlg');
    d.onclose = function () {
      if (d.returnValue !== 'save') return;
      settings.operator = $('opInput').value.trim();
      settings.batch = $('batchInput').value.trim() || next;
      save(KEY_SETTINGS, settings); render(); showResult('', '已開始：' + settings.batch, '—');
    };
    d.returnValue = ''; d.showModal();
  };

  $('manualBtn').onclick = function () { openManual(''); };
  function openManual(prefill) {
    $('manualInput').value = prefill || ''; $('manualDetect').textContent = prefill ? '請輸入標籤上 CONNOTE # 的餘下數字' : '';
    var d = $('manualDlg');
    d.onclose = function () {
      if (d.returnValue !== 'save') return;
      var v = $('manualInput').value.trim().toUpperCase();
      if (!v) return;
      var r = LabelRules.classify(v);
      if (r.ok) { handleScan(v, 'manual'); }
      else if (LabelRules.mainLabel(v)) { onMainLabel(LabelRules.mainLabel(v), 'manual', Date.now()); }
      else {
        addRecord('未知', v, '異常', '手動輸入：' + r.hint);
        beep('warn'); showResult('warn', '已記錄為異常（' + r.hint + '）', v);
      }
    };
    d.returnValue = ''; d.showModal();
    setTimeout(function () {
      var el = $('manualInput'); el.focus();
      try { el.setSelectionRange(el.value.length, el.value.length); } catch (e) {}
    }, 50);
  }
  $('manualInput').addEventListener('input', function () {
    var v = this.value.trim().toUpperCase();
    if (!v) { $('manualDetect').textContent = ''; return; }
    var r = LabelRules.classify(v);
    $('manualDetect').style.color = r.ok ? 'var(--ok)' : 'var(--bad)';
    $('manualDetect').textContent = r.ok ? '✓ ' + r.company : '✗ ' + r.hint + '（仍可記錄為異常）';
  });

  // 清除資料並更新：刪除所有記錄和快取，重新下載最新版本
  $('clearBtn').onclick = function () {
    var n = records.length;
    if (!navigator.onLine) {
      if (!n) { toast('沒有網絡，連網後再按一次即可更新'); return; }
      confirmBox('清除所有記錄',
        '現在沒有網絡，只會刪除全部 ' + n + ' 筆記錄（所有批次），批次重設為「第1批」。連網後再按一次即可更新 App。清除後無法復原，請確認已匯出 Excel。',
        function () { records = []; persist(); codes = codeIndex(); settings.batch = '第1批'; save(KEY_SETTINGS, settings); render(); toast('已清除所有記錄，批次重設為第1批'); });
      return;
    }
    confirmBox('清除資料並更新',
      (n ? '會刪除全部 ' + n + ' 筆記錄（所有批次），' : '') + '批次重設為「第1批」，並重新下載最新版本 App。' + (n ? '清除後無法復原，請確認已匯出 Excel。' : ''),
      function () { resetApp(); });
  };

  async function resetApp() {
    showResult('', '正在清除資料並更新…', '請稍候');
    if (scanning) stopCamera();
    records = [];
    try { localStorage.removeItem(KEY_RECORDS); } catch (e) {}
    settings.batch = '第1批'; save(KEY_SETTINGS, settings);   // 批次重設為第1批（保留掃描人員）
    try {
      if (window.caches) { var ks = await caches.keys(); await Promise.all(ks.map(function (k) { return caches.delete(k); })); }
    } catch (e) {}
    try {
      if (navigator.serviceWorker) {
        var regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map(function (r) { return r.unregister(); }));
      }
    } catch (e) {}
    location.replace(location.pathname + '?r=' + Date.now());
  }

  // ---------- 匯出 Excel ----------
  $('exportBtn').onclick = function () {
    if (!records.length) { toast('沒有記錄可以匯出'); return; }
    var update = function () {
      var all = $('exportScope').value === 'all';
      var n = all ? records.length : records.filter(function (r) { return r.batch === settings.batch; }).length;
      $('exportInfo').textContent = '共 ' + n + ' 筆記錄';
    };
    $('exportScope').onchange = update; update();
    var d = $('exportDlg');
    d.onclose = function () {
      if (d.returnValue !== 'go') return;
      var all = $('exportScope').value === 'all';
      var rows = all ? records.slice() : records.filter(function (r) { return r.batch === settings.batch; });
      if (!rows.length) { toast('本批沒有記錄'); return; }
      exportExcel(rows, all ? '' : settings.batch).catch(function (e) {
        console.error(e); toast('匯出失敗：' + e.message);
      });
    };
    d.returnValue = ''; d.showModal();
  };

  function safeName(s) {
    return String(s).replace(/[^\p{L}\p{N} ._-]/gu, '').trim();
  }

  async function exportExcel(rows, batchName) {
    if (!window.ExcelJS) throw new Error('Excel 元件未載入，請重新開啟 App');
    var wb = new ExcelJS.Workbook();
    wb.creator = '入貨掃描';
    wb.created = new Date();

    var headerFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } };
    var badFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
    var border = { bottom: { style: 'thin', color: { argb: 'FFE5E7EB' } } };
    var cols = [
      { header: '序號', key: 'no', width: 7 },
      { header: '日期', key: 'date', width: 12 },
      { header: '時間', key: 'time', width: 10 },
      { header: '物流公司', key: 'company', width: 20 },
      { header: '單號', key: 'code', width: 28 },
      { header: '件號', key: 'piece', width: 7 },
      { header: 'Customer Ref', key: 'ref', width: 20 },
      { header: '狀態', key: 'status', width: 8 },
      { header: '批次', key: 'batch', width: 12 },
      { header: '掃描人員', key: 'operator', width: 12 },
      { header: '備註', key: 'note', width: 30 }
    ];

    function detailSheet(name, data, emptyText) {
      var ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
      ws.columns = cols;
      ws.getColumn('code').numFmt = '@';
      ws.getColumn('ref').numFmt = '@';
      ws.getColumn('piece').numFmt = '@';
      var hr = ws.getRow(1);
      hr.font = { bold: true, color: { argb: 'FFFFFFFF' } }; hr.height = 22;
      hr.eachCell(function (c) { c.fill = headerFill; c.alignment = { vertical: 'middle' }; });
      data.forEach(function (r, i) {
        var row = ws.addRow({
          no: i + 1, date: r.date, time: r.time, company: r.company, code: String(r.code), piece: r.piece ? String(r.piece) : '', ref: r.ref ? String(r.ref) : '',
          status: r.status, batch: r.batch, operator: r.operator, note: r.note
        });
        row.getCell('code').value = String(r.code);
        row.getCell('ref').value = r.ref ? String(r.ref) : '';
        row.getCell('piece').value = r.piece ? String(r.piece) : '';
        row.eachCell({ includeEmpty: true }, function (c) {
          c.border = border;
          if (r.status !== '正常') c.fill = badFill;
        });
      });
      if (!data.length && emptyText) ws.addRow({ no: '', company: emptyText });
      if (data.length) ws.autoFilter = { from: 'A1', to: 'K' + (data.length + 1) };
      return ws;
    }

    var ok = rows.filter(function (r) { return r.status === '正常'; });
    var bad = rows.filter(function (r) { return r.status !== '正常'; });

    // 工作表 1：入貨明細
    detailSheet('入貨明細', rows);

    // 工作表 2：總結
    var s = wb.addWorksheet('總結');
    s.columns = [{ width: 22 }, { width: 14 }];
    var now = new Date();
    var info = [
      ['入貨記錄總結', ''],
      ['匯出時間', fmtDate(now) + ' ' + fmtTime(now)],
      ['批次', batchName || '全部'],
      ['掃描人員', Array.from(new Set(rows.map(function (r) { return r.operator; }).filter(Boolean))).join('、') || '—'],
      ['總箱數', rows.length],
      ['正常', ok.length],
      ['異常', bad.length],
      ['', ''],
      ['物流公司', '箱數']
    ];
    info.forEach(function (r) { s.addRow(r); });
    s.getRow(1).font = { bold: true, size: 14 };
    [5, 6, 7].forEach(function (n) { s.getRow(n).font = { bold: true }; });
    s.getRow(7).getCell(2).font = { bold: true, color: { argb: bad.length ? 'FFB91C1C' : 'FF111827' } };
    var hr2 = s.getRow(9);
    hr2.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hr2.eachCell(function (c) { c.fill = headerFill; });
    var companies = LabelRules.COMPANIES.slice();
    ok.forEach(function (r) { if (companies.indexOf(r.company) < 0) companies.push(r.company); });
    companies.forEach(function (c) {
      var n = ok.filter(function (r) { return r.company === c; }).length;
      var row = s.addRow([c, n]);
      row.eachCell(function (cell) { cell.border = border; });
    });
    if (bad.length) {
      var br = s.addRow(['異常（需跟進）', bad.length]);
      br.eachCell(function (cell) { cell.fill = badFill; cell.font = { bold: true, color: { argb: 'FFB91C1C' } }; });
    }
    var tr = s.addRow(['合計', rows.length]); tr.font = { bold: true };

    // 工作表 3：異常
    detailSheet('異常', bad, '沒有異常記錄');

    var buf = await wb.xlsx.writeBuffer();
    var fname = '入貨記錄_' + fmtDate(now) + '_time-' + pad(now.getHours()) + pad(now.getMinutes()) + (batchName ? '_' + safeName(batchName) : '') + '.xlsx';
    var blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    var file;
    try { file = new File([blob], fname, { type: blob.type }); } catch (e) { file = null; }

    showSaveDlg(blob, file, fname, rows);
  }

  // 匯出方式：分享 / 下載 / 下載方法二（data URL）/ 複製為文字
  function showSaveDlg(blob, file, fname, rows) {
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
      var head = ['序號', '日期', '時間', '物流公司', '單號', '件號', '狀態', '批次', '掃描人員', '備註'];
      var lines = [head.join('\t')];
      rows.forEach(function (x, k) {
        lines.push([k + 1, x.date, x.time, x.company, x.code, x.piece || '', x.status, x.batch, x.operator, x.note || ''].map(function (v) {
          return String(v == null ? '' : v).replace(/[\t\r\n]/g, ' ');
        }).join('\t'));
      });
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
    $('wedgeState').textContent = '最後掃描：' + text;
    handleScan(text, 'scanner');
  }
  $('wedgeBtn').onclick = function () {
    settings.wedge = !settings.wedge; save(KEY_SETTINGS, settings); wedgeSetUi();
    toast(settings.wedge ? '已開啟掃描槍模式：按掃描掣即可' : '已關閉掃描槍模式');
  };
  // 掃描頭把號碼「打字」到輸入框，最後加 Enter
  $('wedgeInput').addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.keyCode === 13 || e.key === 'Tab') { e.preventDefault(); wedgeSubmit($('wedgeInput').value); }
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
  document.addEventListener('close', function () { setTimeout(wedgeFocus, 100); }, true);
  setTimeout(wedgeSetUi, 0);
  var canvas = document.createElement('canvas');
  var ctx = canvas.getContext('2d', { willReadFrequently: true });
  var readerReady = null;

  function prepareReader() {
    if (!readerReady) {
      readerReady = ZXingWASM.prepareZXingModule({
        overrides: {
          locateFile: function (path, prefix) {
            return path.endsWith('.wasm') ? new URL('vendor/zxing_reader.wasm', location.href).href : prefix + path;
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
      showResult('', '掃描中…', '對準條碼');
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

  // ---------- 啟順：同一張單每箱條碼一樣（Transfer number），由員工輸入箱號 ----------
  var cartonDlgOpen = false;
  function knownTotal(code) {
    for (var i = records.length - 1; i >= 0; i--) {
      var x = records[i];
      if (x.company === '啟順' && x.status === '正常' && String(x.code).indexOf(code + '-') === 0) {
        var m = String(x.note).match(/\/(\d+)/); if (m) return parseInt(m[1], 10);
      }
    }
    return 0;
  }
  function saveCarton(code, n, t, how) {
    var key = code + '-' + n, now = Date.now();
    cartonHold = { code: code, last: now };
    lastOkCode = key; lastOkAt = now;
    if (codes.has(key)) {
      var idx = codes.get(key);
      beep('warn'); showResult('warn', '⚠ 已掃過（第 ' + (idx + 1) + ' 筆，' + records[idx].time + '）', key);
      return;
    }
    addRecord('啟順', key, '正常', t ? n + '/' + t : '', '', String(n), key);
    beep('ok'); showResult('ok', '✓ 啟順　第 ' + n + ' 件' + (t ? '（共 ' + t + ' 件）' : ''), key);
  }
  var cartonHold = null;
  // 條碼沒有箱號：不用問，按掃描次數記錄（第 1 次 = -1，第 2 次 = -2 …）
  var COUNT_NOTE = '按掃描次數';
  function onCartonLabel(r, source) {
    var code = r.code, now = Date.now();
    // 同一張標籤仍在鏡頭前：不重複計算；移開再對準下一箱才會再計
    if (source === 'camera' && cartonHold && cartonHold.code === code && now - cartonHold.last < 2500) { cartonHold.last = now; return; }
    var n = 0;
    records.forEach(function (x) {
      if (x.company === '啟順' && x.status === '正常' && String(x.code).indexOf(code + '-') === 0) {
        var k = parseInt(String(x.code).slice(code.length + 1), 10); if (k > n) n = k;
      }
    });
    n++;
    var key = code + '-' + n;
    cartonHold = { code: code, last: now };
    lastOkCode = key; lastOkAt = now;
    addRecord('啟順', key, '正常', COUNT_NOTE, '', String(n), key);
    beep('ok'); showResult('ok', '✓ 啟順　第 ' + n + ' 次掃描', key,
      '<span class="hint">條碼沒有箱號，按掃描次數記錄；掃錯可在下面記錄按 × 刪除</span>');
  }
  function openCartonDlg(code, why) {
    cartonDlgOpen = true; paused = true;
    beep('warn');
    $('cartonCode').textContent = code;
    $('cartonWhy').textContent = why ? why + '，請手動輸入。' : '';
    $('cartonNo').value = '';
    var kt = knownTotal(code); $('cartonTotal').value = kt ? String(kt) : '';
    var d = $('cartonDlg');
    d.onclose = function () {
      cartonDlgOpen = false; paused = false;
      cartonHold = { code: code, last: Date.now() };
      if (d.returnValue !== 'save') { showResult('', '已取消', code); return; }
      var n = parseInt($('cartonNo').value, 10), t = parseInt($('cartonTotal').value, 10) || 0;
      if (!(n >= 1) || (t && n > t)) { beep('bad'); showResult('bad', '箱號不正確', code); return; }
      saveCarton(code, n, t, 'manual');
    };
    d.returnValue = ''; d.showModal();
    setTimeout(function () { $('cartonNo').focus(); }, 50);
  }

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
          var good = texts.filter(function (t) { return LabelRules.classify(t).ok; });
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
          var fx = C128Fix.decode(frame, function (t) { return LabelRules.classify(t).ok; }, 150) ||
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


  // ---------- Customer Ref 對話框（T6）----------
  function openRefDialog(company, code, ref, autoOcr) {
    paused = true;
    $('refTitle').textContent = company + '：確認單號和 Customer Ref';
    $('refCode').value = code; $('refInput').value = ref || '';
    $('refStatus').textContent = ref ? '已從標籤讀取，請核對' : '';
    var d = $('refDlg');
    d.onclose = function () {
      paused = false;
      if (d.returnValue !== 'save') { showResult('', '已取消', code); return; }
      var c2 = $('refCode').value.trim().toUpperCase().replace(/\s+/g, '');
      var r2 = $('refInput').value.trim().replace(/\s+/g, '');
      var chk = LabelRules.classify(c2);
      if (codes.has(c2)) {
        var idx = codes.get(c2);
        beep('warn'); showResult('warn', '⚠ 已掃過（第 ' + (idx + 1) + ' 筆，' + records[idx].time + '）', c2);
        return;
      }
      var status = chk.ok && r2 ? '正常' : '異常';
      var note = !chk.ok ? '單號格式不符' : (!r2 ? '缺少 Customer Ref' : '');
      addRecord(chk.ok ? chk.company : company, c2, status, note, r2);
      lastOkCode = c2; lastOkAt = Date.now();
      if (status === '正常') { beep('ok'); showResult('ok', '✓ ' + company + '　Ref ' + r2, c2); }
      else { beep('warn'); showResult('warn', '已記錄為異常（' + note + '）', c2); }
    };
    d.returnValue = ''; d.showModal();
  }

  // ---------- 啟動 ----------
  var APP_VERSION = 'v26';
  $('verTag').textContent = APP_VERSION;
  render();
  if (!settings.operator) setTimeout(openSettings, 300);
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').then(function (reg) { reg.update().catch(function () {}); })
      .catch(function (e) { console.warn('SW', e); });
    // 新版本生效時自動重新載入一次（掃描中就等停止後）
    var hadController = !!navigator.serviceWorker.controller, reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadController || reloaded) return;
      reloaded = true;
      if (!scanning && !records.length) location.reload();
      else toast('App 已更新，下次開啟時生效');
    });
  }
  // 預先載入掃描元件，離線時也能用
  setTimeout(function () { prepareReader().catch(function () {}); }, 500);
})();
