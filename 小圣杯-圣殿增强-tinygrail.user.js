// ==UserScript==
// @name         小圣杯 · 圣殿增强（TinyGrail 站内版）
// @namespace    tgs.temple.tinygrail
// @version      1.0.1
// @description  在 tinygrail.com「我的资产 → 圣殿」页签上加上：折叠工具条 / 等级筛选（Lv + ST1/ST2/ST3）/ 受损排序 / 显示贡献 / 贡献排序 / 精炼排序 / 等级信息面板 / 一键补塔 / 一键献祭 / 显示幻想乡 / 幻想乡排序 / 详情展开（打开单座圣殿自动展开更多操作并隐藏拆除）/ 刷新 / 圣殿搜索；「星光碎片」选目标弹窗加多选批量充能（预览可补点数与目标塔缺口）/ 角色等级（Lv + ST1/ST2/ST3）/ 现价（Current）与价格排序 / 点击角色名看角色详情
// @author       wuych
// @match        https://tinygrail.com/*
// @match        https://www.tinygrail.com/*
// @grant        none
// @run-at       document-start
// @noframes
// ==/UserScript==

/* ============================================================================
   这个脚本和「小圣杯增强组件」是两回事：
   · 组件是挂到 bgm.tv 上的；本脚本挂在 tinygrail.com 自己的页面上；
   · 本脚本处理两块：①「我的资产 → 圣殿」页签（#tg-temple 卡片列表）
     ②「选择「星光碎片」消耗的目标」弹窗（#tg-character-search）；
   · 数据来源仍是 tinygrail 自己的接口，只是把「服务端分页」换成
     「先分页拉全量 → 本地排序 / 筛选 → 再按当前页切片返回」，
     页面照旧用站点自己的卡片 / 列表渲染，所以点卡片弹详情、翻页、充能全都不变；
   · 圣殿搜索：搜不到时保持上一次的列表，不会把页面清成「0 座 / 暂无圣殿」。
   ============================================================================ */

(function () {
  'use strict';

  if (window.__tgsxTemple) return;
  window.__tgsxTemple = true;

  /* ================= 0. 常量 ================= */
  var VERSION = '20261215e';
  var API = 'https://tinygrail.com/api/';
  var CHUNK = 500;              /* 一次拉 500 条：稳妥，翻页偏移不会错位 */
  var MAX_PAGES = 60;           /* 安全上限：3 万座 */
  var CACHE_TTL = 10 * 60 * 1000;
  var BL_TTL = 10 * 60 * 1000;  /* 幻想乡持股缓存 10 分钟 */
  var BL_FAIL_TTL = 60 * 1000;
  var POP_TTL = 10 * 60 * 1000; /* 星光碎片弹窗：我的持股缓存最长复用 10 分钟（关弹窗不清，再开直接秒开） */
  var POP_SWR = 2 * 60 * 1000;  /* 超过 2 分钟没刷新：先用缓存显示，后台静默拉新（stale-while-revalidate） */
  var HOLD_TTL = 30 * 1000;     /* 补塔 / 献祭面板的全量持股缓存 30 秒 */
  var ST_TTL = 10 * 60 * 1000;   /* 退市（ST）名单缓存 10 分钟 */
  var ST_FAIL_TTL = 60 * 1000;
  var BAR_ID = 'tgsx-bar';

  var LS = {
    dmg: 'tgsx_dmg_v1',
    sf: 'tgsx_sfsort_v1',
    rf: 'tgsx_rfsort_v1',
    blsort: 'tgsx_blsort_v1',
    blshow: 'tgsx_blshow_v1',
    sfshow: 'tgsx_sfshow_v1',
    lvl: 'tgsx_lvl_v2',     /* 0 不限 / -1~-3 ST1~3 / 1~20 Lv（v2 与旧版 -1=不限 区分开） */
    expand: 'tgsx_detail_expand_v1',  /* 打开单个圣殿详情自动展开「更多操作」并隐藏「拆除」（默认开，'0' 关） */
    fold: 'tgsx_fold_v1'
  };

  function lsGet(k, d) {
    try { var v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; }
  }
  function lsSet(k, v) {
    try { localStorage.setItem(k, v); } catch (e) { }
  }
  function fmt(n) {
    n = Number(n);
    if (!isFinite(n)) n = 0;
    return n.toLocaleString('en-US');
  }
  function clamp(n, lo, hi) { return n < lo ? lo : (n > hi ? hi : n); }
  function on(v) { return v === '1' || v === 1 || v === true; }

  /* ================= 1. 状态 ================= */
  var state = {
    username: '',
    full: null,              /* { key, time, items, sfMap, dmgCount } */
    fetching: false,
    kickWaiters: [],
    landed: false,           /* 是否已经有页面吃到过我们的数据 */

    dmg: on(lsGet(LS.dmg, '0')),
    sfSort: on(lsGet(LS.sf, '0')),
    rf: on(lsGet(LS.rf, '0')),
    blSort: on(lsGet(LS.blsort, '0')),
    blShow: on(lsGet(LS.blshow, '0')),
    sfShow: on(lsGet(LS.sfshow, '0')),
    lvl: parseInt(lsGet(LS.lvl, '0'), 10),
    expand: lsGet(LS.expand, '1') !== '0',   /* 详情展开开关：默认开 */
    fold: on(lsGet(LS.fold, '0')),

    search: '',              /* 输入框里的词（可能是打错的、还没命中的） */
    searchApplied: '',       /* 真正生效的搜索词：只有命中才更新，搜不到时保持上一次的列表 */
    searchFocus: false,
    hint: '',
    hintUntil: 0,
    hintTimer: null,
    lvOpen: false,

    fixOn: false,            /* 一键补塔进行中：列表只显示该等级下受损的塔（按受损度排序） */
    fixPending: false,
    sacPending: false,

    st: { map: null, time: 0, loading: false, q: [], failT: 0 },   /* 退市名单：角色Id → ZeroCount(1/2/3) */
    hold: { key: '', items: null, time: 0, loading: false, q: [], failT: 0 },  /* 面板/批量用的全量持股缓存 */

    bl: { map: null, time: 0, loading: false, q: [], failT: 0 }
  };
  if (isNaN(state.lvl) || state.lvl < -3 || state.lvl > 20) state.lvl = 0;

  /* ================= 2. 工具 ================= */
  function cidOf(it) {
    if (!it) return '';
    return String(it.CharacterId != null ? it.CharacterId : it.Id);
  }
  function damaged(it) {
    var a = Number(it && it.Assets) || 0;
    var s = Number(it && it.Sacrifices) || 0;
    return s > 0 && a < s;
  }
  function sevOf(it) {
    var a = Number(it && it.Assets) || 0;
    var s = Number(it && it.Sacrifices) || 0;
    return s > 0 ? (s - a) / s : 0;
  }

  function jQueryNow() { return window.jQuery || null; }

  function apiGet(path, cb) {
    var $ = jQueryNow();
    if (!$ || !$.ajax) { cb(null); return; }
    var headers = {};
    try {
      var tk = localStorage.getItem('tinygrail:access-token');
      if (tk) headers['x-access-token'] = tk;
    } catch (e) { }
    try {
      $.ajax({
        url: path.indexOf('http') === 0 ? path : (API + path),
        type: 'GET',
        dataType: 'json',
        xhrFields: { withCredentials: true },
        headers: headers,
        __tgsxBypass: true,
        success: function (d) { cb(d || null); },
        error: function () { cb(null); }
      });
    } catch (e) { cb(null); }
  }

  function apiPost(path, data, cb) {
    var $ = jQueryNow();
    if (!$ || !$.ajax) { cb(null); return; }
    var headers = { 'Content-Type': 'application/json' };
    try {
      var tk = localStorage.getItem('tinygrail:access-token');
      if (tk) headers['x-access-token'] = tk;
    } catch (e) { }
    try {
      $.ajax({
        url: path.indexOf('http') === 0 ? path : (API + path),
        type: 'POST',
        dataType: 'json',
        contentType: 'application/json',
        data: JSON.stringify(data || {}),
        xhrFields: { withCredentials: true },
        headers: headers,
        __tgsxBypass: true,
        success: function (d) { cb(d || null); },
        error: function () { cb(null); }
      });
    } catch (e) { cb(null); }
  }

  /* ================= 2.5 退市（ST）名单 =================
     chara/delist/chara/{页}/{每页} 的 ZeroCount = 1/2/3 → ST1/ST2/ST3；
     角色「Level 0」只是没建塔/掉级，不是退市 —— 退市只认这份名单。 */
  function stTierOf(it) {
    var m = state.st && state.st.map;
    if (!m || !it) return 0;
    var v = m[cidOf(it)];
    if (v == null) return 0;
    return Math.max(1, Math.min(3, Number(v) || 1));
  }

  function loadDelist(cb) {
    var s = state.st;
    cb = cb || function () { };
    if (s.map && Date.now() - s.time < ST_TTL) { cb(true); return; }
    if (s.loading) { s.q.push(cb); return; }
    if (Date.now() < s.failT) { cb(false); return; }
    s.loading = true;
    s.q = [cb];
    var map = {}, page = 1, total = 0, fails = 0, finished = false;

    function finish(ok) {
      if (finished) return;
      finished = true;
      s.loading = false;
      if (ok && Object.keys(map).length) { s.map = map; s.time = Date.now(); s.failT = 0; }
      else {
        ok = false;
        s.failT = Date.now() + ST_FAIL_TTL;
      }
      var q = s.q; s.q = [];
      for (var i = 0; i < q.length; i++) { try { q[i](ok); } catch (e) { } }
      refreshBar();
      if (state.lvOpen) renderLvPop();
      if (pop.lvOpen) renderPopLv();
      renderPopBatch();
    }

    function one(p) {
      apiGet('chara/delist/chara/' + p + '/200', function (d) {
        var v = d && d.State === 0 ? d.Value : null;
        if (!v || !v.Items) {
          fails++;
          if (fails >= 3 || p === 1) { finish(false); return; }
          one(p + 1);
          return;
        }
        if (p === 1) total = Number(v.TotalItems) || v.Items.length;
        for (var i = 0; i < v.Items.length; i++) {
          var it = v.Items[i];
          var id = String(it.CharacterId != null ? it.CharacterId : it.Id);
          map[id] = Math.max(1, Math.min(3, Number(it.ZeroCount) || 1));
        }
        if ((total && Object.keys(map).length >= total) || p >= 100 || !v.Items.length) { finish(true); return; }
        one(p + 1);
      });
    }
    one(1);
  }

  /* 全量「我的持股」缓存（补塔 / 献祭面板 / 批量充能共用）；
     keepPop=true 时只清补塔/献祭那份缓存，保留星光碎片弹窗的（批量充能后本地已先扣数） */
  function invalidateHold(keepPop) {
    state.hold.key = '';
    state.hold.items = null;
    state.hold.time = 0;
    state.hold.failT = 0;
    if (keepPop) return;
    pop.key = ''; pop.items = null; pop.map = null; pop.time = 0; pop.failT = 0;
  }

  /* 星光碎片弹窗的持股缓存是否可用（用户名变了就不认） */
  function popCacheOk() {
    if (!pop.items) return false;
    if (pop.key && state.username && pop.key !== state.username) return false;
    return true;
  }

  /* ================= 3. 全量拉取 ================= */
  function fetchFull(username, done) {
    var out = [], seen = {}, total = 0, finished = false;

    function finish(ok) {
      if (finished) return;
      finished = true;
      done(ok, out, total);
    }
    function pushAll(items) {
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var id = cidOf(it);
        if (seen[id]) continue;
        seen[id] = 1;
        out.push(it);
      }
    }
    function urlOf(p) {
      return 'chara/user/temple/' + encodeURIComponent(username) + '/' + p + '/' + CHUNK;
    }

    apiGet(urlOf(1), function (d) {
      var v = d && d.State === 0 ? d.Value : null;
      if (!v || !v.Items || !v.Items.length) { finish(!!v); return; }
      total = Number(v.TotalItems) || v.Items.length;
      pushAll(v.Items);

      var pages = Math.min(MAX_PAGES, Math.max(1, Math.ceil(total / CHUNK)));
      if (pages <= 1 || out.length >= total) { finish(true); return; }

      var next = 2, running = 0, fails = 0;
      function pump() {
        if (finished) return;
        if (fails >= 3) { finish(false); return; }
        if (out.length >= total && running === 0) { finish(true); return; }
        if (next > pages && running === 0) { finish(true); return; }
        while (running < 6 && next <= pages) {
          (function (p) {
            running++;
            apiGet(urlOf(p), function (dd) {
              running--;
              var vv = dd && dd.State === 0 ? dd.Value : null;
              if (!vv || !vv.Items) fails++;
              else {
                pushAll(vv.Items);
                setHint('正在加载全部圣殿… 已取 ' + fmt(out.length) + ' / ' + fmt(total), 0);
              }
              pump();
            });
          })(next);
          next++;
        }
      }
      pump();
    });
  }

  function buildFull(username, items) {
    var sfMap = {}, dmgCount = 0, itemMap = {};
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var id = cidOf(it);
      itemMap[id] = it;
      sfMap[id] = Number(it.StarForces) || 0;
      if (damaged(it)) dmgCount++;
    }
    return {
      key: username,
      time: Date.now(),
      items: items,
      itemMap: itemMap,
      sfMap: sfMap,
      dmgCount: dmgCount
    };
  }

  /* 星光碎片换算：消耗股等级 ≥ 目标角色等级-1 时 1 股 = 1 点；
     每低 1 级减半，最低 1/32（与站点结算口径一致） */
  function stardustGain(amt, srcLv, tgtLv) {
    var k = Math.max(0, (Number(tgtLv) || 0) - (Number(srcLv) || 0) - 1);
    if (k > 5) k = 5;
    return Math.floor((Number(amt) || 0) / Math.pow(2, k));
  }

  function flushKickWaiters(okLoad) {
    var q = state.kickWaiters;
    state.kickWaiters = [];
    for (var i = 0; i < q.length; i++) {
      try { q[i](okLoad !== false); } catch (e) { }
    }
  }

  function needData() {
    return state.dmg || state.sfSort || state.rf || state.blSort ||
      state.sfShow || state.blShow || state.lvl !== 0 || state.fixOn || !!state.search;
  }

  function kickLoad(username, waiter) {
    if (typeof waiter === 'function') state.kickWaiters.push(waiter);
    if (!username) {
      /* 罕见：第一次圣殿请求发生在传输层装好之前 → 用资产接口把用户名补回来 */
      apiGet('chara/user/assets', function (d) {
        var name = d && d.State === 0 && d.Value ? (d.Value.Name || '') : '';
        if (!name) {
          setHint('拿不到用户名，翻一页再点按钮试试');
          flushKickWaiters(false);
          return;
        }
        kickLoad(name);
      });
      return;
    }
    state.username = username;
    if (state.full && state.full.key === username) { flushKickWaiters(); return; }
    if (state.fetching) return;

    state.fetching = true;
    setHint('正在加载全部圣殿…', 0);
    refreshBar();

    var servedBefore = state.served || 0;
    var guard = setTimeout(function () {
      if (!state.fetching) return;
      state.fetching = false;
      setHint('全部圣殿加载超时，点「↻ 刷新」重试');
      refreshBar();
      flushKickWaiters();
    }, 120000);

    fetchFull(username, function (ok, items, total) {
      clearTimeout(guard);
      state.fetching = false;
      if (!ok) {
        setHint('全部圣殿加载失败，点「↻ 刷新」重试');
        refreshBar();
        flushKickWaiters(false);
        return;
      }
      state.full = buildFull(username, items);
      setHint('圣殿已取齐：' + fmt(items.length) + ' 座' + (total && total !== items.length ? '（接口总数 ' + fmt(total) + '）' : ''));
      refreshBar();
      if (state.lvOpen) renderLvPop();
      flushKickWaiters();
      if (state.search) {
        /* 加载期间用户已经在输入框里输过词 → 用新数据重新判定一次 */
        applySearch();
        return;
      }
      /* 刚才那次请求如果已经被我们自己的数据服务过（served 增加），
         就不用再点一次分页器重排 —— 页面已经是排好的了 */
      if (needData() && (state.served || 0) === servedBefore) reloadList();
    });
  }

  /* ================= 4. 排序 / 筛选 → 数据集 ================= */
  function searchHit(it, q) {
    var n = String((it && it.Name) || '');
    return n.toLowerCase().indexOf(q) >= 0;
  }

  function dataset() {
    var f = state.full;
    if (!f) return null;

    var arr = f.items.slice();

    if (state.searchApplied) {
      var q = state.searchApplied.toLowerCase();
      var hit = [];
      for (var i = 0; i < arr.length; i++) if (searchHit(arr[i], q)) hit.push(arr[i]);
      arr = hit;
    }
    if (state.lvl !== 0) {
      var kept = [];
      if (state.lvl < 0) {
        /* 负数 = ST 档位（-1/-2/-3）：退市名单 ZeroCount 命中该档 */
        var wantSt = -state.lvl;
        for (var j0 = 0; j0 < arr.length; j0++) {
          if (stTierOf(arr[j0]) === wantSt) kept.push(arr[j0]);
        }
      } else {
        for (var j = 0; j < arr.length; j++) {
          if ((Number(arr[j].CharacterLevel) || 0) === state.lvl) kept.push(arr[j]);
        }
      }
      arr = kept;
    }

    if (state.fixOn) {
      /* 一键补塔：只留受损的塔，按受损度从高到低（同比例缺口大的在前） */
      var packF = [];
      for (var kf = 0; kf < arr.length; kf++) {
        if (damaged(arr[kf])) packF.push({ it: arr[kf], i: kf });
      }
      packF.sort(function (x, y) {
        var sx = sevOf(x.it), sy = sevOf(y.it);
        if (sy !== sx) return sy - sx;
        var gx = (Number(x.it.Sacrifices) || 0) - (Number(x.it.Assets) || 0);
        var gy = (Number(y.it.Sacrifices) || 0) - (Number(y.it.Assets) || 0);
        if (gy !== gx) return gy - gx;
        return x.i - y.i;
      });
      arr = packF.map(function (o) { return o.it; });
    } else if (state.dmg) {
      var pack = [];
      for (var k = 0; k < arr.length; k++) pack.push({ it: arr[k], i: k });
      pack.sort(function (x, y) {
        var dx = damaged(x.it), dy = damaged(y.it);
        if (dx !== dy) return dx ? -1 : 1;               /* 受损的排前面 */
        if (dx && dy) {
          var sx = sevOf(x.it), sy = sevOf(y.it);
          if (sy !== sx) return sy - sx;                 /* 受损度高的在前 */
          var gx = (Number(x.it.Sacrifices) || 0) - (Number(x.it.Assets) || 0);
          var gy = (Number(y.it.Sacrifices) || 0) - (Number(y.it.Assets) || 0);
          if (gy !== gx) return gy - gx;                 /* 同比例缺口大的在前 */
        }
        return x.i - y.i;
      });
      arr = pack.map(function (o) { return o.it; });
    } else if (state.sfSort) {
      var p2 = [];
      for (var m = 0; m < arr.length; m++) p2.push({ it: arr[m], i: m });
      p2.sort(function (x, y) {
        var a = Number(x.it.StarForces) || 0, b = Number(y.it.StarForces) || 0;
        if (b !== a) return b - a;
        return x.i - y.i;
      });
      arr = p2.map(function (o) { return o.it; });
    } else if (state.rf) {
      arr.sort(function (x, y) {
        var r1 = Number(x.Refine) || 0, r2 = Number(y.Refine) || 0;
        if (r2 !== r1) return r2 - r1;
        var l1 = Number(x.Level) || 0, l2 = Number(y.Level) || 0;
        if (l2 !== l1) return l2 - l1;
        return 0;
      });
    } else if (state.blSort) {
      var p3 = [];
      for (var n2 = 0; n2 < arr.length; n2++) p3.push({ it: arr[n2], i: n2 });
      p3.sort(function (x, y) {
        var a = blOf(x.it), b = blOf(y.it);
        if (b !== a) return b - a;
        return x.i - y.i;                                 /* 0 股沉末尾，不隐藏 */
      });
      arr = p3.map(function (o) { return o.it; });
    } else if (state.lvl > 0) {
      arr.sort(function (x, y) {
        var l1 = Number(x.Level) || 0, l2 = Number(y.Level) || 0;
        if (l2 !== l1) return l2 - l1;
        var a1 = Number(x.Sacrifices) || 0, a2 = Number(y.Sacrifices) || 0;
        return a2 - a1;
      });
    } else if (state.lvl < 0) {
      /* ST 档位默认按圣殿规模（固定献祭值 Sacrifices）从高到低 */
      arr.sort(function (x, y) {
        var a1 = Number(x.Sacrifices) || 0, a2 = Number(y.Sacrifices) || 0;
        return a2 - a1;
      });
    }
    return arr;
  }

  function blOf(it) {
    var m = state.bl && state.bl.map;
    if (!m) return 0;
    var v = m[cidOf(it)];
    return Number(v) || 0;
  }

  function interceptActive() {
    return !!(state.dmg || state.sfSort || state.rf || state.blSort ||
      state.lvl !== 0 || state.fixOn || state.searchApplied);
  }

  function buildPayload(page) {
    var list = dataset();
    if (!list) return null;
    var size = 24;                                  /* 固定站点原版每页 24 座 */
    var total = list.length;
    var pages = Math.max(1, Math.ceil(total / size));
    var p = clamp(parseInt(page, 10) || 1, 1, pages);
    return {
      State: 0,
      Value: {
        CurrentPage: p,
        TotalPages: pages,
        TotalItems: total,
        ItemsPerPage: size,
        Items: list.slice((p - 1) * size, p * size),
        Context: null
      }
    };
  }

  function emptyPayload() {
    return {
      State: 0,
      Value: {
        CurrentPage: 1, TotalPages: 1, TotalItems: 0,
        ItemsPerPage: 24, Items: [], Context: null
      }
    };
  }

  /* ================= 5. 拦截 chara/user/temple（jQuery 传输层） ================= */
  var transportInstalled = false;

  function installTransport($) {
    if (!$ || !$.ajaxTransport) return;
    if (transportInstalled) return;
    transportInstalled = true;

    /* 必须是 '+json'：加到 json 传输链最前面，否则命中 jQuery 自带的 xhr 传输 */
    $.ajaxTransport('+json', function (options) {
      if (options.__tgsxBypass) return;                 /* 我们自己的请求 → 透传 */
      var url = String(options.url || '');

      /* 星光碎片弹窗：chara/user/chara/{我}/{页}/{每页}（站点用 POST）
         —— 只在我自己的持股、且弹窗里开了筛选时接管；blueleaf / tinygrail 一律放行 */
      if (/\/api\/chara\/user\/chara\//.test(url)) {
        var mc = /chara\/user\/chara\/([^\/?#]+)\/(\d+)\/(\d+)/.exec(url);
        if (!mc) return;
        var mu = mc[1];
        try { mu = decodeURIComponent(mu); } catch (e) { }
        if (mu === 'blueleaf' || mu === 'tinygrail' || mu === 'senken') return;
        if (!popActive() || !popFilterOn()) return;

        var mPage = parseInt(mc[2], 10) || 1;
        var mSize = parseInt(mc[3], 10) || 48;
        return {
          send: function (headers, complete) {
            var done = false;
            function finishPop(json) {
              if (done) return;
              done = true;
              complete(200, 'OK', { json: json || popPayload(mPage, mSize) });
            }
            if (popCacheOk()) { finishPop(popPayload(mPage, mSize)); return; }
            loadMine(function (ok) {
              if (!ok) { apiPost(url, {}, finishPop); return; }
              finishPop(popPayload(mPage, mSize));
            });
          },
          abort: function () { }
        };
      }

      if (!/\/api\/chara\/user\/temple\//.test(url)) return;
      /* 站内「圣殿搜索」弹窗用的是 ?keyword=xxx，不能动它的结果 */
      if (/[?&](keyword|characterIds)=[^&]/.test(url)) return;
      var m = /chara\/user\/temple\/([^\/?#]+)\/(\d+)\/(\d+)/.exec(url);
      if (!m) return;

      var username = m[1];
      try { username = decodeURIComponent(username); } catch (e) { }
      var page = parseInt(m[2], 10) || 1;
      state.username = username;

      if (!interceptActive()) return;                   /* 全关 → 用真实接口 */

      return {
        send: function (headers, complete) {
          var done = false, timer = null;

          function finish(json) {
            if (done) return;
            done = true;
            if (timer) { clearTimeout(timer); timer = null; }
            complete(200, 'OK', { json: json || emptyPayload() });
          }

          /* 数据已经在手上 → 立刻切片返回，页面零等待 */
          if (state.full && state.full.key === username) {
            state.landed = true;
            finish(buildPayload(page));
            return;
          }

          /* 还没拉齐 → 先把这次请求「按住」，拉齐后直接返回这一页 */
          kickLoad(username, function (okLoad) {
            if (done) { reloadList(); return; }
            if (!okLoad) {
              /* 全量没拉下来 → 退回真实接口，别让页面变成「暂无圣殿」 */
              apiGet(url, function (json) { finish(json); });
              return;
            }
            state.served = (state.served || 0) + 1;
            state.landed = true;
            finish(buildPayload(page));
          });

          /* 兜底：8 秒还没拉齐就别让页面一直转圈，先用真实数据顶上 */
          timer = setTimeout(function () {
            if (done) return;
            apiGet(url, function (json) {
              if (done) return;
              finish(json);
              state.landed = true;
              reloadList();
            });
          }, 8000);
        },
        abort: function () { }
      };
    });
  }

  /* jQuery 是页面里后加载的 → 用属性拦截在它赋值那一刻就把传输层装上，
     这样第一次圣殿请求就已经走我们这条路（不会先闪一下原始顺序） */
  function hookJQ($) {
    if (!$) return;
    installTransport($);
  }

  (function installJQHook() {
    if (window.jQuery) { hookJQ(window.jQuery); return; }
    var cur = null;
    try {
      Object.defineProperty(window, 'jQuery', {
        configurable: true,
        get: function () { return cur; },
        set: function (v) { cur = v; hookJQ(v); }
      });
    } catch (e) { }
    var tries = 0;
    var iv = setInterval(function () {
      tries++;
      if (transportInstalled || tries > 200) { clearInterval(iv); return; }
      if (window.jQuery) { hookJQ(window.jQuery); clearInterval(iv); }
    }, 50);
  })();

  /* ================= 6. 让原页面重新请求一次（翻页器的「下一页 → 上一页」） ================= */
  function templeCards() {
    var all = document.querySelectorAll('#tg-temple');
    var out = [];
    for (var i = 0; i < all.length; i++) {
      var t = all[i];
      var wrap = t.parentElement;
      if (!wrap) continue;
      var grid = wrap.parentElement;
      if (!grid || !grid.classList || !grid.classList.contains('grid')) continue;
      /* 「我的资产 → 圣殿」的卡片包装里只有一处 .tg-link（角色名）。
         热门排行 / 英灵殿 / 全部圣殿 那几张网格会多一行「@持有人」，
         于是有两处 .tg-link → 用数量区分，避免在别的网格上也挂工具条 */
      if (wrap.querySelectorAll('.tg-link').length !== 1) continue;
      out.push({ t: t, wrap: wrap, grid: grid });
    }
    return out;
  }

  function activeGrid() {
    var cards = templeCards();
    for (var i = 0; i < cards.length; i++) {
      try { if (cards[i].grid.getClientRects().length) return cards[i].grid; } catch (e) { }
    }
    return cards.length ? cards[0].grid : null;
  }

  function paginationOf(grid) {
    if (!grid || !grid.parentElement) return null;
    var pag = grid.parentElement.querySelector('#tg-pagination');
    return pag || null;
  }

  function modalReload() {
    /* 只剩一页时分页器点不动 —— 打开第一张卡的详情再点背景关掉，
       站点关闭详情时会整页重新取数（loadCharaData），于是我们的数据重新上屏。
       一定要从「当前圣殿网格」里取卡，别拿 document 里第一张（别的网格也有 #tg-temple） */
    var grid0 = activeGrid();
    var first = grid0 ? grid0.querySelector('#tg-temple') : document.querySelector('#tg-temple');
    var img = first && first.querySelector('#tg-temple-image');
    if (!img) return false;
    try { img.click(); } catch (e) { return false; }
    /* 打开是同步的 → 同一帧里先藏起来，用户看不到闪烁 */
    var dlg = document.getElementById('tg-modal');
    if (dlg) {
      dlg.style.visibility = 'hidden';
      dlg.style.pointerEvents = 'none';
      dlg.style.opacity = '0';
    }
    setTimeout(function () {
      var back = (dlg || document).querySelector('.modal-backdrop button');
      if (back) { try { back.click(); } catch (e) { } }
      if (dlg && dlg.parentNode) { try { dlg.parentNode.removeChild(dlg); } catch (e2) { } }
    }, 160);
    return true;
  }

  function reloadList() {
    var grid = activeGrid();
    if (!grid) return false;
    var pag = paginationOf(grid);
    if (pag) {
      var btns = pag.querySelectorAll('button');
      if (btns.length >= 2) {
        var next = btns[btns.length - 1];
        var prev0 = btns[0];
        var goNext = next && !next.disabled;
        var goBack = prev0 && !prev0.disabled;
        if (goNext || goBack) {
          /* 走一个来回：请求两次都由我们拦截返回，没有真实网络开销 */
          try { (goNext ? next : prev0).click(); } catch (e) { }
          setTimeout(function () {
            var g2 = activeGrid();
            var p2 = g2 && paginationOf(g2);
            if (!p2) return;
            var b2 = p2.querySelectorAll('button');
            var back = goNext ? b2[0] : b2[b2.length - 1];
            if (back && !back.disabled) { try { back.click(); } catch (e) { } }
          }, 80);
          return true;
        }
      }
    }
    return modalReload();
  }

  /* ================= 7. 幻想乡（blueleaf）持股 ================= */
  function loadBlueleaf(cb) {
    var bl = state.bl;
    cb = cb || function () { };
    if (bl.map && Date.now() - bl.time < BL_TTL) { cb(true); return; }
    if (bl.loading) { bl.q.push(cb); return; }
    if (Date.now() < bl.failT) { setHint('幻想乡持股上次没拉到，' + Math.ceil((bl.failT - Date.now()) / 1000) + ' 秒内不重试'); cb(false); return; }

    bl.loading = true;
    bl.q = [cb];

    var map = {};
    var pages = 1, donePages = 0, fails = 0, finished = false;

    function finish(ok) {
      if (finished) return;
      finished = true;
      bl.loading = false;
      if (ok) {
        bl.map = map;
        bl.time = Date.now();
        bl.failT = 0;
        var n = 0; for (var k in map) n++;
        setHint('幻想乡持股已载入：' + fmt(n) + ' 只角色 · 共 ' + pages + ' 页');
      } else {
        bl.failT = Date.now() + BL_FAIL_TTL;
        setHint('幻想乡持股拉取失败，点「↻ 刷新」重试');
      }
      var q = bl.q; bl.q = [];
      for (var i = 0; i < q.length; i++) { try { q[i](ok); } catch (e) { } }
      refreshBar();
      decorate();
    }

    function one(p) {
      apiGet('chara/user/chara/blueleaf/' + p + '/2000', function (d) {
        var v = d && d.State === 0 ? d.Value : null;
        if (!v || !v.Items || !v.Items.length) {
          fails++;
          if (fails >= 2 || p === 1) { finish(false); return; }
        } else {
          if (p === 1) {
            pages = Math.max(1, Math.ceil((Number(v.TotalItems) || v.Items.length) / 2000));
            setHint('正在拉取幻想乡持股… 1 / ' + pages, 0);
          }
          for (var i = 0; i < v.Items.length; i++) {
            var it = v.Items[i];
            var cid = String(it.CharacterId != null ? it.CharacterId : it.Id);
            var tot = Number(it.UserTotal) || 0;
            if (tot > 0) map[cid] = tot;
          }
          donePages++;
        }
        if (fails >= 2) { finish(false); return; }
        if (donePages >= pages) { finish(true); return; }
        one(Math.min(p + 1, pages));
      });
    }
    one(1);
  }

  /* ================= 8. 卡片角标（受损 / 贡献 / 幻想乡） ================= */
  function tagHtml(cls, txt, title) {
    return '<span class="tgsx-tag ' + cls + '"' + (title ? ' title="' + escapeAttr(title) + '"' : '') + '>' + txt + '</span>';
  }
  function escapeAttr(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  }

  function decorate() {
    var cards = templeCards();
    for (var i = 0; i < cards.length; i++) {
      var t = cards[i].t;
      var img = t.querySelector('#tg-temple-image');
      if (!img) continue;

      var cid = t.getAttribute('data-character-id');
      var a = Number(t.getAttribute('data-assets')) || 0;
      var s = Number(t.getAttribute('data-sacrifices')) || 0;
      var html = '';

      if (state.dmg && s > 0 && a < s) {
        var pct = (s - a) / s * 100;
        html += tagHtml('dmg', '损 ' + pct.toFixed(1) + '% · 缺 ' + fmt(s - a),
          '固定资产 ' + fmt(a) + ' / ' + fmt(s) + ' · 缺口 ' + fmt(s - a));
      }
      if (state.sfShow) {
        var sf = (state.full && state.full.sfMap && cid != null) ? state.full.sfMap[cid] : null;
        if (sf != null) html += tagHtml('sf', '✦ ' + fmt(sf), '你为这座圣殿贡献的星之力');
      }
      if (state.blShow) {
        var v = (state.bl && state.bl.map && cid != null) ? state.bl.map[cid] : null;
        if (v != null && (v > 0 || state.blSort)) {
          html += tagHtml('bl', '幻 ' + fmt(v), '幻想乡（blueleaf）持有该角色的股数（含挂单）');
        }
      }

      var box = img.querySelector('.tgsx-tags');
      if (!html) {
        if (box && box.parentNode) box.parentNode.removeChild(box);
        continue;
      }
      if (!box) {
        box = document.createElement('div');
        box.className = 'tgsx-tags';
        img.appendChild(box);
      }
      if (box.__tgsxHtml !== html) {
        box.innerHTML = html;
        box.__tgsxHtml = html;
      }
    }
  }

  /* ================= 8.5 星光碎片弹窗（#tg-character-search）：等级 / 价格筛选 =================
     弹窗是站点自己渲染的（标题「选择「星光碎片」消耗的目标」），列表数据来自
     chara/user/chara/{我}/{页}/{每页}。这里不重写列表，只把这条请求拦下来，
     换成「先分页拉全量我的持股 → 本地按角色等级筛 / 按现价排 → 再按页切片返回」。
     所以点某一行之后的充能流程仍然是站点自己的代码，完全不受影响。
     注意：蓝色幻想乡（blueleaf）与英灵殿（tinygrail）也走同一个接口，必须放行。 */

  var pop = {
    level: 0,           /* 0 不限 / -1~-3 ST1~3 / 1..20 Lv */
    priceSort: 0,       /* 0 原状 / 1 低→高 / -1 高→低 */
    key: '',            /* 缓存属于哪个用户名（与 state.username 对不上就不认） */
    items: null,
    map: null,
    time: 0,
    loading: false,
    q: [],
    failT: 0,
    forceQueued: false, /* 正在拉取时又来了强制刷新（批量充能后校准）→ 本轮结束再补拉一次 */
    lvOpen: false,
    seen: false,

    /* 批量选择：勾选多只持股 → 预览合计能补多少点 → 一键依次充能 */
    sel: {},            /* cid → item */
    order: [],          /* 勾选顺序 */
    temple: null,       /* 目标塔 { cid, userId, name, assets, sacrifices, charLv, time, ask, q } */
    detailEl: null,     /* 点「星光碎片」时所在的那个 #tg-temple-detail（DOM 节点，认准自己那座塔） */
    running: false,
    confirming: false
  };

  function resetPopBatch(keepTemple) {
    pop.sel = {};
    pop.order = [];
    pop.running = false;
    pop.confirming = false;
    if (!keepTemple) { pop.temple = null; pop.detailEl = null; }
  }

  function popEl() {
    var cs = document.getElementById('tg-character-search');
    if (!cs || !document.body.contains(cs)) return null;
    return cs;
  }

  /* 只在「选择「星光碎片」消耗的目标」这个弹窗里生效；
     同一个容器还被「虚空道标 / 鲤鱼之眼 / 闪光结晶 / 搜索角色」复用，别去动它们 */
  function popIsStardust() {
    var cs = popEl();
    if (!cs) return false;
    var dlg = null;
    try { dlg = cs.closest('dialog') || cs.closest('#tg-modal'); } catch (e) { }
    var h = dlg && dlg.querySelector('h3');
    return !!h && String(h.textContent || '').indexOf('星光碎片') >= 0;
  }

  function popActive() { return !!popEl() && popIsStardust(); }

  function popFilterOn() { return pop.level !== 0 || pop.priceSort !== 0; }

  function fmtPrice(n) {
    n = Number(n) || 0;
    if (n >= 100) return fmt(Math.round(n));
    return n.toFixed(2);
  }

  /* 现价取持股条目的 Current（站点「角色详细信息 / 卡片」里的现价也是它）。
     不能取 Price：那是底价/竞拍参考 —— 实测我 8930 条持股里 94 条 Price 压根是 0
     （维夏 / 猪猪侠 / 帝晃…），8031 条与 Current 不一致；拿它当现价既把 0 排到最前，
     显示的也不是现价。缺失就返回 null（未知价，不冒充 0 元）。 */
  function popPriceOf(it) {
    if (!it) return null;
    var c = Number(it.Current);
    return isFinite(c) && c > 0 ? c : null;
  }

  /* 点星光碎片弹窗里的角色名 → 打开站点自己的角色详情（角色交易盒）：
     站点在 RakuenHome 里监听 window message「openCharacterModal」，这是外部唯一能调起它的口子。 */
  function openCharDetail(cid) {
    cid = Number(cid);
    if (!cid || !isFinite(cid)) return false;
    try { window.postMessage({ type: 'openCharacterModal', characterId: cid }, '*'); return true; }
    catch (e) { return false; }
  }

  /* 我的持股全量（chara/user/chara/{我}/{页}/2000）：
     先取第 1 页拿到 TotalItems，其余页 4 路并发拉（原来是一页等一页），
     最后按页号顺序拼好去重；单页偶发失败重试一次，失败两次就整体失败。 */
  function fetchHoldPages(name, cb) {
    var PER = 2000, PARALLEL = 4;
    var slots = [], pages = 1, finished = false, donePages = 0, fails = 0, nextP = 2, running = 0;

    function finish(ok) {
      if (finished) return;
      finished = true;
      if (!ok) { cb(false, []); return; }
      var items = [], seen = {};
      for (var p = 1; p <= pages; p++) {
        var arr = slots[p] || [];
        for (var i = 0; i < arr.length; i++) {
          var it = arr[i];
          var cid = String(it.CharacterId != null ? it.CharacterId : it.Id);
          if (seen[cid]) continue;
          seen[cid] = 1; items.push(it);
        }
      }
      cb(true, items);
    }

    function getPage(p, tries) {
      running++;
      apiGet('chara/user/chara/' + encodeURIComponent(name) + '/' + p + '/' + PER, function (d) {
        running--;
        if (finished) return;
        var v = d && d.State === 0 ? d.Value : null;
        if (!v || !v.Items) {
          fails++;
          if (p === 1 || fails >= 2 || tries >= 2) { finish(false); return; }
          getPage(p, tries + 1);   /* 单页失败重试一次，不影响其它页 */
          return;
        }
        slots[p] = v.Items;
        donePages++;
        if (p === 1) pages = Math.max(1, Math.ceil((Number(v.TotalItems) || v.Items.length) / PER));
        pump();
      });
    }

    function pump() {
      if (finished) return;
      if (donePages >= pages && running === 0) { finish(true); return; }
      while (running < PARALLEL && nextP <= pages) {
        getPage(nextP, 1);
        nextP++;
      }
    }

    getPage(1, 1);
  }

  /* 全量「我的持股」：characterId → 接口原始对象（含 Level / Price / UserAmount / UserTotal / Sacrifices）
     · 关掉弹窗不再清缓存：10 分钟内再次打开直接秒开、零请求；
     · 超过 POP_SWR（2 分钟）先用旧数据显示，后台静默拉新替换；
     · force=true 强制重拉（批量充能后校准），旧数据在拉新期间保持显示不闪空。 */
  function loadMine(cb, force) {
    cb = cb || function () { };
    if (!force && popCacheOk() && Date.now() - pop.time < POP_TTL) { cb(true); return; }
    if (pop.loading) {
      pop.q.push(cb);
      /* 静默刷新还在路上时批量充能结束了 → 这一轮可能拿到的是充能前的旧数，结束后再强制拉一轮校准 */
      if (force) pop.forceQueued = true;
      return;
    }
    if (!force && Date.now() < pop.failT) { cb(false); return; }

    pop.loading = true;
    pop.q = [cb];

    function finish(ok) {
      pop.loading = false;
      if (ok) { pop.time = Date.now(); pop.failT = 0; }
      else { pop.failT = Date.now() + BL_FAIL_TTL; }
      var q = pop.q; pop.q = [];
      for (var i = 0; i < q.length; i++) { try { q[i](ok); } catch (e) { } }
      renderPopBar();
      if (pop.lvOpen) renderPopLv();
      renderPopBatch();
      decoratePopRows();
      if (pop.forceQueued) { pop.forceQueued = false; loadMine(null, true); }
    }

    function start(name) {
      fetchHoldPages(name, function (ok, items) {
        if (ok) {
          var map = {};
          for (var i = 0; i < items.length; i++) map[cidOf(items[i])] = items[i];
          pop.key = name; pop.items = items; pop.map = map;
        }
        finish(ok);
      });
    }

    if (state.username) { start(state.username); return; }
    apiGet('chara/user/assets', function (d) {
      var name = d && d.State === 0 && d.Value ? (d.Value.Name || '') : '';
      if (!name) { finish(false); return; }
      state.username = name;
      start(name);
    });
  }

  function mineFiltered() {
    var arr = (pop.items || []).slice();
    if (pop.level !== 0) {
      var kept = [];
      if (pop.level < 0) {
        var wantSt = -pop.level;
        for (var i0 = 0; i0 < arr.length; i0++) {
          if (stTierOf(arr[i0]) === wantSt) kept.push(arr[i0]);
        }
      } else {
        for (var i = 0; i < arr.length; i++) {
          if ((Number(arr[i].Level) || 0) === pop.level) kept.push(arr[i]);
        }
      }
      arr = kept;
    }
    if (pop.priceSort) {
      var pack = [];
      for (var j = 0; j < arr.length; j++) pack.push({ it: arr[j], i: j, p: popPriceOf(arr[j]) });
      pack.sort(function (x, y) {
        /* 没价（null）的一律沉到末尾，别混在低价里冒充 0 元 */
        if (x.p === null || y.p === null) {
          if (x.p === null && y.p === null) return x.i - y.i;
          return x.p === null ? 1 : -1;
        }
        if (x.p !== y.p) return pop.priceSort > 0 ? x.p - y.p : y.p - x.p;
        return x.i - y.i;
      });
      arr = pack.map(function (o) { return o.it; });
    }
    return arr;
  }

  function popPayload(page, size) {
    var list = mineFiltered();
    var total = list.length;
    var sz = size > 0 ? size : 48;
    var pages = Math.max(1, Math.ceil(total / sz));
    var p = clamp(parseInt(page, 10) || 1, 1, pages);
    return {
      State: 0,
      Value: {
        CurrentPage: p,
        TotalPages: pages,
        TotalItems: total,
        ItemsPerPage: sz,
        Items: list.slice((p - 1) * sz, p * sz),
        Context: null
      }
    };
  }

  function buildPopBar() {
    var bar = document.createElement('div');
    bar.id = 'tgsx-sfbar';
    bar.className = 'tgsx-sfbar';
    bar.innerHTML =
      '<span class="tgsx-sfb-btn" data-sfb="lv" title="按角色等级筛选：只显示该等级的持股">等级：不限 ▾</span>' +
      '<span class="tgsx-sfb-btn" data-sfb="price" title="按现价排序：点一下 低→高，再点 高→低，再点 恢复原状">价格 ⇅</span>' +
      '<span class="tgsx-sfb-stat"></span>' +
      '<div class="tgsx-sfb-pop" style="display:none"></div>';

    bar.addEventListener('click', function (e) {
      var el = e.target;
      while (el && el !== bar && !(el.getAttribute && el.getAttribute('data-sfb'))) el = el.parentNode;
      if (!el || el === bar) return;
      var act = el.getAttribute('data-sfb');
      if (!act) return;
      e.preventDefault();
      e.stopPropagation();
      if (act === 'lv') { togglePopLv(); return; }
      if (act === 'price') { cyclePopPrice(); return; }
    });
    return bar;
  }

  function closePopLv() {
    pop.lvOpen = false;
    var bar = document.getElementById('tgsx-sfbar');
    if (!bar) return;
    var box = bar.querySelector('.tgsx-sfb-pop');
    if (box) box.style.display = 'none';
  }

  function togglePopLv() {
    var bar = document.getElementById('tgsx-sfbar');
    if (!bar) return;
    var box = bar.querySelector('.tgsx-sfb-pop');
    if (!box) return;
    if (pop.lvOpen) { closePopLv(); return; }
    pop.lvOpen = true;
    box.style.display = '';
    renderPopLv();
    if (!popCacheOk()) loadMine(function () { if (pop.lvOpen) renderPopLv(); });
  }

  function lvRow(lv, label, n) {
    return '<div class="tgsx-sfb-lv' + (lv < 0 ? ' tgsx-sfb-st' : '') + (pop.level === lv ? ' on' : '') + (n ? '' : ' off') +
      '" data-lv="' + lv + '">' + label + ' <i>' + fmt(n) + '</i></div>';
  }

  function renderPopLv() {
    var bar = document.getElementById('tgsx-sfbar');
    if (!bar) return;
    var box = bar.querySelector('.tgsx-sfb-pop');
    if (!box) return;

    var items = pop.items || [];
    var counts = {}, stCounts = { 1: 0, 2: 0, 3: 0 };
    for (var i = 0; i < items.length; i++) {
      var lv = Number(items[i].Level) || 0;
      if (lv > 0) counts[lv] = (counts[lv] || 0) + 1;
      var st = stTierOf(items[i]);
      if (st) stCounts[st]++;
    }
    var html = '<div class="tgsx-sfb-title">只显示该角色等级的持股（ST 按乐园退市名单分档）</div>';
    html += lvRow(0, '不限', items.length);
    if (items.length) {
      for (var lv2 = 1; lv2 <= 20; lv2++) html += lvRow(lv2, 'Lv' + lv2, counts[lv2] || 0);
      if (state.st.map) {
        html += '<div class="tgsx-sfb-title">退市（ST）档位</div>';
        for (var s = 1; s <= 3; s++) html += lvRow(-s, 'ST' + s, stCounts[s] || 0);
      } else {
        html += '<div class="tgsx-sfb-note">正在读取退市（ST）名单…</div>';
        if (!state.st.loading) loadDelist();
      }
    } else {
      html += '<div class="tgsx-sfb-note">正在加载我的持股…</div>';
    }
    box.innerHTML = html;

    var opts = box.querySelectorAll('[data-lv]');
    for (var k = 0; k < opts.length; k++) {
      opts[k].addEventListener('click', function (e) {
        e.stopPropagation();
        var v = parseInt(this.getAttribute('data-lv'), 10);
        pop.level = isNaN(v) ? 0 : v;
        closePopLv();
        renderPopBar();
        kickPopReload();
      });
    }
  }

  function cyclePopPrice() {
    pop.priceSort = pop.priceSort === 0 ? 1 : (pop.priceSort === 1 ? -1 : 0);
    renderPopBar();
    kickPopReload();
  }

  /* 让站点用自己的代码重新请求第 1 页（我们拦下来给筛选后的数据）。
     弹窗里没有「跳到第几页」，只能借搜索按钮的空查询分支：
     先把输入框清空（闭包里的 currentInputValue 跟着变空）再点「搜索」。 */
  function kickPopReload() {
    var cs = popEl();
    if (!cs) return;
    var wrap = cs.querySelector('#tg-character-search-input');
    if (!wrap) return;
    var input = wrap.querySelector('input');
    var btn = wrap.querySelector('button');
    if (!input || !btn) return;
    if (input.value) {
      input.value = '';
      try { input.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) { }
    }
    try { btn.click(); } catch (e2) { }
  }

  function popLevelText() {
    return pop.level === 0 ? '不限' : (pop.level < 0 ? 'ST' + (-pop.level) : 'Lv' + pop.level);
  }

  function renderPopBar() {
    var bar = document.getElementById('tgsx-sfbar');
    if (!bar) return;

    var lv = bar.querySelector('[data-sfb="lv"]');
    setText(lv, '等级：' + popLevelText() + ' ▾');
    if (lv) { if (pop.level !== 0) lv.classList.add('on'); else lv.classList.remove('on'); }

    var pr = bar.querySelector('[data-sfb="price"]');
    setText(pr, pop.priceSort > 0 ? '价格 ↑' : (pop.priceSort < 0 ? '价格 ↓' : '价格 ⇅'));
    if (pr) { if (pop.priceSort) pr.classList.add('on'); else pr.classList.remove('on'); }

    var stat = bar.querySelector('.tgsx-sfb-stat');
    if (pop.items) setText(stat, fmt(mineFiltered().length) + ' / ' + fmt(pop.items.length) + ' 个角色');
    else setText(stat, pop.loading ? '正在加载我的持股…' : '');
  }

  /* ---------- 星光碎片弹窗：批量多选 + 收益 / 目标缺口预览 ---------- */

  /* 读一座塔 DOM 上的「固定资产 / 献祭量」：
     · 圣殿详情 #tg-temple-detail 里的 .tc-assets 是站点按自己这座塔的 temple.Assets / Sacrifices 渲染的；
     · 圣殿列表卡片 #tg-temple 带 data-assets / data-sacrifices（但必须按 character-id + user-id 认，不能抓全页第一个）。 */
  function readTempleStatsEl(el) {
    if (!el) return null;
    var ds = el.dataset || null;
    if (ds && ds.assets != null && ds.sacrifices != null) {
      var da = Number(ds.assets), dsc = Number(ds.sacrifices);
      if (isFinite(da) && isFinite(dsc)) return { assets: da, sacrifices: dsc };
    }
    if (!el.querySelector) return null;
    var box = el.querySelector('.tc-assets');
    if (!box) return null;
    var m = String(box.textContent || '').replace(/,/g, '').match(/(\d+)\s*\/\s*(\d+)/);
    if (!m) return null;
    var a = parseInt(m[1], 10), s = parseInt(m[2], 10);
    if (!isFinite(a) || !isFinite(s)) return null;
    return { assets: a, sacrifices: s };
  }

  /* 圣殿页拉到的「我自己的全部圣殿」（state.full.itemMap）里找这座塔：
     圣殿列表接口不分页截断，小塔也在里面；UserId 对得上才认（防止拿到别人列表里的同角色塔） */
  function ownTempleOf(t) {
    if (!t) return null;
    var f = state.full;
    if (!f || !f.itemMap) return null;
    var it = f.itemMap[String(t.cid)];
    if (!it) return null;
    if (t.userId && it.UserId != null && String(it.UserId) !== String(t.userId)) return null;
    if (it.Assets == null || it.Sacrifices == null) return null;
    return { assets: Number(it.Assets) || 0, sacrifices: Number(it.Sacrifices) || 0 };
  }

  /* 当前打开的目标圣殿详情（排除星光碎片搜索弹窗自身）：优先点「星光碎片」时记住的那一座 */
  function popDetailEl() {
    var cs = popEl();
    var csDlg = null;
    if (cs) { try { csDlg = cs.closest('dialog') || cs.closest('#tg-modal'); } catch (e) { } }
    var pinned = pop.detailEl;
    if (pinned && document.body.contains(pinned) && pinned.dataset && pinned.dataset.characterId) {
      if (!(csDlg && csDlg.contains(pinned))) return pinned;
    }
    var els = document.querySelectorAll('#tg-temple-detail');
    var best = null;
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (!el.dataset || !el.dataset.characterId) continue;
      if (csDlg && csDlg.contains(el)) continue;
      best = el;
    }
    return best;
  }

  function popTargetOf() {
    var best = popDetailEl();
    if (!best) return pop.temple;
    var cid = String(best.dataset.characterId);
    var uid = String(best.dataset.userId || '');
    var name = String(best.dataset.name || '');
    if (!name && best.querySelector) {
      var nm = best.querySelector('.tc-name');
      if (nm) name = String(nm.textContent || '').trim();
    }
    if (!pop.temple || pop.temple.cid !== cid || pop.temple.userId !== uid) {
      var keepLv = (pop.temple && pop.temple.cid === cid) ? (pop.temple.charLv || 0) : 0;
      pop.temple = { cid: cid, userId: uid, name: name, assets: null, sacrifices: null,
        charLv: keepLv, time: 0, failT: 0, ask: false, q: [] };
    } else if (!pop.temple.name && name) {
      pop.temple.name = name;
    }
    /* 先用详情 DOM 里现成的数值垫上，免得汇总条先闪一下「容量获取中…」 */
    if (pop.temple.assets === null) {
      var st = readTempleStatsEl(best);
      if (st) { pop.temple.assets = st.assets; pop.temple.sacrifices = st.sacrifices; }
    }
    return pop.temple;
  }

  /* 目标塔（自己那座）的固产 / 献祭量：
     · 站点的 chara/temple/{cid} 只回一部分圣殿（实测晓美焰 56 座里没有自己的小塔），
       按 UserId 匹配不到时绝不能去抓全页第一个 #tg-temple-progress —— 那是圣殿列表里别的塔
       （等级筛选后第一张卡片的 12,440 / 12,500 就是这么被误读成目标的）；
     · 匹配不到就只认 ① 自己圣殿列表 state.full.itemMap（圣殿页全量，含小塔）
       ② 当前打开的目标圣殿详情自己渲染的 .tc-assets；
     · 目标角色等级取 chara/{cid}.Level（决定减半换算的分母）。 */
  function loadTargetStats(force, cb) {
    var t = pop.temple;
    if (!t) { if (cb) cb(false); return; }
    var fresh = t.assets !== null && t.sacrifices !== null && Date.now() - t.time < 5 * 60 * 1000;
    if (!force && fresh) { if (cb) cb(true); return; }
    if (!force && Date.now() < (t.failT || 0)) { if (cb) cb(false); return; }
    t.q = t.q || [];
    if (cb) t.q.push(cb);
    if (t.ask) return;
    t.ask = true;
    var left = 2;
    function oneDone() {
      if (--left > 0) return;
      t.ask = false;
      t.time = Date.now();
      if (t.assets === null) t.failT = Date.now() + 60000;
      var q = t.q; t.q = [];
      renderPopBatch();
      for (var i = 0; i < q.length; i++) { try { q[i](t.assets !== null); } catch (e) { } }
    }

    function localStats() {
      var own = ownTempleOf(t);
      if (own) return own;
      var el = popDetailEl();
      return el ? readTempleStatsEl(el) : null;
    }

    apiGet('chara/temple/' + t.cid, function (d) {
      var arr = d && d.State === 0 ? d.Value : null;
      var mine = null;
      if (arr && arr.length) {
        for (var i = 0; i < arr.length; i++) {
          if (String(arr[i].UserId) === String(t.userId)) { mine = arr[i]; break; }
        }
      }
      if (mine) {
        t.assets = Number(mine.Assets) || 0;
        t.sacrifices = Number(mine.Sacrifices) || 0;
      } else {
        var loc = localStats();
        if (loc) { t.assets = loc.assets; t.sacrifices = loc.sacrifices; }
      }
      oneDone();
    });
    apiGet('chara/' + t.cid, function (d) {
      var v = d && d.State === 0 ? d.Value : null;
      if (v && Number(v.Level) > 0) t.charLv = Number(v.Level);
      oneDone();
    });
  }

  /* 当前勾选的持股合计：消耗多少股、能补多少点 */
  function popBatchPlan() {
    var t = pop.temple;
    var tl = t && t.charLv > 0 ? t.charLv : null;
    var plan = [], shares = 0, gain = 0;
    for (var i = 0; i < pop.order.length; i++) {
      var cid = pop.order[i];
      var it = pop.sel[cid] || (pop.map && pop.map[cid]);
      if (!it) continue;
      var amt = Number(it.UserAmount) || 0;
      if (amt <= 0) continue;
      var g = tl === null ? amt : stardustGain(amt, Number(it.Level) || 0, tl);
      plan.push({ cid: cid, it: it, amt: amt, gain: g });
      shares += amt; gain += g;
    }
    return { plan: plan, shares: shares, gain: gain, tl: tl };
  }

  /* 批量充能成功一笔：先把本地持股数扣掉（可用 / 持股各减消耗股数），
     汇总条与列表马上准确；随后 runPopBatch 会强制拉新全量校准 */
  function applyConsumed(cid, amt) {
    amt = Number(amt) || 0;
    if (amt <= 0) return;
    var it = pop.map && pop.map[String(cid)];
    if (!it) return;
    it.UserAmount = Math.max(0, (Number(it.UserAmount) || 0) - amt);
    it.UserTotal = Math.max(0, (Number(it.UserTotal) || 0) - amt);
  }

  function togglePopSel(cid) {
    if (pop.running) return;
    var it = (pop.map && pop.map[cid]) || pop.sel[cid];
    if (!it) return;
    if (pop.sel[cid]) {
      delete pop.sel[cid];
      pop.order = pop.order.filter(function (x) { return x !== cid; });
    } else {
      if ((Number(it.UserAmount) || 0) <= 0) { setHint('该角色没有可用持股，无法充能'); return; }
      pop.sel[cid] = it;
      pop.order.push(cid);
    }
    pop.confirming = false;
    renderPopBatch();
  }

  function selectPopPage() {
    if (pop.running) return;
    if (!popCacheOk()) { loadMine(function () { selectPopPage(); }); return; }
    var list = document.getElementById('tg-character-search-list');
    if (!list) return;
    var rows = list.children, added = 0;
    for (var i = 0; i < rows.length; i++) {
      var cid = rows[i].getAttribute && rows[i].getAttribute('data-character-id');
      if (!cid) continue;
      cid = String(cid);
      var it = pop.map[cid];
      if (!it || (Number(it.UserAmount) || 0) <= 0 || pop.sel[cid]) continue;
      pop.sel[cid] = it; pop.order.push(cid); added++;
    }
    if (!added) setHint('本页没有可勾选的持股');
    renderPopBatch();
  }

  function clearPopSel() {
    if (pop.running) return;
    pop.sel = {};
    pop.order = [];
    pop.confirming = false;
    renderPopBatch();
  }

  function popOverlay(html) {
    var old = document.getElementById('tgsx-popov');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var cs = popEl();
    var dlg = null;
    if (cs) { try { dlg = cs.closest('dialog') || cs.closest('#tg-modal'); } catch (e) { } }
    var host = dlg && document.body.contains(dlg) ? dlg : document.body;
    var ov = document.createElement('div');
    ov.id = 'tgsx-popov';
    ov.className = 'tgsx-popov';
    ov.innerHTML = '<div class="tgsx-popov-box">' + html + '</div>';
    host.appendChild(ov);
    return ov;
  }
  function showPopConfirm(html, onOk) {
    var ov = popOverlay(html +
      '<div class="tgsx-popov-btns"><span class="tgsx-popov-btn cancel">取消</span>' +
      '<span class="tgsx-popov-btn ok">确认执行</span></div>');
    ov.querySelector('.cancel').addEventListener('click', function () { if (ov.parentNode) ov.parentNode.removeChild(ov); });
    ov.querySelector('.ok').addEventListener('click', function () { if (ov.parentNode) ov.parentNode.removeChild(ov); onOk(); });
  }
  function showPopResult(title, msg) {
    var ov = popOverlay('<div class="tgsx-popov-title">' + escapeAttr(title) + '</div>' +
      '<div class="tgsx-popov-info">' + msg + '</div>' +
      '<div class="tgsx-popov-btns"><span class="tgsx-popov-btn ok">好的</span></div>');
    ov.querySelector('.ok').addEventListener('click', function () { if (ov.parentNode) ov.parentNode.removeChild(ov); });
  }

  function buildPopSum() {
    var pb = document.createElement('div');
    pb.id = 'tgsx-popsum';
    pb.className = 'tgsx-popsum';
    pb.innerHTML =
      '<div class="tgsx-popsum-info"></div>' +
      '<div class="tgsx-popsum-acts">' +
        '<span class="tgsx-popsum-btn" data-popact="page" title="勾选当前列表里的全部持股">全选本页</span>' +
        '<span class="tgsx-popsum-btn" data-popact="clr" title="清空已勾选">清空</span>' +
        '<span class="tgsx-popsum-btn exec" data-popact="exec" title="依次消耗已勾选的持股为目标塔充能">执行充能</span>' +
      '</div>';
    pb.addEventListener('click', function (e) {
      var el = e.target;
      while (el && el !== pb && !(el.getAttribute && el.getAttribute('data-popact'))) el = el.parentNode;
      if (!el || el === pb) return;
      var act = el.getAttribute('data-popact');
      if (!act) return;
      e.preventDefault();
      e.stopPropagation();
      if (act === 'page') { selectPopPage(); return; }
      if (act === 'clr') { clearPopSel(); return; }
      if (act === 'exec') { startPopBatch(); return; }
    });
    return pb;
  }

  function renderPopBatch() {
    var pb = document.getElementById('tgsx-popsum');
    if (!pb) return;
    var info = pb.querySelector('.tgsx-popsum-info');
    var exec = pb.querySelector('[data-popact="exec"]');
    if (pop.running) {
      if (exec) {
        if (!exec.classList.contains('tgsx-disabled')) exec.classList.add('tgsx-disabled');
        setText(exec, '执行中…');
      }
      decoratePopRows();
      return;
    }
    var t = pop.temple;
    var n = pop.order.length;
    var p = popBatchPlan();
    var html;
    if (!t) {
      html = '未识别到目标塔：请从圣殿详情里打开「星光碎片」弹窗';
    } else {
      var name = escapeAttr(t.name || ('#' + t.cid));
      if (t.assets === null || t.sacrifices === null) {
        html = '目标「' + name + '」容量获取中…';
      } else {
        var gap = Math.max(0, (Number(t.sacrifices) || 0) - (Number(t.assets) || 0));
        var lvTxt = p.tl ? (' · 目标 Lv' + p.tl) : ' · <span class="tgsx-warn">目标等级获取中，暂按 1:1</span>';
        html = '目标「' + name + '」固产 ' + fmt(t.assets) + '/' + fmt(t.sacrifices) +
          ' · 缺 <b>' + fmt(gap) + '</b> 点' + lvTxt;
        if (n) {
          html += '<br>已选 <b>' + n + '</b> 个 · 预计消耗 <b>' + fmt(p.shares) + '</b> 股 → 可补 <b>' +
            fmt(p.gain) + '</b> 点固定资产';
          if (gap <= 0) html += '（已补满，溢出 ' + fmt(Math.max(0, p.gain - gap)) + ' 点照常补入）';
          else if (p.gain >= gap) html += '（可补满目标，溢出 ' + fmt(p.gain - gap) + ' 点）';
          else html += '（补满还差 <b>' + fmt(gap - p.gain) + '</b> 点）';
        } else {
          html += '<br>勾选下方持股后预览可补点数';
        }
      }
    }
    if (info && info.__tgsxHtml !== html) {
      info.__tgsxHtml = html;
      info.innerHTML = html;
    }
    if (exec) {
      var dis = n === 0 || !t;
      if (exec.classList.contains('tgsx-disabled') !== dis) exec.classList.toggle('tgsx-disabled', dis);
      setText(exec, '执行充能');
    }
    decoratePopRows();
  }

  function startPopBatch() {
    if (pop.running) return;
    if (!pop.order.length) { setHint('还没有勾选要消耗的持股'); return; }
    var t = pop.temple;
    if (!t) { setHint('未识别到目标塔，无法批量充能'); return; }
    var info_ = popBatchPlan();
    if (!info_.plan.length) { setHint('勾选的持股都没有可用股数'); return; }
    var n = info_.plan.length, rows = '';
    for (var i = 0; i < n && i < 20; i++) {
      var p0 = info_.plan[i];
      rows += '<div>#' + escapeAttr(p0.cid) + '「' + escapeAttr(p0.it.Name || '') + '」→ 充能 <b>' +
        fmt(p0.amt) + '</b> 股 → 补 <b>' + fmt(p0.gain) + '</b> 点</div>';
    }
    if (n > 20) rows += '<div class="tgsx-popov-more">…… 其余 ' + (n - 20) + ' 个角色（计入合计）</div>';
    var lvTxt = info_.tl ? ('目标 Lv' + info_.tl) : '目标等级获取中（暂按 1:1 估算）';
    showPopConfirm(
      '<div class="tgsx-popov-title">确认批量充能</div>' +
      '<div class="tgsx-popov-info">目标「' + escapeAttr(t.name || ('#' + t.cid)) + '」' +
        (t.assets !== null ? ('固定资产 ' + fmt(t.assets) + ' / ' + fmt(t.sacrifices)) : '') + '<br>' +
        '共 <b>' + n + '</b> 个角色 · 预计消耗 <b>' + fmt(info_.shares) + '</b> 股 → 补充 <b>' +
        fmt(info_.gain) + '</b> 点固定资产 · ' + lvTxt + '</div>' +
      '<div class="tgsx-popov-list">' + rows + '</div>',
      function () { runPopBatch(info_.plan); }
    );
  }

  function runPopBatch(plan) {
    if (pop.running) return;
    pop.running = true;
    var t = pop.temple;
    var pb = document.getElementById('tgsx-popsum');
    var infoEl = pb ? pb.querySelector('.tgsx-popsum-info') : null;
    var i = 0, ok = 0, fail = 0, charged = 0, shares = 0;
    var errs = [];
    renderPopBatch();
    function next() {
      if (!t) { pop.running = false; return; }
      if (i >= plan.length) {
        pop.running = false;
        var msg = '成功 ' + ok + ' 个，失败 ' + fail + ' 个 · 共消耗 ' + fmt(shares) + ' 股 → 补充 ' + fmt(charged) + ' 点固定资产';
        if (errs.length) msg += '<br><span class="tgsx-popov-err">' + escapeAttr(errs.join('；')) + '</span>';
        showPopResult('批量充能完成', msg);
        resetPopBatch(true);
        /* 本地已扣掉消耗的股数 → 保留持股缓存（不闪空），下面再强制拉新校准 */
        if (pop.temple) {
          pop.temple.assets = null; pop.temple.sacrifices = null;
          pop.temple.time = 0; pop.temple.failT = 0;
        }
        invalidateHold(true);
        renderPopBatch();
        /* 充能改了固产 / 献祭量：先把自己的圣殿全量列表拉新（小塔不在 chara/temple/{cid} 里），
           再从新鲜数据里取目标塔容量，别让汇总条继续显示旧缺口 */
        if (ok > 0) state.full = null;
        function refreshTarget() {
          if (pop.temple) {
            var own = ownTempleOf(pop.temple);
            if (own) { pop.temple.assets = own.assets; pop.temple.sacrifices = own.sacrifices; }
          }
          renderPopBatch();
          loadTargetStats(true, function () { renderPopBatch(); });
        }
        if (ok > 0) kickLoad(state.username, refreshTarget); else refreshTarget();
        loadMine(function () {
          renderPopBar();
          if (popActive()) kickPopReload();
          renderPopBatch();
          decoratePopRows();
        }, true);
        return;
      }
      var p = plan[i++];
      if (infoEl) {
        infoEl.__tgsxHtml = '';
        infoEl.textContent = '执行中 ' + i + ' / ' + plan.length + '：消耗「' +
          (p.it.Name || ('#' + p.cid)) + '」' + fmt(p.amt) + ' 股…';
      }
      apiPost('magic/stardust/' + p.cid + '/' + t.cid + '/' + p.amt + '/false', null, function (d) {
        if (d && d.State === 0) { ok++; shares += p.amt; charged += p.gain; applyConsumed(p.cid, p.amt); }
        else { fail++; errs.push('「' + (p.it.Name || ('#' + p.cid)) + '」：' + ((d && d.Message) || '未知错误')); }
        setTimeout(next, 350);
      });
    }
    next();
  }

  /* 行里补一个现价 + 勾选框 + 每行可补点数；站点原本只显示「可用 / 持股 / 固定资产」 */
  function decoratePopRows() {
    var list = document.getElementById('tg-character-search-list');
    if (!list || !pop.map) return;
    var t = pop.temple;
    var tl = t && t.charLv > 0 ? t.charLv : null;
    var rows = list.children;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var cid = row.getAttribute && row.getAttribute('data-character-id');
      if (!cid) continue;
      cid = String(cid);
      var it = pop.map[cid];
      if (!it) continue;

      var amt = Number(it.UserAmount) || 0;
      var checked = !!pop.sel[cid];
      var chk = row.querySelector('.tgsx-popchk');
      if (!chk) {
        chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.className = 'tgsx-popchk';
        chk.title = '勾选加入批量充能（点勾选框不会打开单个充能弹窗）';
        if (row.firstChild) row.insertBefore(chk, row.firstChild); else row.appendChild(chk);
      }
      if (chk.checked !== checked) chk.checked = checked;
      if (chk.disabled !== (amt <= 0)) chk.disabled = amt <= 0;
      if (row.classList.contains('tgsx-row-sel') !== checked) row.classList.toggle('tgsx-row-sel', checked);

      /* 角色名做成可点的：点名字看角色详情（角色交易盒），不触发整行的「选为消耗目标」 */
      var nm = row.querySelector('.tgsx-popname');
      if (!nm) {
        var spans = row.querySelectorAll('span');
        for (var s = 0; s < spans.length; s++) {
          if (/^#\d+「/.test(String(spans[s].textContent || '').trim())) { nm = spans[s]; break; }
        }
        if (nm) nm.classList.add('tgsx-popname');
      }
      if (nm && !nm.title) nm.title = '点击名字查看角色详情';

      var target = null;
      var nodes = row.querySelectorAll('div');
      for (var k = 0; k < nodes.length; k++) {
        if (!nodes[k].querySelector('div') && /固定资产/.test(nodes[k].textContent || '')) { target = nodes[k]; break; }
      }
      if (!target) continue;

      var sp = target.querySelector('.tgsx-sfp');
      if (!sp) {
        sp = document.createElement('span');
        sp.className = 'tgsx-sfp';
        target.appendChild(sp);
      }
      var price = popPriceOf(it);
      var txt = price === null ? '₵ —' : ('₵ ' + fmtPrice(price));
      if (sp.textContent !== txt) sp.textContent = txt;
      sp.title = (price === null ? '现价暂无（Current 缺失）' : ('现价 ₵' + price.toFixed(2))) +
        ' · 持股 ' + fmt(it.UserTotal) + ' · 可用 ' + fmt(it.UserAmount) +
        ' · 固产 ' + fmt(it.Sacrifices);

      var gn = target.querySelector('.tgsx-popgain');
      if (tl !== null && amt > 0) {
        if (!gn) { gn = document.createElement('span'); gn.className = 'tgsx-popgain'; target.appendChild(gn); }
        var gtxt = '→ 可补 ' + fmt(stardustGain(amt, Number(it.Level) || 0, tl)) + ' 点';
        if (gn.textContent !== gtxt) gn.textContent = gtxt;
      } else if (gn && gn.parentNode) {
        gn.parentNode.removeChild(gn);
      }
    }
  }

  function decoratePop() {
    var cs = popEl();
    if (!cs || !popIsStardust()) {
      /* 弹窗关掉了：只清勾选 / 提示层，持股缓存保留（10 分钟内再开直接秒开）。
         消耗持股（批量充能 / 补塔 / 献祭 / 刷新）后有各自的本地扣数或 invalidateHold 处理。 */
      if (pop.seen) {
        pop.seen = false;
        resetPopBatch(false);
        var ov = document.getElementById('tgsx-popov');
        if (ov && ov.parentNode) ov.parentNode.removeChild(ov);
      }
      return;
    }
    pop.seen = true;
    var host = cs.parentNode;
    if (!host) return;

    if (!cs.__tgsxClickBound) {
      cs.__tgsxClickBound = true;
      cs.addEventListener('click', function (e) {
        var el = e.target;
        /* 点角色名：打开角色详情（角色交易盒），拦住站点行上的 onClick（否则会打开单个充能弹窗）。
           名字 span 还没打上 .tgsx-popname 时按文本「#id「名字」」兜底认。 */
        var nm = el && el.closest ? el.closest('.tgsx-popname') : null;
        if (!nm && el && el.closest) {
          var sp = el.closest('span');
          if (sp && /^#\d+「/.test(String(sp.textContent || '').trim())) nm = sp;
        }
        if (nm) {
          var rowName = nm.closest('[data-character-id]');
          if (rowName) {
            e.stopPropagation();
            e.preventDefault();
            openCharDetail(rowName.getAttribute('data-character-id'));
            return;
          }
        }
        if (!el || !el.classList || !el.classList.contains('tgsx-popchk')) return;
        /* 捕获阶段截住：不让事件冒到站点行上的 onClick（否则会打开单个充能弹窗） */
        e.stopPropagation();
        e.preventDefault();
        var row = el.closest ? el.closest('[data-character-id]') : null;
        if (!row) return;
        togglePopSel(String(row.getAttribute('data-character-id')));
      }, true);
    }

    popTargetOf();
    if (!state.st.map && !state.st.loading) loadDelist();

    var bar = document.getElementById('tgsx-sfbar');
    if (!bar) bar = buildPopBar();
    var pb = document.getElementById('tgsx-popsum');
    if (!pb) pb = buildPopSum();
    if (pb.nextElementSibling !== cs) {
      try { host.insertBefore(pb, cs); } catch (e2) { return; }
    }
    if (bar.nextElementSibling !== pb) {
      try { host.insertBefore(bar, pb); } catch (e3) { return; }
    }

    if (popCacheOk()) {
      decoratePopRows();
      /* 缓存还在但已过静默刷新点 → 先用旧数据秒开，后台悄悄拉新（不闪「加载中」） */
      if (!pop.loading && Date.now() >= pop.failT && Date.now() - pop.time >= POP_SWR) loadMine(null, true);
    } else if (!pop.loading && Date.now() >= pop.failT) {
      loadMine();
    }
    renderPopBar();
    renderPopBatch();
    if (pop.temple) loadTargetStats(false);
  }

  /* ================= 9. 工具条 ================= */
  function setHint(txt, ms) {
    state.hint = txt || '';
    state.hintUntil = txt ? Date.now() + (ms === 0 ? 1e9 : (ms || 6000)) : 0;
    if (state.hintTimer) { clearTimeout(state.hintTimer); state.hintTimer = null; }
    if (txt && ms !== 0) {
      state.hintTimer = setTimeout(function () {
        state.hint = '';
        state.hintUntil = 0;
        refreshBar();
      }, ms || 6000);
    }
    refreshBar();
  }

  function statText() {
    var f = state.full;
    var parts = [];
    if (f && state.fixOn) {
      parts.push('一键补塔 · Lv' + state.lvl + ' · 受损 ' + fmt(dataset() ? dataset().length : 0) + ' 座（未受损已隐藏）');
    } else if (f) {
      parts.push('全部 ' + fmt(f.items.length) + ' 座');
      parts.push('受损 ' + fmt(f.dmgCount) + ' 座');
      var list = dataset();
      if (list && (state.searchApplied || state.lvl !== 0)) parts.push('筛后 ' + fmt(list.length) + ' 座');
    } else if (state.fetching) {
      parts.push('加载中…');
    }
    return parts.join(' · ');
  }

  function buildBar() {
    var bar = document.createElement('div');
    bar.id = BAR_ID;
    bar.className = 'tgsx-bar';
    bar.innerHTML =
      '<span class="tgsx-btn tgsx-mini tgsx-fold-btn" data-act="fold" title="折叠工具条（收起上面所有按钮，状态会记住）">折叠</span>' +
      '<span class="tgsx-btn tgsx-mini" data-act="lvl" title="按建塔股的角色等级筛选（Lv1~Lv20 与退市档位 ST1/ST2/ST3）">等级筛选 ▾</span>' +
      '<span class="tgsx-btn tgsx-mini" data-act="dmg" title="受损排序：固定资产 &lt; 上限 的圣殿按受损度从高到低排在最前面，卡片上标「损 x% · 缺 n」">受损排序</span>' +
      '<span class="tgsx-btn tgsx-mini" data-act="sfshow" title="在卡片上显示你为它贡献的星之力">显示贡献</span>' +
      '<span class="tgsx-btn tgsx-mini" data-act="sfsort" title="按你贡献的星之力从高到低（与受损 / 精炼 / 幻想乡排序互斥）">贡献排序</span>' +
      '<span class="tgsx-btn tgsx-mini" data-act="rf" title="按圣殿精炼等级从高到低（与受损 / 贡献 / 幻想乡排序互斥）">精炼排序</span>' +
      '<span class="tgsx-btn tgsx-mini" data-act="lvinfo" title="查看当前页圣殿的角色等级升降信息（离降级 / 距升级）">等级信息</span>' +
      '<span class="tgsx-btn tgsx-mini" data-act="fix" title="一键补塔：先等级筛选，然后找出该等级所有受损的塔按受损度排序，选星光碎片按受损最重依次补上（请先等级筛选，否则一键补塔容易失败）">一键补塔</span>' +
      '<span class="tgsx-btn tgsx-mini" data-act="sac" title="一键献祭：把持股的献祭值推到目标线（500 建塔 / 2500 二级塔 / 自定义），按目标筛选出够用的持股并批量献祭（资产重组，不可逆）">一键献祭</span>' +
      '<span class="tgsx-btn tgsx-mini" data-act="blshow" title="在卡片上显示幻想乡（blueleaf）持有该角色的股数">显示幻想乡</span>' +
      '<span class="tgsx-btn tgsx-mini" data-act="blsort" title="按幻想乡持股从高到低，0 股沉到末尾不隐藏">幻想乡排序</span>' +
      '<span class="tgsx-btn tgsx-mini" data-act="expand" title="打开单座圣殿详情时自动展开「更多操作」并隐藏「拆除」按钮（默认开；关掉恢复原版）">详情展开</span>' +
      '<span class="tgsx-btn tgsx-mini" data-act="flush" title="清掉缓存，重新拉取全部圣殿与幻想乡持股">↻ 刷新</span>' +
      '<span class="tgsx-searchwrap"><input class="tgsx-search" type="text" placeholder="搜圣殿名字，回车定位" autocomplete="off" spellcheck="false"><span class="tgsx-clr" title="清除搜索">✕</span></span>' +
      '<span class="tgsx-stat"></span>' +
      '<span class="tgsx-hint"></span>' +
      '<div class="tgsx-lvpop" style="display:none"></div>';

    bar.addEventListener('click', function (e) {
      var el = e.target;
      while (el && el !== bar && !(el.getAttribute && el.getAttribute('data-act'))) el = el.parentNode;
      if (!el || el === bar) return;
      var act = el.getAttribute('data-act');
      if (!act) return;
      e.preventDefault();
      e.stopPropagation();
      if (act === 'lvl') { toggleLvPop(); return; }
      if (act === 'lvinfo') { openLvInfo(); return; }
      if (act === 'fix') { startFix(); return; }
      if (act === 'sac') { startSac(); return; }
      if (act === 'flush') { flushAll(); return; }
      toggleAct(act);
    });

    var input = bar.querySelector('.tgsx-search');
    var clr = bar.querySelector('.tgsx-clr');
    var searchT = null;

    input.addEventListener('input', function () {
      state.search = input.value.replace(/^\s+|\s+$/g, '');
      state.searchFocus = true;
      if (searchT) clearTimeout(searchT);
      searchT = setTimeout(function () { applySearch(); }, 380);
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        state.search = input.value.replace(/^\s+|\s+$/g, '');
        state.searchFocus = true;
        if (searchT) clearTimeout(searchT);
        applySearch();
      } else if (e.key === 'Escape') {
        input.value = '';
        state.search = '';
        applySearch();
      }
    });
    input.addEventListener('focus', function () { state.searchFocus = true; });
    input.addEventListener('blur', function () {
      setTimeout(function () {
        var a = document.activeElement;
        if (!a || !a.classList || !a.classList.contains('tgsx-search')) state.searchFocus = false;
      }, 220);
    });
    clr.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      input.value = '';
      state.search = '';
      applySearch();
      try { input.focus(); } catch (e2) { }
    });

    bar.addEventListener('click', function (e) {
      if (state.lvOpen && !bar.querySelector('.tgsx-lvpop').contains(e.target) &&
        !(e.target.closest && e.target.closest('[data-act="lvl"]'))) {
        closeLvPop();
      }
    });

    return bar;
  }

  /* 只在全量数据里数命中数，不动任何状态 */
  function countSearch(q) {
    var f = state.full;
    if (!f || !q) return 0;
    var qq = String(q).toLowerCase(), n = 0;
    for (var i = 0; i < f.items.length; i++) if (searchHit(f.items[i], qq)) n++;
    return n;
  }

  function applySearch() {
    if (!state.full) {
      setHint(state.search ? '正在加载全部圣殿，稍后按名字定位…' : '', 0);
      refreshBar();
      kickLoad(state.username);
      return;
    }

    var q = state.search;
    if (!q) {
      state.searchApplied = '';
      setHint('已取消搜索');
      refreshBar();
      reloadList();
      return;
    }

    /* 先试探有没有命中：没命中就保持上一次的列表，绝不清空页面。
       2026-12-13 用户踩到：第一个字就打错 → 列表变成「0 座 · 暂无圣殿」，整页都空了。
       注意 reloadList() 也不能调 —— 它会按「空数据集」让站点重渲染。 */
    var n = countSearch(q);
    if (!n) {
      setHint('没有名字包含「' + q + '」的圣殿（列表保持原样，改对字会自动筛）');
      refreshBar();
      return;
    }

    var changed = state.searchApplied !== q;
    state.searchApplied = q;
    setHint('匹配 ' + fmt(n) + ' 座，已在列表里只显示它们');
    refreshBar();
    if (changed) reloadList();
  }

  function closeLvPop() {
    state.lvOpen = false;
    var bar = document.getElementById(BAR_ID);
    if (!bar) return;
    var pop = bar.querySelector('.tgsx-lvpop');
    if (pop) pop.style.display = 'none';
  }

  function toggleLvPop() {
    var bar = document.getElementById(BAR_ID);
    if (!bar) return;
    var pop = bar.querySelector('.tgsx-lvpop');
    if (!pop) return;
    if (state.lvOpen) { closeLvPop(); return; }
    if (!state.full && !state.fetching) kickLoad(state.username);
    state.lvOpen = true;
    pop.style.display = '';
    if (!state.st.map && !state.st.loading) loadDelist();
    renderLvPop();
  }

  function renderLvPop() {
    var bar = document.getElementById(BAR_ID);
    if (!bar) return;
    var pop = bar.querySelector('.tgsx-lvpop');
    if (!pop) return;

    var counts = {}, stCounts = { 1: 0, 2: 0, 3: 0 };
    var f = state.full;
    if (f) {
      for (var i = 0; i < f.items.length; i++) {
        var it = f.items[i];
        if (state.searchApplied && !searchHit(it, state.searchApplied.toLowerCase())) continue;
        var lv = Number(it.CharacterLevel) || 0;
        if (lv > 0) counts[lv] = (counts[lv] || 0) + 1;
        var st = stTierOf(it);
        if (st) stCounts[st]++;
      }
    }
    var html = '<div class="tgsx-lvpop-title">只显示该等级的圣殿（建塔股的角色等级 / ST 退市档位）</div>';
    html += '<div class="tgsx-lvopt' + (state.lvl === 0 ? ' on' : '') + '" data-lv="0">不限</div>';
    if (f) {
      for (var lv2 = 1; lv2 <= 20; lv2++) {
        var c = counts[lv2] || 0;
        html += '<div class="tgsx-lvopt' + (state.lvl === lv2 ? ' on' : '') + (c ? '' : ' off') +
          '" data-lv="' + lv2 + '">Lv' + lv2 + ' <i>' + fmt(c) + '</i></div>';
      }
      if (state.st.map) {
        html += '<div class="tgsx-lvpop-note">退市（ST）档位 · 共 ' + fmt(stCounts[1] + stCounts[2] + stCounts[3]) + ' 座</div>';
        for (var st2 = 1; st2 <= 3; st2++) {
          var cst = stCounts[st2] || 0;
          html += '<div class="tgsx-lvopt tgsx-lvopt-st' + (state.lvl === -st2 ? ' on' : '') + (cst ? '' : ' off') +
            '" data-lv="' + (-st2) + '">ST' + st2 + ' <i>' + fmt(cst) + '</i></div>';
        }
      } else {
        html += '<div class="tgsx-lvpop-note">正在读取退市（ST）名单…</div>';
        if (!state.st.loading) loadDelist();
      }
    } else {
      html += '<div class="tgsx-lvpop-note">正在加载全部圣殿…稍等下拉里会显示每个等级的数量</div>';
    }
    pop.innerHTML = html;

    var opts = pop.querySelectorAll('.tgsx-lvopt');
    for (var k = 0; k < opts.length; k++) {
      opts[k].addEventListener('click', function (e) {
        e.stopPropagation();
        var lv = parseInt(this.getAttribute('data-lv'), 10);
        state.lvl = isNaN(lv) ? 0 : lv;
        lsSet(LS.lvl, String(state.lvl));
        closeLvPop();
        setHint(state.lvl === 0 ? '已取消等级筛选' :
          (state.lvl < 0 ? ('只显示 ST' + (-state.lvl) + ' 档的退市塔') : ('只显示 Lv' + state.lvl + ' 的圣殿')));
        refreshBar();
        reloadList();
      });
    }
  }

  function toggleAct(act) {
    if (act === 'fold') {
      state.fold = !state.fold;
      lsSet(LS.fold, state.fold ? '1' : '0');
      refreshBar();
      return;
    }
    if (act === 'expand') {
      state.expand = !state.expand;
      lsSet(LS.expand, state.expand ? '1' : '0');
      setHint(state.expand
        ? '已开启：打开单座圣殿详情自动展开「更多操作」并隐藏「拆除」'
        : '已关闭：圣殿详情恢复原版（更多操作收起、显示拆除）');
      decorateDetail();
      refreshBar();
      return;
    }

    var needLoad = false;
    if (act === 'dmg') {
      state.dmg = !state.dmg;
      lsSet(LS.dmg, state.dmg ? '1' : '0');
      if (state.dmg) { state.sfSort = false; state.rf = false; state.blSort = false; syncSortLS(); }
      setHint(state.dmg ? '正在按受损度排序…' : '已取消受损排序');
      needLoad = true;
    } else if (act === 'sfsort') {
      state.sfSort = !state.sfSort;
      lsSet(LS.sf, state.sfSort ? '1' : '0');
      if (state.sfSort) { state.dmg = false; state.rf = false; state.blSort = false; syncSortLS(); }
      setHint(state.sfSort ? '正在按贡献星之力排序…' : '已取消贡献排序');
      needLoad = true;
    } else if (act === 'rf') {
      state.rf = !state.rf;
      lsSet(LS.rf, state.rf ? '1' : '0');
      if (state.rf) { state.dmg = false; state.sfSort = false; state.blSort = false; syncSortLS(); }
      setHint(state.rf ? '正在按精炼等级排序…' : '已取消精炼排序');
      needLoad = true;
    } else if (act === 'blsort') {
      state.blSort = !state.blSort;
      lsSet(LS.blsort, state.blSort ? '1' : '0');
      if (state.blSort) {
        state.dmg = false; state.sfSort = false; state.rf = false; syncSortLS();
        state.blShow = true; lsSet(LS.blshow, '1');
        if (!state.bl.map) loadBlueleaf(function () { refreshBar(); decorate(); });
        setHint(state.bl.map ? '正在按幻想乡持股排序…' : '正在拉取幻想乡持股…');
      } else {
        setHint('已取消幻想乡排序');
      }
      needLoad = true;
    } else if (act === 'blshow') {
      state.blShow = !state.blShow;
      lsSet(LS.blshow, state.blShow ? '1' : '0');
      if (state.blShow && !state.bl.map) {
        setHint('正在拉取幻想乡持股…');
        loadBlueleaf(function () { refreshBar(); decorate(); });
      } else {
        setHint(state.blShow ? '已显示幻想乡持股' : '已隐藏幻想乡持股');
      }
      decorate();
    } else if (act === 'sfshow') {
      state.sfShow = !state.sfShow;
      lsSet(LS.sfshow, state.sfShow ? '1' : '0');
      setHint(state.sfShow ? '已显示贡献星之力' : '已隐藏贡献星之力');
      if (state.sfShow && !state.full) kickLoad(state.username);
      decorate();
    }

    refreshBar();
    if (needLoad) {
      if (!state.full) kickLoad(state.username);
      else reloadList();
    }
  }

  function syncSortLS() {
    lsSet(LS.dmg, state.dmg ? '1' : '0');
    lsSet(LS.sf, state.sfSort ? '1' : '0');
    lsSet(LS.rf, state.rf ? '1' : '0');
    lsSet(LS.blsort, state.blSort ? '1' : '0');
  }

  function flushAll() {
    state.full = null;
    state.bl.map = null;
    state.bl.time = 0;
    state.bl.failT = 0;
    state.st.map = null;
    state.st.time = 0;
    state.st.failT = 0;
    state.st.loading = false;
    state.st.q = [];
    invalidateHold();
    clearLvInfoCache();
    setHint('正在重新拉取全部圣殿…', 0);
    refreshBar();
    kickLoad(state.username, function () {
      decorate();
      reloadList();
    });
  }

  /* 只在内容真的变了才写 DOM —— 否则每次 textContent 赋值都会触发自己的 MutationObserver，
     变成「同步 → 写 → 又被叫醒」的死循环（每 120ms 空转一次） */
  function setText(el, txt) {
    if (!el) return;
    txt = txt == null ? '' : String(txt);
    if (el.__tgsxTxt === txt) return;
    el.__tgsxTxt = txt;
    el.textContent = txt;
  }

  function refreshBar(bar) {
    bar = bar || document.getElementById(BAR_ID);
    if (!bar) return;

    function cls(sel, isOn) {
      var el = bar.querySelector(sel);
      if (!el) return;
      if (isOn) el.classList.add('on'); else el.classList.remove('on');
    }
    cls('[data-act="dmg"]', state.dmg);
    cls('[data-act="sfsort"]', state.sfSort);
    cls('[data-act="rf"]', state.rf);
    cls('[data-act="blsort"]', state.blSort);
    cls('[data-act="blshow"]', state.blShow);
    cls('[data-act="sfshow"]', state.sfShow);
    cls('[data-act="lvl"]', state.lvl !== 0);
    cls('[data-act="fix"]', state.fixOn);
    cls('[data-act="sac"]', !!sacUI);
    cls('[data-act="lvinfo"]', !!lvPanel());
    cls('[data-act="expand"]', !!state.expand);
    setText(bar.querySelector('[data-act="lvl"]'),
      state.lvl === 0 ? '等级筛选 ▾' :
        (state.lvl < 0 ? ('等级：ST' + (-state.lvl) + ' ▾') : ('等级：Lv' + state.lvl + ' ▾')));

    if (state.fold) bar.classList.add('tgsx-folded'); else bar.classList.remove('tgsx-folded');
    var fb = bar.querySelector('[data-act="fold"]');
    setText(fb, state.fold ? '展开' : '折叠');

    setText(bar.querySelector('.tgsx-stat'), statText());

    var hint = bar.querySelector('.tgsx-hint');
    if (hint) {
      var alive = state.hint && Date.now() < state.hintUntil;
      setText(hint, alive ? state.hint : '');
      hint.className = 'tgsx-hint' + (alive && /已载入|已取齐|已显示/.test(state.hint) ? ' good' : '');
    }

    var input = bar.querySelector('.tgsx-search');
    if (input && document.activeElement !== input && input.value !== state.search) {
      input.value = state.search;
    }
  }

  function mountBar() {
    var grid = activeGrid();
    if (!grid) return null;
    var host = grid.parentElement;
    if (!host) return null;

    var bar = document.getElementById(BAR_ID);
    var fresh = false;
    if (!bar) {
      state.lvOpen = false;
      bar = buildBar();
      fresh = true;
    }

    /* 页面重渲染会把工具条一起冲掉 → 每次重新挂到列表正上方 */
    if (bar.parentElement !== host || bar.nextElementSibling !== grid) {
      try { host.insertBefore(bar, grid); } catch (e) { return bar; }
    }
    refreshBar(bar);

    if (fresh && state.searchFocus && state.search) {
      var input = bar.querySelector('.tgsx-search');
      if (input) {
        setTimeout(function () {
          try {
            input.focus();
            input.setSelectionRange(input.value.length, input.value.length);
          } catch (e) { }
        }, 0);
      }
    }
    return bar;
  }

  /* ================= 9.4 等级信息面板 =================
     等级表：总股（活股）≥ LEVEL_TH[i] 即 i 级；低于 Lv1 门槛记 Lv0（退市名单里的标 ST1/ST2/ST3）。
     左边「离降级」= 总股 − 本级门槛（还能掉多少股），右边「距升级」= 下一级门槛 − 总股。
     总股 / 官方等级取 chara/{cid} 的 Total / Level / Name；面板显示当前页（筛后）的圣殿，
     翻页 / 筛选 / 排序变化后按卡片重建。 */
  var LEVEL_TH = [0, 7500, 9750, 12675, 16478, 21421, 27847, 36202, 47062, 61180,
    79534, 103394, 134413, 174736, 227157, 295304, 383895, 499063, 648782, 843416, 1096441];
  var LV_NAMES = { 0: 'Lv0' };
  (function () { for (var z = 1; z <= 20; z++) LV_NAMES[z] = 'Lv' + z; })();
  var lvInfoCache = {};   /* cid → { t, lv, name, st }（st = chara.ZeroCount 退市档位；flushAll 清空） */

  function levelOfTotal(t) {
    var lv = 0;
    for (var i = 1; i < LEVEL_TH.length; i++) { if (t >= LEVEL_TH[i]) lv = i; }
    return lv;
  }
  function escHtml(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function lvPanel() {
    var el = document.getElementById('tgsx-lvpanel');
    return el && document.body.contains(el) ? el : null;
  }
  function lvPanelCards() {
    var grid = activeGrid();
    var out = [];
    if (!grid) return out;
    var all = grid.querySelectorAll('#tg-temple');
    for (var i = 0; i < all.length; i++) {
      var cid = all[i].getAttribute('data-character-id');
      if (cid) out.push(String(cid));
    }
    return out;
  }

  function resolveLvInfo(cid, cb) {
    var c = lvInfoCache[cid];
    if (c) { cb(c); return; }
    apiGet('chara/' + cid, function (d) {
      var v = d && d.State === 0 ? d.Value : null;
      var t = v ? (Number(v.Total) || 0) : -1;
      var olv = v ? (Number(v.Level) || 0) : 0;
      var name = v ? (v.Name || '') : '';
      var lv = t < 0 ? -1 : (olv > 0 ? Math.min(20, olv) : levelOfTotal(t));
      var st = v ? Math.max(0, Math.min(3, Number(v.ZeroCount) || 0)) : 0;
      var info = { t: t, lv: lv, name: name, st: st };
      lvInfoCache[cid] = info;
      cb(info);
    });
  }

  function lvRowHtml(cid, it) {
    var name = (it && it.Name) || ('#' + cid);
    var clv = it && it.CharacterLevel != null ? Number(it.CharacterLevel) : NaN;
    var lvTxt = clv > 0 ? ('Lv' + clv) : (clv === 0 ? 'Lv0' : '…');
    return '<div class="tgsx-lvrow" data-cid="' + escapeAttr(cid) + '">' +
      '<div class="tgsx-lvrow-head"><span class="tgsx-lvbadge' + (clv === 0 ? ' st' : '') + '">' + lvTxt + '</span>' +
      '<span class="tgsx-lvname">' + escHtml(name) + '</span>' +
      '<span class="tgsx-lvtotal">…</span></div>' +
      '<div class="tgsx-lvbar"><i style="width:0"></i></div>' +
      '<div class="tgsx-lvrow-foot"><span class="tgsx-lvdown">…</span><span class="tgsx-lvup">…</span></div>' +
      '</div>';
  }

  function fillLvRow(row, c, it) {
    if (!row || !document.body.contains(row)) return;
    var nameEl = row.querySelector('.tgsx-lvname');
    var badgeEl = row.querySelector('.tgsx-lvbadge');
    var totalEl = row.querySelector('.tgsx-lvtotal');
    var downEl = row.querySelector('.tgsx-lvdown');
    var upEl = row.querySelector('.tgsx-lvup');
    var barEl = row.querySelector('.tgsx-lvbar i');
    if (!totalEl || !downEl || !upEl) return;
    if (c.name && nameEl && /^#\d+$/.test(nameEl.textContent || '')) nameEl.textContent = c.name;
    if (c.t < 0 || c.lv < 0) {
      totalEl.textContent = '总股未知';
      downEl.textContent = '—';
      upEl.textContent = '—';
      return;
    }
    var lv = Math.max(0, Math.min(20, c.lv));
    var total = c.t;
    var st = Number(c.st) || (it ? stTierOf(it) : 0);
    if (badgeEl) {
      badgeEl.textContent = lv > 0 ? LV_NAMES[lv] : (st ? ('ST' + st) : 'Lv0');
      if (lv > 0) badgeEl.classList.remove('st'); else badgeEl.classList.add('st');
    }
    totalEl.textContent = '总股 ' + fmt(total);
    var thLow = LEVEL_TH[lv];
    var thHigh = lv < 20 ? LEVEL_TH[lv + 1] : null;
    if (lv === 0) {
      downEl.textContent = st ? ('已进入 ST' + st + ' 档') : '未达 Lv1';
      downEl.classList.add('st');
    } else {
      downEl.textContent = '离降级 ' + fmt(total - thLow) + ' 股';
      downEl.classList.remove('st');
    }
    if (thHigh === null) {
      upEl.textContent = '已满级';
    } else {
      upEl.textContent = '距 ' + (LV_NAMES[lv + 1] || ('Lv' + (lv + 1))) + ' 还差 ' + fmt(thHigh - total) + ' 股';
    }
    var pct = thHigh ? (total - thLow) / (thHigh - thLow) : 1;
    pct = Math.max(0, Math.min(1, pct));
    if (barEl) barEl.style.width = (pct * 100).toFixed(1) + '%';
  }

  function buildLvPanel(panel, force) {
    if (!panel) return;
    var listEl = panel.querySelector('.tgsx-lvpanel-list');
    var headB = panel.querySelector('.tgsx-lvpanel-head b');
    if (!listEl) return;
    var cids = lvPanelCards();
    var sig = cids.join(',');
    if (!force && panel.__tgsxSig === sig) return;
    panel.__tgsxSig = sig;
    if (headB) headB.textContent = '等级信息 · 本页 ' + cids.length + ' 座圣殿';
    listEl.innerHTML = '';
    if (!cids.length) {
      listEl.innerHTML = '<div class="tgsx-lvpanel-empty">当前页没有圣殿</div>';
      return;
    }
    var rows = [];
    for (var i = 0; i < cids.length; i++) {
      var cid = cids[i];
      var it = (state.full && state.full.itemMap && state.full.itemMap[cid]) || null;
      var div = document.createElement('div');
      div.innerHTML = lvRowHtml(cid, it);
      var row = div.firstChild;
      listEl.appendChild(row);
      rows.push({ cid: cid, it: it, row: row });
    }
    /* 逐个补全总股 / 官方等级：最多 6 个并发 */
    var idx = 0, running = 0;
    function next() {
      while (running < 6 && idx < rows.length) {
        (function (job) {
          running++;
          resolveLvInfo(job.cid, function (c) {
            running--;
            if (!document.body.contains(panel)) return;
            if (panel.__tgsxSig !== sig) return;        /* 已翻页重建 → 旧回调不写 */
            var liveIt = (state.full && state.full.itemMap && state.full.itemMap[job.cid]) || job.it;
            fillLvRow(job.row, c, liveIt);
            next();
          });
        })(rows[idx++]);
      }
    }
    next();
  }

  function openLvInfo() {
    var old = lvPanel();
    if (old) {
      if (old.parentNode) old.parentNode.removeChild(old);
      refreshBar();
      return;
    }
    var panel = document.createElement('div');
    panel.id = 'tgsx-lvpanel';
    panel.innerHTML =
      '<div class="tgsx-lvpanel-head"><b>等级信息 · 本页 …</b>' +
      '<span class="tgsx-lvclose" title="关闭">×</span></div>' +
      '<div class="tgsx-lvpanel-note">等级表：总股 ≥ 7,500 为 Lv1、≥ 9,750 升 Lv2、≥ 12,675 升 Lv3……低于 Lv1 门槛记为 Lv0（退市名单里的标 ST1/ST2/ST3）。' +
      '左边是离降级还剩多少股，右边是距下一级还差多少股。翻页 / 筛选后自动刷新。</div>' +
      '<div class="tgsx-lvpanel-list"></div>';
    document.body.appendChild(panel);
    panel.querySelector('.tgsx-lvclose').addEventListener('click', function () {
      if (panel.parentNode) panel.parentNode.removeChild(panel);
      refreshBar();
    });
    buildLvPanel(panel, true);
    refreshBar();
  }

  function syncLvPanel() {
    var panel = lvPanel();
    if (!panel) return;
    buildLvPanel(panel, false);
  }

  function clearLvInfoCache() {
    for (var k in lvInfoCache) { if (Object.prototype.hasOwnProperty.call(lvInfoCache, k)) delete lvInfoCache[k]; }
    var p = lvPanel();
    if (p) p.__tgsxSig = '';
  }

  /* ================= 9.5 我的持股缓存（补塔 / 献祭面板共用） ================= */
  function loadHoldAll(cb, force) {
    var h = state.hold;
    cb = cb || function () { };
    if (!force && h.items && h.key === state.username && Date.now() - h.time < HOLD_TTL) { cb(true, h.items); return; }
    if (h.loading) { h.q.push(cb); return; }
    if (!force && Date.now() < h.failT) { cb(false, []); return; }
    h.loading = true;
    h.q = [cb];

    function finish(ok, items) {
      h.loading = false;
      if (ok) { h.key = state.username; h.items = items; h.time = Date.now(); h.failT = 0; }
      else { h.failT = Date.now() + 60000; }
      var q = h.q; h.q = [];
      for (var i = 0; i < q.length; i++) { try { q[i](ok, items || []); } catch (e) { } }
    }
    function start(name) {
      /* 分页并发（与星光碎片弹窗共用 fetchHoldPages），比原来一页一页拉快得多 */
      fetchHoldPages(name, function (ok, items) { finish(ok, items); });
    }
    if (state.username) { start(state.username); return; }
    apiGet('chara/user/assets', function (d) {
      var name = d && d.State === 0 && d.Value ? (d.Value.Name || '') : '';
      if (!name) { finish(false, []); return; }
      state.username = name;
      start(name);
    });
  }

  function avaHtml(it) {
    var src = String((it && it.Icon) || '');
    if (src.indexOf('//') === 0) src = 'https:' + src;
    else if (src && src.charAt(0) === '/') src = 'https://tinygrail.com' + src;
    return '<img class="tgsx-ava" src="' + escapeAttr(src) + '" alt="" loading="lazy" onerror="this.style.visibility=\'hidden\'">';
  }
  function closeAnyPanel() {
    try { closeFixPanel(); } catch (e) { }
    try { closeSacPanel(); } catch (e2) { }
  }
  void closeAnyPanel;

  /* ================= 9.6 一键补塔 =================
     流程：必须先等级筛选（state.lvl > 0，ST 档 / 不限会提示）→
     找出该等级下所有受损的塔、按受损度从高到低排（未受损的塔隐藏，fixOn 接管列表）→
     面板选补到多少 / 勾选要消耗的持股（按可用全部）→ 预览合计消耗与补入点数 →
     确认后按「受损最重的塔先补」依次 POST magic/stardust/{碎片}/{塔}/{数量}/false */
  var fixUI = null;

  function damagedListOf() {
    var data = dataset();
    var arr = [];
    if (data) {
      for (var i = 0; i < data.length; i++) {
        var it = data[i];
        var a = Number(it.Assets) || 0, s = Number(it.Sacrifices) || 0;
        if (s > 0 && a < s) {
          arr.push({ it: it, cid: cidOf(it), miss: s - a, cap: s - a, sev: (s - a) / s, refine: Number(it.Refine) || 0 });
        }
      }
      arr.sort(function (x, y) { return (y.sev - x.sev) || (y.miss - x.miss); });
    }
    return arr;
  }

  function closeFixPanel() {
    var old = document.getElementById('tgsx-fixpop');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    fixUI = null;
  }
  function cancelFix() {
    closeFixPanel();
    if (state.fixOn) {
      state.fixOn = false;
      refreshBar();
      reloadList();
    } else {
      refreshBar();
    }
  }

  function startFix() {
    if (state.lvl < 0) {
      setHint('当前是 ST' + (-state.lvl) + ' 档筛选：补塔只对 Lv 筛选生效，请先选一个 Lv');
      return;
    }
    if (state.lvl <= 0) {
      setHint('请先等级筛选（选一个等级），否则一键补塔容易失败');
      return;
    }
    if (!state.username) {
      apiGet('chara/user/assets', function (d) {
        var name = d && d.State === 0 && d.Value ? (d.Value.Name || '') : '';
        if (!name) { setHint('拿不到用户名，先翻一页圣殿列表再试'); return; }
        state.username = name;
        startFix();
      });
      return;
    }
    if (state.fetching || !state.full) {
      state.fixPending = true;
      setHint('一键补塔：正在扫描全部圣殿…', 0);
      if (!state.fetching) kickLoad(state.username);
      kickLoad(state.username, function (ok) {
        if (!state.fixPending) return;
        state.fixPending = false;
        if (ok && state.full) openFixPanel();
        else setHint('全部圣殿还没拉到，点「↻ 刷新」重试后再开一键补塔');
      });
      return;
    }
    openFixPanel();
  }

  function openFixPanel() {
    closeFixPanel();
    var list = damagedListOf();
    if (!list.length) {
      state.fixOn = false;
      setHint('Lv' + state.lvl + ' 下没有受损的圣殿，无需补塔');
      refreshBar();
      return;
    }
    state.fixOn = true;
    refreshBar();
    reloadList();

    var hasRef10 = false;
    for (var i = 0; i < list.length; i++) if (list[i].refine >= 10) { hasRef10 = true; break; }

    var root = document.createElement('div');
    root.id = 'tgsx-fixpop';
    root.innerHTML =
      '<div class="tgs-fix-box">' +
        '<div class="tgs-fix-head"><span>一键补塔 · Lv' + state.lvl + ' · 受损 ' + list.length + ' 座</span>' +
          '<span class="tgs-fix-close" title="关闭">×</span></div>' +
        '<div class="tgs-fix-sub">已按受损度从高到低排序（受损最重的塔先补），未受损的塔已在列表隐藏。' +
          (hasRef10 ? '检测到精炼 +10 及以上的圣殿，可选择是否跳过。' : '') +
          '消耗规则：碎片等级 ≥ 塔角色等级−1 时 1 股 = 1 点；低 2 级 ÷2、低 3 级 ÷4……最低 1/32。</div>' +
        '<div class="tgs-fix-body"></div>' +
        '<div class="tgs-fix-foot">' +
          '<div class="tgs-fix-info">…</div>' +
          '<div class="tgs-fix-btn cancel">取消</div>' +
          '<div class="tgs-fix-btn ok disabled">确认补塔</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(root);

    fixUI = {
      root: root, all: list, temples: list.slice(), target: 0, hasRef10: hasRef10, skipRef10: false,
      allHold: [], holdErr: false, holdLv: Math.max(0, (state.lvl || 1) - 1),
      holdSort: 'amt', selT: {}, sel: {}, order: [], running: false, plan: null, mode: 'edit',
      loaded: false
    };
    for (var j = 0; j < list.length; j++) fixUI.selT[list[j].cid] = 1;

    root.querySelector('.tgs-fix-close').addEventListener('click', cancelFix);
    root.querySelector('.tgs-fix-btn.cancel').addEventListener('click', cancelFix);
    root.querySelector('.tgs-fix-btn.ok').addEventListener('click', function () {
      if (!fixUI || fixUI.running) return;
      if (fixUI.mode === 'confirm') runFix(fixUI.plan);
      else openFixConfirm();
    });
    bindFixEvents(root);
    renderFixAll();
    updateFixInfo();

    loadHoldAll(function (ok, items) {
      if (!fixUI || !document.body.contains(fixUI.root)) return;
      var arr = [];
      if (ok && items) {
        for (var k = 0; k < items.length; k++) if ((Number(items[k].UserAmount) || 0) > 0) arr.push(items[k]);
      }
      fixUI.allHold = arr;
      fixUI.holdErr = !ok;
      fixUI.loaded = true;
      if (fixUI.mode === 'edit') renderFixAll();
      updateFixInfo();
    }, false);
  }

  function filteredFixHold() {
    if (!fixUI) return [];
    var list = fixUI.allHold || [], out = [];
    for (var i = 0; i < list.length; i++) {
      var h = list[i];
      if (fixUI.holdLv > 0 && (Number(h.Level) || 0) !== fixUI.holdLv) continue;
      if (fixUI.holdLv < 0 && stTierOf(h) !== -fixUI.holdLv) continue;
      out.push(h);
    }
    var asc = fixUI.holdSort === 'amtAsc';
    out.sort(function (x, y) {
      var a = Number(x.UserAmount) || 0, b = Number(y.UserAmount) || 0;
      if (a !== b) return asc ? (a - b) : (b - a);
      return (Number(y.Level) || 0) - (Number(x.Level) || 0);
    });
    return out;
  }

  function fixApplyTarget(target) {
    if (!fixUI) return;
    fixUI.target = target || 0;
    var out = [], src = fixUI.all || [];
    for (var i = 0; i < src.length; i++) {
      var t = src[i];
      var a = Number(t.it.Assets) || 0, s = Number(t.it.Sacrifices) || 0;
      var cap = fixUI.target ? Math.max(0, Math.min(fixUI.target, s) - a) : Math.max(0, s - a);
      if (cap <= 0) continue;
      out.push({ it: t.it, cid: t.cid, miss: t.miss, cap: cap, sev: t.sev, refine: t.refine });
    }
    fixUI.temples = out;
    fixUI.selT = {};
    for (var j = 0; j < out.length; j++) fixUI.selT[out[j].cid] = 1;
    renderFixAll();
    updateFixInfo();
  }

  function applyFixTempleSel() {
    if (!fixUI) return;
    var body = fixUI.root.querySelector('.tgs-fix-body');
    if (!body) return;
    var rows = body.querySelectorAll('.tgs-fix-trow');
    var sel = 0;
    for (var i = 0; i < rows.length; i++) {
      var cid = rows[i].getAttribute('data-cid');
      var on = !!fixUI.selT[cid];
      var ref = Number(rows[i].getAttribute('data-refine')) || 0;
      var skip = fixUI.skipRef10 && ref >= 10;
      if (rows[i].classList.contains('off') !== !on) rows[i].classList.toggle('off', !on);
      if (rows[i].classList.contains('skipped') !== skip) rows[i].classList.toggle('skipped', skip);
      var cb = rows[i].querySelector('input.tgs-fix-tsel');
      if (cb && cb.checked !== on) cb.checked = on;
      if (on && !skip) sel++;
    }
    var will = body.querySelector('.tgs-fix-will');
    if (will) will.textContent = String(sel);
    updateFixInfo();
  }

  function fixSelHold(id, on) {
    if (!fixUI) return;
    var h = null, list = fixUI.allHold || [];
    for (var i = 0; i < list.length; i++) if (cidOf(list[i]) === id) { h = list[i]; break; }
    if (!h) return;
    if (on) {
      if (!(Number(h.UserAmount) > 0) || fixUI.sel[id]) return;
      fixUI.sel[id] = h;
      fixUI.order.push(id);
    } else {
      if (!fixUI.sel[id]) return;
      delete fixUI.sel[id];
      fixUI.order = fixUI.order.filter(function (x) { return x !== id; });
    }
    var row = fixUI.root.querySelector('.tgs-fix-hrow[data-id="' + id + '"]');
    if (row) {
      if (row.classList.contains('sel') !== on) row.classList.toggle('sel', on);
      var cb = row.querySelector('input.tgs-fix-hsel');
      if (cb && cb.checked !== on) cb.checked = on;
    }
    updateFixInfo();
  }

  function bindFixEvents(root) {
    if (root.__tgsxFixBound) return;
    root.__tgsxFixBound = true;
    root.addEventListener('click', function (e) {
      if (!fixUI || fixUI.running) return;
      var t = e.target;
      if (!t || !t.closest) return;
      var el = t.closest('.tgs-fix-selall');
      if (el) {
        var fa = el.getAttribute('data-fix-sel');
        if (fa) {
          var onA = fa === 'all';
          for (var i = 0; i < fixUI.temples.length; i++) {
            if (onA) fixUI.selT[fixUI.temples[i].cid] = 1;
            else delete fixUI.selT[fixUI.temples[i].cid];
          }
          applyFixTempleSel();
          return;
        }
        var fh = el.getAttribute('data-fix-hsel');
        if (fh) {
          var onH = fh === 'all';
          var cur = filteredFixHold();
          var curIds = {};
          for (var j = 0; j < cur.length; j++) {
            var idj = cidOf(cur[j]);
            curIds[idj] = 1;
            if (onH) {
              if (!fixUI.sel[idj]) { fixUI.sel[idj] = cur[j]; fixUI.order.push(idj); }
            } else {
              if (fixUI.sel[idj]) delete fixUI.sel[idj];
            }
          }
          if (!onH) fixUI.order = fixUI.order.filter(function (x) { return !curIds[x]; });
          renderFixAll();
          updateFixInfo();
          return;
        }
      }
      el = t.closest('.tgs-fix-tchip');
      if (el) { fixApplyTarget(parseInt(el.getAttribute('data-target'), 10) || 0); return; }
      el = t.closest('.tgs-fix-hchip');
      if (el) {
        fixUI.holdSort = fixUI.holdSort === 'amt' ? 'amtAsc' : 'amt';
        renderFixAll();
        updateFixInfo();
        return;
      }
      if (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'OPTION') return;
      el = t.closest('.tgs-fix-trow');
      if (el) {
        var cid = el.getAttribute('data-cid');
        if (fixUI.selT[cid]) delete fixUI.selT[cid]; else fixUI.selT[cid] = 1;
        applyFixTempleSel();
        return;
      }
      el = t.closest('.tgs-fix-hrow');
      if (el) {
        var hid = el.getAttribute('data-id');
        fixSelHold(hid, !fixUI.sel[hid]);
        return;
      }
    });
    root.addEventListener('change', function (e) {
      if (!fixUI || fixUI.running) return;
      var t = e.target;
      if (!t) return;
      if (t.classList && t.classList.contains('tgs-fix-tsel')) {
        var row = t.closest && t.closest('.tgs-fix-trow');
        if (!row) return;
        var cid = row.getAttribute('data-cid');
        if (t.checked) fixUI.selT[cid] = 1; else delete fixUI.selT[cid];
        applyFixTempleSel();
        return;
      }
      if (t.classList && t.classList.contains('tgs-fix-hsel')) {
        var hr = t.closest && t.closest('.tgs-fix-hrow');
        if (!hr) return;
        fixSelHold(hr.getAttribute('data-id'), !!t.checked);
        return;
      }
      if (t.id === 'tgsx-fix-hlv') {
        fixUI.holdLv = parseInt(t.value, 10) || 0;
        renderFixAll();
        updateFixInfo();
        return;
      }
      if (t.id === 'tgsx-fix-skipref') {
        fixUI.skipRef10 = !!t.checked;
        renderFixAll();
        updateFixInfo();
        return;
      }
      if (t.classList && t.classList.contains('tgs-fix-tinput')) {
        var tv = parseInt(t.value, 10);
        if (tv > 0) fixApplyTarget(tv);
        return;
      }
    });
  }

  function renderFixAll() {
    if (!fixUI) return;
    var body = fixUI.root.querySelector('.tgs-fix-body');
    if (!body) return;
    var ref10 = 0, i;
    for (i = 0; i < fixUI.temples.length; i++) if (fixUI.temples[i].refine >= 10) ref10++;
    var rows = '', willFix = 0;
    for (i = 0; i < fixUI.temples.length; i++) {
      var t = fixUI.temples[i];
      var skip = fixUI.skipRef10 && t.refine >= 10;
      var on = !!fixUI.selT[t.cid];
      if (on && !skip) willFix++;
      rows += '<div class="tgs-fix-trow' + (on ? '' : ' off') + (skip ? ' skipped' : '') +
          '" data-cid="' + escapeAttr(t.cid) + '" data-refine="' + (t.refine || 0) + '">' +
        '<input type="checkbox" class="tgs-fix-tsel"' + (on ? ' checked' : '') + '>' +
        avaHtml(t.it) +
        '<span class="tgs-fix-rank">' + (i + 1) + '</span>' +
        '<span class="tgs-fix-tname">' + escapeAttr(t.it.Name || ('#' + t.cid)) + '</span>' +
        (t.refine >= 10 ? '<span class="tgs-fix-refine" title="精炼等级">精炼+' + t.refine + '</span>' : '') +
        '<span class="tgs-fix-tmiss">缺 ' + fmt(t.cap) + '</span></div>';
    }
    var tchips = '';
    var tpresets = [[0, '补满上限'], [250, '250'], [500, '500'], [1000, '1000']];
    for (var pi = 0; pi < tpresets.length; pi++) {
      tchips += '<span class="tgs-fix-tchip' + (fixUI.target === tpresets[pi][0] ? ' on' : '') +
        '" data-target="' + tpresets[pi][0] + '">' + tpresets[pi][1] + '</span>';
    }
    var html = '<div class="tgs-fix-sect">受损圣殿 · 将补 <b class="tgs-fix-will">' + willFix + '</b> / ' +
      fixUI.temples.length + ' 座' +
      '<span class="tgs-fix-selall" data-fix-sel="all">全选</span>' +
      '<span class="tgs-fix-selall" data-fix-sel="none">全不选</span></div>' +
      '<div class="tgs-fix-target">补到：' + tchips +
      '<input class="tgs-fix-tinput" type="number" min="1" placeholder="自定义" value="' +
        (fixUI.target > 0 && [0, 250, 500, 1000].indexOf(fixUI.target) < 0 ? fixUI.target : '') + '"></div>' + rows;
    if (fixUI.hasRef10) {
      html += '<label class="tgs-fix-opt"><input type="checkbox" id="tgsx-fix-skipref"' +
        (fixUI.skipRef10 ? ' checked' : '') + '> 不补精炼+10及以上的圣殿（共 ' + ref10 + ' 座，勾选后跳过）</label>';
    }
    html += '<div class="tgs-fix-sect">星光碎片 · 我的持股（勾选要消耗的，按可用全部充能）</div>';

    var lvSet = {};
    for (i = 0; i < fixUI.allHold.length; i++) {
      var zl = Number(fixUI.allHold[i].Level) || 0;
      if (zl > 0) lvSet[zl] = 1;
    }
    var lvs = Object.keys(lvSet).map(Number);
    if (fixUI.holdLv > 0 && lvs.indexOf(fixUI.holdLv) < 0) lvs.push(fixUI.holdLv);
    lvs.sort(function (a, b) { return b - a; });
    var selOpt = '<select id="tgsx-fix-hlv"><option value="0"' + (fixUI.holdLv === 0 ? ' selected' : '') +
      '>等级不限</option>';
    for (i = 0; i < lvs.length; i++) {
      selOpt += '<option value="' + lvs[i] + '"' + (fixUI.holdLv === lvs[i] ? ' selected' : '') + '>Lv=' + lvs[i] + '</option>';
    }
    selOpt += '<option disabled>──────</option>';
    for (i = 1; i <= 3; i++) {
      selOpt += '<option value="-' + i + '"' + (fixUI.holdLv === -i ? ' selected' : '') + '>ST' + i + '</option>';
    }
    selOpt += '</select>';
    html += '<div class="tgs-fix-hsortbar">排序：' +
      '<span class="tgs-fix-hchip' + (fixUI.holdSort === 'amtAsc' ? '' : ' on') +
        '" data-sort="amt" title="点一下切换 可用 多→少 / 少→多">' +
        (fixUI.holdSort === 'amtAsc' ? '可用 少→多 ⇅' : '可用 多→少 ⇅') + '</span>' +
      '<span class="tgs-fix-hlvwrap">筛选：' + selOpt +
      '<span class="tgs-fix-selall" data-fix-hsel="all">全选当前</span>' +
      '<span class="tgs-fix-selall" data-fix-hsel="none">清空</span></span></div>' +
      '<div id="tgsx-fix-hold"></div>';
    body.innerHTML = html;

    var holdBox = body.querySelector('#tgsx-fix-hold');
    if (!fixUI.loaded) {
      holdBox.innerHTML = '<div class="tgs-fix-empty">加载持股中…</div>';
    } else if (!fixUI.allHold.length) {
      holdBox.innerHTML = '<div class="tgs-fix-empty">' +
        (fixUI.holdErr ? '持股加载失败，请刷新重试' : '没有可用持股（可用股 &gt; 0），无法补塔') + '</div>';
    } else {
      var list = filteredFixHold();
      if (!list.length) {
        holdBox.innerHTML = '<div class="tgs-fix-empty">没有符合筛选条件的持股，放宽筛选试试</div>';
      } else {
        var html2 = '', maxRows = 400;
        for (i = 0; i < list.length && i < maxRows; i++) {
          var h = list[i];
          var id = cidOf(h);
          var on2 = !!fixUI.sel[id];
          var hlv = Number(h.Level) || 0;
          var st = stTierOf(h);
          html2 += '<div class="tgs-fix-hrow' + (on2 ? ' sel' : '') + '" data-id="' + escapeAttr(id) + '">' +
            '<input type="checkbox" class="tgs-fix-hsel"' + (on2 ? ' checked' : '') + '>' +
            avaHtml(h) +
            '<span class="tgs-fix-hname">' + escapeAttr(h.Name || ('#' + id)) +
              (hlv ? ' <small>Lv' + hlv + '</small>' : '') +
              (st ? ' <span class="tgs-fix-st st' + st + '">ST' + st + '</span>' : '') + '</span>' +
            '<span class="tgs-fix-hamt">可用 ' + fmt(h.UserAmount) + '</span></div>';
        }
        if (list.length > maxRows) {
          html2 += '<div class="tgs-fix-empty">…… 还有 ' + fmt(list.length - maxRows) + ' 个，请用上方筛选缩小范围</div>';
        }
        holdBox.innerHTML = html2;
      }
    }
  }

  function computeFixPlan() {
    var temples = [], i;
    if (!fixUI) return { moves: [], total: 0, totalAmt: 0, temples: [] };
    for (i = 0; i < fixUI.temples.length; i++) {
      var t = fixUI.temples[i];
      if (fixUI.skipRef10 && t.refine >= 10) continue;
      if (!fixUI.selT[t.cid]) continue;
      temples.push({ cid: t.cid, it: t.it, cap: t.cap, lv: Math.max(0, Number(t.it.CharacterLevel) || 0) });
    }
    var remainCap = [];
    for (i = 0; i < temples.length; i++) remainCap[i] = temples[i].cap;
    var moves = [], total = 0, totalAmt = 0;
    for (var k = 0; k < fixUI.order.length; k++) {
      var h = fixUI.sel[fixUI.order[k]];
      if (!h) continue;
      var remain = Number(h.UserAmount) || 0;
      var srcLv = Number(h.Level) || 0;
      for (var j = 0; j < temples.length && remain > 0; j++) {
        if (remainCap[j] <= 0) continue;
        var tp = temples[j];
        var dk = tp.lv - srcLv - 1;
        if (dk < 0) dk = 0;
        if (dk > 5) dk = 5;
        var unit = Math.pow(2, dk);
        var give = Math.min(remain, remainCap[j] * unit);
        var gain = Math.floor(give / unit);
        if (gain <= 0) continue;
        moves.push({ from: h, to: tp, amt: give, gain: gain });
        remainCap[j] -= gain;
        remain -= give;
        total += gain;
        totalAmt += give;
      }
    }
    return { moves: moves, total: total, totalAmt: totalAmt, temples: temples };
  }

  function updateFixInfo() {
    if (!fixUI) return;
    if (fixUI.mode === 'run') return;
    var info = fixUI.root.querySelector('.tgs-fix-info');
    var okBtn = fixUI.root.querySelector('.tgs-fix-btn.ok');
    if (!info || !okBtn) return;
    if (fixUI.mode === 'confirm') {
      if (okBtn.classList.contains('disabled')) okBtn.classList.remove('disabled');
      okBtn.textContent = '确认执行';
      return;
    }
    var selT = 0, capTotal = 0;
    for (var i = 0; i < fixUI.temples.length; i++) {
      var t = fixUI.temples[i];
      if (fixUI.skipRef10 && t.refine >= 10) continue;
      if (!fixUI.selT[t.cid]) continue;
      selT++; capTotal += t.cap;
    }
    okBtn.textContent = '确认补塔';
    if (!selT) {
      info.innerHTML = '共 ' + fixUI.temples.length + ' 座受损，但<b>没有勾选任何圣殿</b> —— 在上面的列表里点选要补的塔';
      if (!okBtn.classList.contains('disabled')) okBtn.classList.add('disabled');
      return;
    }
    if (!fixUI.order.length) {
      info.innerHTML = '共 ' + fixUI.temples.length + ' 座受损（所选缺口合计 <b>' + fmt(capTotal) +
        '</b> 点固定资产）· 请勾选要消耗的星光碎片';
      if (!okBtn.classList.contains('disabled')) okBtn.classList.add('disabled');
      return;
    }
    var plan = computeFixPlan();
    var remain = Math.max(0, capTotal - plan.total);
    info.innerHTML = '已选 <b>' + fixUI.order.length + '</b> 个星光碎片 · 消耗 <b>' + fmt(plan.totalAmt) +
      '</b> 股 → 补入 <b>' + fmt(plan.total) + '</b> 点 · 距补满还差 <b>' + fmt(remain) + '</b> 点' +
      '（受损最重的塔先补；低 2 级及以上每级减半，最低 1/32）';
    if (plan.moves.length) { if (okBtn.classList.contains('disabled')) okBtn.classList.remove('disabled'); }
    else if (!okBtn.classList.contains('disabled')) okBtn.classList.add('disabled');
  }

  function openFixConfirm() {
    if (!fixUI) return;
    var plan = computeFixPlan();
    if (!plan.moves.length) { setHint('所选星光碎片没有可补的数量'); return; }
    fixUI.mode = 'confirm';
    fixUI.plan = plan;
    var rows = '', n = plan.moves.length;
    for (var i = 0; i < n && i < 30; i++) {
      var mv = plan.moves[i];
      rows += '<div>「' + escapeAttr(mv.from.Name || ('#' + cidOf(mv.from))) + '」→「' +
        escapeAttr(mv.to.it.Name || ('#' + mv.to.cid)) + '」<b>' + fmt(mv.amt) + '</b> 股 → 补 <b>' +
        fmt(mv.gain) + '</b> 点</div>';
    }
    if (n > 30) rows += '<div style="color:#aaa">…… 其余 ' + (n - 30) + ' 次补塔（计入合计）</div>';
    var body = fixUI.root.querySelector('.tgs-fix-body');
    body.innerHTML = '<div class="tgs-fix-sect">确认一键补塔</div>' +
      '<div style="font-size:12px;color:#666;line-height:1.8">等级筛选 Lv' + state.lvl +
        (fixUI.skipRef10 ? ' · 已跳过精炼+10及以上的圣殿' : '') + ' · 共 <b style="color:#d24545">' +
        plan.temples.length + '</b> 座受损塔，预计补 <b style="color:#d24545">' + fmt(plan.total) +
        '</b> 点固定资产（消耗 ' + fmt(plan.totalAmt) + ' 股，' + n + ' 次补塔）</div>' +
      '<div class="tgs-fix-plan">' + rows + '</div>' +
      '<div style="font-size:11px;color:#999;line-height:1.6">执行中请勿关闭页面；每座塔按剩余缺口依次充能，失败会跳过并汇报。</div>';
    fixUI.root.querySelector('.tgs-fix-info').innerHTML = '确认后开始按顺序补塔';
    updateFixInfo();
  }

  function runFix(plan) {
    if (!fixUI || fixUI.running || !plan) return;
    fixUI.running = true;
    fixUI.mode = 'run';
    var body = fixUI.root.querySelector('.tgs-fix-body');
    var info = fixUI.root.querySelector('.tgs-fix-info');
    var okBtn = fixUI.root.querySelector('.tgs-fix-btn.ok');
    if (okBtn) okBtn.style.display = 'none';
    body.innerHTML = '<div class="tgs-fix-sect">补塔执行中…</div>' +
      '<div id="tgsx-fix-prog" style="padding:16px 0;text-align:center;color:#888;font-size:13px">准备中…</div>';
    var i = 0, ok = 0, fail = 0, charged = 0;
    var errs = [];
    var doneRoot = fixUI.root;
    function next() {
      if (!fixUI || fixUI.root !== doneRoot) return;
      if (i >= plan.moves.length) {
        var msg = '补塔完成：成功 ' + ok + ' 次，失败 ' + fail + ' 次，共补充 ' + fmt(charged) + ' 点固定资产';
        if (errs.length) msg += '<br><span style="color:#d24545;font-size:11px">' + escapeAttr(errs.join('；')) + '</span>';
        body.innerHTML = '<div class="tgs-fix-sect">执行结果</div>' +
          '<div style="padding:18px 0;text-align:center;font-size:14px;line-height:1.9">' + msg + '</div>' +
          '<div style="text-align:center;color:#999;font-size:11px">正在刷新圣殿数据…</div>';
        if (info) { info.innerHTML = '补塔完成'; info.style.color = '#3cb371'; }
        fixUI.running = false;
        state.full = null;
        invalidateHold();
        kickLoad(state.username, function () { refreshBar(); decorate(); });
        setTimeout(function () { if (fixUI && fixUI.root === doneRoot) cancelFix(); }, 4000);
        return;
      }
      var mv = plan.moves[i++];
      var el = fixUI.root.querySelector('#tgsx-fix-prog');
      if (el) el.textContent = '执行中 ' + i + ' / ' + plan.moves.length +
        '：「' + (mv.from.Name || '#' + cidOf(mv.from)) + '」→「' + (mv.to.it.Name || '#' + mv.to.cid) + '」' +
        fmt(mv.amt) + ' 股 → 补 ' + fmt(mv.gain) + ' 点';
      if (info) info.innerHTML = '执行中 ' + i + ' / ' + plan.moves.length + ' · 已补 <b>' + fmt(charged) + '</b> 点';
      apiPost('magic/stardust/' + cidOf(mv.from) + '/' + mv.to.cid + '/' + mv.amt + '/false', null, function (d) {
        if (d && d.State === 0) { ok++; charged += mv.gain; }
        else {
          fail++;
          errs.push('「' + (mv.from.Name || '#' + cidOf(mv.from)) + '」→「' +
            (mv.to.it.Name || '#' + mv.to.cid) + '」：' + ((d && d.Message) || '未知错误'));
        }
        setTimeout(next, 350);
      });
    }
    next();
  }

  /* ================= 9.7 一键献祭 =================
     目标：把角色「献祭值」推到 T（建塔线 500 / 二级塔线 2500 / 自定义）。
       · S >= T         → 已达标，无需献祭
       · 0 < S < T      → 先按 2 点固产/股补缺口（此时不涨献祭值），补平后 1 股 = +1 固产 +1 献祭值
       · S = 0 / 未建塔 → 需献祭 T 股
     执行：逐个 POST chara/sacrifice/{角色id}/{数量}/false（资产重组，不可逆）。 */
  var sacUI = null;
  var SAC_TARGETS = [500, 2500];
  var SAC_MIN_BATCH = 100;    /* 献祭值 < 500 时，单次献祭股数系统强制 >= 100 */
  var SAC_FREE_LINE = 500;    /* 达到这个献祭值后不再受最低批量限制 */

  function sacPlan(shares, A, S, T) {
    if (!(T > 0)) return { need: -1, ok: false, mini: false, full: false };
    if (S >= T) return { need: 0, ok: true, done: true, S2: S, A2: A, mini: false, full: false };

    var d = Math.max(0, S - A);          /* 缺口 */
    var s1 = Math.floor(d / 2);          /* 补缺口：1 股 = +2 固产（奇数缺口少补 1 点） */
    var s2 = Math.max(0, T - S);         /* 补平后提献祭值：1 股 = +1 / +1 */
    var need = s1 + s2;
    var mini = false;
    var full = false;

    if (S < SAC_FREE_LINE && need < SAC_MIN_BATCH) {
      if (shares === need) {
        /* 正好用完 → 系统放行，按 need 献 */
      } else if (shares > need) {
        if (shares >= SAC_MIN_BATCH) { need = SAC_MIN_BATCH; mini = true; }
        else { need = shares; full = true; }
      } else {
        return { need: -1, ok: false, reason: '持股不足', mini: false, full: false };
      }
    }
    if (shares < need) return { need: -1, ok: false, reason: '持股不足', mini: mini, full: full };

    var extra = Math.max(0, need - s1);
    var aMid = Math.min(S, A + 2 * s1);
    return {
      need: need, ok: true, mini: mini, full: full, s1: s1, s2: s2,
      S2: S + extra, A2: aMid + extra
    };
  }

  function dropSacPanel() {
    var old = document.getElementById('tgsx-sacpop');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    sacUI = null;
  }
  function closeSacPanel() {
    dropSacPanel();
    refreshBar();
  }
  function startSac() {
    if (!state.username) {
      apiGet('chara/user/assets', function (d) {
        var name = d && d.State === 0 && d.Value ? (d.Value.Name || '') : '';
        if (!name) { setHint('拿不到用户名，先翻一页圣殿列表再试'); return; }
        state.username = name;
        startSac();
      });
      return;
    }
    if (state.fetching || !state.full) {
      state.sacPending = true;
      setHint('一键献祭：正在加载全部圣殿…', 0);
      if (!state.fetching) kickLoad(state.username);
      kickLoad(state.username, function (ok) {
        if (!state.sacPending) return;
        state.sacPending = false;
        if (ok && state.full) openSacPanel();
        else setHint('全部圣殿还没拉到，点「↻ 刷新」重试后再开一键献祭');
      });
      return;
    }
    openSacPanel();
  }

  function openSacPanel() {
    dropSacPanel();
    var root = document.createElement('div');
    root.id = 'tgsx-sacpop';
    root.innerHTML =
      '<div class="tgs-sac-box">' +
        '<div class="tgs-sac-head"><span>一键献祭 · 推到目标献祭值</span><span class="tgs-sac-close" title="关闭">×</span></div>' +
        '<div class="tgs-sac-sub">把持股的「献祭值」推到目标线（建塔 500 / 二级塔 2500 / 自定义）。' +
          '需献祭股数 = floor((献祭值 − 固产) / 2) + (目标 − 献祭值)：先按 2 点固产/股补缺口（此阶段不涨献祭值），补平后 1 股 = +1 固产 +1 献祭值。' +
          '缺口为奇数时少补 1 点，最终固产/献祭值可能是 499/500 —— 献祭值已达标，塔照样成立。<br>' +
          '献祭值 &lt; 500 时系统要求单次 ≥ 100 股：持股正好等于所需 → 可原数献；持股多于所需 → 必须全献或 ≥ 100 股（标 * 为按 100 股估算，标「全献」为不足 100 股只能全献）。' +
          '献祭（资产重组）不可逆。</div>' +
        '<div class="tgs-sac-target">目标献祭值：' +
          SAC_TARGETS.map(function (v) { return '<span class="tgs-sac-chip" data-t="' + v + '">' + v + '</span>'; }).join('') +
          '<span class="tgs-sac-custom">自定义 <input type="number" min="1" step="1" placeholder="如 12500"><span class="tgs-sac-apply">应用</span></span>' +
        '</div>' +
        '<div class="tgs-sac-bar">' +
          '<span class="tgs-sac-btn" data-do="all" title="勾选所有符合目标线（需献祭股数 > 0）的持股">筛选并全选</span>' +
          '<span class="tgs-sac-btn" data-do="clear">清空选择</span>' +
          '<span class="tgs-sac-stat">…</span>' +
        '</div>' +
        '<div class="tgs-sac-body"><div class="tgs-sac-empty">加载持股中…</div></div>' +
        '<div class="tgs-sac-foot">' +
          '<div class="tgs-sac-info">…</div>' +
          '<div class="tgs-sac-btn cancel">取消</div>' +
          '<div class="tgs-sac-btn ok disabled">确认献祭</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(root);

    sacUI = {
      root: root, target: SAC_TARGETS[0], holdings: null, holdErr: false,
      rows: [], rowMap: {}, sel: {}, running: false, confirming: false, loaded: false
    };

    root.querySelector('.tgs-sac-close').addEventListener('click', closeSacPanel);
    root.querySelector('.tgs-sac-btn.cancel').addEventListener('click', closeSacPanel);
    root.querySelector('.tgs-sac-btn.ok').addEventListener('click', function () {
      if (!sacUI || sacUI.running) return;
      if (sacUI.confirming) runSac();
      else openSacConfirm();
    });
    root.querySelectorAll('.tgs-sac-chip').forEach(function (chip) {
      chip.addEventListener('click', function () {
        if (!sacUI) return;
        sacUI.target = parseInt(chip.getAttribute('data-t'), 10) || 0;
        renderSacTargets();
        buildSacRows();
      });
    });
    root.querySelector('.tgs-sac-apply').addEventListener('click', function () {
      if (!sacUI) return;
      var v = parseInt((root.querySelector('.tgs-sac-custom input') || {}).value, 10);
      if (!(v > 0)) { setHint('请输入大于 0 的目标献祭值'); return; }
      sacUI.target = v;
      renderSacTargets();
      buildSacRows();
    });
    root.querySelectorAll('.tgs-sac-bar .tgs-sac-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!sacUI || sacUI.running) return;
        var act = btn.getAttribute('data-do');
        if (act === 'all') {
          var n = 0;
          for (var i = 0; i < sacUI.rows.length; i++) {
            var r = sacUI.rows[i];
            if (r.need > 0) { sacUI.sel[r.cid] = 1; n++; }
          }
          if (!n) setHint('没有符合条件的持股（目标 ' + fmt(sacUI.target) + '）');
          sacUI.confirming = false;
          renderSacList();
          updateSacInfo();
        } else if (act === 'clear') {
          sacUI.sel = {};
          sacUI.confirming = false;
          renderSacList();
          updateSacInfo();
        }
      });
    });

    var body = root.querySelector('.tgs-sac-body');
    body.addEventListener('click', onSacRowClick);
    body.addEventListener('change', onSacCbChange);

    renderSacTargets();
    refreshBar();
    loadHoldAll(function (ok, items) {
      if (!sacUI || !document.body.contains(sacUI.root)) return;
      var arr = [];
      if (ok && items) {
        for (var k = 0; k < items.length; k++) if ((Number(items[k].UserAmount) || 0) > 0) arr.push(items[k]);
      }
      sacUI.holdings = arr;
      sacUI.holdErr = !ok;
      sacUI.loaded = true;
      buildSacRows();
    }, false);
  }

  function renderSacTargets() {
    if (!sacUI) return;
    sacUI.root.querySelectorAll('.tgs-sac-chip').forEach(function (chip) {
      var v = parseInt(chip.getAttribute('data-t'), 10) || 0;
      chip.classList.toggle('on', v === sacUI.target);
    });
  }

  function buildSacRows() {
    if (!sacUI) return;
    var T = sacUI.target;
    var map = (state.full && state.full.itemMap) || {};
    var hs = sacUI.holdings || [];
    var rows = [];
    for (var i = 0; i < hs.length; i++) {
      var h = hs[i];
      var cid = cidOf(h);
      var it = map[cid] || null;
      var A = it ? (Number(it.Assets) || 0) : 0;
      var S = it ? (Number(it.Sacrifices) || 0) : 0;
      var shares = Number(h.UserAmount) || 0;
      var plan = sacPlan(shares, A, S, T);
      rows.push({
        cid: cid, h: h, name: h.Name || ('#' + cid),
        lv: Number(h.Level) || 0, price: h.Current,
        A: A, S: S, shares: shares,
        need: plan.ok ? plan.need : -1,
        mini: !!plan.mini, full: !!plan.full, done: !!plan.done,
        S2: plan.S2, A2: plan.A2
      });
    }
    rows.sort(function (x, y) {
      var xo = x.need > 0 ? 0 : (x.need === 0 ? 2 : 1);
      var yo = y.need > 0 ? 0 : (y.need === 0 ? 2 : 1);
      if (xo !== yo) return xo - yo;
      if (xo === 0 && x.need !== y.need) return x.need - y.need;
      return (y.lv - x.lv) || String(x.cid).localeCompare(String(y.cid));
    });
    sacUI.rows = rows;
    sacUI.sel = {};
    sacUI.confirming = false;
    renderSacList();
    updateSacInfo();
  }

  function renderSacList() {
    if (!sacUI) return;
    var body = sacUI.root.querySelector('.tgs-sac-body');
    if (!body) return;
    if (!sacUI.loaded) {
      body.innerHTML = '<div class="tgs-sac-empty">加载持股中…</div>';
      return;
    }
    if (!sacUI.rows.length) {
      sacUI.rowMap = {};
      body.innerHTML = '<div class="tgs-sac-empty">' +
        (sacUI.holdErr ? '持股加载失败，请刷新重试' : '没有可用持股（可用股 &gt; 0）') + '</div>';
      return;
    }
    var html = '', rowMap = sacUI.rowMap = {};
    for (var i = 0; i < sacUI.rows.length; i++) {
      var r = sacUI.rows[i];
      rowMap[r.cid] = r;
      var cls = r.need > 0 ? '' : (r.need === 0 ? ' done' : ' short');
      var on = !!sacUI.sel[r.cid];
      var priceTxt = (typeof r.price === 'number' && !isNaN(r.price)) ? ('₵' + r.price.toFixed(2)) : '—';
      var needTxt = r.need > 0
        ? ('需 ' + fmt(r.need) + (r.mini ? '*' : '') + (r.full ? '（全献）' : ''))
        : (r.need === 0 ? '已达标' : '持股不足');
      var needTip = r.need > 0
        ? (r.mini ? '献祭值 < 500 时系统要求单次 ≥ 100 股，已按 100 股估算'
          : (r.full ? '持股不足 100 股，必须全献' : ''))
        : '';
      html += '<div class="tgs-sac-row' + cls + (on ? ' sel' : '') + '" data-cid="' + escapeAttr(r.cid) + '">' +
        '<input type="checkbox"' + (on ? ' checked' : '') + (r.need > 0 ? '' : ' disabled') + '>' +
        avaHtml(r.h) +
        '<span class="tgs-sac-name">' + escapeAttr(r.name) +
          (r.lv ? ' <small>Lv' + r.lv + '</small>'
            : ' <small class="st">' + (r.S === 0 ? '未建塔' : 'ST') + '</small>') + '</span>' +
        '<span class="tgs-sac-meta">' + priceTxt + ' · 固产 ' + fmt(r.A) + '/' + fmt(r.S) + '</span>' +
        '<span class="tgs-sac-shares">可用 ' + fmt(r.shares) + '</span>' +
        '<span class="tgs-sac-need"' + (needTip ? ' title="' + needTip + '"' : '') + '>' + needTxt + '</span>' +
        '</div>';
    }
    body.innerHTML = html;
  }

  function onSacCbChange(e) {
    if (!sacUI || sacUI.running) return;
    var cb = e.target;
    if (!cb || cb.tagName !== 'INPUT' || cb.type !== 'checkbox') return;
    var row = cb.closest ? cb.closest('.tgs-sac-row') : null;
    if (!row || !sacUI.root.contains(row)) return;
    var cid = row.getAttribute('data-cid');
    var r = sacUI.rowMap[cid];
    if (!r || !(r.need > 0)) return;
    var on = !!cb.checked;
    if (on) sacUI.sel[cid] = 1; else delete sacUI.sel[cid];
    if (row.classList.contains('sel') !== on) row.classList.toggle('sel', on);
    sacUI.confirming = false;
    updateSacInfo();
  }

  function onSacRowClick(e) {
    if (!sacUI || sacUI.running) return;
    var t = e.target;
    if (t && t.tagName === 'INPUT') return;
    var row = (t && t.closest) ? t.closest('.tgs-sac-row') : null;
    if (!row || !sacUI.root.contains(row)) return;
    var cid = row.getAttribute('data-cid');
    var r = sacUI.rowMap[cid];
    if (!r || !(r.need > 0)) return;
    var on = !sacUI.sel[cid];
    if (on) sacUI.sel[cid] = 1; else delete sacUI.sel[cid];
    if (row.classList.contains('sel') !== on) row.classList.toggle('sel', on);
    var cb = row.querySelector('input[type="checkbox"]');
    if (cb && cb.checked !== on) cb.checked = on;
    sacUI.confirming = false;
    updateSacInfo();
  }

  function sacSelected() {
    var plan = [];
    if (!sacUI) return plan;
    for (var i = 0; i < sacUI.rows.length; i++) {
      var r = sacUI.rows[i];
      if (sacUI.sel[r.cid] && r.need > 0) plan.push(r);
    }
    return plan;
  }

  function updateSacInfo() {
    if (!sacUI) return;
    var okCnt = 0, n = 0, amt = 0;
    for (var i = 0; i < sacUI.rows.length; i++) {
      var r = sacUI.rows[i];
      if (r.need > 0) okCnt++;
      if (sacUI.sel[r.cid] && r.need > 0) { n++; amt += r.need; }
    }
    var stat = sacUI.root.querySelector('.tgs-sac-stat');
    var info = sacUI.root.querySelector('.tgs-sac-info');
    var okBtn = sacUI.root.querySelector('.tgs-sac-btn.ok');
    if (stat) setText(stat, sacUI.loaded ? ('目标 ' + fmt(sacUI.target) + ' · 符合 ' + okCnt + ' / ' + sacUI.rows.length + ' 个') : '加载持股中…');
    if (info && !sacUI.confirming) {
      var txt = '已选 ' + n + ' 个 · 预计献祭 ' + fmt(amt) + ' 股';
      if (info.textContent !== txt) info.textContent = txt;
    }
    if (okBtn) {
      var dis = sacUI.running || n === 0;
      if (okBtn.classList.contains('disabled') !== dis) okBtn.classList.toggle('disabled', dis);
      if (!sacUI.running && !sacUI.confirming) {
        if (okBtn.textContent !== '确认献祭') okBtn.textContent = '确认献祭';
      }
    }
  }

  function openSacConfirm() {
    if (!sacUI) return;
    var plan = sacSelected();
    if (!plan.length) return;
    var total = 0, rows = '';
    for (var i = 0; i < plan.length; i++) total += plan[i].need;
    for (var j = 0; j < plan.length && j < 40; j++) {
      var r = plan[j];
      rows += '<div>「' + escapeAttr(r.name) + '」献祭 <b>' + fmt(r.need) + '</b> 股 → 固产 ' +
        fmt(r.A) + '→<b>' + fmt(r.A2) + '</b> · 献祭值 ' + fmt(r.S) + '→<b>' + fmt(r.S2) +
        '</b>（目标 ' + fmt(sacUI.target) + '）</div>';
    }
    if (plan.length > 40) rows += '<div style="color:#aaa">…… 其余 ' + (plan.length - 40) + ' 个（计入合计）</div>';
    var body = sacUI.root.querySelector('.tgs-sac-body');
    body.innerHTML =
      '<div class="tgs-sac-sect">确认一键献祭</div>' +
      '<div class="tgs-sac-warn">⚠ 献祭（资产重组）不可逆：消耗的股份不会退回，角色的献祭值与塔的固产会永久改变。<br>' +
        '数量是按上面的筛选口径估算的，实际以服务器结算为准 —— 建议先只勾一两个角色试跑，确认数量符合预期再批量。</div>' +
      '<div class="tgs-sac-plan">' + rows + '</div>' +
      '<div class="tgs-sac-total">共 <b>' + plan.length + '</b> 个角色 · 合计献祭 <b>' + fmt(total) + '</b> 股</div>';
    var info = sacUI.root.querySelector('.tgs-sac-info');
    if (info) info.textContent = '确认后开始献祭 · 共 ' + plan.length + ' 个';
    var okBtn = sacUI.root.querySelector('.tgs-sac-btn.ok');
    if (okBtn) {
      if (okBtn.classList.contains('disabled')) okBtn.classList.remove('disabled');
      okBtn.textContent = '确认执行';
    }
    sacUI.confirming = true;
  }

  function runSac() {
    if (!sacUI) return;
    var plan = sacSelected();
    if (!plan.length) return;
    sacUI.running = true;
    var body = sacUI.root.querySelector('.tgs-sac-body');
    var info = sacUI.root.querySelector('.tgs-sac-info');
    var okBtn = sacUI.root.querySelector('.tgs-sac-btn.ok');
    if (okBtn) {
      if (!okBtn.classList.contains('disabled')) okBtn.classList.add('disabled');
      okBtn.textContent = '执行中…';
    }
    body.innerHTML = '<div class="tgs-sac-sect">献祭执行中…</div>' +
      '<div id="tgsx-sac-prog" class="tgs-sac-empty">准备中…</div>';
    var i = 0, ok = 0, fail = 0, charged = 0, errs = [];
    var doneRoot = sacUI.root;
    function next() {
      if (!sacUI || sacUI.root !== doneRoot) return;
      if (i >= plan.length) {
        var msg = '献祭完成：成功 ' + ok + ' 个，失败 ' + fail + ' 个，共献祭 ' + fmt(charged) + ' 股';
        if (errs.length) msg += '<br><span style="color:#d24545;font-size:11px">' + escapeAttr(errs.join('；')) + '</span>';
        body.innerHTML = '<div class="tgs-sac-sect">执行结果</div>' +
          '<div class="tgs-sac-total">' + msg + '</div>' +
          '<div style="text-align:center;color:#999;font-size:11px">正在刷新圣殿数据…</div>';
        if (info) info.textContent = '献祭完成';
        sacUI.running = false;
        state.full = null;
        invalidateHold();
        kickLoad(state.username, function () { refreshBar(); decorate(); });
        setTimeout(function () { if (sacUI && sacUI.root === doneRoot) closeSacPanel(); }, 3500);
        return;
      }
      var r = plan[i++];
      var el = sacUI.root.querySelector('#tgsx-sac-prog');
      if (el) el.textContent = '执行中 ' + i + ' / ' + plan.length +
        '：「' + r.name + '」献祭 ' + fmt(r.need) + ' 股（固产 ' + fmt(r.A) + '→' + fmt(r.A2) +
        ' · 献祭值 ' + fmt(r.S) + '→' + fmt(r.S2) + '）…';
      if (info) info.textContent = '执行中 ' + i + ' / ' + plan.length + ' · 已献祭 ' + fmt(charged) + ' 股';
      apiPost('chara/sacrifice/' + r.cid + '/' + r.need + '/false', null, function (d) {
        if (d && d.State === 0) { ok++; charged += r.need; }
        else { fail++; errs.push('「' + r.name + '」：' + ((d && d.Message) || '未知错误')); }
        setTimeout(next, 350);
      });
    }
    next();
  }

  /* ================= 9.9 圣殿详情：自动展开更多操作 + 隐藏拆除 =================
     单个圣殿详情（#tg-modal 里的 #tg-temple-detail）由站点渲染：
     「更多操作」默认收起，展开后才出现 更换封面 / 台词 / 星光碎片 … / 拆除。
     开关「详情展开」默认开：详情出现时自动点开「更多操作」，并给「拆除」加
     .tgsx-hide-destroy 隐藏；关掉开关则恢复原版（既不展开也不隐藏）。 */
  function decorateDetail() {
    var dlg = document.getElementById('tg-modal');
    if (!dlg) return;
    var detail = dlg.querySelector('#tg-temple-detail');
    if (!detail) return;

    /* 打开圣殿详情多半紧接着点「星光碎片」→ 提前把「我的持股」拉进缓存，
       等真点开弹窗时已经是缓存命中、直接秒开 */
    var actsPre = detail.querySelector('#tg-temple-actions');
    if (actsPre && /星光碎片/.test(actsPre.textContent || '') &&
        !popCacheOk() && !pop.loading && Date.now() >= pop.failT) {
      loadMine();
    }

    var more = detail.querySelector('.tc-more');
    var acts = detail.querySelectorAll('#tg-temple-actions button, .tc-more button');
    var i;
    if (!state.expand) {
      for (i = 0; i < acts.length; i++) acts[i].classList.remove('tgsx-hide-destroy');
      detail.__tgsxDidExpand = false;
      return;
    }

    if (!detail.__tgsxDidExpand) {
      var btns = detail.querySelectorAll('.tc-actions button');
      var moreBtn = null;
      for (i = 0; i < btns.length; i++) {
        if (btns[i].hasAttribute('aria-expanded') || /更多操作/.test(btns[i].textContent || '')) {
          moreBtn = btns[i];
          break;
        }
      }
      if (moreBtn) {
        var expanded = moreBtn.getAttribute('aria-expanded') === 'true' || (more && !more.hidden);
        if (!expanded) { try { moreBtn.click(); } catch (e) { } }
        /* 站点 click 被拦 / 没绑上时的兜底：直接展开 */
        if (more && more.hidden) {
          more.hidden = false;
          moreBtn.setAttribute('aria-expanded', 'true');
        }
        detail.__tgsxDidExpand = true;
      }
    }
    for (i = 0; i < acts.length; i++) {
      var txt = String(acts[i].textContent || '').replace(/\s+/g, '');
      if (txt === '拆除') acts[i].classList.add('tgsx-hide-destroy');
      else acts[i].classList.remove('tgsx-hide-destroy');
    }
  }

  /* ================= 10. 主循环 ================= */
  var syncT = null;
  var syncing = false;

  function sync() {
    if (syncing) return;
    syncing = true;
    state.syncCount = (state.syncCount || 0) + 1;
    try {
      mountBar();
      decorate();
      decoratePop();
      decorateDetail();
      syncLvPanel();
    } catch (e) {
      /* 站点结构变了也不能把页面搞崩 */
      try { console.warn('[圣殿增强]', e); } catch (e2) { }
    }
    syncing = false;
  }

  function scheduleSync() {
    if (syncT) return;
    syncT = setTimeout(function () {
      syncT = null;
      sync();
    }, 120);
  }

  function ensureStyle() {
    if (document.getElementById('tgsx-style')) return;
    var st = document.createElement('style');
    st.id = 'tgsx-style';
    st.textContent = [
      '#tgsx-bar{position:relative;display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 10px;padding:2px 0;font-size:13px;line-height:1;}',
      '#tgsx-bar .tgsx-btn{cursor:pointer;user-select:none;white-space:nowrap;padding:6px 11px;border-radius:14px;background:rgba(0,0,0,.05);color:#666;border:1px solid transparent;transition:all .15s;}',
      '#tgsx-bar .tgsx-btn:hover{background:#f8cdd1;color:#b04a52;}',
      '#tgsx-bar .tgsx-btn.on{background:#F09199;color:#fff;font-weight:600;box-shadow:0 2px 8px rgba(240,145,153,.45);}',
      '#tgsx-bar .tgsx-btn.tgsx-mini{padding:6px 10px;font-size:12px;opacity:.9;}',
      '#tgsx-bar .tgsx-fold-btn{font-weight:600;}',
      '#tgsx-bar.tgsx-folded > *:not(.tgsx-fold-btn){display:none !important;}',
      '#tgsx-bar .tgsx-stat{color:#999;font-size:12px;}',
      '#tgsx-bar .tgsx-hint{color:#c26; font-size:12px;}',
      '#tgsx-bar .tgsx-hint.good{color:#2e9e5b;}',
      '#tgsx-bar .tgsx-searchwrap{display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border-radius:14px;background:rgba(0,0,0,.05);}',
      '#tgsx-bar .tgsx-search{border:0;background:transparent;outline:none;font-size:12px;width:150px;color:inherit;}',
      '#tgsx-bar .tgsx-clr{cursor:pointer;color:#bbb;font-size:11px;}',
      '#tgsx-bar .tgsx-clr:hover{color:#b04a52;}',
      '#tgsx-bar .tgsx-lvpop{position:absolute;z-index:60;top:calc(100% + 4px);left:0;min-width:170px;max-height:60vh;overflow-y:auto;padding:6px;background:#fff;border:1px solid #e5d5d7;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.15);}',
      '#tgsx-bar .tgsx-lvpop-title{font-size:11px;color:#999;padding:3px 6px 6px;}',
      '#tgsx-bar .tgsx-lvopt{cursor:pointer;user-select:none;padding:6px 10px;border-radius:7px;font-size:12px;color:#555;}',
      '#tgsx-bar .tgsx-lvopt i{font-style:normal;color:#b04a52;font-size:11px;padding-left:4px;}',
      '#tgsx-bar .tgsx-lvopt:hover{background:#f8cdd1;color:#b04a52;}',
      '#tgsx-bar .tgsx-lvopt.on{background:#F09199;color:#fff;font-weight:600;}',
      '#tgsx-bar .tgsx-lvopt.on i{color:#fff;}',
      '#tgsx-bar .tgsx-lvopt.off{opacity:.4;}',
      '#tgsx-bar .tgsx-lvpop-note{font-size:10px;color:#bbb;padding:4px 6px 2px;}',
      /* 卡片角标 */
      '.tgsx-tags{position:absolute;left:4px;right:4px;bottom:4px;z-index:6;display:flex;flex-wrap:wrap;gap:3px;pointer-events:none;}',
      '.tgsx-tag{font:600 10px/1.5 system-ui,sans-serif;padding:0 5px;border-radius:999px;color:#fff;background:rgba(17,24,39,.72);white-space:nowrap;}',
      '.tgsx-tag.dmg{background:rgba(185,28,28,.85);}',
      '.tgsx-tag.sf{background:rgba(180,120,20,.9);}',
      '.tgsx-tag.bl{background:rgba(22,120,60,.92);}',
      /* 深色主题 */
      'html[data-theme="dark"] #tgsx-bar .tgsx-btn{background:rgba(255,255,255,.08);color:#c9c9d4;}',
      'html[data-theme="dark"] #tgsx-bar .tgsx-btn:hover{background:#4a2b34;color:#ffb3bb;}',
      'html[data-theme="dark"] #tgsx-bar .tgsx-btn.on{background:#c4566a;color:#fff;}',
      'html[data-theme="dark"] #tgsx-bar .tgsx-searchwrap{background:rgba(255,255,255,.08);}',
      'html[data-theme="dark"] #tgsx-bar .tgsx-lvpop{background:#24262e;border-color:#3a3d47;color:#ddd;}',
      'html[data-theme="dark"] #tgsx-bar .tgsx-lvopt{color:#c9c9d4;}',
      'html[data-theme="dark"] #tgsx-bar .tgsx-lvopt:hover{background:#4a2b34;color:#ffb3bb;}',
      /* 星光碎片弹窗里的筛选条 */
      '.tgsx-sfbar{position:relative;display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 6px;padding:2px 0;font-size:12px;}',
      '.tgsx-sfbar .tgsx-sfb-btn{cursor:pointer;user-select:none;white-space:nowrap;padding:4px 9px;border-radius:12px;background:rgba(0,0,0,.06);color:#666;transition:all .15s;}',
      '.tgsx-sfbar .tgsx-sfb-btn:hover{background:#f8cdd1;color:#b04a52;}',
      '.tgsx-sfbar .tgsx-sfb-btn.on{background:#F09199;color:#fff;font-weight:600;}',
      '.tgsx-sfbar .tgsx-sfb-stat{color:#999;font-size:11px;}',
      '.tgsx-sfbar .tgsx-sfb-pop{position:absolute;z-index:70;top:calc(100% + 4px);left:0;min-width:170px;max-height:56vh;overflow-y:auto;padding:6px;background:#fff;border:1px solid #e5d5d7;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.15);}',
      '.tgsx-sfbar .tgsx-sfb-title{font-size:11px;color:#999;padding:3px 6px 6px;}',
      '.tgsx-sfbar .tgsx-sfb-lv{cursor:pointer;padding:5px 10px;border-radius:7px;font-size:12px;color:#555;}',
      '.tgsx-sfbar .tgsx-sfb-lv i{font-style:normal;color:#b04a52;font-size:11px;padding-left:4px;}',
      '.tgsx-sfbar .tgsx-sfb-lv:hover{background:#f8cdd1;color:#b04a52;}',
      '.tgsx-sfbar .tgsx-sfb-lv.on{background:#F09199;color:#fff;font-weight:600;}',
      '.tgsx-sfbar .tgsx-sfb-lv.on i{color:#fff;}',
      '.tgsx-sfbar .tgsx-sfb-lv.off{opacity:.4;}',
      '.tgsx-sfbar .tgsx-sfb-note{font-size:10px;color:#bbb;padding:4px 6px;}',
      '.tgsx-sfp{margin-left:8px;color:#b07a20;font-weight:600;}',
      '.tgsx-popname{cursor:pointer;text-decoration:underline dotted rgba(240,145,153,.8);text-underline-offset:3px;}',
      '.tgsx-popname:hover{color:#e95690;text-decoration-style:solid;}',
      'html[data-theme="dark"] .tgsx-popname:hover{color:#ff9ab0;}',
      'html[data-theme="dark"] .tgsx-sfbar .tgsx-sfb-btn{background:rgba(255,255,255,.08);color:#c9c9d4;}',
      'html[data-theme="dark"] .tgsx-sfbar .tgsx-sfb-btn.on{background:#c4566a;color:#fff;}',
      'html[data-theme="dark"] .tgsx-sfbar .tgsx-sfb-pop{background:#24262e;border-color:#3a3d47;color:#ddd;}',
      'html[data-theme="dark"] .tgsx-sfbar .tgsx-sfb-lv{color:#c9c9d4;}',
      '#tgsx-bar .tgsx-lvopt-st{color:#8a6a1f;}',
      '#tgsx-bar .tgsx-lvopt-st.on{background:#c8a05a;color:#fff;}',
      'html[data-theme="dark"] #tgsx-bar .tgsx-lvopt-st{color:#e0c088;}',
      '.tgsx-sfbar .tgsx-sfb-st{color:#8a6a1f;}',
      '.tgsx-sfbar .tgsx-sfb-st.on{background:#c8a05a;color:#fff;}',
      /* 星光碎片弹窗：批量选择 / 预览 / 确认层 */
      '.tgsx-popsum{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 6px;padding:6px 9px;border-radius:10px;background:rgba(139,123,216,.08);font-size:12px;color:#555;}',
      '.tgsx-popsum-info{flex:1 1 100%;line-height:1.65;}',
      '.tgsx-popsum-info b{color:#b04a52;}',
      '.tgsx-popsum-info .tgsx-warn{color:#b07a20;}',
      '.tgsx-popsum-acts{display:flex;gap:6px;flex-wrap:wrap;}',
      '.tgsx-popsum-btn{cursor:pointer;user-select:none;padding:3px 10px;border-radius:10px;font-weight:600;font-size:11.5px;background:rgba(240,145,153,.15);color:#b04a52;border:1px solid rgba(240,145,153,.45);}',
      '.tgsx-popsum-btn:hover{background:#F09199;color:#fff;}',
      '.tgsx-popsum-btn.exec{background:linear-gradient(135deg,#ff9aa2,#F09199);color:#fff;border-color:transparent;}',
      '.tgsx-popsum-btn.tgsx-disabled{opacity:.45;pointer-events:none;}',
      '#tg-character-search-list > div.tgsx-row-sel{background:rgba(139,123,216,.12);box-shadow:inset 3px 0 0 #8b7bd8;}',
      '.tgsx-popchk{flex:none;width:16px;height:16px;margin:0 2px 0 0;accent-color:#8b7bd8;cursor:pointer;}',
      '.tgsx-popgain{color:#b0565f;font-weight:600;margin-left:6px;font-size:11px;}',
      '.tgsx-popov{position:fixed;inset:0;z-index:2147483200;background:rgba(0,0,0,.42);display:flex;align-items:center;justify-content:center;}',
      '.tgsx-popov-box{width:430px;max-width:92vw;max-height:82vh;overflow-y:auto;background:#fff;color:#333;border-radius:13px;padding:14px 16px;font-size:12.5px;line-height:1.7;box-shadow:0 16px 50px rgba(0,0,0,.35);}',
      '.tgsx-popov-title{font-size:14px;font-weight:700;color:#b04a52;margin-bottom:6px;}',
      '.tgsx-popov-info{color:#666;margin-bottom:8px;}',
      '.tgsx-popov-info b{color:#d24545;}',
      '.tgsx-popov-list{border-top:1px dashed #e5e5e5;border-bottom:1px dashed #e5e5e5;padding:6px 2px;max-height:240px;overflow-y:auto;}',
      '.tgsx-popov-list b{color:#d24545;}',
      '.tgsx-popov-more{color:#aaa;font-size:11px;}',
      '.tgsx-popov-err{color:#d24545;font-size:11px;}',
      '.tgsx-popov-btns{display:flex;justify-content:flex-end;gap:8px;margin-top:10px;}',
      '.tgsx-popov-btn{cursor:pointer;user-select:none;padding:6px 16px;border-radius:14px;font-weight:600;background:#f3f3f3;color:#666;}',
      '.tgsx-popov-btn.ok{background:linear-gradient(135deg,#ff9aa2,#F09199);color:#fff;}',
      'html[data-theme="dark"] .tgsx-popsum{background:rgba(255,255,255,.06);color:#cfc4e2;}',
      'html[data-theme="dark"] .tgsx-popov-box{background:#24262e;color:#ddd;}',
      'html[data-theme="dark"] .tgsx-popov-info{color:#cfc4e2;}',
      'html[data-theme="dark"] .tgsx-popov-list{border-color:#3a3d47;}',
      'html[data-theme="dark"] .tgsx-popov-btn{background:#3a3b3d;color:#eee;}',
      /* 面板公用 */
      '.tgsx-ava{flex:none;width:24px;height:24px;border-radius:6px;object-fit:cover;background:#eee;display:inline-block;vertical-align:middle;box-shadow:0 0 0 1px rgba(0,0,0,.06);content-visibility:auto;}',
      /* 一键补塔面板 */
      '#tgsx-fixpop{position:fixed;inset:0;z-index:2147483100;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;}',
      '#tgsx-fixpop .tgs-fix-box{width:600px;max-width:94vw;max-height:86vh;display:flex;flex-direction:column;background:#fff;color:#333;font-size:13px;border-radius:14px;overflow:hidden;box-shadow:0 18px 60px rgba(0,0,0,.4);}',
      '#tgsx-fixpop .tgs-fix-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 16px;border-bottom:1px solid #f0e3e5;font-size:14px;font-weight:700;color:#b04a52;}',
      '#tgsx-fixpop .tgs-fix-close{cursor:pointer;color:#999;font-size:18px;line-height:1;padding:0 3px;}',
      '#tgsx-fixpop .tgs-fix-close:hover{color:#d24545;}',
      '#tgsx-fixpop .tgs-fix-sub{padding:7px 16px;color:#999;font-size:11px;line-height:1.6;border-bottom:1px solid #f6eef0;}',
      '#tgsx-fixpop .tgs-fix-body{flex:1;overflow-y:auto;padding:8px 16px 10px;}',
      '#tgsx-fixpop .tgs-fix-sect{font-size:12px;font-weight:700;color:#888;margin:8px 0 4px;}',
      '#tgsx-fixpop .tgs-fix-trow{display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:8px;font-size:12px;cursor:pointer;user-select:none;}',
      '#tgsx-fixpop .tgs-fix-trow:nth-child(odd){background:rgba(240,145,153,.07);}',
      '#tgsx-fixpop .tgs-fix-rank{flex:none;width:22px;text-align:center;font-size:10px;font-weight:700;color:#fff;background:#e07b7b;border-radius:6px;padding:1px 0;}',
      '#tgsx-fixpop .tgs-fix-tname{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '#tgsx-fixpop .tgs-fix-refine{flex:none;padding:0 6px;border-radius:6px;font-size:10px;font-weight:700;color:#fff;background:#e8a03c;white-space:nowrap;}',
      '#tgsx-fixpop .tgs-fix-trow.skipped{opacity:.45;}',
      '#tgsx-fixpop .tgs-fix-trow.skipped .tgs-fix-tname{text-decoration:line-through;}',
      '#tgsx-fixpop .tgs-fix-trow.off{opacity:.5;}',
      '#tgsx-fixpop .tgs-fix-tsel{flex:none;accent-color:#e07b7b;cursor:pointer;}',
      '#tgsx-fixpop .tgs-fix-selall{cursor:pointer;user-select:none;margin-left:8px;padding:1px 8px;border-radius:9px;font-size:11px;font-weight:600;color:#b04a52;background:rgba(240,145,153,.14);border:1px solid rgba(240,145,153,.45);}',
      '#tgsx-fixpop .tgs-fix-selall:hover{background:#F09199;color:#fff;}',
      '#tgsx-fixpop .tgs-fix-target{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:2px 0 6px;font-size:11.5px;color:#888;}',
      '#tgsx-fixpop .tgs-fix-tchip{cursor:pointer;user-select:none;padding:2px 9px;border-radius:10px;background:rgba(240,145,153,.12);color:#b04a52;border:1px solid rgba(240,145,153,.45);font-weight:600;}',
      '#tgsx-fixpop .tgs-fix-tchip.on{background:#F09199;color:#fff;border-color:#F09199;}',
      '#tgsx-fixpop .tgs-fix-tinput{width:84px;padding:2px 6px;border:1px solid #e8d5d8;border-radius:8px;font-size:11.5px;outline:none;color:#555;}',
      '#tgsx-fixpop .tgs-fix-tinput:focus{border-color:#F09199;}',
      '#tgsx-fixpop .tgs-fix-tmiss{flex:none;color:#d24545;font-weight:600;white-space:nowrap;}',
      '#tgsx-fixpop .tgs-fix-opt{display:flex;align-items:center;gap:6px;margin:6px 0 2px;padding:7px 10px;border-radius:8px;background:rgba(232,160,60,.12);font-size:12px;cursor:pointer;user-select:none;}',
      '#tgsx-fixpop .tgs-fix-opt input{accent-color:#e8a03c;}',
      '#tgsx-fixpop .tgs-fix-hsortbar{display:flex;align-items:center;gap:6px;padding:2px 0 6px;font-size:11px;color:#888;flex-wrap:wrap;}',
      '#tgsx-fixpop .tgs-fix-hchip{cursor:pointer;user-select:none;padding:3px 10px;border-radius:10px;font-size:11px;font-weight:600;background:rgba(139,123,216,.1);color:#7d6ad0;border:1px solid rgba(139,123,216,.35);}',
      '#tgsx-fixpop .tgs-fix-hchip.on{background:#8b7bd8;color:#fff;border-color:#8b7bd8;}',
      '#tgsx-fixpop .tgs-fix-hlvwrap{display:inline-flex;align-items:center;gap:6px;margin-left:auto;flex-wrap:wrap;}',
      '#tgsx-fixpop #tgsx-fix-hlv{padding:3px 6px;border:1px solid #8b7bd8;border-radius:8px;font-size:11px;background:rgba(139,123,216,.06);color:#333;outline:none;cursor:pointer;}',
      '#tgsx-fixpop .tgs-fix-hrow{display:flex;align-items:center;gap:8px;flex-wrap:nowrap;padding:5px 8px;border-radius:8px;font-size:12px;cursor:pointer;}',
      '#tgsx-fixpop .tgs-fix-hrow:nth-child(odd){background:rgba(139,123,216,.07);}',
      '#tgsx-fixpop .tgs-fix-hrow.sel{box-shadow:inset 0 0 0 2px #8b7bd8;background:rgba(139,123,216,.1);}',
      '#tgsx-fixpop .tgs-fix-hrow input[type="checkbox"]{accent-color:#8b7bd8;flex:none;}',
      '#tgsx-fixpop .tgs-fix-hname{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '#tgsx-fixpop .tgs-fix-hname small{color:#aaa;}',
      '#tgsx-fixpop .tgs-fix-st{font-size:10px;padding:0 4px;border-radius:5px;margin-left:3px;background:rgba(200,160,90,.2);color:#8a6a1f;font-weight:700;}',
      '#tgsx-fixpop .tgs-fix-hamt{color:#888;white-space:nowrap;flex:none;}',
      '#tgsx-fixpop .tgs-fix-empty{padding:14px 0;text-align:center;color:#999;}',
      '#tgsx-fixpop .tgs-fix-foot{display:flex;align-items:center;gap:10px;padding:10px 16px;border-top:1px solid #f0e3e5;}',
      '#tgsx-fixpop .tgs-fix-info{flex:1;font-size:12px;color:#666;line-height:1.5;}',
      '#tgsx-fixpop .tgs-fix-info b{color:#d24545;}',
      '#tgsx-fixpop .tgs-fix-btn{flex:none;cursor:pointer;user-select:none;text-align:center;padding:8px 22px;border-radius:18px;font-size:13px;font-weight:600;background:#f5f5f5;color:#666;border:1px solid #ddd;transition:all .15s;}',
      '#tgsx-fixpop .tgs-fix-btn.ok{background:linear-gradient(135deg,#ff9aa2,#F09199);color:#fff;border:none;box-shadow:0 3px 10px rgba(240,145,153,.45);}',
      '#tgsx-fixpop .tgs-fix-btn.disabled{filter:grayscale(.8);opacity:.55;pointer-events:none;}',
      '#tgsx-fixpop .tgs-fix-plan{max-height:220px;overflow-y:auto;margin:6px 0;border-top:1px dashed #e5e5e5;border-bottom:1px dashed #e5e5e5;padding:6px 2px;font-size:12px;color:#666;line-height:1.9;}',
      '#tgsx-fixpop .tgs-fix-plan b{color:#d24545;}',
      /* 一键献祭面板 */
      '#tgsx-sacpop{position:fixed;inset:0;z-index:2147483100;background:rgba(0,0,0,.34);display:flex;align-items:center;justify-content:center;}',
      '#tgsx-sacpop .tgs-sac-box{width:720px;max-width:calc(100vw - 36px);max-height:84vh;display:flex;flex-direction:column;background:#fff;border-radius:14px;overflow:hidden;box-shadow:0 18px 60px rgba(0,0,0,.32);font-size:12.5px;color:#333;}',
      '#tgsx-sacpop .tgs-sac-head{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;font-weight:700;font-size:14px;background:linear-gradient(90deg,#fdeef0,#fff);border-bottom:1px solid #f3e3e6;}',
      '#tgsx-sacpop .tgs-sac-close{cursor:pointer;color:#999;font-size:18px;line-height:1;}',
      '#tgsx-sacpop .tgs-sac-sub{padding:9px 16px;color:#888;font-size:11.5px;line-height:1.6;background:#fcf7f8;}',
      '#tgsx-sacpop .tgs-sac-target{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 16px 6px;font-size:12px;color:#666;}',
      '#tgsx-sacpop .tgs-sac-chip{cursor:pointer;user-select:none;padding:4px 14px;border-radius:12px;background:rgba(240,145,153,.12);color:#b0565f;border:1px solid rgba(240,145,153,.45);font-weight:600;}',
      '#tgsx-sacpop .tgs-sac-chip.on{background:#F09199;color:#fff;border-color:#F09199;}',
      '#tgsx-sacpop .tgs-sac-custom{display:inline-flex;align-items:center;gap:5px;margin-left:4px;}',
      '#tgsx-sacpop .tgs-sac-custom input{width:96px;padding:3px 7px;border:1px solid #ddd;border-radius:8px;font-size:12px;outline:none;}',
      '#tgsx-sacpop .tgs-sac-apply{cursor:pointer;padding:3px 10px;border-radius:9px;background:rgba(139,123,216,.12);color:#7d6ad0;border:1px solid rgba(139,123,216,.4);}',
      '#tgsx-sacpop .tgs-sac-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:4px 16px 8px;font-size:11.5px;color:#888;}',
      '#tgsx-sacpop .tgs-sac-btn{cursor:pointer;user-select:none;padding:4px 12px;border-radius:10px;background:rgba(240,145,153,.14);color:#b0565f;border:1px solid rgba(240,145,153,.45);font-weight:600;}',
      '#tgsx-sacpop .tgs-sac-btn:hover{background:#F09199;color:#fff;}',
      '#tgsx-sacpop .tgs-sac-btn.disabled{opacity:.45;pointer-events:none;}',
      '#tgsx-sacpop .tgs-sac-stat{margin-left:auto;}',
      '#tgsx-sacpop .tgs-sac-body{flex:1;overflow-y:auto;padding:2px 10px 8px;min-height:160px;}',
      '#tgsx-sacpop .tgs-sac-empty{padding:26px 0;text-align:center;color:#999;}',
      '#tgsx-sacpop .tgs-sac-row{display:flex;align-items:center;gap:9px;padding:7px 8px;border-bottom:1px dashed #f2e6e8;cursor:pointer;border-radius:8px;}',
      '#tgsx-sacpop .tgs-sac-row:hover{background:rgba(240,145,153,.07);}',
      '#tgsx-sacpop .tgs-sac-row.sel{background:rgba(240,145,153,.14);}',
      '#tgsx-sacpop .tgs-sac-row.done{opacity:.55;cursor:default;}',
      '#tgsx-sacpop .tgs-sac-row.short{opacity:.5;cursor:default;}',
      '#tgsx-sacpop .tgs-sac-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;}',
      '#tgsx-sacpop .tgs-sac-name small{font-weight:400;color:#999;}',
      '#tgsx-sacpop .tgs-sac-name small.st{color:#b04a52;}',
      '#tgsx-sacpop .tgs-sac-meta{color:#3d8fc9;font-size:11.5px;white-space:nowrap;}',
      '#tgsx-sacpop .tgs-sac-shares{color:#666;font-size:11.5px;white-space:nowrap;}',
      '#tgsx-sacpop .tgs-sac-need{color:#b0565f;font-weight:600;font-size:11.5px;white-space:nowrap;min-width:66px;text-align:right;}',
      '#tgsx-sacpop .tgs-sac-row.done .tgs-sac-need{color:#3cb371;}',
      '#tgsx-sacpop .tgs-sac-row.short .tgs-sac-need{color:#aaa;}',
      '#tgsx-sacpop .tgs-sac-foot{display:flex;align-items:center;gap:9px;padding:10px 16px;border-top:1px solid #f3e3e6;background:#fdfafb;}',
      '#tgsx-sacpop .tgs-sac-info{flex:1;color:#666;font-size:12px;}',
      '#tgsx-sacpop .tgs-sac-foot .tgs-sac-btn.ok{background:#F09199;color:#fff;border-color:#F09199;}',
      '#tgsx-sacpop .tgs-sac-sect{padding:10px 6px 6px;font-weight:700;color:#b0565f;}',
      '#tgsx-sacpop .tgs-sac-warn{margin:4px 6px 8px;padding:9px 11px;border-radius:9px;background:#fff6e8;border:1px solid #f3d9ae;color:#a4681f;font-size:11.5px;line-height:1.7;}',
      '#tgsx-sacpop .tgs-sac-plan{padding:0 6px;font-size:11.5px;line-height:1.9;max-height:34vh;overflow-y:auto;}',
      '#tgsx-sacpop .tgs-sac-total{padding:10px 6px;font-size:12.5px;color:#666;}',
      /* 等级信息面板 */
      '#tgsx-lvpanel{position:fixed;z-index:2147483000;top:70px;right:24px;width:380px;max-width:calc(100vw - 32px);max-height:calc(100vh - 110px);display:flex;flex-direction:column;background:#fff;color:#333;border:1px solid #e5d5d7;border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,.25);font-size:12px;}',
      '#tgsx-lvpanel .tgsx-lvpanel-head{display:flex;align-items:center;justify-content:space-between;padding:10px 14px;border-bottom:1px solid #f0e3e5;font-size:13px;}',
      '#tgsx-lvpanel .tgsx-lvclose{cursor:pointer;color:#999;font-size:18px;line-height:1;padding:0 4px;}',
      '#tgsx-lvpanel .tgsx-lvclose:hover{color:#d24545;}',
      '#tgsx-lvpanel .tgsx-lvpanel-note{padding:8px 14px;color:#999;font-size:11px;line-height:1.6;border-bottom:1px solid #f6eef0;}',
      '#tgsx-lvpanel .tgsx-lvpanel-list{overflow-y:auto;padding:6px 10px 10px;}',
      '#tgsx-lvpanel .tgsx-lvpanel-empty{padding:22px 0;text-align:center;color:#999;}',
      '#tgsx-lvpanel .tgsx-lvrow{padding:8px 6px;border-bottom:1px dashed #f0e3e5;}',
      '#tgsx-lvpanel .tgsx-lvrow:last-child{border-bottom:none;}',
      '#tgsx-lvpanel .tgsx-lvrow-head{display:flex;align-items:center;gap:6px;}',
      '#tgsx-lvpanel .tgsx-lvbadge{padding:1px 7px;border-radius:6px;color:#fff;font-weight:700;font-size:11px;background:#e46a6a;white-space:nowrap;}',
      '#tgsx-lvpanel .tgsx-lvbadge.st{background:#8b8b8b;}',
      '#tgsx-lvpanel .tgsx-lvname{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;}',
      '#tgsx-lvpanel .tgsx-lvtotal{color:#888;font-size:11px;white-space:nowrap;}',
      '#tgsx-lvpanel .tgsx-lvbar{height:5px;margin:6px 0 5px;border-radius:3px;background:#f0e3e5;overflow:hidden;}',
      '#tgsx-lvpanel .tgsx-lvbar i{display:block;height:100%;border-radius:3px;background:linear-gradient(90deg,#f5a0a8,#e46a6a);transition:width .3s;}',
      '#tgsx-lvpanel .tgsx-lvrow-foot{display:flex;justify-content:space-between;gap:8px;}',
      '#tgsx-lvpanel .tgsx-lvdown{color:#c96a6a;}',
      '#tgsx-lvpanel .tgsx-lvdown.st{color:#8b8b8b;font-weight:600;}',
      '#tgsx-lvpanel .tgsx-lvup{color:#3d8fc9;}',
      'html[data-theme="dark"] #tgsx-lvpanel{background:#2b2b2b;color:#f0eaf8;border-color:#55465a;}',
      'html[data-theme="dark"] #tgsx-lvpanel .tgsx-lvpanel-head{border-color:#3a3a3a;}',
      'html[data-theme="dark"] #tgsx-lvpanel .tgsx-lvpanel-note{color:#b3a8c4;border-color:#3a3a3a;}',
      'html[data-theme="dark"] #tgsx-lvpanel .tgsx-lvrow{border-color:#3a3a3a;}',
      'html[data-theme="dark"] #tgsx-lvpanel .tgsx-lvname{color:#f5f0fc;}',
      'html[data-theme="dark"] #tgsx-lvpanel .tgsx-lvtotal{color:#c9bfd8;}',
      'html[data-theme="dark"] #tgsx-lvpanel .tgsx-lvbar{background:#3a3a3a;}',
      /* 圣殿详情：隐藏拆除 */
      '.tgsx-hide-destroy{display:none !important;}',
      'html[data-theme="dark"] #tgsx-fixpop .tgs-fix-box{background:#2b2b2b;color:#f2ecfa;}',
      'html[data-theme="dark"] #tgsx-fixpop .tgs-fix-sub{color:#b8adc9;border-color:#3a3a3a;}',
      'html[data-theme="dark"] #tgsx-fixpop .tgs-fix-sect{color:#d5c8ec;}',
      'html[data-theme="dark"] #tgsx-fixpop .tgs-fix-hrow{color:#f0eaf8;}',
      'html[data-theme="dark"] #tgsx-fixpop .tgs-fix-info{color:#cfc4e2;}',
      'html[data-theme="dark"] #tgsx-fixpop .tgs-fix-btn{background:#3a3b3d;border-color:#5a5b5f;color:#eee;}',
      'html[data-theme="dark"] #tgsx-fixpop .tgs-fix-plan{border-color:#3c3d3f;color:#cfc4e2;}',
      'html[data-theme="dark"] #tgsx-fixpop #tgsx-fix-hlv{background:rgba(139,123,216,.18);color:#f2ecfa;}',
      'html[data-theme="dark"] #tgsx-sacpop .tgs-sac-box{background:#2b2b2b;color:#eee;}',
      'html[data-theme="dark"] #tgsx-sacpop .tgs-sac-head{background:linear-gradient(90deg,#3a2a2e,#2b2b2b);border-color:#4a3a3e;}',
      'html[data-theme="dark"] #tgsx-sacpop .tgs-sac-sub{background:#262626;color:#b3a8c4;}',
      'html[data-theme="dark"] #tgsx-sacpop .tgs-sac-row{border-color:#3a3a3a;}',
      'html[data-theme="dark"] #tgsx-sacpop .tgs-sac-foot{background:#262626;border-color:#4a3a3e;}',
      'html[data-theme="dark"] #tgsx-sacpop .tgs-sac-warn{background:#3a2f20;border-color:#6a5230;color:#e8b06a;}',
      'html[data-theme="dark"] #tgsx-sacpop .tgs-sac-custom input{background:#333;border-color:#555;color:#eee;}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(st);
  }

  /* ================= 11. 启动 ================= */
  function boot() {
    ensureStyle();

    /* 点工具条外面 → 收起等级下拉（用捕获阶段，按钮内部自己 stopPropagation 也不影响） */
    document.addEventListener('click', function (e) {
      if (state.lvOpen) {
        var bar = document.getElementById(BAR_ID);
        if (bar && !bar.contains(e.target)) closeLvPop();
      }
      if (pop.lvOpen) {
        var sfbar = document.getElementById('tgsx-sfbar');
        if (sfbar && !sfbar.contains(e.target)) closePopLv();
      }
    }, true);

    /* 星光碎片：趁站点的 onClick 还没跑（捕获阶段），先记住是在哪一座圣殿详情里点的
       —— 同一角色可能有很多座塔，选目标弹窗又不会带塔主信息，只能靠点的时候认准 */
    document.addEventListener('click', function (e) {
      var t = e.target;
      var btn = t && t.closest ? t.closest('#tg-temple-actions button') : null;
      if (!btn || String(btn.textContent || '').indexOf('星光碎片') < 0) return;
      var d = btn.closest ? btn.closest('#tg-temple-detail') : null;
      if (d && d.dataset && d.dataset.characterId) pop.detailEl = d;
    }, true);

    /* 站点的渲染是「整块 innerHTML 重刷」型的，用 MutationObserver 跟着走 */
    try {
      var mo = new MutationObserver(function () { scheduleSync(); });
      mo.observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) { }

    /* 兜底巡检：某些重渲染不一定改 DOM 结构，隔一会儿对一遍 */
    setInterval(function () {
      var grid = activeGrid();
      if (!grid) return;
      var bar = document.getElementById(BAR_ID);
      var host = grid.parentElement;
      if (!bar || bar.parentElement !== host || bar.nextElementSibling !== grid) scheduleSync();
    }, 1200);

    scheduleSync();

    /* 打开页面时如果上次是折叠状态，先把按钮摆对 */
    setTimeout(sync, 300);
    setTimeout(sync, 1200);

    console.log('[圣殿增强] 已启动（build ' + VERSION + '）');
  }

  /* 调试 / 测试口（不覆盖同名对象，别的脚本也可以读） */
  window.__tgsx = window.__tgsx || {};
  window.__tgsx.state = state;
  window.__tgsx.dataset = dataset;
  window.__tgsx.payload = buildPayload;
  window.__tgsx.sync = sync;
  window.__tgsx.decorate = decorate;
  window.__tgsx.reload = reloadList;
  window.__tgsx.kick = kickLoad;
  window.__tgsx.toggle = toggleAct;
  window.__tgsx.loadBlueleaf = loadBlueleaf;
  window.__tgsx.interceptActive = interceptActive;
  window.__tgsx.applySearch = applySearch;
  window.__tgsx.countSearch = countSearch;
  window.__tgsx.pop = pop;
  window.__tgsx.loadMine = loadMine;
  window.__tgsx.popPayload = popPayload;
  window.__tgsx.mineFiltered = mineFiltered;
  window.__tgsx.popPriceOf = popPriceOf;
  window.__tgsx.openCharDetail = openCharDetail;
  window.__tgsx.decoratePop = decoratePop;
  window.__tgsx.decoratePopRows = decoratePopRows;
  window.__tgsx.popActive = popActive;
  window.__tgsx.kickPopReload = kickPopReload;
  window.__tgsx.version = VERSION;
  window.__tgsx.installTransport = installTransport;
  window.__tgsx.apiPost = apiPost;
  window.__tgsx.stTierOf = stTierOf;
  window.__tgsx.loadDelist = loadDelist;
  window.__tgsx.popTargetOf = popTargetOf;
  window.__tgsx.loadTargetStats = loadTargetStats;
  window.__tgsx.popBatchPlan = popBatchPlan;
  window.__tgsx.togglePopSel = togglePopSel;
  window.__tgsx.selectPopPage = selectPopPage;
  window.__tgsx.clearPopSel = clearPopSel;
  window.__tgsx.renderPopBatch = renderPopBatch;
  window.__tgsx.startPopBatch = startPopBatch;
  window.__tgsx.runPopBatch = runPopBatch;
  window.__tgsx.loadHoldAll = loadHoldAll;
  window.__tgsx.invalidateHold = invalidateHold;
  window.__tgsx.stardustGain = stardustGain;
  window.__tgsx.damagedListOf = damagedListOf;
  window.__tgsx.startFix = startFix;
  window.__tgsx.openFixPanel = openFixPanel;
  window.__tgsx.computeFixPlan = computeFixPlan;
  window.__tgsx.fixApplyTarget = fixApplyTarget;
  window.__tgsx.updateFixInfo = updateFixInfo;
  window.__tgsx.openFixConfirm = openFixConfirm;
  window.__tgsx.runFix = runFix;
  window.__tgsx.cancelFix = cancelFix;
  window.__tgsx.sacPlan = sacPlan;
  window.__tgsx.startSac = startSac;
  window.__tgsx.openSacPanel = openSacPanel;
  window.__tgsx.buildSacRows = buildSacRows;
  window.__tgsx.updateSacInfo = updateSacInfo;
  window.__tgsx.openSacConfirm = openSacConfirm;
  window.__tgsx.runSac = runSac;
  window.__tgsx.closeSacPanel = closeSacPanel;
  window.__tgsx.openLvInfo = openLvInfo;
  window.__tgsx.syncLvPanel = syncLvPanel;
  window.__tgsx.buildLvPanel = buildLvPanel;
  window.__tgsx.levelOfTotal = levelOfTotal;
  window.__tgsx.decorateDetail = decorateDetail;
  window.__tgsx.lvInfoCache = lvInfoCache;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
