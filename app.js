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
    records.forEach(function (r, i) { if (r.status === '正常') m.set(r.code, i); });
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
  var audioCtx;
  function beep(kind) {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      var tones = kind === 'ok' ? [[1250, 0.09]] : kind === 'warn' ? [[700, 0.12], [700, 0.12]] : [[330, 0.25]];
      var t = audioCtx.currentTime;
      tones.forEach(function (tone) {
        var o = audioCtx.createOscillator(), g = audioCtx.createGain();
        o.type = 'square'; o.frequency.value = tone[0];
        g.gain.setValueAtTime(0.15, t); g.gain.exponentialRampToValueAtTime(0.001, t + tone[1]);
        o.connect(g); g.connect(audioCtx.destination); o.start(t); o.stop(t + tone[1]);
        t += tone[1] + 0.06;
      });
    } catch (e) { /* 沒有聲音也照常運作 */ }
    if (navigator.vibrate) navigator.vibrate(kind === 'ok' ? 60 : [80, 60, 80]);
    var f = $('flash');
    f.style.background = kind === 'ok' ? 'rgba(34,197,94,.45)' : kind === 'warn' ? 'rgba(234,179,8,.45)' : 'rgba(239,68,68,.45)';
    f.style.opacity = 1; setTimeout(function () { f.style.opacity = 0; }, 180);
  }

  // ---------- 顯示結果 ----------
  function showResult(kind, t1, t2, extraHtml) {
    var el = $('result');
    el.className = 'result ' + (kind || '');
    el.innerHTML = '<div class="t1">' + esc(t1) + '</div><div class="t2">' + esc(t2 || '') + '</div>' +
      (extraHtml ? '<div class="extra">' + extraHtml + '</div>' : '');
  }

  // ---------- 記錄 ----------
  function addRecord(company, code, status, note) {
    var now = new Date();
    var rec = {
      id: now.getTime() + '-' + Math.random().toString(36).slice(2, 7),
      ts: now.toISOString(), date: fmtDate(now), time: fmtTime(now),
      batch: settings.batch, operator: settings.operator,
      company: company, code: code, status: status, note: note || ''
    };
    records.push(rec);
    if (!persist()) { records.pop(); return null; }
    if (status === '正常') codes.set(code, records.length - 1);
    render();
    return rec;
  }

  var lastOkCode = '', lastOkAt = 0, lastMsgKey = '', lastMsgAt = 0;

  function handleScan(raw, source) {
    var now = Date.now();
    var r = LabelRules.classify(raw);

    if (r.ok) {
      // 同一個條碼仍在鏡頭前：不重複提示
      if (r.code === lastOkCode && now - lastOkAt < 4000 && source === 'camera') return true;
      if (codes.has(r.code)) {
        lastOkCode = r.code; lastOkAt = now;
        var idx = codes.get(r.code);
        var prev = records[idx];
        beep('warn');
        showResult('warn', '⚠ 已掃過（第 ' + (idx + 1) + ' 筆，' + prev.time + '）', r.code);
        return true;
      }
      addRecord(r.company, r.code, '正常', '');
      lastOkCode = r.code; lastOkAt = now;
      beep('ok');
      showResult('ok', '✓ ' + r.company, r.code);
      return true;
    }

    // 錯誤的條碼或未知格式：不自動記錄
    var key = r.reason + '|' + raw;
    if (source === 'camera' && key === lastMsgKey && now - lastMsgAt < 3000) return false;
    lastMsgKey = key; lastMsgAt = now;
    beep('bad');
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
    } else {
      showResult('bad', '✗ ' + r.hint, String(raw).slice(0, 40));
    }
    return false;
  }
  var pendingUnknown = '';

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
        '<div><div class="code">' + esc(r.code) + '</div>' +
        '<div class="meta">' + esc(r.company) + ' · ' + esc(r.time) + (r.status !== '正常' ? ' · ' + esc(r.status) : '') + '</div></div>' +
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
      persist(); codes = codeIndex(); render(); toast('已刪除');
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

  $('manualBtn').onclick = function () {
    $('manualInput').value = ''; $('manualDetect').textContent = '';
    var d = $('manualDlg');
    d.onclose = function () {
      if (d.returnValue !== 'save') return;
      var v = $('manualInput').value.trim().toUpperCase();
      if (!v) return;
      var r = LabelRules.classify(v);
      if (r.ok) { handleScan(v, 'manual'); }
      else {
        addRecord('未知', v, '異常', '手動輸入：' + r.hint);
        beep('warn'); showResult('warn', '已記錄為異常（' + r.hint + '）', v);
      }
    };
    d.returnValue = ''; d.showModal();
    setTimeout(function () { $('manualInput').focus(); }, 50);
  };
  $('manualInput').addEventListener('input', function () {
    var v = this.value.trim().toUpperCase();
    if (!v) { $('manualDetect').textContent = ''; return; }
    var r = LabelRules.classify(v);
    $('manualDetect').style.color = r.ok ? 'var(--ok)' : 'var(--bad)';
    $('manualDetect').textContent = r.ok ? '✓ ' + r.company : '✗ ' + r.hint + '（仍可記錄為異常）';
  });

  $('clearBtn').onclick = function () {
    if (!records.length) { toast('沒有記錄'); return; }
    var n = records.filter(function (r) { return r.batch === settings.batch; }).length;
    confirmBox('清除記錄',
      '清除本批（' + settings.batch + '）的 ' + n + ' 筆記錄？清除後無法復原，請確認已匯出 Excel。',
      function () {
        records = records.filter(function (r) { return r.batch !== settings.batch; });
        persist(); codes = codeIndex(); render(); toast('已清除本批記錄');
      });
  };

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
      { header: '狀態', key: 'status', width: 8 },
      { header: '批次', key: 'batch', width: 12 },
      { header: '掃描人員', key: 'operator', width: 12 },
      { header: '備註', key: 'note', width: 30 }
    ];

    function detailSheet(name, data, emptyText) {
      var ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
      ws.columns = cols;
      ws.getColumn('code').numFmt = '@';
      var hr = ws.getRow(1);
      hr.font = { bold: true, color: { argb: 'FFFFFFFF' } }; hr.height = 22;
      hr.eachCell(function (c) { c.fill = headerFill; c.alignment = { vertical: 'middle' }; });
      data.forEach(function (r, i) {
        var row = ws.addRow({
          no: i + 1, date: r.date, time: r.time, company: r.company, code: String(r.code),
          status: r.status, batch: r.batch, operator: r.operator, note: r.note
        });
        row.getCell('code').value = String(r.code);
        row.eachCell({ includeEmpty: true }, function (c) {
          c.border = border;
          if (r.status !== '正常') c.fill = badFill;
        });
      });
      if (!data.length && emptyText) ws.addRow({ no: '', company: emptyText });
      if (data.length) ws.autoFilter = { from: 'A1', to: 'I' + (data.length + 1) };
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
    var fname = '入貨記錄_' + fmtDate(now) + (batchName ? '_' + safeName(batchName) : '') + '.xlsx';
    var blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    var file;
    try { file = new File([blob], fname, { type: blob.type }); } catch (e) { file = null; }

    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: fname });
        toast('已匯出 ' + rows.length + ' 筆');
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return; // 使用者取消分享
      }
    }
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = fname;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
    toast('已下載 ' + fname);
  }

  // ---------- 相機掃描 ----------
  var stream = null, track = null, scanning = false, busy = false, torchOn = false;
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
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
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
      } catch (e) { $('torchBtn').hidden = true; }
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
    $('torchBtn').hidden = true;
    $('scanBtn').textContent = '開始掃描'; $('scanBtn').classList.add('primary'); $('scanBtn').classList.remove('dark');
  }

  async function loop() {
    if (!scanning) return;
    var v = $('video');
    if (!busy && v.readyState >= 2 && v.videoWidth) {
      busy = true;
      try {
        var maxW = 1280;
        var scale = Math.min(1, maxW / v.videoWidth);
        canvas.width = Math.round(v.videoWidth * scale);
        canvas.height = Math.round(v.videoHeight * scale);
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
        var img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        var results = await ZXingWASM.readBarcodes(img, READ_OPTS);
        if (results && results.length) {
          // 一張標籤可能有多個條碼：優先處理符合規則的那個
          var texts = results.filter(function (r) { return r.isValid !== false && r.text; }).map(function (r) { return r.text; });
          var good = texts.filter(function (t) { return LabelRules.classify(t).ok; });
          if (good.length) good.forEach(function (t) { handleScan(t, 'camera'); });
          else if (texts.length) handleScan(texts[0], 'camera');
        }
      } catch (e) { console.error(e); }
      busy = false;
    }
    setTimeout(loop, 120);
  }

  $('scanBtn').onclick = function () {
    // 在使用者點擊時啟動聲音（iPhone 需要）
    try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume(); } catch (e) {}
    if (scanning) stopCamera(); else startCamera();
  };
  $('torchBtn').onclick = function () {
    if (!track) return;
    torchOn = !torchOn;
    track.applyConstraints({ advanced: [{ torch: torchOn }] }).catch(function () { toast('這部手機不支援電筒'); });
  };
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && scanning) stopCamera();
  });

  // ---------- 啟動 ----------
  render();
  if (!settings.operator) setTimeout(openSettings, 300);
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(function (e) { console.warn('SW', e); });
  }
  // 預先載入掃描元件，離線時也能用
  setTimeout(function () { prepareReader().catch(function () {}); }, 500);
})();
