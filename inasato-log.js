/*!
 * 稲里ログ（inasato-log.js） v1.0
 * 各アプリから「だれが・何を・どれだけできたか」を、生徒コードだけで記録する共通ライブラリ。
 *
 * 使い方（各アプリのHTMLに2か所）
 *   <script src="https://myouga3bon.github.io/inasato-log/inasato-log.js"></script>
 *   InasatoLog.init({ app: 'LEAP' });                          // アプリ名
 *   InasatoLog.record({ unit: '1-100', score: 8, total: 10 }); // 終わったときに1回
 *
 * 端末のきまり
 *   じぶんの端末 … 最初に1回コードを入れる → 端末に保存 → 以後は入力不要
 *   教室タブレット … 使うたびにコードを入れる（タブを閉じる／「つぎの人」／30分放置で消える）
 *   教室タブレットにするには、そのタブレットで一度 ?device=class 付きのURLを開く
 *
 * 個人情報：名前は扱いません。生徒コード（3けたの数字）だけを送ります。
 */
(function () {
  'use strict';

  // ★ セットアップで書きかえる2か所（手順書を参照）
  var ENDPOINT = 'https://script.google.com/macros/s/AKfycbzqGbdsnpylFWlNyRmJWyQJNJ9E4MdWPH3YGNmF8b0uajbtMzXJDzIHwVoRg1yrfc2L/exec';   // Apps Script のウェブアプリURL（空のあいだは「おためしモード」：送信せず端末に残すだけ）
  var TOKEN = 'mm24fa20j6jvgs';      // Code.gs の TOKEN と同じ文字列（空でも可）

  var IDLE_MS = 30 * 60 * 1000; // 教室タブレットの放置で、コードを消すまでの時間
  var K = { code: 'inalog.code', mode: 'inalog.mode', queue: 'inalog.queue', dev: 'inalog.dev' };

  // ---------- 保存まわり（使えない環境でも落ちない） ----------
  var mem = {};
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return mem['l' + k] || null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { mem['l' + k] = v; } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { delete mem['l' + k]; } }
  function ssGet(k) { try { return sessionStorage.getItem(k); } catch (e) { return mem['s' + k] || null; } }
  function ssSet(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { mem['s' + k] = v; } }
  function ssDel(k) { try { sessionStorage.removeItem(k); } catch (e) { delete mem['s' + k]; } }

  // ---------- 状態 ----------
  var cfg = { app: '', badge: true };
  var code = null;
  var mode = 'personal'; // 'personal' | 'class'
  var waiters = [];      // ready() の待ち
  var held = [];         // コード未入力のあいだ保留する記録
  var sending = false;
  var idleTimer = null;
  var els = {};

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
  function deviceId() {
    var d = lsGet(K.dev);
    if (!d) { d = 'd' + uid(); lsSet(K.dev, d); }
    return d;
  }
  function readQueue() { try { return JSON.parse(lsGet(K.queue) || '[]'); } catch (e) { return []; } }
  function writeQueue(q) { lsSet(K.queue, JSON.stringify(q)); }

  // ---------- コードの整え ----------
  function normalize(s) {
    s = String(s || '')
      .replace(/[！-～]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/[ー―−‐－–—]/g, '-')
      .replace(/[\s　]/g, '')
      .toUpperCase();
    return s;
  }
  function valid(s) { return /^[0-9]{3}$/.test(s); }

  // ---------- コードの保存・消去 ----------
  function setCode(c) {
    code = c;
    if (mode === 'personal') { lsSet(K.code, c); } else { ssSet(K.code, c); touch(); }
    held.forEach(function (r) { r.code = c; enqueue(r); });
    held = [];
    waiters.splice(0).forEach(function (f) { f(c); });
    renderBadge();
    flush();
  }
  function clearCode() {
    code = null;
    lsDel(K.code); ssDel(K.code);
    renderBadge();
  }
  function touch() {
    if (mode !== 'class') return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function () { clearCode(); openDialog(); }, IDLE_MS);
  }

  // ---------- 画面（ダイアログ・バッジ） ----------
  var CSS =
    '.inalog-ov{position:fixed;inset:0;z-index:2147483000;background:rgba(35,24,21,.55);display:flex;align-items:center;justify-content:center;padding:16px;font-family:"Hiragino Sans","Noto Sans JP",sans-serif}' +
    '.inalog-box{background:#FFF8EC;border:3px solid #FFC773;border-radius:20px;padding:22px 22px 18px;width:100%;max-width:360px;color:#231815;box-shadow:0 10px 30px rgba(0,0,0,.25)}' +
    '.inalog-ttl{font-size:20px;font-weight:700;margin:0 0 4px}' +
    '.inalog-sub{font-size:14px;color:#6B5A4A;margin:0 0 14px;line-height:1.5}' +
    '.inalog-in{width:100%;box-sizing:border-box;font-size:28px;text-align:center;letter-spacing:.3em;padding:10px;border:2px solid #9EC5EC;background:#DCECFA;border-radius:12px;color:#17608A;font-weight:700;outline:none}' +
    '.inalog-in:focus{border-color:#1DAACF;background:#fff}' +
    '.inalog-err{min-height:20px;font-size:14px;color:#B3261E;margin:6px 0 4px}' +
    '.inalog-btn{width:100%;font-size:18px;font-weight:700;padding:12px;border:0;border-radius:12px;background:#F9A63A;color:#231815;cursor:pointer}' +
    '.inalog-btn:disabled{background:#DCECFA;color:#6B8CAE;cursor:default}' +
    '.inalog-lnk{display:block;margin:12px auto 0;background:none;border:0;font-size:13px;color:#17608A;text-decoration:underline;cursor:pointer}' +
    '.inalog-bd{position:fixed;right:8px;bottom:8px;z-index:2147482000;display:flex;align-items:center;gap:6px;background:#FFF1DC;border:2px solid #FFC773;border-radius:999px;padding:3px 6px 3px 12px;font:600 12px/1.4 "Hiragino Sans","Noto Sans JP",sans-serif;color:#231815;opacity:.92}' +
    '.inalog-bd b{color:#17608A;letter-spacing:.06em}' +
    '.inalog-bd i{font-style:normal;color:#B8590C}' +
    '.inalog-bd button{font:700 12px "Hiragino Sans","Noto Sans JP",sans-serif;border:1.5px solid #9EC5EC;background:#DCECFA;color:#17608A;border-radius:999px;padding:3px 10px;cursor:pointer}';

  function injectCss() {
    if (els.css) return;
    var s = document.createElement('style');
    s.textContent = CSS;
    document.head.appendChild(s);
    els.css = s;
  }

  function openDialog() {
    injectCss();
    if (els.ov) return;
    var ov = document.createElement('div');
    ov.className = 'inalog-ov';
    var isClass = mode === 'class';
    ov.innerHTML =
      '<div class="inalog-box" role="dialog" aria-modal="true" aria-labelledby="inalog-t">' +
      '<p class="inalog-ttl" id="inalog-t">' + (isClass ? 'コード（3けた）を入れてください' : '生徒コード（3けた）を入れてください') + '</p>' +
      '<p class="inalog-sub">' + (isClass
        ? '教室のタブレットです。使うたびに入れます。'
        : 'はじめの1回だけ。次からは入れなくて大丈夫です。') + '</p>' +
      '<input class="inalog-in" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" spellcheck="false" maxlength="6" placeholder="000" aria-label="生徒コード">' +
      '<p class="inalog-err" aria-live="polite"></p>' +
      '<button class="inalog-btn" type="button" disabled>はじめる</button>' +
      '<button class="inalog-lnk" type="button">' + (isClass ? 'これは自分の端末です' : 'これは教室のタブレットです') + '</button>' +
      '</div>';
    document.body.appendChild(ov);
    els.ov = ov;
    var inp = ov.querySelector('.inalog-in');
    var btn = ov.querySelector('.inalog-btn');
    var err = ov.querySelector('.inalog-err');
    function check() {
      var v = normalize(inp.value);
      btn.disabled = !valid(v);
      err.textContent = '';
    }
    function go() {
      var v = normalize(inp.value);
      if (!valid(v)) { err.textContent = '数字3けたで入れてください'; return; }
      closeDialog();
      setCode(v);
    }
    inp.addEventListener('input', check);
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
    btn.addEventListener('click', go);
    ov.querySelector('.inalog-lnk').addEventListener('click', function () {
      lsSet(K.mode, isClass ? 'personal' : 'class');
      mode = isClass ? 'personal' : 'class';
      closeDialog();
      openDialog();
    });
    setTimeout(function () { try { inp.focus(); } catch (e) {} }, 50);
  }
  function closeDialog() {
    if (els.ov) { els.ov.remove(); els.ov = null; }
  }

  function renderBadge() {
    if (!cfg.badge || !document.body) return;
    injectCss();
    if (!els.bd) {
      els.bd = document.createElement('div');
      els.bd.className = 'inalog-bd';
      document.body.appendChild(els.bd);
    }
    if (!code) { els.bd.style.display = 'none'; return; }
    var n = readQueue().length;
    els.bd.style.display = 'flex';
    els.bd.innerHTML =
      '<span>稲里ログ <b></b>' + (n ? ' <i>未送信' + n + '</i>' : '') + '</span>' +
      '<button type="button">' + (mode === 'class' ? 'つぎの人' : '変更') + '</button>';
    els.bd.querySelector('b').textContent = code;
    els.bd.querySelector('button').onclick = function () {
      if (mode === 'class') { clearCode(); openDialog(); return; }
      if (confirm('生徒コードを入れなおしますか？')) { clearCode(); openDialog(); }
    };
  }

  // ---------- 送信 ----------
  function enqueue(r) {
    var q = readQueue();
    q.push(r);
    writeQueue(q);
    renderBadge();
  }

  function flush() {
    if (sending || !ENDPOINT) return;
    var q = readQueue();
    if (!q.length) return;
    sending = true;
    (function next() {
      var q2 = readQueue();
      if (!q2.length) { sending = false; renderBadge(); return; }
      var r = q2[0];
      var body = JSON.stringify({ token: TOKEN, rec: r });
      fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: body })
        .then(function (res) { return res.json(); })
        .then(function (j) {
          if (j && j.ok) {
            var cur = readQueue().filter(function (x) { return x.id !== r.id; });
            writeQueue(cur);
            renderBadge();
            next();
          } else { sending = false; }
        })
        .catch(function () { sending = false; });
    })();
  }

  // ---------- 公開API ----------
  var API = {
    version: '1.0',

    init: function (opts) {
      opts = opts || {};
      cfg.app = opts.app || document.title || '';
      if (opts.badge === false) cfg.badge = false;

      var qs = '';
      try { qs = new URLSearchParams(location.search).get('device'); } catch (e) {}
      if (qs === 'class' || qs === 'personal') lsSet(K.mode, qs);
      mode = lsGet(K.mode) === 'class' ? 'class' : 'personal';

      code = mode === 'personal' ? lsGet(K.code) : ssGet(K.code);
      var start = function () {
        if (code) { renderBadge(); touch(); flush(); }
        else if (opts.askNow !== false) { openDialog(); }
      };
      if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);

      ['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) {
        document.addEventListener(ev, touch, { passive: true });
      });
      window.addEventListener('online', flush);
      document.addEventListener('visibilitychange', function () { if (!document.hidden) flush(); });
      setInterval(flush, 60000);
      return API;
    },

    /** コードが入るまで待つ。入っていればすぐ解決する */
    ready: function () {
      if (code) return Promise.resolve(code);
      return new Promise(function (res) { waiters.push(res); });
    },

    getCode: function () { return code; },
    getMode: function () { return mode; },

    /** 記録する。r = { unit, score, total, seconds, detail } */
    record: function (r) {
      r = r || {};
      var rec = {
        id: uid(),
        t: new Date().toISOString(),
        code: code,
        app: r.app || cfg.app,
        unit: r.unit != null ? String(r.unit) : '',
        score: r.score != null ? Number(r.score) : '',
        total: r.total != null ? Number(r.total) : '',
        seconds: r.seconds != null ? Math.round(Number(r.seconds)) : '',
        dev: mode === 'class' ? 'class' : 'own',
        did: deviceId(),
        detail: r.detail != null ? (typeof r.detail === 'string' ? r.detail : JSON.stringify(r.detail)) : ''
      };
      if (!code) { held.push(rec); openDialog(); return rec.id; }
      enqueue(rec);
      flush();
      return rec.id;
    },

    pending: function () { return readQueue(); },
    flush: flush,
    clearCode: function () { clearCode(); },
    _normalize: normalize
  };

  window.InasatoLog = API;
})();
