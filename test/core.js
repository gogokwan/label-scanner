var WmsCore = (function () {
var DTF_ = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
function fmt_(ms) { var p = {}; DTF_.formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = x.value; }); return p.year + '-' + p.month + '-' + p.day + ' ' + p.hour + ':' + p.minute + ':' + p.second; }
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
  if (r.status === S.DIS && !it.rec) return res_('already', r, '已出倉');
  if (r.flag === 'single' && !it.single) {   // 同一箱的主單條碼剛記錄過，現在掃到件數條碼
    r.flag = ''; touch_(c, r); return res_('dup', r, '這箱已到倉');
  }
  if (it.rec) return res_('dup', r, '之前已記錄');   // 只記錄模式：同一箱再掃不會出倉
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
  // 只記錄模式：每掃一次都多記一箱（名單上未掃的先用）
  if (!g || g.state !== G.OK || (it.rec && !live_(c, g.code).some(function (r) { return waiting_(r) && (!it.sscc || !r.sscc); }))) {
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
  if ((g.mode === M.IN || it.rec) && exp.length) {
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

return { refs: refs_, run: run_, replay: replay_, view: view_ };
})();
if (typeof module !== 'undefined') module.exports = WmsCore;
