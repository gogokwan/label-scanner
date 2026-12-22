// WMS 測試版：貼到 Apps Script 的 Code.gs。密碼和試算表 ID 存放在指令碼屬性，不在這裡。
/*
 * 標籤分類規則
 * 每條規則：company（公司名）、extract（從條碼內容取出需要的號碼，取不到就回傳 null）
 * 要新增公司，在 RULES 加一條即可。
 */
(function (root) {
  'use strict';

  // 清理條碼內容：去掉 GS1 的符號識別碼、分隔字元和括號
  function flat(raw) {
    return String(raw)
      .replace(/^\](C1|Q3|d2|e0)/, '')
      .replace(/\x1d/g, '')
      .replace(/[()]/g, '')
      .trim();
  }

  // 正確的標籤（會被記錄）
  var RULES = [
    {
      company: 'Crazy',
      // 第二張標籤：單號 + 件數，例如 WKY611015239-001（第 1 件）
      // priority：同一個畫面有多個條碼時優先記錄這個，並暫時忽略同一件貨上的其他物流標籤
      priority: 10,
      pieces: true, fullCode: true,   // 單號 WKY611009663-003（保留 -件數）+ 件號 003
      extract: function (raw) {
        var m = String(raw).trim().toUpperCase().match(/^[A-Z]{3}\d{9}-\d{3}$/);
        return m ? m[0] : null;
      }
    },
    {
      company: '華鑫',
      // 澳洲海派小貨（華鑫）：下方條碼 = 單號 + 件數，例如 TH3193357AU-1（第 1 件）
      priority: 10,
      pieces: true, fullCode: true,   // 單號 TH3193357AU-1（保留 -件數）+ 件號 1
      extract: function (raw) {
        var m = String(raw).trim().toUpperCase().match(/^TH\d{6,9}AU-\d{1,3}$/);
        return m ? m[0] : null;
      }
    },
    {
      company: '華鑫',
      // 下方條碼：單號 + 件數，例如 SYD26101945530-1（第 1 件）
      // 只有 1 箱的單：上下兩個條碼都是 SYD26101945528（沒有件數）→ 直接記錄為單箱
      priority: 10,
      pieces: true, fullCode: true,   // 單號 SYD26101945530-1（保留 -件數）+ 件號 1
      extract: function (raw) {
        var m = String(raw).trim().toUpperCase().match(/^SYD\d{11}-\d{1,3}$/);
        return m ? m[0] : null;
      }
    },
    {
      company: 'T6',
      // 下方 Bar Code：參考號 + 箱號，例如 RICH6M260846462-07、HUANG20260817-2（-07 = 這批貨的第 7 箱）
      pieces: true,   // 記錄時分開：單號 HUANG20260817 + 件號 2
      extract: function (raw) {
        var s = String(raw).trim().toUpperCase().replace(/\s+/g, '');
        // Tracking No 是 RICH…-7（1 位數 = 總箱數），不記錄；下方 Bar Code 是 RICH…-07（2 位數 = 第幾箱）
        if (/^RICH/.test(s) && !/-\d{2,3}$/.test(s)) return null;
        var m = s.match(/^(?=[A-Z0-9]*\d)[A-Z0-9]{6,20}-\d{1,3}$/);
        return m ? m[0] : null;
      }
    },
    {
      company: '啟順',
      // 有些標籤的條碼 = Transfer number + 3 位箱號，例如 MF2610212003（第 3 箱）→ 單號 MF2610212-3，直接記錄
      pieces: true, fullCode: true,
      extract: function (raw) {
        var m = String(raw).trim().toUpperCase().match(/^(MF\d{7}|QS\d{6})(\d{3})$/);
        return m && parseInt(m[2], 10) > 0 ? m[1] + '-' + parseInt(m[2], 10) : null;
      }
    },
    {
      company: '啟順',
      // 條碼 = Transfer number，例如 MF2610148、QS261029（同一張單每一箱都一樣）
      // 條碼沒有箱號：按掃描次數記錄 → MF2610148-1、MF2610148-2 …
      ocrCarton: true,
      extract: function (raw) {
        var m = String(raw).trim().toUpperCase().match(/^(MF|QS)\d{6,9}$/);
        return m ? m[0] : null;
      }
    },
    {
      company: 'Amazon FBA',
      // 例如 FBA15GMH6XGPU000001（貨件編號 + U + 箱號，每箱不同）
      extract: function (raw) {
        var m = String(raw).trim().toUpperCase().match(/^FBA[A-Z0-9]{6,12}U\d{4,6}$/);
        return m ? m[0] : null;
      }
    },
    {
      company: 'Hunter Express',
      // 例如 SNT1089090010012194
      extract: function (raw) {
        var m = String(raw).trim().toUpperCase().match(/^SNT\d{12,20}$/);
        return m ? m[0] : null;
      }
    },
    {
      company: '自派',
      // 例如 MS701282591
      extract: function (raw) {
        var m = String(raw).trim().toUpperCase().match(/^MS\d{9,11}$/);
        return m ? m[0] : null;
      }
    },
    {
      company: 'Aramex',
      // 例如 MP0091421648
      extract: function (raw) {
        var m = String(raw).trim().toUpperCase().match(/^MP\d{10}$/);
        return m ? m[0] : null;
      }
    },
    {
      company: 'Australia Post',
      // AP Article Id，例如 36YYC501954401000930302
      // 長條碼和 DataMatrix 二維碼（(91) 欄位）都可以讀到
      extract: function (raw) {
        // 保留括號和分隔字元，避免和後面的 GS1 欄位黏在一起
        var s = String(raw).trim().toUpperCase().replace(/^\](C1|d2|Q3|e0)/i, '');
        var m = s.match(/(\d{2}[A-Z]{3}\d{18})(?=$|[^0-9])/);
        return m ? m[1] : null;
      }
    },
    {
      company: 'Team Global Express',
      // Connote 在 QR code 內，例如 "00593529786153826595  B9065030002270 ..."
      // 手動輸入 13 位數字也接受
      extract: function (raw) {
        var s = String(raw).trim();
        var m = s.match(/^\(?00\)?\d{18}\s+[A-Z]?(\d{13})(?!\d)/);
        if (m) return m[1];
        m = s.match(/^\d{13}$/);
        return m ? m[0] : null;
      }
    }
  ];

  // 標籤上「不是要掃的那個條碼」：不記錄，提示員工改掃正確的條碼
  var WRONG_BARCODE_HINTS = [
    { test: /^TH\d{6,9}AU$/i, hint: '華鑫：請掃下方帶件數的條碼（-1、-2…）' },
    { test: /^\(?00\)?\d{18}$/, hint: 'Team Global Express：這是箱碼，請掃 QR code' },
    { test: /^\(?421\)?\d/, hint: 'Team Global Express：這是分揀碼，請掃 QR code' },
    { test: /^MS\d{8}$/i, hint: '自派：請掃條碼（MS 後面應有 9 位數字）' },
    { test: /^[A-Z]{3}\d{9}$/i, hint: 'Crazy 主單標籤：請掃有件數的標籤（-001、-002…）' },
    { test: /^HT[A-Z0-9]{8,12}$/i, hint: '華鑫：這是客戶單號，請掃下方帶件數的條碼（-1、-2…）' },
    { test: /^PC\d{11}(-\d+)?$/i, hint: '這是卡板號（Pallet No.），請掃 Crazy 的 WKY…-001 件數條碼' },
    { test: /^RICH[A-Z0-9]+-\d$/i, hint: 'T6：這是 Tracking No，請掃下方的 Bar Code' },
    { test: /^\d{15}$/, hint: 'T6：這是 Tracking No，請掃下方的 Bar Code' },
    { test: /\|/, hint: '這是地址二維碼，請掃長條碼' }
  ];

  /**
   * 判斷條碼內容
   * 回傳 { ok: true, company, code } 或 { ok: false, reason, hint }
   */
  function classify(raw) {
    var text = String(raw == null ? '' : raw).trim();
    if (!text) return { ok: false, reason: 'empty', hint: '條碼內容是空的' };

    for (var i = 0; i < RULES.length; i++) {
      var code = RULES[i].extract(text);
      if (code) {
        var out = { ok: true, company: RULES[i].company, code: code, main: code, piece: '', needsRef: !!RULES[i].needsRef, ocrCarton: !!RULES[i].ocrCarton, priority: RULES[i].priority || 0 };
        if (RULES[i].pieces) {
          var pm = code.match(/^(.*)-(\d+)$/);
          if (pm) { out.main = pm[1]; out.piece = pm[2]; }
        }
        out.record = RULES[i].fullCode ? code : out.main;   // 單號欄要記錄的內容
        return out;
      }
    }
    for (var j = 0; j < WRONG_BARCODE_HINTS.length; j++) {
      if (WRONG_BARCODE_HINTS[j].test.test(text) || WRONG_BARCODE_HINTS[j].test.test(flat(text))) {
        return { ok: false, reason: 'wrong-barcode', hint: WRONG_BARCODE_HINTS[j].hint };
      }
    }
    return { ok: false, reason: 'unknown', hint: '無法辨認的條碼格式' };
  }

  /**
   * 從 OCR 文字中找出單號（相機讀不到條碼時用）
   * 回傳 { company, code, ref } 或 null
   */
  function fromText(text) {
    var t = String(text || '').toUpperCase().replace(/[Oo](?=\d)/g, '0');
    // T6：Bar Code 下印的號碼（15 位 - 箱號），OCR 有時會在數字中間加空格
    // 條碼本身的內容是「Customer Ref - 箱號」，所以優先用 Customer Ref 組合，與掃條碼的結果一致
    var m = t.match(/(\d[\d ]{13,20}\d) ?- ?(\d{1,3})(?!\d)/);
    if (m) {
      var base = m[1].replace(/ /g, '');
      if (base.length === 15) {
        var after = t.split(/CUSTOMER\s*REF\s*:?/)[1] || '';
        var rm = after.match(/(?=[A-Z0-9]*\d)[A-Z0-9]{6,20}/);
        var ref = rm && rm[0] !== base ? rm[0] : '';
        return { company: 'T6', code: (ref || base) + '-' + m[2], ref: '', needsRef: false };
      }
    }
    // 其他公司：逐個字詞檢查，優先級高的先用
    var tokens = t.split(/[\s:：]+/), best = null;
    for (var i = 0; i < tokens.length; i++) {
      var r = classify(tokens[i]);
      if (r.ok && (!best || r.priority > best.priority)) best = r;
    }
    return best ? { company: best.company, code: best.code, ref: '', needsRef: best.needsRef, priority: best.priority } : null;
  }

  // Customer Ref：15 位數字，後面不是「-」，而且不是 Bar Code 本身
  function refFromText(text, exclude) {
    var t = String(text || '').toUpperCase();
    var after = t.split(/CUSTOMER\s*REF/)[1];
    var pools = after ? [after, t] : [t];
    for (var p = 0; p < pools.length; p++) {
      var re = /(^|[^\d-])(\d{15})(?![\d]|\s?-)/g, m;
      while ((m = re.exec(pools[p]))) { if (m[2] !== exclude) return m[2]; }
    }
    return '';
  }

  // 主單標籤（沒有件數）：Crazy 例如 WKY611015239；華鑫 例如 SYD26101945528
  // 回傳 { company, main, single（只有 1 箱時記錄的件號）, example（件數標籤的樣子）} 或 null
  var MAIN_LABELS = [
    { company: 'Crazy', re: /^[A-Z]{3}\d{9}$/, single: '001', example: '-001、-002…' },
    { company: '華鑫', re: /^SYD\d{11}$/, single: '1', example: '-1、-2…', auto: true }   // 華鑫：只有 1 箱的單沒有件數，直接記錄，不用詢問
  ];
  function mainLabel(raw) {
    var t = String(raw == null ? '' : raw).trim().toUpperCase();
    for (var i = 0; i < MAIN_LABELS.length; i++) {
      if (MAIN_LABELS[i].re.test(t)) {
        var L = MAIN_LABELS[i];
        return { company: L.company, main: t, single: L.single, example: L.example, auto: !!L.auto };
      }
    }
    return null;
  }
  function crazyMain(raw) { var r = mainLabel(raw); return r && r.company === 'Crazy' ? r.main : null; }

  var api = { classify: classify, crazyMain: crazyMain, mainLabel: mainLabel, fromText: fromText, refFromText: refFromText, RULES: RULES, COMPANIES: RULES.map(function (r) { return r.company; }).filter(function (c, i, a) { return a.indexOf(c) === i; }) };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LabelRules = api;
})(this);
// WMS 規則：手機和 Google 指令碼共用同一份。只處理資料，不會自己讀寫任何東西。
var S = { EXP: '待到倉', ARR: '已到倉', ARRN: '已到倉（未有名單）', DIS: '已出倉', VOID: '已撤銷', MERGED: '已配對' };
var L = { YES: '有名單', NO: '未有名單' };
var G = { OK: '已確認', NO: '未有名單', ASK: '待確認箱數' };
var M = { IN: '到倉', OUT: '出倉' };
var TABS = {
  cartons: { name: '庫存', cols: [
    ['key', '箱鍵'], ['tracking', '單號'], ['piece', '件號'], ['courier', '物流公司'], ['customer', '客戶'], ['remark', '備註'],
    ['status', '狀態'], ['arrAt', '到倉時間'], ['arrBy', '到倉人員'], ['disAt', '出倉時間'], ['disBy', '出倉人員'], ['source', '來源檔案'],
    ['listed', '名單'], ['group', '同條碼單號'], ['sscc', '箱碼'], ['alias', '實際標籤號碼'], ['importAt', '匯入時間'],
    ['arrMs', '到倉ms'], ['disMs', '出倉ms'], ['arrId', '到倉掃描ID'], ['disId', '出倉掃描ID'], ['flag', '標記']] },
  groups: { name: '同條碼單', cols: [
    ['code', '單號'], ['courier', '物流公司'], ['qty', '預計箱數'], ['mode', '模式'], ['state', '名單狀態'], ['customer', '客戶'],
    ['remark', '備註'], ['source', '來源檔案'], ['alias', '實際標籤號碼'], ['updAt', '更新時間'], ['updBy', '更新人員']] },
  log: { name: '掃描記錄', cols: [
    ['at', '掃描時間'], ['recvAt', '收到時間'], ['action', '動作'], ['code', '號碼'], ['key', '箱鍵'], ['result', '結果'], ['before', '之前狀態'],
    ['after', '之後狀態'], ['by', '人員'], ['batch', '批次'], ['source', '來源'], ['offline', '離線'], ['note', '備註'], ['id', '掃描ID'], ['json', '回覆']] },
  exc: { name: '異常', cols: [
    ['at', '時間'], ['content', '內容'], ['reason', '原因'], ['courier', '物流公司'], ['by', '人員'], ['source', '來源'], ['done', '處理狀況'], ['id', '掃描ID']] },
  imports: { name: '匯入記錄', cols: [
    ['at', '時間'], ['file', '檔案名稱'], ['result', '結果'], ['added', '新增'], ['matched', '對上已到貨'], ['skipped', '略過'], ['failed', '失敗'],
    ['reasons', '原因'], ['by', '匯入者'], ['fileId', '檔案ID'], ['updated', '檔案更新時間'], ['hash', '內容指紋']] },
  settings: { name: '設定', cols: [['name', '項目'], ['value', '數值'], ['note', '說明']] }
};
var DEFAULTS = [
  ['confirmMinutes', '10', '到倉後幾分鐘內再掃，要先確認才出倉（0 = 不詢問，測試用）'],
  ['followupHours', '24', '到倉後幾小時仍未有名單，就列入「待跟進」']
];


// ---------- 工具 ----------
function norm_(s) { return String(s == null ? '' : s).toUpperCase().replace(/[\s\u200b\ufeff]+/g, ''); }
// 件號前面的 0 不影響比對：RICH…-07 = RICH…-7
function canon_(s) { return norm_(s).replace(/-0*(\d+)$/, '-$1'); }
function sscc_(s) { var m = norm_(s).replace(/[()]/g, '').match(/^(?:00)?(\d{18})$/); return m ? m[1] : ''; }

function toRow_(t, o) { return TABS[t].cols.map(function (c) { return o[c[0]] == null ? '' : String(o[c[0]]); }); }

function index_(c, r) {
  if (r.status === S.MERGED) return;
  c.byKey[canon_(r.key)] = r;
  if (r.alias) c.byKey[canon_(r.alias)] = r;
  if (r.sscc) c.bySscc[r.sscc] = r;
  if (r.group) (c.byGroup[r.group] = c.byGroup[r.group] || []).push(r);
  if (r.arrId) c.byScan[r.arrId] = r;
  if (r.disId) c.byScan[r.disId] = r;
}
function indexG_(c, g) { if (g.state === S.MERGED) return; c.groups[g.code] = g; if (g.alias) c.groups[g.alias] = g; }
function touch_(c, r) { if (r._r && c.dirty.indexOf(r) < 0) c.dirty.push(r); }
function touchG_(c, g, by) { g.updAt = fmt_(c.now); g.updBy = by || ''; if (g._r && c.gDirty.indexOf(g) < 0) c.gDirty.push(g); }
function addRow_(c, o) {
  var r = {}; TABS.cartons.cols.forEach(function (x) { r[x[0]] = o[x[0]] == null ? '' : String(o[x[0]]); });
  c.ct.rows.push(r); c.fresh.push(r); index_(c, r); return r;
}
function addGroup_(c, o, by) {
  var g = {}; TABS.groups.cols.forEach(function (x) { g[x[0]] = o[x[0]] == null ? '' : String(o[x[0]]); });
  if (!g.mode) g.mode = M.IN;
  c.gt.rows.push(g); c.gFresh.push(g); indexG_(c, g); touchG_(c, g, by); return g;
}

// ---------- 掃描規則 ----------
function live_(c, code) { return (c.byGroup[code] || []).filter(function (r) { return r.status !== S.MERGED; }); }
function inStock_(r) { return r.status === S.ARR || r.status === S.ARRN; }
function waiting_(r) { return r.status === S.EXP || r.status === S.VOID; }
function counts_(c, g) {
  var rs = live_(c, g.code), o = { code: g.code, qty: Number(g.qty) || 0, mode: g.mode, state: g.state, arrived: 0, inStock: 0, dispatched: 0, missing: 0 };
  rs.forEach(function (r) {
    if (r.status === S.EXP) o.missing++;
    if (inStock_(r)) { o.inStock++; o.arrived++; }
    if (r.status === S.DIS) { o.dispatched++; o.arrived++; }
  });
  return o;
}
function res_(kind, r, msg, extra) {
  var o = { kind: kind, msg: msg };
  if (r) { o.key = r.key; o.status = r.status; o.arrAt = r.arrAt; o.disAt = r.disAt; o.disBy = r.disBy; o.arrBy = r.arrBy; o.customer = r.customer; o.courier = r.courier; o.row = r; }
  for (var k in extra || {}) o[k] = extra[k];
  return o;
}
function arrive_(c, r, it) {
  r.status = r.listed === L.YES ? S.ARR : S.ARRN;
  r.arrMs = String(it.t); r.arrAt = fmt_(it.t); r.arrBy = it.by; r.arrId = it.id; c.byScan[it.id] = r;
  if (it.sscc && !r.sscc) { r.sscc = it.sscc; c.bySscc[it.sscc] = r; }
  if (it.single) r.flag = 'single';
  touch_(c, r);
  return res_(r.listed === L.YES ? 'arrived' : 'arrivedNoList', r, r.status);
}
function dispatch_(c, r, it) {
  r.status = S.DIS; r.disMs = String(it.t); r.disAt = fmt_(it.t); r.disBy = it.by; r.disId = it.id; c.byScan[it.id] = r;
  if (it.sscc && !r.sscc) { r.sscc = it.sscc; c.bySscc[it.sscc] = r; }
  touch_(c, r);
  return res_('dispatched', r, S.DIS);
}
function recent_(c, ms, t) { var w = Number(c.set.confirmMinutes) * 60000; return w > 0 && t - Number(ms) < w; }
function scanRow_(c, r, it) {
  var g = r.group ? c.groups[r.group] : null, byQty = !!g && !r.piece && canon_(r.key) !== r.sscc;
  if (it.confirm && waiting_(r)) return res_('changed', r, '狀態已改變，沒有出倉');
  if (waiting_(r)) return arrive_(c, r, it);
  if (r.status === S.DIS) return res_('already', r, '已出倉');
  if (r.flag === 'single' && !it.single) {   // 同一箱的主單條碼剛記錄過，現在掃到件數條碼
    r.flag = ''; touch_(c, r); return res_('dup', r, '這箱已到倉');
  }
  if (g && g.state === G.ASK) return res_('needQty', r, '名單已匯入，請先確認箱數才可出倉', { group: counts_(c, g) });
  if (byQty && g.state === G.OK && g.mode === M.IN) {
    var n = counts_(c, g);
    if (n.missing) return res_('short', r, '這箱已到倉。這張單未到齊（' + n.arrived + '/' + n.qty + '），出倉請先按「開始出倉」', { group: n });
  }
  var why = [];
  if (r.listed !== L.YES) why.push('nolist');
  if (recent_(c, r.arrMs, it.t)) why.push('recent');
  if (why.length && !it.confirm) return res_('confirm', r, '確定出倉？', { why: why });
  if (byQty && g.mode !== M.OUT && g.state === G.OK) { g.mode = M.OUT; touchG_(c, g, it.by); }
  return dispatch_(c, r, it);
}
function nextKey_(c, code) { var n = 1; while (c.byKey[canon_(code + '-' + n)]) n++; return code + '-' + n; }
function scanGroup_(c, code, it) {
  var g = c.groups[code];
  if (!g || g.state !== G.OK) {
    if (it.confirm) return res_('changed', null, '狀態已改變，沒有出倉');
    if (!g) g = addGroup_(c, { code: code, courier: it.courier, state: G.NO }, it.by);
    var v = live_(c, g.code).filter(function (r) { return r.status === S.VOID && !r.piece && (!r.sscc || !it.sscc); })[0];
    var r0 = v || addRow_(c, { key: nextKey_(c, g.code), tracking: g.code, courier: it.courier, customer: g.customer, listed: L.NO, group: g.code, status: S.VOID });
    var a0 = arrive_(c, r0, it);
    a0.group = counts_(c, g);
    return a0;
  }
  var rs = live_(c, g.code).filter(function (r) { return !it.sscc || !r.sscc; });
  var plainFirst = function (a, b) { return (a.sscc ? 1 : 0) - (b.sscc ? 1 : 0); };
  var exp = rs.filter(waiting_), arr = rs.filter(inStock_).sort(plainFirst), o;
  if (g.mode === M.IN && exp.length) {
    if (it.confirm) return res_('changed', null, '狀態已改變，沒有出倉');
    o = arrive_(c, exp[0], it);
  } else if (arr.length) {
    if (g.mode === M.IN) {
      var lastMs = Math.max.apply(null, arr.map(function (r) { return Number(r.arrMs) || 0; }));
      if (recent_(c, lastMs, it.t) && !it.confirm) return res_('confirm', arr[0], '已全部到倉，確定出倉？', { why: ['recent'], group: counts_(c, g) });
      g.mode = M.OUT; touchG_(c, g, it.by);
    }
    o = dispatch_(c, arr[0], it);
  } else if (exp.length) {
    return res_('noneLeft', null, '已到的箱已全部出倉。如果是遲到的貨，請先切換回「到倉」', { group: counts_(c, g) });
  } else if (it.sscc) {
    exc_(c, it, '超出名單箱數'); return res_('bad', null, '超出名單箱數，已記錄為異常', { group: counts_(c, g) });
  } else {
    var ds = live_(c, g.code).filter(function (r) { return r.status === S.DIS; }).sort(function (a, b) { return Number(b.disMs) - Number(a.disMs); });
    o = res_('already', ds[0], '已全部出倉');
  }
  o.group = counts_(c, g);
  return o;
}
function exc_(c, it, reason) { c.exc.push({ at: fmt_(it.t), content: it.code || it.raw, reason: reason, courier: it.courier, by: it.by, source: it.source, id: it.id }); }

function doScan_(c, it) {
  var code = norm_(it.code), r = null;
  if (!code) return res_('bad', null, '條碼內容是空的');
  if (it.sscc) r = c.bySscc[it.sscc] || c.byKey[it.sscc];
  if (r && it.sscc && !r.sscc) r.sscc = it.sscc;
  if (!r && !it.anon && !it.sscc) r = c.byKey[canon_(code)];
  // 華鑫：之前把多箱單的主單條碼當成單箱，現在掃到其他件數 → 撤銷那筆
  if (it.main && !it.single && !it.anon) {
    var s = c.byKey[canon_(it.main + '-1')];
    if (s && s !== r && s.flag === 'single' && s.status === S.ARRN) {
      c.log.push(logRow_(c, it, '自動改正', s, s.status, S.VOID, '這張單有多箱，撤銷之前的單箱記錄', '', it.id + '-fix'));
      s.status = S.VOID; s.arrAt = s.arrMs = s.arrBy = s.arrId = s.flag = ''; touch_(c, s);
    }
  }
  if (r) return scanRow_(c, r, it);
  if (it.anon || it.sscc || c.groups[code]) return scanGroup_(c, code, it);
  if (!it.courier) { exc_(c, it, '無法辨認的條碼格式'); return res_('bad', null, '無法辨認，已記錄為異常'); }
  if (it.confirm) return res_('changed', null, '狀態已改變，沒有出倉');
  // 標籤有效但不在名單：直接當作到倉
  var grp = it.courier === '啟順' && it.main ? norm_(it.main) : '';
  if (grp && !c.groups[grp]) addGroup_(c, { code: grp, courier: it.courier, state: G.NO }, it.by);
  if (grp && c.groups[grp]) grp = c.groups[grp].code;
  r = addRow_(c, { key: code, tracking: it.tracking || code, piece: it.piece, courier: it.courier, listed: L.NO, status: S.VOID, group: grp });
  return arrive_(c, r, it);
}
function doUndo_(c, it) {
  var r = c.byKey[canon_(it.cartonKey)], g;
  if (!r) return res_('bad', null, '找不到這箱');
  if (r.status === S.DIS && r.disId === it.ref) {
    r.status = r.listed === L.YES ? S.ARR : S.ARRN; r.disAt = r.disMs = r.disBy = r.disId = '';
  } else if (inStock_(r) && r.arrId === it.ref) {
    r.status = r.listed === L.YES ? S.EXP : S.VOID; r.arrAt = r.arrMs = r.arrBy = r.arrId = r.flag = '';
    if (!r.piece && canon_(r.key) !== r.sscc) r.sscc = '';
  } else return res_('changed', r, '這箱之後有其他掃描，不能撤銷這一次。目前：' + r.status);
  touch_(c, r);
  g = r.group && c.groups[r.group];
  if (g && g.mode === M.OUT) {
    var n = counts_(c, g);
    if (waiting_(r) || (!n.dispatched && !n.missing)) { g.mode = M.IN; touchG_(c, g, it.by); }
  }
  return res_('undone', r, '已撤銷，現在是「' + r.status + '」', g ? { group: counts_(c, g) } : null);
}
function doMode_(c, it) {
  var g = c.groups[norm_(it.code)];
  if (!g) return res_('bad', null, '找不到這張單');
  var n = counts_(c, g);
  if (g.state !== G.OK) return res_('needQty', null, '未有名單或未確認箱數，不能出倉', { group: n });
  if (n.arrived !== Number(it.arrived) || n.dispatched !== Number(it.dispatched)) return res_('changed', null, '數量剛剛有變，請再確認一次', { group: n });
  if (it.mode === M.OUT && !n.inStock) return res_('bad', null, '沒有在倉的箱，不能開始出倉', { group: n });
  g.mode = it.mode === M.OUT ? M.OUT : M.IN; touchG_(c, g, it.by);
  return res_('mode', null, g.mode === M.OUT ? '已開始出倉' : '已切換回到倉', { group: counts_(c, g) });
}
function setQty_(c, g, qty, by) {
  var rs = live_(c, g.code).filter(function (r) { return r.status !== S.VOID; });
  live_(c, g.code).forEach(function (r) { if (r.status === S.VOID && rs.length < qty) { r.status = S.EXP; rs.push(r); } });
  rs.forEach(function (r) {
    r.listed = L.YES; r.customer = r.customer || g.customer; r.remark = r.remark || g.remark; r.source = g.source; r.importAt = fmt_(c.now);
    if (r.status === S.ARRN) r.status = S.ARR;
    touch_(c, r);
  });
  for (var i = rs.length; i < qty; i++) addRow_(c, { key: nextKey_(c, g.code), tracking: g.code, courier: g.courier, customer: g.customer, remark: g.remark, status: S.EXP, listed: L.YES, group: g.code, source: g.source, importAt: fmt_(c.now) });
  g.qty = String(qty); g.state = G.OK; g.mode = M.IN; touchG_(c, g, by);
}
function doQty_(c, it) {
  var g = c.groups[norm_(it.code)], q = Math.floor(Number(it.qty));
  if (!g || g.state !== G.ASK) return res_('changed', null, '這張單不需要確認箱數', g ? { group: counts_(c, g) } : null);
  var n = counts_(c, g);
  if (!(q >= 1) || q > 2000) return res_('bad', null, '箱數不正確', { group: n });
  if (q < n.arrived) return res_('bad', null, '已到 ' + n.arrived + ' 箱，箱數不可以少過已到數量。掃多了請先撤銷', { group: n });
  setQty_(c, g, q, it.by);
  return res_('qty', null, '已確認 ' + q + ' 箱', { group: counts_(c, g) });
}
// 人手配對：未有名單的貨 ↔ 名單上未到的貨
function doMatch_(c, it) {
  var a = c.byKey[canon_(it.from)], b = c.byKey[canon_(it.to)];
  if (!a || !b || a === b) return res_('bad', null, '找不到這箱');
  if (a.listed === L.YES || !(inStock_(a) || a.status === S.DIS)) return res_('changed', a, '這箱已經有名單或已撤銷');
  if (b.listed !== L.YES || b.status !== S.EXP) return res_('changed', b, '名單上這箱已經到倉');
  var ga = a.group && !a.piece ? c.groups[a.group] : null, gb = b.group && !b.piece ? c.groups[b.group] : null, pairs = [[a, b]];
  if (ga) {   // 同一條碼的單：整張單一起配對
    if (!gb) return res_('bad', null, '這張是同條碼的單，要配對名單上同類的單');
    var from = live_(c, ga.code).filter(function (r) { return inStock_(r) || r.status === S.DIS; });
    var to = live_(c, gb.code).filter(function (r) { return r.status === S.EXP; });
    if (from.length > to.length) return res_('bad', null, '已掃 ' + from.length + ' 箱，多過名單未到的 ' + to.length + ' 箱');
    pairs = from.map(function (r, i) { return [r, to[i]]; });
    gb.alias = ga.code; ga.state = S.MERGED; ga.alias = ''; touchG_(c, ga, it.by); touchG_(c, gb, it.by); c.groups[ga.code] = gb; c.links[ga.code] = 'g/' + enc_(gb.code);
  }
  pairs.forEach(function (p) {
    var x = p[0], y = p[1];
    ['arrAt', 'arrBy', 'arrMs', 'arrId', 'disAt', 'disBy', 'disMs', 'disId'].forEach(function (k) { y[k] = x[k]; });
    if (x.sscc && !y.sscc) y.sscc = x.sscc;
    y.alias = x.key; y.status = x.status === S.DIS ? S.DIS : S.ARR;
    x.status = S.MERGED; x.remark = '已配對到 ' + y.key; x.arrId = x.disId = '';
    if (!ga) c.links[x.key] = rowPath_(y);
    c.byKey[canon_(x.key)] = y; if (y.sscc) c.bySscc[y.sscc] = y;
    touch_(c, x); touch_(c, y);
  });
  return res_('matched', b, '已配對 ' + pairs.length + ' 箱：' + a.key + ' → ' + b.key, gb ? { group: counts_(c, gb), changed: pairs.map(function (p) { return p[1]; }) } : null);
}

var ACTIONS = { scan: '掃描', undo: '撤銷', mode: '切換模式', qty: '確認箱數', match: '人手配對' };
function logRow_(c, it, action, r, before, after, msg, json, id) {
  return { at: fmt_(it.t), recvAt: fmt_(c.now), action: action, code: it.code || it.from || it.cartonKey || '', key: r ? r.key : '', result: msg, before: before, after: after,
    by: it.by, batch: it.batch, source: it.source, offline: it.offline ? '是' : '', note: it.note || '', id: id || it.id, json: json };
}
var PACK = ['key', 'tracking', 'piece', 'courier', 'customer', 'remark', 'status', 'arrAt', 'arrBy', 'disAt', 'disBy', 'source', 'listed', 'group', 'sscc', 'alias', 'arrMs'];
function pack_(r) { return PACK.map(function (k) { return r[k] || ''; }); }

// ---------- 名單對照 ----------
function fill_(c, r, e, src) {
  r.listed = L.YES; r.customer = e.customer || r.customer; r.remark = e.remark || r.remark; r.courier = r.courier || e.courier; r.source = src; r.importAt = fmt_(c.now); r.flag = '';
  if (r.status === S.ARRN) r.status = S.ARR; else if (r.status === S.VOID) r.status = S.EXP;
  touch_(c, r);
}
function applyList_(c, entries, src, by) {
  var n = { added: 0, matched: 0, skipped: 0, notes: [] }, groups = {}, order = [], singles = [];
  function skip(e, why) { n.skipped++; n.notes.push('第 ' + e.line + ' 行：' + why); }
  entries.forEach(function (e) {
    if (e.warn) n.notes.push('第 ' + e.line + ' 行：' + e.warn);
    if (e.byQty) {
      var x = groups[e.group]; if (!x) { x = groups[e.group] = { e: e, qty: 0, pieces: [], seen: {}, rows: 0 }; order.push(e.group); }
      x.rows++;
      if (e.piece) { if (x.seen[e.piece]) return skip(e, '同一檔案內重複'); x.seen[e.piece] = 1; x.pieces.push(e.piece); x.qty++; } else x.qty += e.qty || 1;
    } else if (e.expand) e.expand.forEach(function (p) { singles.push(copy_(e, { key: e.tracking + '-' + p, piece: p, tracking: /^T6/i.test(e.courier) ? e.tracking : e.tracking + '-' + p })); });
    else singles.push(e);
  });
  var fresh = {};
  singles.forEach(function (e) {
    var k = canon_(e.key), r = (e.sscc && c.bySscc[e.sscc]) || c.byKey[k];
    if (r && fresh[k]) return skip(e, '同一檔案內重複（' + e.key + '）');
    if (r && r.listed === L.YES) return skip(e, '已在系統（' + e.key + '，' + r.status + '）');
    if (e.group && c.groups[e.group]) e.group = c.groups[e.group].code;
    fresh[k] = 1;
    if (r) { fill_(c, r, e, src); n.matched++; }
    else { addRow_(c, { key: e.key, tracking: e.tracking, piece: e.piece, courier: e.courier, customer: e.customer, remark: e.remark, status: S.EXP, listed: L.YES, source: src, group: e.group, sscc: e.sscc, importAt: fmt_(c.now) }); n.added++; }
    if (e.group) {
      var g = c.groups[e.group] || addGroup_(c, { code: e.group, courier: e.courier, customer: e.customer, source: src, state: G.OK }, by);
      var loose = live_(c, g.code).some(function (x) { return x.listed !== L.YES && x.status !== S.VOID; });
      if (g.state === G.NO && !loose) { g.state = G.OK; g.customer = e.customer; g.source = src; }
      if (g.state === G.OK) g.qty = String(live_(c, g.code).filter(function (x) { return x.listed === L.YES; }).length);
      touchG_(c, g, by);
    }
  });
  order.forEach(function (code) {
    var x = groups[code], e = x.e, g = c.groups[code];
    if (g && g.state !== G.NO) { n.skipped += x.rows; n.notes.push('第 ' + e.line + ' 行：這張單已在系統（' + code + '）'); return; }
    if (!g) {
      g = addGroup_(c, { code: code, courier: e.courier, customer: e.customer, remark: e.remark, source: src, qty: x.qty, state: G.OK }, by);
      var ps = x.pieces.length === x.qty ? x.pieces : null;
      for (var i = 0; i < x.qty; i++) addRow_(c, { key: ps ? code + '-' + ps[i] : code + '-' + (i + 1), tracking: code, courier: e.courier, customer: e.customer, remark: e.remark, status: S.EXP, listed: L.YES, source: src, group: code, importAt: fmt_(c.now) });
      n.added += x.qty; return;
    }
    // 貨比名單先到
    g.customer = e.customer; g.remark = e.remark; g.source = src; g.qty = String(x.qty);
    var rs = live_(c, code).filter(function (r) { return r.status !== S.VOID; }), anon = rs.some(function (r) { return !r.piece && !r.sscc; });
    n.matched += Math.min(rs.length, x.qty); n.added += Math.max(0, x.qty - rs.length);
    if (anon || rs.length > x.qty) { g.state = G.ASK; touchG_(c, g, by); n.notes.push(code + '：已到 ' + rs.length + ' 箱，名單 ' + x.qty + ' 箱，請在 App 確認箱數'); }
    else setQty_(c, g, x.qty, by);
  });
  return n;
}
function copy_(a, b) { var o = {}; for (var k in a) o[k] = a[k]; for (var j in b) o[j] = b[j]; return o; }


// ---------- 資料庫文件（手機和指令碼用同一種格式） ----------
// c/<箱鍵>：一箱；g/<單號>：同條碼單連同它所有的箱；a/<號碼>：人手配對後的指向；l/<掃描ID>：掃描記錄；e/<掃描ID>：異常；s/…：設定和匯入記錄
function enc_(s) { return encodeURIComponent(String(s)); }
function cPath_(k) { return 'c/' + enc_(canon_(k)); }
function rowPath_(r) { return r.group ? 'g/' + enc_(r.group) : cPath_(r.key); }
function refs_(it) {
  var o = {}, code = function (x) { x = norm_(x); if (!x) return; o[cPath_(x)] = 1; o['a/' + enc_(canon_(x))] = 1; };
  var grp = function (x) { x = norm_(x); if (!x) return; o['g/' + enc_(x)] = 1; o['a/' + enc_(canon_(x))] = 1; };
  if (it.op === 'scan') {
    if (!it.anon) code(it.code); if (it.sscc) code(it.sscc);
    if (it.main) { grp(it.main); o[cPath_(it.main + '-1')] = 1; }
    if (it.group) grp(it.group);
    grp(it.code);
  } else if (it.op === 'match') { [it.from, it.to].forEach(function (x) { code(x); grp(norm_(x).replace(/-\d+$/, '')); }); grp(it.fromGroup); grp(it.toGroup); }
  else if (it.op === 'undo') { code(it.cartonKey); grp(it.group); }
  else grp(it.code);
  return Object.keys(o);
}
function entryRefs_(e) {
  if (e.byQty) return refs_({ op: 'qty', code: e.group });
  if (e.expand) return e.expand.map(function (p) { return cPath_(e.tracking + '-' + p); });
  return refs_({ op: 'undo', cartonKey: e.key, group: e.group });
}
// docs：{ 路徑: 內容文字 }
function load_(docs, now, set) {
  var st = {}; DEFAULTS.forEach(function (d) { st[d[0]] = d[1]; }); for (var k in set || {}) st[k] = set[k];
  var c = { now: now, set: st, log: [], exc: [], dirty: [], fresh: [], gDirty: [], gFresh: [], links: {}, ct: { rows: [] }, gt: { rows: [] }, byKey: {}, bySscc: {}, byGroup: {}, byScan: {}, groups: {} };
  var obj = function (t, v) { var o = { _r: 1 }; TABS[t].cols.forEach(function (x, i) { o[x[0]] = v[i] == null ? '' : v[i]; }); return o; };
  Object.keys(docs).forEach(function (p) {
    if (!docs[p] || !/^[cg]\//.test(p)) return;
    var d = JSON.parse(docs[p]);
    if (d.g) c.gt.rows.push(obj('groups', d.g));
    d.r.forEach(function (v) { c.ct.rows.push(obj('cartons', v)); });
  });
  c.ct.rows.forEach(function (r) { index_(c, r); });
  c.gt.rows.forEach(function (g) { indexG_(c, g); });
  return c;
}
function writes_(c) {
  var o = {}, touched = {};
  c.dirty.concat(c.fresh).forEach(function (r) { touched[rowPath_(r)] = r; });
  c.gDirty.concat(c.gFresh).forEach(function (g) { touched['g/' + enc_(g.code)] = 1; });
  var gs = {}, rows = {};
  c.gt.rows.forEach(function (g) { gs['g/' + enc_(g.code)] = g; });
  c.ct.rows.forEach(function (r) { var p = rowPath_(r); if (touched[p]) (rows[p] = rows[p] || []).push(toRow_('cartons', r)); });
  Object.keys(touched).forEach(function (p) { o[p] = JSON.stringify(gs[p] ? { g: toRow_('groups', gs[p]), r: rows[p] || [] } : { r: rows[p] || [] }); });
  Object.keys(c.links).forEach(function (k) { o['a/' + enc_(canon_(k))] = c.links[k]; });
  c.log.forEach(function (x) { o['l/' + x.id] = JSON.stringify(toRow_('log', x)); });
  c.exc.forEach(function (x) { o['e/' + x.id] = JSON.stringify(toRow_('exc', x)); });
  return o;
}
var LOG_JSON = TABS.log.cols.length - 1;
// 處理一個動作。read(路徑清單) 由呼叫的一方在同一個交易內讀取，所以兩部手機不會互相覆蓋
function replay_(d, id) { var o = JSON.parse(JSON.parse(d)[LOG_JSON] || '{}'); o.id = id; o.replay = true; return o; }
function run_(docs, raw, now, age, set) {
  var it = {}; for (var k in raw) it[k] = raw[k];
  it.id = String(it.id || ''); it.by = String(it.by || ''); it.sscc = sscc_(it.sscc || ''); it.t = now - Math.max(0, age || 0);
  var f = { scan: doScan_, undo: doUndo_, mode: doMode_, qty: doQty_, match: doMatch_ }[it.op];
  if (!f || !/^[\w-]{8,60}$/.test(it.id)) return { result: { id: it.id, kind: 'bad', msg: '不明動作' }, writes: {} };
  var c = load_(docs, now, set), snap = {}; c.ct.rows.forEach(function (r) { snap[r.key] = r.status; });
  var o = f(c, it), slim = {};
  o.id = it.id; o.at = fmt_(it.t);
  for (var j in o) if (j !== 'row' && j !== 'changed') slim[j] = o[j];
  c.log.push(logRow_(c, it, it.op === 'scan' && it.confirm ? '確認出倉' : ACTIONS[it.op], o.row, o.row ? snap[o.row.key] || '' : '', o.row ? o.row.status : '', o.msg, JSON.stringify(slim)));
  if (o.row) slim.carton = pack_(o.row);
  if (o.changed) slim.changed = o.changed.map(pack_);
  return { result: slim, writes: writes_(c) };
}
// 手機畫面用的資料：全部箱、同條碼單和總數
function view_(docs, now) {
  var c = load_(docs, now, {}), old = now - 60 * 86400000, t = { expected: 0, arrived: 0, nolist: 0, dispatched: 0 };
  c.ct.rows.forEach(function (r) {
    if (r.status === S.EXP) t.expected++;
    else if (inStock_(r)) { t.arrived++; if (r.status === S.ARRN) t.nolist++; }
    else if (r.status === S.DIS) t.dispatched++;
  });
  return { totals: t, cartons: c.ct.rows.filter(function (r) { return r.status !== S.MERGED && !(r.status === S.DIS && Number(r.disMs) < old); }).map(pack_),
    groups: c.gt.rows.filter(function (g) { return g.state !== S.MERGED; }).map(function (g) { var n = counts_(c, g); n.courier = g.courier; n.customer = g.customer; n.alias = g.alias; n.source = g.source; return n; }) };
}
// WMS 掃描（測試版）— Google 指令碼
// 資料庫（Firestore）決定狀態；試算表是它的副本。這裡負責：匯入名單、把資料庫的改動抄到試算表。
// 密碼和資料庫設定不寫在程式內，存放在「指令碼屬性」。
var TZ = 'Australia/Sydney';
var PROPS_ = null;   // 一次讀完所有指令碼屬性
function prop_(k) { if (!PROPS_ || !PROPS_[k]) PROPS_ = PropertiesService.getScriptProperties().getProperties(); return PROPS_[k] || null; }
function ss_() { return SpreadsheetApp.openById(prop_('SHEET_ID')); }
function fmt_(ms) { return Utilities.formatDate(new Date(ms), TZ, 'yyyy-MM-dd HH:mm:ss'); }
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function tab_(ss, t) {
  var sh = ss.getSheetByName(TABS[t].name), n = TABS[t].cols.length;
  if (!sh) sh = ss.insertSheet(TABS[t].name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, sh.getMaxRows(), n).setNumberFormat('@');
    sh.getRange(1, 1, 1, n).setValues([TABS[t].cols.map(function (c) { return c[1]; })])
      .setFontWeight('bold').setBackground('#1f2937').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}
function readTab_(ss, t) {
  // 一次讀完整頁（每多問 Google 一次就慢約 0.1 秒）
  var sh = ss.getSheetByName(TABS[t].name), cols = TABS[t].cols, v0 = sh ? sh.getDataRange().getValues() : [];
  if (!v0.length || v0[0].join('') === '') { sh = tab_(ss, t); v0 = [[]]; }
  var rows = v0.slice(1).map(function (v, i) {
    var o = { _r: i + 2 };
    cols.forEach(function (c, j) { o[c[0]] = v[j] == null ? '' : String(v[j]); });
    return o;
  });
  return { sh: sh, t: t, rows: rows };
}
function pos_(sh) { return { row: sh.getLastRow() + 1, max: sh.getMaxRows() }; }
function append_(sh, t, list, at) {
  if (!list.length) return;
  at = at || pos_(sh); var start = at.row, m = at.max, n = TABS[t].cols.length, need = start + list.length - 1 - m;
  if (need > 0) { sh.insertRowsAfter(m, need + 200); sh.getRange(m + 1, 1, need + 200, n).setNumberFormat('@'); }
  sh.getRange(start, 1, list.length, n).setValues(list.map(function (o) { return toRow_(t, o); }));
  list.forEach(function (o, i) { o._r = start + i; });
}


// ---------- 資料庫 ----------
function http_(url, body, token, form) {
  var o = { method: 'post', muteHttpExceptions: true, contentType: form ? 'application/x-www-form-urlencoded' : 'application/json', payload: form ? body : JSON.stringify(body) };
  if (token) o.headers = { Authorization: 'Bearer ' + token };
  var r = UrlFetchApp.fetch(url, o), code = r.getResponseCode(), j = JSON.parse(r.getContentText() || '{}');
  if (code >= 300) { var e = (Array.isArray(j) ? j[0] : j).error || {}, x = new Error('資料庫 ' + code + ' ' + (e.status || '') + ' ' + (e.message || '')); x.status = e.status; throw x; }
  return j;
}
function cfg_() { return JSON.parse(prop_('FIREBASE') || 'null'); }
function root_() { return 'projects/' + cfg_().projectId + '/databases/(default)/documents'; }
function fsUrl_(m) { var c = cfg_(); return (c.emu ? 'http://' + c.emu.host + ':' + c.emu.port : 'https://firestore.googleapis.com') + '/v1/' + root_() + ':' + m; }
// 指令碼和手機一樣，用同一個密碼登記成一部「裝置」
function token_() {
  var ca = CacheService.getScriptCache(), t = ca.get('token'); if (t) return t;
  var c = cfg_(), b = c.emu ? c.emu.auth + '/' : 'https://', p = PropertiesService.getScriptProperties(), rt = p.getProperty('REFRESH'), r;
  if (rt) { try { r = http_(b + 'securetoken.googleapis.com/v1/token?key=' + c.apiKey, 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(rt), '', true); r = { idToken: r.id_token, refreshToken: r.refresh_token, localId: r.user_id }; } catch (e) { r = null; } }
  if (!r) r = http_(b + 'identitytoolkit.googleapis.com/v1/accounts:signUp?key=' + c.apiKey, { returnSecureToken: true });
  p.setProperty('REFRESH', r.refreshToken);
  if (!p.getProperty('KEY_SET')) {   // 第一次：把密碼寫入資料庫（只可以寫一次）
    try { http_(fsUrl_('commit'), { writes: [{ update: { name: root_() + '/priv/key', fields: { key: { stringValue: prop_('KEY') } } }, currentDocument: { exists: false } }] }, r.idToken); } catch (e) { if (!/ALREADY_EXISTS|FAILED_PRECONDITION|PERMISSION_DENIED/.test(e.status)) throw e; }
    p.setProperty('KEY_SET', '1');
  }
  http_(fsUrl_('commit'), { writes: [{ update: { name: root_() + '/dev/' + r.localId, fields: { key: { stringValue: prop_('KEY') } } }, updateTransforms: [{ fieldPath: 'seen', setToServerValue: 'REQUEST_TIME' }] }] }, r.idToken);
  ca.put('token', r.idToken, 3000); return r.idToken;
}
function fs_(m, body) { return http_(fsUrl_(m), body, token_()); }
function write_(p, d, more) {
  var f = { d: { stringValue: d } }; if (/^e\//.test(p)) f.open = { booleanValue: true };
  for (var k in more || {}) f[k] = more[k];
  return { update: { name: root_() + '/' + p, fields: f }, updateTransforms: [{ fieldPath: 'u', setToServerValue: 'REQUEST_TIME' }] };
}
function get_(paths, tx, into) {
  for (var i = 0; i < paths.length; i += 300) {
    fs_('batchGet', { documents: paths.slice(i, i + 300).map(function (p) { return root_() + '/' + p; }), transaction: tx }).forEach(function (x) {
      if (x.found) into[x.found.name.slice(root_().length + 1)] = x.found.fields.d.stringValue; else if (x.missing) into[x.missing.slice(root_().length + 1)] = '';
    });
  }
  return into;
}
// 在一個交易內讀取、計算、寫入；同一時間有手機掃描同一箱的話會重新計算
function tx_(paths, fn) {
  for (var n = 0; ; n++) {
    var tx = fs_('beginTransaction', {}).transaction;
    try {
      var docs = get_(paths, tx, {}), more = {};
      paths.forEach(function (p) { if (p[0] === 'a' && docs[p] && docs[docs[p]] === undefined) more[docs[p]] = 1; });
      get_(Object.keys(more), tx, docs);
      var o = fn(docs), w = Object.keys(o.writes).map(function (p) { return write_(p, o.writes[p]); });
      fs_('commit', { writes: w, transaction: tx }); return o.result;
    } catch (e) {
      try { fs_('rollback', { transaction: tx }); } catch (x) { /* 已經結束 */ }
      if (e.status !== 'ABORTED' || n >= 5) throw e;
      Utilities.sleep(300 * (n + 1));
    }
  }
}
function put_(p, d) { fs_('commit', { writes: [write_(p, d)] }); }
function query_(col, filter, order, max, after) {
  return fs_('runQuery', { structuredQuery: { from: [{ collectionId: col }], where: { fieldFilter: filter }, orderBy: order ? [{ field: { fieldPath: order } }, { field: { fieldPath: '__name__' } }] : undefined, limit: max,
    startAt: after ? { values: [{ timestampValue: after.u }, { referenceValue: root_() + '/' + col + '/' + after.id }], before: false } : undefined } })
    .filter(function (x) { return x.document; }).map(function (x) { var f = x.document.fields; return { id: x.document.name.split('/').pop(), d: f.d.stringValue, u: f.u.timestampValue }; });
}

// ---------- 資料庫 → 試算表 ----------
// 每次只取上次之後有改動的資料。多取前兩分鐘，重複的會略過
function changes_(col) {
  var from = prop_('CUR_' + col) || '1970-01-01T00:00:00Z', out = [], got, last, cur = new Date(Math.max(0, Date.parse(from.slice(0, 19) + 'Z') - 120000)).toISOString();
  do { got = query_(col, { field: { fieldPath: 'u' }, op: 'GREATER_THAN', value: { timestampValue: cur } }, 'u', 500, last); out = out.concat(got); last = got[got.length - 1]; } while (got.length === 500);
  return { rows: out, cur: out.length ? out[out.length - 1].u : from };
}
function upsert_(ss, t, list) {   // 以第一欄為準：有就更新，沒有就加在最後
  if (!list.length) return 0;
  var tb = readTab_(ss, t), n = TABS[t].cols.length, id = TABS[t].cols[0][0], at = {}, fresh = [], ch = [];
  tb.rows.forEach(function (r) { at[r[id]] = r; });
  list.forEach(function (v) {
    var o = {}; TABS[t].cols.forEach(function (c, i) { o[c[0]] = v[i]; });
    var r = at[o[id]]; if (!r) { at[o[id]] = o; fresh.push(o); return; }
    if (toRow_(t, r).join('\u0001') === toRow_(t, o).join('\u0001')) return;
    for (var k in o) r[k] = o[k]; if (r._r) ch.push(r);
  });
  if (ch.length > 25) tb.sh.getRange(2, 1, tb.rows.length, n).setValues(tb.rows.map(function (r) { return toRow_(t, r); }));
  else ch.forEach(function (r) { tb.sh.getRange(r._r, 1, 1, n).setValues([toRow_(t, r)]); });
  append_(tb.sh, t, fresh); return ch.length + fresh.length;
}
function addNew_(ss, t, list) {   // 記錄只加不改，已有的 ID 略過
  if (!list.length) return 0;
  var sh = tab_(ss, t), idc = TABS[t].cols.map(function (c) { return c[0]; }).indexOf('id') + 1, last = sh.getLastRow(), from = Math.max(2, last - 3000), have = {};
  if (last > 1) sh.getRange(from, idc, last - from + 1, 1).getValues().forEach(function (r) { have[r[0]] = 1; });
  var rows = list.filter(function (v) { var k = v[idc - 1]; if (have[k]) return false; return (have[k] = 1); }).map(function (v) { var o = {}; TABS[t].cols.forEach(function (c, i) { o[c[0]] = v[i]; }); return o; });
  append_(sh, t, rows); return rows.length;
}
function sync_() {
  if (!cfg_()) return { ok: false, error: '未設定資料庫' };
  var ss = ss_(), c = changes_('c'), g = changes_('g'), l = changes_('l'), e = changes_('e'), cs = [], gs = [], n;
  var P = function (x) { return JSON.parse(x.d); };
  c.rows.forEach(function (x) { cs = cs.concat(P(x).r); });
  g.rows.forEach(function (x) { var d = P(x); cs = cs.concat(d.r); if (d.g) gs.push(d.g); });
  n = upsert_(ss, 'cartons', cs) + upsert_(ss, 'groups', gs) + addNew_(ss, 'log', l.rows.map(P)) + addNew_(ss, 'exc', e.rows.map(P));
  // 在試算表「異常」填了處理狀況，手機就不再顯示
  var open = query_('e', { field: { fieldPath: 'open' }, op: 'EQUAL', value: { booleanValue: true } });
  if (open.length) {
    var done = {}; readTab_(ss, 'exc').rows.forEach(function (r) { if (r.done) done[r.id] = r; });
    var w = open.filter(function (x) { return done[x.id]; }).map(function (x) { return write_('e/' + x.id, JSON.stringify(toRow_('exc', done[x.id])), { open: { booleanValue: false } }); });
    if (w.length) fs_('commit', { writes: w });
  }
  SpreadsheetApp.flush();
  // 全部寫好才記下位置；中途出錯的話，下次會重做
  var p = {}; [['c', c], ['g', g], ['l', l], ['e', e]].forEach(function (x) { p['CUR_' + x[0]] = x[1].cur; });
  PropertiesService.getScriptProperties().setProperties(p); PROPS_ = null;
  return { ok: true, changed: n };
}

// ---------- 連接資料庫（只執行一次；先在指令碼屬性填入 FIREBASE_PROJECT） ----------
function connectDb() {
  ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);   // 未授權時會彈出 Google 的授權畫面
  var id = prop_('FIREBASE_PROJECT'), api = function (p) {
    var r = UrlFetchApp.fetch('https://firebase.googleapis.com/v1beta1/projects/' + id + '/webApps' + p, { muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Goog-User-Project': id } });
    var j = JSON.parse(r.getContentText()); if (j.error) throw new Error('Firebase ' + j.error.code + ' ' + j.error.message); return j;
  };
  var c = api('/' + api('').apps[0].appId + '/config');   // 直接向 Google 取得設定，不用人手抄寫
  PropertiesService.getScriptProperties().setProperty('FIREBASE', JSON.stringify({ apiKey: c.apiKey, projectId: c.projectId, appId: c.appId })); PROPS_ = null;
  token_(); put_('s/imports', JSON.stringify(impList_(ss_()))); console.log('connected ' + c.projectId);
}

// ---------- 由舊的試算表搬到資料庫（只執行一次） ----------
function seedDb() {
  var ss = ss_(), w = {}, rows = {}, r = locked_(function () {
    readTab_(ss, 'cartons').rows.forEach(function (x) { var p = rowPath_(x); (rows[p] = rows[p] || []).push(toRow_('cartons', x)); });
    readTab_(ss, 'groups').rows.forEach(function (g) { var p = 'g/' + enc_(g.code); w[p] = JSON.stringify({ g: toRow_('groups', g), r: rows[p] || [] }); delete rows[p]; if (g.alias) w['a/' + enc_(canon_(g.alias))] = p; });
    for (var p in rows) { w[p] = JSON.stringify({ r: rows[p] }); }
    readTab_(ss, 'cartons').rows.forEach(function (x) { if (x.alias && !(x.group && !x.piece)) w['a/' + enc_(canon_(x.alias))] = rowPath_(x); });
    readTab_(ss, 'log').rows.forEach(function (x) { if (x.id) w['l/' + x.id] = JSON.stringify(toRow_('log', x)); });
    var set = {}; DEFAULTS.forEach(function (d) { set[d[0]] = d[1]; }); readTab_(ss, 'settings').rows.forEach(function (x) { if (x.name && x.value !== '') set[x.name] = x.value; });
    w['s/settings'] = JSON.stringify(set); w['s/imports'] = JSON.stringify(impList_(ss));
    var ks = Object.keys(w), done = 0;
    for (var i = 0; i < ks.length; i += 200) {
      var part = ks.slice(i, i + 200), have = get_(part, undefined, {});   // 已經在資料庫的不會覆蓋
      part = part.filter(function (k) { return !have[k]; }); if (!part.length) continue;
      fs_('commit', { writes: part.map(function (k) { return write_(k, w[k]); }) }); done += part.length;
    }
    readTab_(ss, 'exc').rows.forEach(function (x) { if (x.id && !x.done && !get_(['e/' + x.id], undefined, {})['e/' + x.id]) { put_('e/' + x.id, JSON.stringify(toRow_('exc', x))); done++; } });
    return { ok: true, total: ks.length, written: done };
  });
  console.log(JSON.stringify(r)); return r;
}

// ---------- 對外接口 ----------
function impList_(ss) { return readTab_(ss, 'imports').rows.slice(-20).reverse().map(function (r) { return { at: r.at, file: r.file, result: r.result, added: r.added, matched: r.matched, skipped: r.skipped, failed: r.failed, reasons: r.reasons, by: r.by }; }); }
function locked_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return { ok: false, error: 'busy' };
  try { return fn(); } finally { lock.releaseLock(); }
}
function doGet() { return out_({ ok: true, msg: 'WMS 測試版運作正常' }); }
function doPost(e) {
  var b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, error: 'bad json' }); }
  if (!prop_('KEY') || b.key !== prop_('KEY')) return out_({ ok: false, error: 'key' });
  try {
    if (b.op === 'config') return out_({ ok: !!cfg_(), error: '未設定資料庫', firebase: cfg_(), folder: prop_('FOLDER_URL') || '' });
    if (b.op === 'sync') return out_(locked_(sync_));
    if (b.op === 'import') { var r = importAll_(String(b.by || ''), true); locked_(sync_); return out_({ ok: true, imported: r }); }
    return out_({ ok: false, error: '請關閉 App 再重新打開，更新到新版本' });
  } catch (err) { return out_({ ok: false, error: String(err && err.message || err) }); }
}
// ---------- 匯入名單 ----------
var HEADS = {
  tracking: ['單號', '单号', '運單號', '运单号', '快遞單號', '快递单号', '物流單號', '物流单号', '追蹤號', '追蹤號碼', '追踪号', '跟踪号', '追踪号码', '轉單號', '转单号', 'transfernumber', 'transferno', '條碼', '条码', 'tracking', 'trackingno', 'trackingnumber', 'trackingnum', 'trackingid', 'connote', 'connoteno', 'connotenumber', 'connoteid', 'consignment', 'consignmentno', 'consignmentnumber', 'waybill', 'waybillno', 'waybillnumber', 'barcode', 'articleid', 'labelnumber'],
  sscc: ['sscc', '箱碼', '箱码'],
  piece: ['件號', '件号', '箱號', '箱号', 'piece', 'pieceno', 'piecenumber', 'cartonno', 'cartonnumber', 'carton', 'boxno', 'boxnumber'],
  qty: ['箱數', '箱数', '件數', '件数', '數量', '数量', '總箱數', '总箱数', '總件數', '总件数', '預計箱數', '预计箱数', 'qty', 'quantity', 'cartons', 'ctns', 'ctn', 'pieces', 'pcs', 'boxes', 'cartonqty', 'expectedqty', 'expectedquantity', 'totalcartons'],
  courier: ['物流公司', '快遞公司', '快递公司', '物流', '承運商', '承运商', 'courier', 'carrier', 'couriername', 'couriercompany'],
  customer: ['客戶', '客户', '客戶名稱', '客户名称', '客人', 'customer', 'customername', 'client', 'clientname'],
  remark: ['備註', '备注', '說明', '说明', 'remark', 'remarks', 'note', 'notes', 'comment', 'comments']
};
function headKey_(s) { return String(s == null ? '' : s).toLowerCase().replace(/[\s._\-\/#:：()（）*\ufeff]+/g, ''); }
function findHead_(rows) {
  for (var i = 0; i < Math.min(rows.length, 20); i++) {
    var m = {};
    rows[i].forEach(function (v, j) { var h = headKey_(v); if (h) for (var k in HEADS) if (m[k] == null && HEADS[k].indexOf(h) >= 0) { m[k] = j; break; } });
    if (m.tracking == null && m.sscc != null) m.tracking = m.sscc;
    if (m.tracking != null) return { row: i, map: m };
  }
  // 沒有標題列：第一欄全部是認得的號碼就接受
  var col = rows.filter(function (r) { return norm_(r[0]); });
  if (col.length && col.every(function (r) { return LabelRules.classify(norm_(r[0])).ok || LabelRules.mainLabel(norm_(r[0])); })) return { row: -1, map: { tracking: 0 } };
  return null;
}
// 儲存格 → 文字。數字超過 15 位時 Excel 已經改掉尾數，不可以匯入
function cell_(v) {
  if (typeof v === 'number') {
    if (Math.abs(v) >= 1e15) return { bad: '號碼在 Excel 是數字格式，超過 15 位的尾數已遺失，請改為文字格式' };
    return { v: String(v) };
  }
  if (v instanceof Date) return { v: '', bad: '號碼變成了日期，請改為文字格式' };
  var s = String(v == null ? '' : v).trim();
  if (/^\d(\.\d+)?E\+\d+$/i.test(s)) return { bad: '號碼變成了科學記號（' + s + '），數字已遺失，請改為文字格式' };
  return { v: s };
}
function parseRow_(get) {
  var tc = get('tracking'); if (tc.bad) return { err: tc.bad };
  var T = norm_(tc.v).replace(/^'/, ''), pc = get('piece'), P = norm_(pc.v), Q = Math.floor(Number(get('qty').v)) || 0;
  if (!T) return { err: '沒有單號' };
  if (Q < 0 || Q > 2000) return { err: '箱數不正確' };
  var e = { tracking: T, piece: '', qty: Q, courier: get('courier').v || '', customer: get('customer').v || '', remark: get('remark').v || '' };
  var sc = get('sscc'); if (sc.bad) return { err: sc.bad };
  var s = sscc_(sc.v) || sscc_(P) || sscc_(T), r = LabelRules.classify(T), ml = LabelRules.mainLabel(T), pn = /^\d{1,4}$/.test(P) ? parseInt(P, 10) : 0;
  function co(x) { if (!e.courier) e.courier = x; return e; }
  if (s) { e.key = s; e.sscc = s; if (sscc_(T)) e.tracking = s; else e.group = T; return co('Team Global Express'); }
  var qs = T.match(/^(MF\d{7}|QS\d{6})-(\d{1,3})$/);
  if (qs) { e.key = T; e.tracking = qs[1]; e.group = qs[1]; e.piece = String(parseInt(qs[2], 10)); return co('啟順'); }
  if (r.ok && r.ocrCarton) { e.group = T; e.byQty = true; if (pn) { e.piece = String(pn); e.key = T + '-' + pn; } return co('啟順'); }
  if (r.ok && r.company === '啟順') { e.key = r.code; e.tracking = r.main; e.group = r.main; e.piece = r.piece; return co('啟順'); }
  if (r.ok && r.company === 'Team Global Express') { e.group = r.code; e.tracking = r.code; e.byQty = true; return co(r.company); }
  if (r.ok) {
    e.key = r.code; e.tracking = r.record; e.piece = r.piece || P;
    if (Q > 1 && !r.piece) e.warn = '這個號碼只代表一箱，箱數 ' + Q + ' 沒有使用';
    return co(r.company);
  }
  if (ml) {
    var pad = function (n) { return ml.single.length === 3 ? ('00' + n).slice(-3) : String(n); };
    co(ml.company);
    if (!pn && Q > 1) { e.expand = []; for (var i = 1; i <= Q; i++) e.expand.push(pad(i)); return e; }
    e.piece = pad(pn || 1); e.key = T + '-' + e.piece; if (pn) e.tracking = e.key; return e;
  }
  if (!/^[A-Z0-9][A-Z0-9\-_\/.]{3,49}$/.test(T)) return { err: '單號格式不正確（' + T.slice(0, 30) + '）' };
  if (pn) { e.key = T + '-' + P; e.piece = P; return e; }
  if (Q > 1 && /^T6/i.test(e.courier)) { e.expand = []; for (var k = 1; k <= Q; k++) e.expand.push(String(k)); return e; }
  if (Q > 1) { e.group = T; e.byQty = true; return e; }
  e.key = T; return e;
}
function parseTable_(rows) {
  var h = findHead_(rows); if (!h) return null;
  var out = { entries: [], errs: [] };
  for (var i = h.row + 1; i < rows.length; i++) {
    var row = rows[i];
    if (!row.some(function (v) { return String(v == null ? '' : v).trim(); })) continue;
    var e = parseRow_(function (k) { return h.map[k] == null ? { v: '' } : cell_(row[h.map[k]]); });
    if (e.err) out.errs.push('第 ' + (i + 1) + ' 行：' + e.err); else { e.line = i + 1; out.entries.push(e); }
  }
  return out;
}

// ---------- 讀檔 ----------
function unxml_(s) { return s.replace(/&#x([0-9a-f]+);/gi, function (_, h) { return String.fromCodePoint(parseInt(h, 16)); }).replace(/&#(\d+);/g, function (_, d) { return String.fromCodePoint(Number(d)); }).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'); }
function xmlText_(x) { return unxml_((x.replace(/<(?:\w+:)?rPh[\s\S]*?<\/(?:\w+:)?rPh>/g, '').match(/<(?:\w+:)?t(?:\s[^>]*)?>[\s\S]*?<\/(?:\w+:)?t>/g) || []).map(function (t) { return t.replace(/<[^>]+>/g, ''); }).join('')); }
function attr_(tag, name) { var m = tag.match(new RegExp('(?:^|\\s)(?:\\w+:)?' + name + '="([^"]*)"')); return m ? unxml_(m[1]) : ''; }
function readXlsx_(blob) {
  var f = {};
  Utilities.unzip(blob.copyBlob().setContentType('application/zip')).forEach(function (b) { if (/\.(xml|rels)$/.test(b.getName())) f[b.getName().replace(/^\//, '')] = b; });
  var text = function (n) { return f[n] ? f[n].getDataAsString('UTF-8') : ''; };
  var shared = (text('xl/sharedStrings.xml').match(/<(?:\w+:)?si(?:\s[^>]*)?>[\s\S]*?<\/(?:\w+:)?si>/g) || []).map(xmlText_);
  var rel = {}; (text('xl/_rels/workbook.xml.rels').match(/<(?:\w+:)?Relationship\s[^>]*>/g) || []).forEach(function (t) { rel[attr_(t, 'Id')] = attr_(t, 'Target').replace(/^\/?(xl\/)?/, 'xl/'); });
  return (text('xl/workbook.xml').match(/<(?:\w+:)?sheet\s[^>]*>/g) || []).filter(function (t) { return !/hidden/i.test(attr_(t, 'state')); }).map(function (t) {
    var m = t.match(/\s\w+:id="([^"]*)"/), xml = text(rel[m ? m[1] : '']), rows = [];
    (xml.match(/<(?:\w+:)?row[\s>][\s\S]*?<\/(?:\w+:)?row>/g) || []).forEach(function (rx) {
      var rn = Number(attr_(rx.slice(0, rx.indexOf('>')), 'r')) || rows.length + 1, row = [];
      while (rows.length < rn - 1) rows.push([]);
      (rx.match(/<(?:\w+:)?c(?:\s[^>]*)?(?:\/>|>[\s\S]*?<\/(?:\w+:)?c>)/g) || []).forEach(function (cx) {
        var head = cx.slice(0, cx.indexOf('>')), ref = attr_(head, 'r').replace(/\d+/g, ''), type = attr_(head, 't'), col = row.length;
        if (ref) { col = 0; for (var i = 0; i < ref.length; i++) col = col * 26 + ref.charCodeAt(i) - 64; col--; }
        while (row.length < col) row.push('');
        var vm = cx.match(/<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/), v = vm ? unxml_(vm[1]) : '';
        row[col] = type === 's' ? (shared[Number(v)] || '') : type === 'inlineStr' ? xmlText_(cx) : type === 'str' || type === 'b' || type === 'e' ? v : v === '' ? '' : Number(v);
      });
      rows.push(row);
    });
    return rows;
  });
}
function csvRows_(text) {
  text = text.replace(/^\ufeff/, '');
  var first = text.split(/\r?\n/)[0] || '', d = first.indexOf('\t') >= 0 ? '\t' : first.indexOf(',') < 0 && first.indexOf(';') >= 0 ? ';' : ',';
  return Utilities.parseCsv(text, d);
}
function readFile_(f) {
  var mt = f.getMimeType(), name = f.getName();
  if (mt === 'application/vnd.google-apps.spreadsheet') return SpreadsheetApp.openById(f.getId()).getSheets().filter(function (s) { return !s.isSheetHidden(); }).map(function (s) { return s.getLastRow() ? s.getDataRange().getValues() : []; });
  if (/\.xlsx$|\.xlsm$/i.test(name) || /openxmlformats-officedocument\.spreadsheetml/.test(mt)) return readXlsx_(f.getBlob());
  if (/\.(csv|tsv|txt)$/i.test(name) || /^text\//.test(mt)) {
    var b = f.getBlob(), t = b.getDataAsString('UTF-8');
    if (t.indexOf('\ufffd') < 0) return [csvRows_(t)];
    // Excel 舊式中文 CSV
    var big = csvRows_(b.getDataAsString('Big5')); if (findHead_(big)) return [big];
    return [csvRows_(b.getDataAsString('GB18030'))];
  }
  if (/\.xls$/i.test(name)) throw new Error('不支援舊的 .xls，請另存為 .xlsx');
  throw new Error('不支援這種檔案，請用 Excel（.xlsx）、CSV 或 Google 試算表');
}
function importAll_(by, manual) {
  var out = [], seen = {}, it = DriveApp.getFolderById(prop_('FOLDER_ID')).getFiles();
  readTab_(ss_(), 'imports').rows.forEach(function (r) { seen[r.fileId + '|' + r.updated] = 1; });
  while (it.hasNext()) {
    var f = it.next(), upd = String(f.getLastUpdated().getTime());
    if (seen[f.getId() + '|' + upd]) continue;
    // 有人正在填寫 Google 試算表：等 2 分鐘沒有改動才自動匯入
    if (!manual && f.getMimeType() === 'application/vnd.google-apps.spreadsheet' && Date.now() - Number(upd) < 120000) continue;
    out.push(importOne_(f, upd, by || '自動'));
  }
  return out;
}
function importOne_(f, upd, by) {
  var rec = { file: f.getName(), by: by, fileId: f.getId(), updated: upd, added: 0, matched: 0, skipped: 0, failed: 0, reasons: '' }, parsed = null, err = '';
  try {
    var tables = readFile_(f).map(parseTable_).filter(Boolean);
    if (!tables.length) err = '找不到單號欄（例如：單號、Tracking No）'; else {
      parsed = { entries: [], errs: [] };
      tables.forEach(function (t) { parsed.entries = parsed.entries.concat(t.entries); parsed.errs = parsed.errs.concat(t.errs); });
      rec.hash = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(parsed), Utilities.Charset.UTF_8));
    }
  } catch (e) { err = String(e && e.message || e); }
  var done = locked_(function () {
    var now = Date.now(), ss = ss_(), t = readTab_(ss, 'imports'), notes = [];
    if (t.rows.some(function (r) { return r.fileId === rec.fileId && r.updated === upd; })) { rec.result = '略過'; return rec; }
    rec.at = fmt_(now);
    var dup = rec.hash && t.rows.filter(function (r) { return r.hash === rec.hash && r.result !== '失敗'; })[0];
    if (err) { rec.result = '失敗'; rec.failed = 1; notes = [err]; }
    else if (dup) { rec.result = '略過'; rec.skipped = parsed.entries.length; notes = ['同一個檔案已在 ' + dup.at + ' 匯入（' + dup.file + '）']; }
    else {
      var n = applyDb_(parsed.entries, rec.file, by);
      rec.added = n.added; rec.matched = n.matched; rec.skipped = n.skipped; rec.failed = parsed.errs.length; notes = parsed.errs.concat(n.notes);
      rec.result = parsed.errs.length ? '完成（有失敗）' : '完成';
    }
    rec.reasons = notes.slice(0, 60).join('\n') + (notes.length > 60 ? '\n…另外 ' + (notes.length - 60) + ' 項' : '');
    append_(t.sh, 'imports', [rec]); SpreadsheetApp.flush(); put_('s/imports', JSON.stringify(impList_(ss)));
    return rec;
  });
  return done.ok === false ? { file: rec.file, result: '稍後重試', reasons: '系統忙碌' } : done;
}
function autoImport() { importAll_('自動', false); locked_(sync_); }
// 同一張單的箱放在同一個交易；大名單分批處理
function applyDb_(entries, src, by) {
  var units = {}, order = [], total = { added: 0, matched: 0, skipped: 0, notes: [] }, batch = [], n = 0;
  entries.forEach(function (e) { var k = e.group || canon_(e.tracking); if (!units[k]) { units[k] = []; order.push(k); } units[k].push(e); });
  var flush = function () {
    if (!batch.length) return; var list = batch, refs = {}; batch = []; n = 0;
    list.forEach(function (e) { entryRefs_(e).forEach(function (p) { refs[p] = 1; }); });
    var r = tx_(Object.keys(refs), function (docs) { var c = load_(docs, Date.now(), {}), x = applyList_(c, list, src, by); return { result: x, writes: writes_(c) }; });
    total.added += r.added; total.matched += r.matched; total.skipped += r.skipped; total.notes = total.notes.concat(r.notes);
  };
  order.forEach(function (k) { batch = batch.concat(units[k]); n += units[k].reduce(function (s, e) { return s + (e.expand ? e.expand.length : 1); }, 0); if (n >= 200) flush(); });
  flush(); return total;
}

// ---------- 第一次設定（在編輯器按 Run 執行一次） ----------
function setup() {
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('SHEET_ID')) throw new Error('請先在指令碼屬性填入 SHEET_ID');
  if (!p.getProperty('KEY')) p.setProperty('KEY', (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 40));
  if (!p.getProperty('FOLDER_ID')) { var d = DriveApp.createFolder('WMS Import (TEST)'); p.setProperty('FOLDER_ID', d.getId()); p.setProperty('FOLDER_URL', d.getUrl()); }
  var ss = ss_(); ['cartons', 'log', 'exc', 'imports', 'groups', 'settings'].forEach(function (t) { tab_(ss, t); });
  var t = readTab_(ss, 'settings');
  append_(t.sh, 'settings', DEFAULTS.filter(function (d) { return !t.rows.some(function (r) { return r.name === d[0]; }); }).map(function (d) { return { name: d[0], value: d[1], note: d[2] }; }));
  ScriptApp.getProjectTriggers().forEach(function (x) { if (/^(autoImport|sheetChanged)$/.test(x.getHandlerFunction())) ScriptApp.deleteTrigger(x); });
  ScriptApp.newTrigger('autoImport').timeBased().everyMinutes(5).create();
}
// ---------- 測試工具（只用於測試版） ----------
// 把試算表副本「入貨明細」的號碼抄成一個名單檔，放入匯入資料夾。只抄號碼，不抄舊的掃描時間。
function makeTestFiles() {
  var folder = DriveApp.getFolderById(prop_('FOLDER_ID')), sh = ss_().getSheetByName('入貨明細');
  var v = sh.getDataRange().getValues(), h = v[0], c = function (n) { return h.indexOf(n); };
  var rows = [['單號', '件號', '物流公司', '客戶']].concat(v.slice(1).filter(function (r) { return r[c('單號')]; }).map(function (r) { return [r[c('單號')], r[c('件號')], r[c('物流公司')], '']; }));
  folder.createFile('TEST 23 cartons.csv', '\ufeff' + rows.map(function (r) { return r.map(function (x) { return '"' + String(x).replace(/"/g, '""') + '"'; }).join(','); }).join('\r\n'), 'text/csv');
  folder.createFile(Utilities.newBlob(Utilities.base64Decode(FAKE_XLSX), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'TEST fake T6 QS TGE.xlsx'));
}
var FAKE_XLSX = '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';
