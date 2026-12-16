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
      // 箱號只印在標籤上（Total :32/51），掃描後請員工輸入箱號 → 單號 MF2610148-32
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
