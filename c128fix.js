/*
 * 印得不好的 Code 128 條碼後備讀取器（例如啟順 MF2610148 標籤）
 * 問題：油墨擴散令黑線變粗、白位變窄，而且印字頭壞點令部分黑線中間有一條白線，一般讀取器讀不到。
 * 方法：沿多個方向取掃描線，找出條碼段，容許「黑線被白線分開」，用最接近的圖案配對並檢查校驗碼。
 * 只會回傳符合 accept(text) 的結果，並需要至少 2 條掃描線讀到相同結果。
 */
(function (root) {
  'use strict';
  var P = ["212222","222122","222221","121223","121322","131222","122213","122312","132212","221213","221312","231212","112232","122132","122231","113222","123122","123221","223211","221132","221231","213212","223112","312131","311222","321122","321221","312212","322112","322211","212123","212321","232121","111323","131123","131321","112313","132113","132311","211313","231113","231311","112133","112331","132131","113123","113321","133121","313121","211331","231131","213113","213311","213131","311123","311321","331121","312113","312311","332111","314111","221411","431111","111224","111422","121124","121421","141122","141221","112214","112412","122114","122411","142112","142211","241211","221114","413111","241112","134111","111242","121142","121241","114212","124112","124211","411212","421112","421211","212141","214121","412121","111143","111341","131141","114113","114311","411113","411311","113141","114131","311141","411131","211412","211214","211232"];
  var PW = P.map(function (p) { return p.split('').map(Number); });
  var STOP = [2, 3, 3, 1, 1, 1, 2];

  function best(w, o, f) {
    var m = (w[o] + w[o + 1] + w[o + 2] + w[o + 3] + w[o + 4] + w[o + 5]) / 11, d = f * m;
    var bi = -1, be = 1e18;
    for (var i = 0; i < 106; i++) {
      var p = PW[i], e = 0;
      for (var j = 0; j < 6; j++) { var t = w[o + j] - (p[j] * m + (j % 2 ? -d : d)); e += t * t; if (e >= be) break; }
      if (e < be) { be = e; bi = i; }
    }
    return { s: bi, e: be / (m * m) };
  }
  function isStart(w, o) {
    var m = (w[o] + w[o + 1] + w[o + 2] + w[o + 3] + w[o + 4] + w[o + 5]) / 11;
    for (var fi = 0; fi < 4; fi++) {
      var d = [0, 0.15, 0.3, 0.45][fi] * m;
      for (var s = 103; s <= 105; s++) {
        var p = PW[s], e = 0;
        for (var j = 0; j < 6; j++) { var t = w[o + j] - (p[j] * m + (j % 2 ? -d : d)); e += t * t; }
        if (e / (m * m) < 1.2) return true;
      }
    }
    return false;
  }
  function isStop(w, o) {
    var m = 0; for (var j = 0; j < 7; j++) m += w[o + j]; m /= 13;
    var e = 0; for (j = 0; j < 7; j++) { var t = w[o + j] / m - STOP[j]; e += t * t; }
    return e < 2.2;
  }
  function toText(c) {
    var mode = c[0] === 103 ? 'A' : c[0] === 104 ? 'B' : 'C', s = '';
    for (var i = 1; i < c.length - 2; i++) {
      var x = c[i];
      if (mode === 'C') {
        if (x < 100) s += (x < 10 ? '0' : '') + x;
        else if (x === 100) mode = 'B'; else if (x === 101) mode = 'A'; else return null;
      } else {
        if (x === 99) mode = 'C';
        else if (x === 100 && mode === 'A') mode = 'B';
        else if (x === 101 && mode === 'B') mode = 'A';
        else if (x < 64) s += String.fromCharCode(x + 32);
        else if (mode === 'B' && x < 96) s += String.fromCharCode(x + 32);
        else return null;
      }
    }
    return s;
  }
  function decodeWidths(w, accept) {
    if (w.length < 25 || (w.length - 7) % 6) return null;
    if (!isStop(w, w.length - 7)) return null;
    for (var fi = 0; fi < 4; fi++) {
      var f = [0, 0.15, 0.3, 0.45][fi];
      var st = best(w, 0, f);
      if (st.s < 103 || st.e > 1.2) continue;
      var c = [st.s], ok = true;
      for (var o = 6; o < w.length - 7; o += 6) {
        var b = best(w, o, f);
        if (b.e > 1.5) { ok = false; break; }
        c.push(b.s);
      }
      if (!ok) continue;
      var sum = c[0];
      for (var k = 1; k < c.length - 1; k++) sum += k * c[k];
      if (sum % 103 !== c[c.length - 1]) continue;
      c.push(106);
      var t = toText(c);
      if (t && accept(t)) return t;
    }
    return null;
  }
  // runs: 交替的 [黑, 白, 黑, …] 寬度（以黑開始、以黑結束）
  // 在一段黑白寬度中找出「開始碼 … 停止碼」再讀取（避開旁邊的框線、文字）
  function decodeRuns(runs, accept) {
    var dirs = [runs, runs.slice().reverse()];
    for (var di = 0; di < 2; di++) {
      var w = dirs[di], starts = [], stops = [], i, k;
      for (i = 0; i + 13 <= w.length; i += 2) {
        if (isStart(w, i)) starts.push(i);
      }
      if (!starts.length) continue;
      for (k = 6; k + 7 <= w.length; k += 2) if (isStop(w, k)) stops.push(k);
      for (var a = 0; a < starts.length; a++) for (var b = 0; b < stops.length; b++) {
        var L = stops[b] + 7 - starts[a];
        if (L < 25 || L > 140) continue;
        var t = decodeOne(w.slice(starts[a], stops[b] + 7), accept);
        if (t) return t;
      }
    }
    return null;
  }
  function decodeOne(r, accept) {
    {
      var extra = (r.length - 7) % 6, t;
      if (extra % 2) return null;
      if (extra === 0) return decodeWidths(r, accept);
      // 黑線中間被白線分開：合併「黑 + 很窄的白 + 黑」（每次合併少 2 段）
      var m = 0, i; for (i = 0; i < r.length; i++) m += r[i]; m /= r.length;
      var idx = [];
      for (i = 1; i < r.length - 1; i += 2) if (r[i] <= Math.max(2, m * 0.5)) idx.push(i);
      if (extra === 2) {
        for (var a = 0; a < idx.length; a++) { t = decodeWidths(merge(r, [idx[a]]), accept); if (t) return t; }
      } else if (idx.length <= 30) {
        for (a = 0; a < idx.length; a++) for (var b = a + 1; b < idx.length; b++) {
          if (idx[b] - idx[a] < 4) continue;
          t = decodeWidths(merge(r, [idx[a], idx[b]]), accept); if (t) return t;
        }
      }
    }
    return null;
  }
  function merge(r, ks) {
    var out = r.slice();
    for (var i = ks.length - 1; i >= 0; i--) {
      var k = ks[i];
      out.splice(k - 1, 3, out[k - 1] + out[k] + out[k + 1]);
    }
    return out;
  }

  // 沿一條線取亮度（整數步距；斜線每步 (1,±1)，寬度一樣比例放大，不影響讀取）
  function sampleLine(img, x0, y0, dx, dy, n, buf) {
    var w = img.width, h = img.height, d = img.data, cnt = 0;
    var x = x0 | 0, y = y0 | 0, k = (y * w + x) * 4 + 1, step = (dy * w + dx) * 4, side = (dx * w - dy) * 4;
    while (cnt < n && x >= 1 && y >= 1 && x < w - 1 && y < h - 1) {
      buf[cnt++] = (d[k] + d[k + side]) >> 1;   // 綠色通道，和旁邊一點平均
      k += step; x += dx; y += dy;
    }
    return cnt;
  }
  // 從一條線找出可能的條碼段
  function segments(buf, n, out) {
    if (n < 60) return;
    var runs = [], isBar = [], i;
    // 局部門檻：前後 W 點的最大最小值中間；邊緣位置用插值計到小數點（解像度低時更準）
    var prev = -1, lastEdge = 0, pv = buf[0], pthr = 0;
    // 每 16 點一格的最大最小值，門檻用前後 3 格（快）
    var nb = Math.ceil(n / 16), bmin = new Uint8Array(nb), bmax = new Uint8Array(nb);
    for (var q = 0; q < nb; q++) {
      var mn = 255, mx = 0, e = Math.min(n, q * 16 + 16);
      for (var j = q * 16; j < e; j++) { var v = buf[j]; if (v < mn) mn = v; if (v > mx) mx = v; }
      bmin[q] = mn; bmax[q] = mx;
    }
    for (i = 0; i < n; i++) {
      var bi = i >> 4, lo = 255, hi = 0, a = Math.max(0, bi - 3), b = Math.min(nb - 1, bi + 3);
      for (var z = a; z <= b; z++) { if (bmin[z] < lo) lo = bmin[z]; if (bmax[z] > hi) hi = bmax[z]; }
      var thr = (lo + hi) / 2;
      var bar = hi - lo > 40 ? (buf[i] < thr ? 1 : 0) : 0;
      if (bar !== prev) {
        var edge = i;
        if (i > 0 && buf[i] !== pv) { var fr = (thr - pv) / (buf[i] - pv); if (fr >= 0 && fr <= 1) edge = i - 1 + fr; }
        if (prev >= 0) { runs.push(edge - lastEdge); isBar.push(prev); }
        prev = bar; lastEdge = edge;
      }
      pv = buf[i];
    }
    runs.push(n - lastEdge); isBar.push(prev);
    // 以很寬的白位（靜區）切段
    var segR = [], segB = [];
    function flush() {
      while (segB.length && !segB[0]) { segB.shift(); segR.shift(); }
      while (segB.length && !segB[segB.length - 1]) { segB.pop(); segR.pop(); }
      if (segR.length >= 31) {
        var s = segR.slice().sort(function (x, y) { return x - y; }), med = s[s.length >> 1];
        // 段內再以 > 6 倍中位數的白位切開
        var cur = [];
        for (var q = 0; q < segR.length; q++) {
          if (!segB[q] && segR[q] > med * 6) { if (cur.length >= 31) out.push(cur); cur = []; }
          else if (cur.length || segB[q]) cur.push(segR[q]);
        }
        while (cur.length && cur.length % 2 === 0) cur.pop();
        if (cur.length >= 31) out.push(cur);
      }
      segR = []; segB = [];
    }
    for (i = 0; i < runs.length; i++) {
      if (!isBar[i] && runs[i] > 80) { flush(); continue; }
      segR.push(runs[i]); segB.push(isBar[i]);
    }
    flush();
  }

  // 主函數：img = ImageData；accept(text) 判斷結果是否可接受；budgetMs 時間上限
  function decode(img, accept, budgetMs) {
    var t0 = Date.now(), w = img.width, h = img.height;
    var buf = new Uint8Array(Math.max(w, h) * 2), votes = {}, segs;
    var dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
    var step = Math.max(3, Math.round(Math.min(w, h) / 240));
    // 由中間向外的次序取線（條碼通常在畫面中間）
    var offsets = [0];
    for (var k = step; k < Math.max(w, h); k += step) offsets.push(k, -k);
    for (var oi = 0; oi < offsets.length; oi++) {
      for (var di = 0; di < 4; di++) {
        if (Date.now() - t0 > budgetMs) return null;
        var dx = dirs[di][0], dy = dirs[di][1], off = offsets[oi];
        // 線經過畫面中心 + 垂直位移 off
        var cx = Math.round(w / 2 + (-dy) * off), cy = Math.round(h / 2 + dx * off);
        if (cx < 0 || cy < 0 || cx > w || cy > h) continue;
        // 由線的一端開始
        var back = 0;
        while (back < w + h) { var bx = cx - dx * back, by = cy - dy * back; if (bx < 1 || by < 1 || bx >= w - 1 || by >= h - 1) break; back++; }
        back--;
        var n = sampleLine(img, cx - dx * back, cy - dy * back, dx, dy, w + h, buf);
        segs = []; segments(buf, n, segs);
        for (var s = 0; s < segs.length; s++) {
          var t = decodeRuns(segs[s], accept);
          if (t) { votes[t] = (votes[t] || 0) + 1; if (votes[t] >= 2) return t; }
        }
      }
    }
    return null;
  }

  var api = { decode: decode, decodeRuns: decodeRuns };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.C128Fix = api;
})(this);
