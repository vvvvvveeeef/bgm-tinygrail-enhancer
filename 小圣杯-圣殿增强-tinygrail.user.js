// ==UserScript==
// @name         小圣杯 · 圣殿增强（TinyGrail 站内版）
// @namespace    tgs.temple.tinygrail
// @version      20261225a
// @updateURL    https://cdn.jsdelivr.net/gh/vvvvvveeeef/bgm-tinygrail-enhancer@main/%E5%B0%8F%E5%9C%A3%E6%9D%AF-%E5%9C%A3%E6%AE%BF%E5%A2%9E%E5%BC%BA-tinygrail.user.js
// @downloadURL  https://cdn.jsdelivr.net/gh/vvvvvveeeef/bgm-tinygrail-enhancer@main/%E5%B0%8F%E5%9C%A3%E6%9D%AF-%E5%9C%A3%E6%AE%BF%E5%A2%9E%E5%BC%BA-tinygrail.user.js
// @description  在 tinygrail.com「我的资产 → 圣殿」页签上加上：折叠工具条 / 等级筛选（Lv + ST1/ST2/ST3）/ 受损排序 / 显示贡献 / 贡献排序 / 精炼排序 / 等级信息面板 / 一键补塔 / 一键献祭 / 显示幻想乡 / 幻想乡排序 / 详情展开（打开单座圣殿自动展开更多操作并隐藏拆除）/ 刷新 / 圣殿搜索；站内用星光碎片 / 虚空道标 / 混沌魔方 / 星之力 / 精炼 / 献祭 / 拆除改动圣殿后自动清缓存并温和刷新（原卡片就地改数，不闪不跳滚动）；「星光碎片」选目标弹窗加多选批量充能（预览可补点数与目标塔缺口）/ 角色等级（Lv + ST1/ST2/ST3）/ 现价（Current）与价格排序 / ≥ 持股数输入框（只显示持股数 ≥ 输入数字的角色）/ 点击角色名看角色详情；「资产记录」弹窗的我的买单 / 我的卖单显示我的委托价与现价、按我的价格排序、统计超过 n 天的笔数与冻结资金 / 股数，并支持一键撤回；「圣殿对战」结算页 / 对战牌面点角色名看角色详情（角色交易盒）/ ICO 标出发起人（首页 ICO 页签 / ICO 盒子 / 我的资产 ICO / 收藏·搜索 ico 卡片；ICO 页签头部的「显示发起人」按钮可切换显隐）/ 角色详情（角色交易盒）标出别人塔贡献的星之力（含 LINK 联名塔两侧，随「显示贡献」开关） / 角色详情按需显示该角色的真实发行价（打开角色详情才拉 chara/charts，长期缓存，不在持股分析里预拉） / LINK 联名卡左右互换（个人 LINK 页每张卡右下角贴换序按钮，本机记忆，角色详情页的 LINK 卡同步） / 资产明细旁的「持股分析」按钮（按各角色盘口最高普通买单价从高到低排列我的持股，可按 ≥ 燃料价 / ≥ 输入买单价筛选（含等于），勾选后批量挂卖单卖给最高买单，提醒「现价最高买单不一定是最高买单」；一键献祭与持股分析列表点角色名可看角色详情）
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
  var VERSION = '20261225a';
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
    icoorg: 'tgsx_ico_org_v1',        /* ICO「显示发起人」开关（默认开，'0' 关 = 隐藏发起人标） */
    fold: 'tgsx_fold_v1',
    linkswap: 'tgsx_linkswap_v1',     /* LINK 联名卡左右互换偏好（[{k:'小#大', left:'左角色id'}]，空 = 站点默认顺序） */
    wealthhide: 'tgsx_wealth_hide_v1' /* 「我的资产 / 番市首富」顶部总资产卡片隐藏开关（'1' 隐藏，默认显示） */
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
    icoOrg: lsGet(LS.icoorg, '1') !== '0',   /* ICO 显示发起人开关：默认开 */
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

    mutTime: 0,              /* 站内操作（星光碎片/道标/魔方/星之力/精炼/献祭/拆除…）成功改动了固定资产 → 待刷新时刻 */
    mutT: null,              /* 防抖定时器句柄 */
    shownPage: 1,            /* 最近一次切片回放给站点的页码（温和刷新时按这一页对照） */
    silentReload: false,     /* 变更后重拉：拉齐后不点分页器重排，改为就地改数 */
    servedMap: null,         /* 上次回放给站点的那页条目对象（cid → 对象引用） */
    page: 1,                 /* 屏幕/列表当前页码（我们回放的 CurrentPage；站点内部页码跟它不一致时会被纠正） */
    pagUser: 0,              /* 最近一次「用户自己点分页器」的时刻（用 captured click 记录，probe 代点不算） */
    probe: false,            /* reloadList() 代点分页器时的临时标记：这次点击不算用户翻页 */

    ico: { map: null, loading: false, q: [], failT: 0, nicks: {}, nickQ: {}, nickFail: {} },   /* ICO 发起人索引 + 昵称缓存 */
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
    if (state.full && state.full.key === username) {
      state.silentReload = false;
      flushKickWaiters();
      return;
    }
    if (state.fetching) return;

    state.fetching = true;
    setHint('正在加载全部圣殿…', 0);
    refreshBar();

    var servedBefore = state.served || 0;
    var guard = setTimeout(function () {
      if (!state.fetching) return;
      state.fetching = false;
      state.silentReload = false;
      setHint('全部圣殿加载超时，点「↻ 刷新」重试');
      refreshBar();
      flushKickWaiters();
    }, 120000);

    fetchFull(username, function (ok, items, total) {
      clearTimeout(guard);
      state.fetching = false;
      if (!ok) {
        state.silentReload = false;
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
      var silent = state.silentReload;
      state.silentReload = false;
      if (state.search) {
        /* 加载期间用户已经在输入框里输过词 → 用新数据重新判定一次 */
        applySearch();
        return;
      }
      /* 刚才那次请求如果已经被我们自己的数据服务过（served 增加），
         就不用再点一次分页器重排 —— 页面已经是排好的了 */
      if (!silent && needData() && (state.served || 0) === servedBefore) reloadList();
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

  /* ================= 5.5 站内操作改了固定资产 → 全量缓存作废并重刷 =================
     列表（state.full）是「全量拉齐 → 本地排序 / 筛选 → 按页切片」回放给站点的：
     站内用星光碎片 / 虚空道标 / 混沌魔方 / 星之力 / 精炼 / 献祭 / 拆除 / 闪光结晶 /
     鲤鱼之眼改过某座塔后，站点自己再拉 chara/user/temple 时若仍命中旧缓存，
     卡片就「显示不变」。这里在站点 $.ajax 外包一层：这些 POST 接口成功（State===0）
     就立刻清掉本地缓存，并把列表重新拉新重排。
     我们自己的 apiPost（批量充能 / 一键补塔 / 一键献祭）带 __tgsxBypass，不走这里。 */
  var MUT_RE = /(?:^|\/)(?:magic\/(?:stardust2?|guidepost|fisheye|starbreak|chaos|refine\/v2)\/|chara\/(?:sacrifice\/|star\/\d+|temple\/destroy\/|init\/))/;

  function templeMutPath(url) {
    url = String(url || '');
    var q = url.indexOf('?');
    if (q >= 0) url = url.slice(0, q);
    return MUT_RE.test(url);
  }

  /* 委托变动（下单 / 撤单）：chara/bid/{cid}/{price}/{amount}、chara/bid/cancel/{id}、chara/ask/... */
  var ORDER_MUT_RE = /(?:^|\/)chara\/(?:bid|ask)\//;
  function orderMutPath(url) {
    url = String(url || '');
    var q = url.indexOf('?');
    if (q >= 0) url = url.slice(0, q);
    return ORDER_MUT_RE.test(url);
  }

  function anyDialogOpen() {
    try { return !!document.querySelector('dialog[open], .modal-open'); } catch (e) { return false; }
  }

  function onTempleMutated(url) {
    state.full = null;                 /* 列表缓存作废：下一次请求会重新拉全量再切片 */
    invalidateHold();                  /* 持股 / 星光碎片弹窗缓存一并作废（股数被消耗或获得） */
    clearLvInfoCache();                /* 角色总股 / 等级也会跟着变 */
    if (pop.temple) {
      pop.temple.assets = null;
      pop.temple.sacrifices = null;
      pop.temple.time = 0;
      pop.temple.failT = 0;
    }
    state.mutTime = Date.now();
    if (state.mutT) clearTimeout(state.mutT);
    state.mutT = setTimeout(function () {
      state.mutT = null;
      refreshAfterMut();
    }, 450);
    refreshBar();
  }

  /* 站内操作成功后：
     - 有弹窗开着（结果提示 / 详情 / 选目标…）时先不动列表 —— 点分页器或开详情卡会干扰弹窗，
       等弹窗关掉后由 sync() 再进来重刷（站点关详情自己也会重取，那时缓存已空 → 自然是新数据）；
     - 没弹窗就直接重拉全量 + 分页器来回一次，把新固产 / 献祭值 / 精炼写回卡片。 */
  function refreshAfterMut() {
    if (!state.mutTime) return;
    if (!needData()) { state.mutTime = 0; return; }
    if (state.fetching) return;
    if (anyDialogOpen()) return;
    if (!state.username) return;
    state.mutTime = 0;
    /* 温和刷新：拉齐后直接就地改卡片上的数字，不点分页器/不开详情（整页重渲染会闪） */
    state.silentReload = true;
    kickLoad(state.username, function (ok) {
      if (!ok) return;
      var patched = patchTempleCards();
      decorate();
      if (!patched) reloadList();
    });
  }

  /* 包一层 $.ajax：只旁听（不改原调用返回值 / 回调），命中变更接口且返回 State===0 才动手 */
  function hookMutWatch($) {
    if (!$ || typeof $.ajax !== 'function' || $.ajax.__tgsxMutWatch) return;
    var orig = $.ajax;
    function watched(opt) {
      var jq = orig.apply(this, arguments);
      try {
        if (!opt || typeof opt !== 'object' || opt.__tgsxBypass) return jq;
        /* 圣殿对战（duel/*）响应旁听：收下卡牌「名字 → CharacterId」映射（见 9.10） */
        if (duelApiPath(opt.url)) {
          if (jq && typeof jq.done === 'function') {
            jq.done(function (d) {
              try {
                var dj = d;
                if (typeof dj === 'string') { try { dj = JSON.parse(dj); } catch (e4) { dj = null; } }
                collectDuelCards(dj);
              } catch (e5) { }
            });
          }
          return jq;
        }
        var typ = String(opt.type || opt.method || 'GET').toUpperCase();
        if (typ !== 'POST' && typ !== 'PUT' && typ !== 'DELETE') return jq;
        var isTemple = templeMutPath(opt.url);
        var isOrder = !isTemple && orderMutPath(opt.url);
        if (!isTemple && !isOrder) return jq;
        if (jq && typeof jq.done === 'function') {
          jq.done(function (d) {
            try {
              var res = d;
              if (typeof res === 'string') { try { res = JSON.parse(res); } catch (e2) { res = null; } }
              if (res && res.State === 0) {
                if (isTemple) onTempleMutated(String(opt.url || ''));
                else invalidateLogOrderCache();
              }
            } catch (e3) { }
          });
        }
      } catch (e) { }
      return jq;
    }
    watched.__tgsxMutWatch = true;
    try { $.ajax = watched; } catch (e2) { }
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

  /* 记住上次返回给站点的这一页条目对象：站点把它们直接放进自己的 data.items（同一引用），
     温和刷新时就地改这些对象 → 之后再点卡片开详情，拿到的也是新数值（不是旧快照） */
  function rememberServed(json) {
    try {
      var items = json && json.Value && json.Value.Items;
      if (!items || !items.length) return;
      var map = {};
      for (var i = 0; i < items.length; i++) {
        var id = cidOf(items[i]);
        if (id) map[id] = items[i];
      }
      state.servedMap = map;
    } catch (e) { }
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
      var rawPage = page;                                /* 站点原始请求的页号 */

      /* 页码一致性：站点内部有个「当前页码」（currentTemplesPage，只在用户点站点分页器时更新），
         而我们的搜索 / 筛选 / 排序只把屏幕翻回第 1 页。搜出 1 页后 reloadList 代点「下一页」
         会让站点内部页码卡在 2（重绘后上一页按钮禁用、点不回去）；取消搜索放行真实接口时，
         站点就带着这个 2 去请求第 2 页 → 屏幕直接变成第 2 页的真实数据。
         处理：只要请求页 ≠ 屏幕页、且不是用户自己刚点过分页器，就按屏幕页回放（由我们纠正）。
         用户自己点分页器（captured click / 跳页输入框回车）记在 state.pagUser，照常翻页。 */
      if (state.username !== username) { state.page = page; state.pagUser = 0; }
      state.username = username;
      var userPaged = !state.probe && state.pagUser && (Date.now() - state.pagUser < 800);
      var target = userPaged ? page : state.page;
      var drift = target !== page;
      if (userPaged) state.page = page;
      page = target;

      /* 全关且页码没漂 → 用真实接口 */
      if (!interceptActive()) {
        if (!drift) return;
        /* 页码漂了但手头没有可回放的全量缓存 → 只能放行，屏幕以站点这页为准 */
        if (!state.full || state.full.key !== username) { state.page = rawPage; return; }
      }

      return {
        send: function (headers, complete) {
          var done = false, timer = null;

          function finish(json) {
            if (done) return;
            done = true;
            if (timer) { clearTimeout(timer); timer = null; }
            rememberServed(json);
            /* 以真正回放的 CurrentPage 为准（buildPayload 会按总页数夹住越界页） */
            var pv = json && json.Value ? parseInt(json.Value.CurrentPage, 10) : 0;
            if (pv) { state.page = pv; state.shownPage = pv; }
            complete(200, 'OK', { json: json || emptyPayload() });
          }

          /* 数据已经在手上 → 立刻切片返回，页面零等待 */
          if (state.full && state.full.key === username) {
            state.landed = true;
            state.shownPage = page;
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
            state.shownPage = page;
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
    hookMutWatch($);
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
      /* 角色详情（交易盒）的固定资产列表也长这样（#tg-temple + 一条 @塔主 .tg-link + 外层 grid），
         但那里不是「我的资产 → 圣殿」列表：排除，免得面板角标 / 排序 / 数据回写误伤它。
         20261225a：之前「显示贡献」会在固定资产卡片底部再贴一个用错数据的 .tgsx-tag（与右上正确的
         .tgsx-sfmark 重复，且同角色多座塔全显示同一个数），就是漏排这里造成的。 */
      if (t.closest && t.closest('#tg-trade-box-temple, #tg-trade-box-temple-list')) continue;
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

  /* 让站点重新按我们缓存的数据渲染当前页。
     探测式点击（next→prev）会被 transport 当成「站点内部页码漂移」而回放屏幕页，
     所以这里连点两下只为了触发站点重绘；真正的翻页只认用户自己点分页器。 */
  function probeClick(btn) {
    if (!btn || btn.disabled) return false;
    state.probe = true;
    try { btn.click(); } catch (e) { return false; }
    finally { state.probe = false; }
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
          /* 走一个来回：请求两次都由我们拦截返回，没有真实网络开销。
             请求页一律被 transport 纠正回 state.page（屏幕页），站点内部页码也跟着回正。 */
          probeClick(goNext ? next : prev0);
          setTimeout(function () {
            var g2 = activeGrid();
            var p2 = g2 && paginationOf(g2);
            if (!p2) return;
            var b2 = p2.querySelectorAll('button');
            var back = goNext ? b2[0] : b2[b2.length - 1];
            probeClick(back);
          }, 80);
          return true;
        }
      }
    }
    return modalReload();
  }

  /* ---------- 温和刷新：按新数据就地改当前屏幕上的卡片（不重建 DOM、不闪、不滚回顶部） ----------
     原来变更后走 reloadList()（分页器 next→prev 或开详情再关），站点会把整张网格重建两三次，
     还会 scrollToTop，视觉上就是一闪 + 列表抖动。
     做法：新全量到手后，找出当前页那批卡片（同一批 CharacterId）：
       1) 逐张就地改 data-assets / data-sacrifices / data-level、
          #tg-temple-level（精炼后 +N）、#tg-temple-progress 的「A / S」文字与进度条、
          星之力 title、底部的 Rate 文案；
       2) 排序变了只移动已有节点（appendChild 不重建），图片/事件都不重来；
       3) 只有卡片集合都变了（如受损排序里修好的塔被挤出本页）才返回 false → 调用方退回 reloadList()。 */
  function fmtRate(n) {
    n = Number(n);
    if (!isFinite(n)) n = 0;
    var neg = n < 0;
    var parts = Math.abs(n).toFixed(2).split('.');
    var frac = parts[1].replace(/0+$/, '');
    return (neg ? '-' : '') + fmt(parts[0]) + (frac ? '.' + frac : '');
  }

  function patchTempleCard(t, it) {
    if (!t || !it) return false;
    var a = Math.round(Number(it.Assets) || 0);
    var s = Math.round(Number(it.Sacrifices) || 0);
    var lv = Number(it.Level) || 0;
    var rf = Number(it.Refine) || 0;
    var sf = Number(it.StarForces) || 0;
    try {
      t.setAttribute('data-assets', String(it.Assets == null ? a : it.Assets));
      t.setAttribute('data-sacrifices', String(it.Sacrifices == null ? s : it.Sacrifices));
      t.setAttribute('data-level', String(it.Level == null ? lv : it.Level));
      if (it.Name != null) t.setAttribute('data-name', String(it.Name));
    } catch (e) { }

    var lvEl = t.querySelector('#tg-temple-level');
    if (lvEl) setText(lvEl, rf > 0 ? '+' + rf : String(lv));

    var prog = t.querySelector('#tg-temple-progress');
    if (prog) {
      var txt = null;
      var nodes = prog.querySelectorAll('div');
      for (var i = 0; i < nodes.length; i++) {
        if (nodes[i].id === 'tg-progress-bar') break;
        if (!nodes[i].querySelector('div')) { txt = nodes[i]; break; }
      }
      if (txt) setText(txt, fmt(a) + ' / ' + fmt(s));
      var bar = prog.querySelector('#tg-progress-bar');
      if (bar) {
        var mx = s || 1;
        var pct = Math.min(Math.max(a / mx * 100, 0), 100);
        try {
          bar.setAttribute('data-value', String(a));
          bar.setAttribute('data-max', String(s));
        } catch (e2) { }
        var fill = bar.querySelector('div');
        if (fill && fill.style) fill.style.width = pct + '%';
      }
    }

    var star = t.querySelector('#tg-temple-star-forces');
    if (star) { try { star.setAttribute('title', '已贡献星之力: ' + fmt(sf)); } catch (e3) { } }

    var bt = t.querySelector('#tg-temple-bottom-text');
    if (bt) setText(bt, '+' + fmtRate(it.Rate));
    return true;
  }

  function patchTempleCards() {
    var full = state.full;
    if (!full || !full.itemMap) return false;
    var grid = activeGrid();
    if (!grid) return false;
    var cards = templeCards();
    var mine = [];
    for (var i = 0; i < cards.length; i++) {
      if (cards[i].grid === grid) mine.push(cards[i]);
    }
    if (!mine.length) return false;

    var list = dataset();
    if (!list || !list.length) return false;
    var size = 24;
    var pages = Math.max(1, Math.ceil(list.length / size));
    var page = parseInt(state.shownPage, 10) || 1;
    page = clamp(page, 1, pages);
    var slice = list.slice((page - 1) * size, page * size);
    if (!slice.length || slice.length !== mine.length) return false;

    var byCid = {};
    for (var j = 0; j < mine.length; j++) {
      var cid0 = mine[j].t.getAttribute('data-character-id');
      if (cid0 == null || byCid[cid0]) return false;
      byCid[cid0] = mine[j];
    }
    for (var k = 0; k < slice.length; k++) {
      if (!byCid[cidOf(slice[k])]) return false;
    }

    var sameOrder = true;
    for (var m = 0; m < slice.length; m++) {
      if (cidOf(slice[m]) !== mine[m].t.getAttribute('data-character-id')) { sameOrder = false; break; }
    }
    for (var n = 0; n < slice.length; n++) {
      var fresh = slice[n];
      var c = byCid[cidOf(fresh)];
      /* 站点闭包里握着的旧对象同步改掉（开详情 / 后续操作读到新值） */
      var old = state.servedMap && state.servedMap[cidOf(fresh)];
      if (old && old !== fresh) {
        try {
          var keys = ['Assets', 'Sacrifices', 'Level', 'Refine', 'StarForces', 'Rate',
            'CharacterLevel', 'ZeroCount', 'Name', 'UserId', 'Id', 'CharacterId'];
          for (var q = 0; q < keys.length; q++) {
            if (fresh[keys[q]] !== undefined) old[keys[q]] = fresh[keys[q]];
          }
        } catch (e4) { }
      }
      patchTempleCard(c.t, fresh);
      if (!sameOrder) {
        try { grid.appendChild(c.wrap); } catch (e) { }
      }
    }
    return true;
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

  function clearTradeBoxTags() {
    /* 固定资产卡片里不再挂面板角标；把以前误加的 .tgsx-tags 一并清掉 */
    var els = document.querySelectorAll('#tg-trade-box-temple .tgsx-tags, #tg-trade-box-temple-list .tgsx-tags');
    for (var i = 0; i < els.length; i++) {
      if (els[i].parentNode) els[i].parentNode.removeChild(els[i]);
    }
  }

  function decorate() {
    clearTradeBoxTags();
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
    minAmt: 0,          /* ≥ 持股数筛选：0 = 不限（20261225a） */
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

  function popFilterOn() { return pop.level !== 0 || pop.priceSort !== 0 || pop.minAmt > 0; }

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
    if (pop.minAmt > 0) {
      var keptM = [];
      for (var im = 0; im < arr.length; im++) {
        if ((Number(arr[im].UserTotal) || 0) >= pop.minAmt) keptM.push(arr[im]);
      }
      arr = keptM;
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
      '<label class="tgsx-sfb-minbox" title="只显示持股数 ≥ 输入数字的角色（留空＝不限）">≥<input type="number" class="tgsx-sfb-min" min="0" step="1" placeholder="持股数" value="' + (pop.minAmt > 0 ? pop.minAmt : '') + '"><span class="tgsx-sfb-minunit">股</span></label>' +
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
    bar.addEventListener('input', function (e) {
      var t = e.target;
      if (!t || !t.classList || !t.classList.contains('tgsx-sfb-min')) return;
      var v = parseInt(t.value, 10);
      var n = (isNaN(v) || v < 0) ? 0 : v;
      if (n === pop.minAmt) return;
      pop.minAmt = n;
      renderPopBar();
      kickPopReload();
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

    var minInp = bar.querySelector('.tgsx-sfb-min');
    if (minInp) {
      var msv = pop.minAmt > 0 ? String(pop.minAmt) : '';
      if (minInp.value !== msv && document.activeElement !== minInp) minInp.value = msv;
      var mbox = minInp.parentNode;
      if (mbox && mbox.classList) { if (pop.minAmt > 0) mbox.classList.add('on'); else mbox.classList.remove('on'); }
    }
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
      state.page = 1;                              /* 取消搜索 → 固定回第 1 页（不管站点内部页码停在哪） */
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
    if (changed) state.page = 1;                   /* 新搜索词 → 从筛后的第 1 页看起 */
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
        state.page = 1;                              /* 换等级筛选 → 从筛后的第 1 页看起 */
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
      try { decorateTradeStar(); } catch (eSF) { }
    }

    refreshBar();
    if (needLoad) {
      state.page = 1;                                /* 换排序 / 一键补塔开关 → 从第 1 页看起 */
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

  /* 头像地址统一走站点自己的镜像 CDN（20261225a 修头像加载不出）：
     站点原图有两类——lain.bgm.tv 的 Bangumi 头像 / tinygrail.oss 的 OSS 头像；
     OSS 直连会 403，lain 直连也不稳，站点页面一律经 https://tinygrail.mange.cn/ 代理：
       lain.bgm.tv/…（可带 r/400/）→ tinygrail.mange.cn/bgm/…
       tinygrail.oss…/avatar/xx.jpg → tinygrail.mange.cn/avatar/xx.jpg!w120
       /avatar/xx.jpg → tinygrail.mange.cn/avatar/xx.jpg!w120
       api.bgm.tv/v0/characters/{id}/image?type=small → tinygrail.mange.cn/bgm/character/{id}/small.jpg
     没有头像时用站点默认头像（同样走镜像），避免空白 / 破图。 */
  var AVA_CDN = 'https://tinygrail.mange.cn/';
  var AVA_OSS_RE = /^https?:\/\/tinygrail\.oss-cn-hangzhou\.aliyuncs\.com\//i;
  var AVA_BGM_RE = /^(?:https?:)?\/\/lain\.bgm\.tv\/((?:r\/[1-9]\d{1,3}\/)?pic\/(?:crt|user|cover)\/(?:[\w-]{1,32}\/){1,6}[\w-]{1,160}\.(?:jpe?g|png|gif|webp))(?:[?#].*)?$/i;
  function avaUrl(it) {
    var src = String((it && it.Icon) || '');
    if (!src) return AVA_CDN + 'bgm/pic/user/l/icon.jpg';
    var m = src.match(/^https?:\/\/api\.bgm\.tv\/v0\/characters\/([1-9]\d{0,8})\/image\?type=small$/);
    if (m) return AVA_CDN + 'bgm/character/' + m[1] + '/small.jpg';
    if (AVA_BGM_RE.test(src)) return AVA_CDN + 'bgm/' + src.replace(AVA_BGM_RE, '$1');
    if (AVA_OSS_RE.test(src)) return AVA_CDN + src.replace(AVA_OSS_RE, '') + '!w120';
    if (src.indexOf('/avatar') === 0) return AVA_CDN + src.replace(/^\/+/, '') + '!w120';
    if (src.indexOf('//') === 0) return 'https:' + src;
    if (src.charAt(0) === '/') return 'https://tinygrail.com' + src;
    return src;
  }
  function avaHtml(it) {
    var src = avaUrl(it);
    return '<img class="tgsx-ava" src="' + escapeAttr(src) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.visibility=\'hidden\'">';
  }
  function closeAnyPanel() {
    try { closeFixPanel(); } catch (e) { }
    try { closeSacPanel(); } catch (e2) { }
    try { closeAnPanel(); } catch (e3) { }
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
        '<span class="tgs-sac-name"><span class="tgsx-cname" data-tgsx-cid="' + escapeAttr(r.cid) + '" title="点击看角色详情">' + escapeAttr(r.name) + '</span>' +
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
    if (!sacUI) return;
    var t = e.target;
    if (!t || !t.closest) return;
    /* 20261225a：点角色名 → 打开站点角色详情（角色交易盒），不切换勾选 */
    var nm = t.closest('.tgsx-cname');
    if (nm && sacUI.root.contains(nm)) {
      if (e.stopPropagation) e.stopPropagation();
      var ncid = nm.getAttribute('data-tgsx-cid') || '';
      if (ncid) openCharDetail(ncid);
      return;
    }
    if (sacUI.running) return;
    if (t.tagName === 'INPUT') return;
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

/* ================= 9.8 持股分析 · 卖给最高买单（20261225a） =================
     入口：「我的资产」页「资产明细」标题右边按钮 #tgsx-an-btn（syncAnBtn 幂等重挂）。
     面板 #tgsx-anpop（标题栏可拖动，位置记 localStorage；双击标题栏复位）：
       · 我的持股（UserAmount > 0）逐个拉 chara/depth/{cid}（并发 10，失败重试 1 次）→ 取「最高普通买单价」：
         Bids 里 Amount > 0 且非冰山（Type !== 1）的最大 Price（同价多笔合并数量）；没有普通买单 = 不可卖。
       · 这里不再预拉发行价（chara/charts 响应大，全量预拉太慢）；发行价改为在角色详情里按需查看（见 9.8c）。
       · 先显示内容再加载剩余：持股 / 缓存命中的行先画出来（还没读到的显示「读取中…」），
         盘口逐个读回来就补上（80ms 合并刷新一次，不阻塞整页）。
       · 盘口缓存 localStorage 60 秒（重开面板 / 刷新页面直接复用）；「重读盘口」忽略缓存重拉。
       · 按最高买单价从高到低排（读取中居中，无买单 / 读取失败沉底，不可勾选）；每页 48 个。
       · 筛选（可叠加，都是 ≥ 含等于）：「≥ 燃料价」（按角色等级取站内 ICO 表最低拿股价，Lv0–4 统一 57.14）、
         「≥ 输入框」（最高买单价 ≥ 输入数字）。
       · 勾选 / 取消（点整行或复选框；点角色名 → 角色详情，不切换勾选）→ 确认层（提醒「现价最高买单不一定是最高买单」）
         → 逐个 POST chara/ask/{cid}/{最高买单价}/{可用股数}（按该价挂卖单，等于卖给盘口出价最高的买单）。
     执行完清圣殿 / 持股 / 盘口缓存并重拉。 */
  var anUI = null;
  /* 各等级「最低拿股价（燃料价）」：站内 ICO 等级表该列，同等级多行取最低一行；
     Lv0–4 没有对应行（或更低），按用户口径统一用 Lv4 那行：57.14。
     下标 = 角色等级；按用户口径 Lv12 及以上一律按 1537.45（Lv12 那档）算，不再往上加。 */
  var AN_FUEL = [57.14, 57.14, 57.14, 57.14, 57.14, 76, 107.69, 150, 202.11, 334.4, 601.18, 948.84,
    1537.45];
  var AN_PAGE_SIZE = 48;     /* 每页 48 个 */
  var AN_DEPTH_PAR = 10;     /* 盘口并发（实测站点 10~20 并发无 429，10 稳一点） */
  var AN_DEPTH_RETRY = 1;    /* 单个盘口失败重试次数 */
  var AN_DEPTH_TTL = 60 * 1000;     /* 盘口缓存 60 秒 */
  var AN_DEPTH_GO = 15000;   /* 盘口单次请求兜底超时 */
  var AN_DEPTH_LS = 'tgsx_an_depth_v1';   /* { cid: { p: 最高买单价|null, a: 数量, t: 缓存时间 } } */
  var AN_POS_LS = 'tgsx_an_pos_v1';       /* { x, y } 面板上次拖动到的位置 */
  var AN_DEPTH_MAX = 600;    /* 盘口缓存最多留 600 个角色（超出删最旧的） */

  function anLsJson(key) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return null;
      var o = JSON.parse(raw);
      return (o && typeof o === 'object') ? o : null;
    } catch (e) { return null; }
  }
  function anLsSetJson(key, obj) {
    try { localStorage.setItem(key, JSON.stringify(obj)); } catch (e) { }
  }
  function anTrimObj(o, max) {
    var keys = Object.keys(o);
    if (keys.length <= max) return;
    for (var i = 0; i < keys.length - max; i++) delete o[keys[i]];
  }

  /* ---------- 缓存：盘口（60 秒）/ 面板位置 ---------- */
  var anDepthMem = null;   /* cid -> { p, a, t } */
  var anSaveT = 0;         /* 300ms 合并写 localStorage */
  function anDepthCache() {
    if (anDepthMem) return anDepthMem;
    var o = anLsJson(AN_DEPTH_LS);
    anDepthMem = (o && typeof o === 'object') ? o : {};
    return anDepthMem;
  }
  function anScheduleSave() {
    if (anSaveT) return;
    anSaveT = setTimeout(function () {
      anSaveT = 0;
      anLsSetJson(AN_DEPTH_LS, anDepthCache());
    }, 300);
  }
  function anDepthRead(cid) {
    var m = anDepthCache(), e = m[cid];
    if (!e || typeof e !== 'object') return null;
    var t = Number(e.t) || 0;
    if (!(t > 0)) return null;
    var now = Date.now();
    if (now - t > AN_DEPTH_TTL || t - now > 60000) return null;   /* 过期（或时钟异常）→ 重新读 */
    return { price: (e.p == null ? null : Number(e.p)), amount: Number(e.a) || 0 };
  }
  function anDepthPut(cid, price, amount) {
    var m = anDepthCache();
    m[cid] = { p: (price == null ? null : price), a: amount || 0, t: Date.now() };
    anTrimObj(m, AN_DEPTH_MAX);
    anScheduleSave();
  }
  function anClearDepthCache() {
    anDepthMem = {};
    try { localStorage.removeItem(AN_DEPTH_LS); } catch (e) { }
  }
  function anReadPos() {
    var o = anLsJson(AN_POS_LS);
    if (!o) return null;
    var x = Number(o.x), y = Number(o.y);
    if (!isFinite(x) || !isFinite(y)) return null;
    return { x: x, y: y };
  }
  function anSavePos(x, y) { anLsSetJson(AN_POS_LS, { x: Math.round(x), y: Math.round(y) }); }
  function anClearPos() { try { localStorage.removeItem(AN_POS_LS); } catch (e) { } }

  function anFuelOf(lv) {
    lv = parseInt(lv, 10);
    if (!(lv >= 0)) lv = 0;
    if (lv >= AN_FUEL.length) lv = AN_FUEL.length - 1;
    return AN_FUEL[lv];
  }

  /* 盘口「最高普通买单」：Bids 中 Amount > 0 且非冰山（Type === 1 是冰山，站点显示 ₵--、不参与撮合）的最大 Price；
     同价多笔合并数量；没有普通买单 → { price: null, amount: 0 } */
  function anBestBid(val) {
    var arr = (val && val.Bids) || [];
    var best = null, amt = 0;
    for (var i = 0; i < arr.length; i++) {
      var b = arr[i] || {};
      var p = Number(b.Price) || 0;
      var a = Number(b.Amount) || 0;
      if (!(p > 0) || !(a > 0)) continue;
      if (b.Type === 1) continue;
      if (best === null || p > best + 1e-9) { best = p; amt = a; }
      else if (Math.abs(p - best) <= 1e-9) { amt += a; }
    }
    return { price: best, amount: amt };
  }

  /* 「资产明细」标题右边的新按钮：站点整块重绘会换掉节点 → 每轮 sync 幂等重挂 */
  function syncAnBtn() {
    var host = document.getElementById('tg-rakuen-home-assets-tab');
    if (!host) return;
    var title = null;
    var divs = host.querySelectorAll('div.text-sm.font-semibold');
    for (var i = 0; i < divs.length; i++) {
      var tx = String(divs[i].textContent || '').replace(/^\s+/, '');
      if (tx.indexOf('资产明细') === 0) { title = divs[i]; break; }
    }
    if (!title || !title.parentNode) return;
    var btn = document.getElementById('tgsx-an-btn');
    if (!btn) {
      btn = document.createElement('span');
      btn.id = 'tgsx-an-btn';
      btn.className = 'tgsx-an-btn';
      btn.setAttribute('role', 'button');
      btn.textContent = '持股分析';
    }
    if (btn.parentNode !== title.parentNode || btn.previousSibling !== title) {
      title.parentNode.insertBefore(btn, title.nextSibling);
    }
    var onNow = !!anUI;
    var cls = 'tgsx-an-btn' + (onNow ? ' on' : '');
    if (btn.className !== cls) btn.className = cls;
    var tip = onNow ? '持股分析面板开着（点一下收起）' : '分析我的持股：按盘口最高买单价从高到低排行，可按 ≥ 燃料价 / ≥ 输入买单价筛选，勾选后批量卖给最高买单（点名字看角色详情）';
    if (btn.title !== tip) btn.title = tip;
  }

  function startAn() {
    if (!state.username) {
      apiGet('chara/user/assets', function (d) {
        var name = d && d.State === 0 && d.Value ? (d.Value.Name || '') : '';
        if (!name) { setHint('拿不到用户名，先翻一页圣殿列表再试'); return; }
        state.username = name;
        startAn();
      });
      return;
    }
    openAnPanel();
  }

  function dropAnPanel() {
    if (anUI && anUI.__unbindDrag) { try { anUI.__unbindDrag(); } catch (e) { } }
    if (anUI && anUI.__onResize) { try { window.removeEventListener('resize', anUI.__onResize); } catch (e2) { } }
    anUI = null;
    var old = document.getElementById('tgsx-anpop');
    if (old && old.parentNode) old.parentNode.removeChild(old);
  }
  function closeAnPanel() {
    dropAnPanel();
    refreshBar();
    syncAnBtn();
  }

  /* ---------- 面板位置：拖动 / 复位 / 夹回视口 ---------- */
  function anClampXY(box, x, y) {
    var vw = window.innerWidth || 1024, vh = window.innerHeight || 768;
    var bw = box.offsetWidth || 0, bh = box.offsetHeight || 0;
    var keepX = Math.min(120, bw), keepY = Math.min(36, bh);
    x = clamp(Number(x) || 0, keepX - bw, vw - keepX);
    y = clamp(Number(y) || 0, 0, Math.max(0, vh - keepY));
    return { x: Math.round(x), y: Math.round(y) };
  }
  function anApplyPos(box, x, y) {
    box.style.position = 'fixed';
    box.style.left = Math.round(x) + 'px';
    box.style.top = Math.round(y) + 'px';
    box.style.margin = '0';
  }
  function anResetPos(box) {
    box.style.position = ''; box.style.left = ''; box.style.top = ''; box.style.margin = '';
  }
  function anRefitPos() {
    if (!anUI || !anUI.pos) return;
    var box = anUI.root.querySelector('.tgs-an-box');
    if (!box) return;
    var p = anClampXY(box, anUI.pos.x, anUI.pos.y);
    anApplyPos(box, p.x, p.y);
    anUI.pos = p;
  }
  /* 标题栏按住拖动；双击复位（清除记住的位置）。返回解绑函数（关面板时调用） */
  function anBindDrag(box) {
    var head = box.querySelector('.tgs-an-head');
    if (!head) return function () { };
    var drag = null;
    function onDown(e) {
      if (e.button != null && e.button !== 0) return;
      var t = e.target;
      if (t && t.closest && t.closest('.tgs-an-close')) return;
      var rect = box.getBoundingClientRect ? box.getBoundingClientRect() : { left: 0, top: 0 };
      drag = { sx: Number(e.clientX) || 0, sy: Number(e.clientY) || 0, ox: rect.left || 0, oy: rect.top || 0 };
      anApplyPos(box, drag.ox, drag.oy);
      if (anUI) anUI.dragging = true;
      if (e.preventDefault) e.preventDefault();
    }
    function onMove(e) {
      if (!drag) return;
      var p = anClampXY(box, drag.ox + ((Number(e.clientX) || 0) - drag.sx), drag.oy + ((Number(e.clientY) || 0) - drag.sy));
      anApplyPos(box, p.x, p.y);
      if (anUI) anUI.pos = p;
    }
    function onUp() {
      if (!drag) return;
      drag = null;
      if (anUI) { anUI.dragging = false; if (anUI.pos) anSavePos(anUI.pos.x, anUI.pos.y); }
    }
    function onDbl(e) {
      var t = e.target;
      if (t && t.closest && t.closest('.tgs-an-close')) return;
      anResetPos(box);
      anClearPos();
      if (anUI) anUI.pos = null;
    }
    head.addEventListener('mousedown', onDown);
    head.addEventListener('dblclick', onDbl);
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    return function () {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
  }

  function openAnPanel() {
    dropAnPanel();
    var root = document.createElement('div');
    root.id = 'tgsx-anpop';
    root.innerHTML =
      '<div class="tgs-an-box">' +
        '<div class="tgs-an-head" title="按住标题栏拖动窗口；双击标题栏复位">' +
          '<span class="tgs-an-grip">⋮⋮</span>' +
          '<span class="tgs-an-title">持股分析 · 卖给最高买单<small class="tgs-an-dragtip">可拖动 · 双击复位</small></span>' +
          '<span class="tgs-an-close" title="关闭">×</span></div>' +
        '<div class="tgs-an-sub">按每个角色盘口「最高普通买单价」从高到低排列；勾选后按这个价格挂卖单（股数 = 可用全部），也就是卖给盘口出价最高的买单。<br>' +
          '<b class="tgs-an-alert">⚠ 提醒：现价最高买单不一定是最高买单</b> —— 排序 / 定价用的是盘口最高买单价，不是「现价」（Current）；两者可能差很多，也可能一笔普通买单都没有（无买单的排在最后，不能卖）。<br>' +
          '筛选可叠加，都是 ≥（含等于）：「≥ 燃料价」按角色等级取站内 ICO 表最低拿股价（Lv5 76 / Lv6 107.69 / Lv7 150 / Lv8 202.11 / Lv9 334.4 …；Lv0–4 统一 57.14，Lv12 及以上统一按 1537.45）；「≥ 输入框」按最高买单价筛。想看某个角色的<b>发行价</b>，点它的名字打开角色详情（按需读取，不在这个面板里预拉）。<br>' +
          '持股行立即显示，盘口逐个读回来就补上（不用等全部读完）；盘口缓存 60 秒；每页 48 个。</div>' +
        '<div class="tgs-an-flt">' +
          '<span class="tgs-an-chip" data-f="fuel" title="只留下 最高买单价 ≥ 该角色等级燃料价（最低拿股价）的持股（含等于；Lv0–4 按 57.14，Lv12 及以上按 1537.45）">≥ 燃料价</span>' +
          '<label class="tgs-an-minbox" title="只留下 最高买单价 ≥ 输入数字 的持股（留空＝不限）">≥<input type="number" class="tgs-an-min" min="0" step="any" placeholder="买单价"><span class="tgs-an-minunit">₵</span></label>' +
          '<span class="tgs-an-stat">…</span>' +
        '</div>' +
        '<div class="tgs-an-bar">' +
          '<span class="tgs-an-btn" data-do="all" title="勾选当前筛选结果里所有能卖（有普通买单）的持股（跨页生效）">筛选并全选</span>' +
          '<span class="tgs-an-btn" data-do="clear">清空选择</span>' +
          '<span class="tgs-an-btn" data-do="reload" title="忽略 60 秒盘口缓存，重新读取全部盘口">重读盘口</span>' +
        '</div>' +
        '<div class="tgs-an-body"><div class="tgs-an-empty">加载持股中…</div></div>' +
        '<div class="tgs-an-pager"></div>' +
        '<div class="tgs-an-foot">' +
          '<div class="tgs-an-info">…</div>' +
          '<div class="tgs-an-btn cancel">取消</div>' +
          '<div class="tgs-an-btn ok disabled">确认卖出</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(root);
    var box = root.querySelector('.tgs-an-box');

    anUI = {
      root: root, holdings: null, holdErr: false, loaded: false,
      rows: [], rowMap: {}, sel: {}, running: false, confirming: false, finished: false,
      fFuel: false, minBid: 0, page: 1,
      phase: 'hold', total: 0, dDone: 0, dFail: 0,
      pos: null, dragging: false, depthGen: 0, __unbindDrag: null, __onResize: null
    };

    /* 上次拖动到的位置（夹回当前视口） */
    var sp = anReadPos();
    if (sp) { var p0 = anClampXY(box, sp.x, sp.y); anApplyPos(box, p0.x, p0.y); anUI.pos = p0; }
    anUI.__unbindDrag = anBindDrag(box);
    anUI.__onResize = function () { if (anUI) anRefitPos(); };
    window.addEventListener('resize', anUI.__onResize);

    root.querySelector('.tgs-an-close').addEventListener('click', closeAnPanel);
    root.querySelector('.tgs-an-btn.cancel').addEventListener('click', closeAnPanel);
    root.querySelector('.tgs-an-btn.ok').addEventListener('click', function () {
      if (!anUI || anUI.running || anUI.finished) return;
      if (anUI.confirming) runAn();
      else openAnConfirm();
    });
    root.querySelectorAll('.tgs-an-flt .tgs-an-chip').forEach(function (chip) {
      chip.addEventListener('click', function () {
        if (!anUI || anUI.running) return;
        if (chip.getAttribute('data-f') === 'fuel') anUI.fFuel = !anUI.fFuel;
        anUI.confirming = false;
        anUI.page = 1;
        pruneAnSel();
        renderAnChips();
        renderAnList();
        updateAnInfo();
      });
    });
    var minInp = root.querySelector('.tgs-an-min');
    minInp.addEventListener('input', function () {
      if (!anUI || anUI.running) return;
      var v = parseFloat(minInp.value);
      var n = (isNaN(v) || v <= 0) ? 0 : v;
      if (n === anUI.minBid) return;
      anUI.minBid = n;
      anUI.confirming = false;
      anUI.page = 1;
      pruneAnSel();
      renderAnChips();
      renderAnList();
      updateAnInfo();
    });
    root.querySelector('.tgs-an-pager').addEventListener('click', function (e) {
      if (!anUI || anUI.running || anUI.confirming) return;
      var t = e.target && e.target.closest ? e.target.closest('.tgs-an-pgbtn') : null;
      if (!t || t.classList.contains('disabled')) return;
      var np = (parseInt(anUI.page, 10) || 1) + (t.getAttribute('data-pg') === 'prev' ? -1 : 1);
      if (np === anUI.page) return;
      anUI.page = np;
      var b = root.querySelector('.tgs-an-body');
      if (b) b.scrollTop = 0;
      renderAnList();
      updateAnInfo();
    });
    root.querySelectorAll('.tgs-an-bar .tgs-an-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!anUI || anUI.running) return;
        var act = btn.getAttribute('data-do');
        if (act === 'reload') {
          /* 忽略盘口缓存重新读 */
          anClearDepthCache();
          var rs = anUI.rows;
          for (var j = 0; j < rs.length; j++) { rs[j].bid = null; rs[j].bidAmt = 0; rs[j].depth = 0; }
          anUI.dDone = 0; anUI.dFail = 0; anUI.finished = false;
          anUI.confirming = false;
          anUI.phase = rs.length ? 'depth' : 'ready';
          pruneAnSel();
          sortAnRows();
          renderAnList();
          updateAnInfo();
          if (rs.length) loadAnDepth();
          return;
        }
        if (act === 'all') {
          var vis = anVisible(), n = 0;
          for (var i = 0; i < vis.length; i++) {
            var r = vis[i];
            if (r.bid != null && r.shares > 0) { anUI.sel[r.cid] = 1; n++; }
          }
          if (!n) setHint(anUI.rows.length ? (anUI.phase !== 'ready' ? '盘口还没读完：先等一会儿，或先勾已经有买单的行' : '当前筛选条件下没有可卖的持股（要盘口有普通买单）') : '没有可用持股');
        } else if (act === 'clear') {
          anUI.sel = {};
        }
        anUI.confirming = false;
        renderAnList();
        updateAnInfo();
      });
    });

    var body = root.querySelector('.tgs-an-body');
    body.addEventListener('click', onAnRowClick);
    body.addEventListener('change', onAnCbChange);

    renderAnChips();
    renderAnList();
    updateAnInfo();
    syncAnBtn();
    loadHoldAll(function (ok, items) {
      if (!anUI || anUI.root !== root) return;
      var arr = [];
      if (ok && items) {
        for (var k = 0; k < items.length; k++) if ((Number(items[k].UserAmount) || 0) > 0) arr.push(items[k]);
      }
      anUI.holdErr = !ok;
      anUI.holdings = arr;
      anUI.loaded = true;
      buildAnRows();
      sortAnRows();
      pruneAnSel();
      renderAnList();
      updateAnInfo();
      anRefitPos();
      loadAnDepth();
    }, false);
  }

  function buildAnRows() {
    if (!anUI) return;
    var hs = anUI.holdings || [];
    var rows = [];
    for (var i = 0; i < hs.length; i++) {
      var h = hs[i];
      var cid = cidOf(h);
      if (!cid) continue;
      var r = {
        cid: cid, h: h, name: h.Name || ('#' + cid),
        lv: Number(h.Level) || 0,
        cur: popPriceOf(h),
        shares: Number(h.UserAmount) || 0,
        bid: null, bidAmt: 0, depth: 0   /* 0 未读（读取中）/ 1 已读（bid 为 null = 无买单）/ 2 失败 */
      };
      /* 盘口缓存命中：立即填上，不用等 */
      var dc = anDepthRead(cid);
      if (dc) { r.bid = dc.price; r.bidAmt = dc.amount; r.depth = 1; }
      rows.push(r);
    }
    anUI.rows = rows;
    anUI.rowMap = {};
    anUI.sel = {};
    anUI.page = 1;
    anUI.confirming = false;
    anUI.finished = false;
    var dDone = 0;
    for (var j = 0; j < rows.length; j++) if (rows[j].depth !== 0) dDone++;
    anUI.total = rows.length;
    anUI.dDone = dDone; anUI.dFail = 0;
    anUI.phase = rows.length ? 'depth' : 'ready';
  }

  function fetchDepth(cid, tries, cb) {
    var done = false;
    var guard = setTimeout(function () {
      if (done) return;
      done = true;
      cb(null);
    }, AN_DEPTH_GO);
    apiGet('chara/depth/' + cid, function (d) {
      if (done) return;
      clearTimeout(guard);
      done = true;
      if (d && d.State === 0 && d.Value) { cb(d.Value); return; }
      if (tries > 0) { setTimeout(function () { fetchDepth(cid, tries - 1, cb); }, 300); return; }
      cb(null);
    });
  }

  var anRenderT = 0;
  /* 结果逐个回来 → 80ms 合并刷新一次（排序 / 重绘当前页 / 统计）；确认层 / 执行中不重绘 body */
  function scheduleAnRender() {
    if (anRenderT) return;
    anRenderT = setTimeout(function () {
      anRenderT = 0;
      if (!anUI) return;
      if (anUI.confirming || anUI.running) { updateAnInfo(); return; }
      sortAnRows();
      pruneAnSel();
      renderAnList();
      updateAnInfo();
    }, 80);
  }

  function loadAnDepth() {
    if (!anUI) return;
    var root = anUI.root;
    var rows = anUI.rows;
    var gen = ++anUI.depthGen;
    if (!rows.length) { anUI.phase = 'ready'; anUI.dDone = 0; renderAnList(); updateAnInfo(); return; }
    var queue = [];
    for (var i = 0; i < rows.length; i++) if (!rows[i].depth) queue.push(rows[i]);
    if (!queue.length) {
      anUI.phase = 'ready';
      sortAnRows(); pruneAnSel(); renderAnList(); updateAnInfo();
      return;
    }
    anUI.phase = 'depth';
    renderAnList();
    updateAnInfo();
    var next = 0, active = 0;
    function pump() {
      if (!anUI || anUI.root !== root || anUI.depthGen !== gen) return;
      while (active < AN_DEPTH_PAR && next < queue.length) {
        (function (r) {
          active++;
          fetchDepth(r.cid, AN_DEPTH_RETRY, function (val) {
            active--;
            if (!anUI || anUI.root !== root || anUI.depthGen !== gen) return;
            if (val) {
              var bb = anBestBid(val);
              r.bid = bb.price; r.bidAmt = bb.amount; r.depth = 1;
              anDepthPut(r.cid, bb.price, bb.amount);
            } else {
              r.bid = null; r.bidAmt = 0; r.depth = 2; anUI.dFail++;
            }
            anUI.dDone++;
            if (anUI.dDone >= anUI.total) {
              anUI.phase = 'ready';
              scheduleAnRender();
            } else {
              scheduleAnRender();
            }
            pump();
          });
        })(queue[next++]);
      }
    }
    pump();
  }

  function sortAnRows() {
    if (!anUI) return;
    function grp(r) {
      if (r.bid != null) return 0;
      if (r.depth === 0) return 1;   /* 读取中（还没读到盘口） */
      if (r.depth === 1) return 2;   /* 无买单 */
      return 3;                      /* 读取失败 */
    }
    anUI.rows.sort(function (x, y) {
      var gx = grp(x), gy = grp(y);
      if (gx !== gy) return gx - gy;                     /* 有买单的在前；读取中居中；无买单 / 读取失败沉底 */
      if (gx === 0 && Math.abs(y.bid - x.bid) > 1e-9) return y.bid - x.bid;   /* 最高买单价 高 → 低 */
      if (y.shares !== x.shares) return y.shares - x.shares;
      return String(x.cid).localeCompare(String(y.cid));
    });
  }

  /* 单行是否通过当前筛选（两个条件叠加，都是 ≥ 含等于） */
  function anRowPass(r) {
    if (!anUI) return false;
    if (anUI.fFuel && (r.bid == null || r.bid < anFuelOf(r.lv) - 1e-9)) return false;
    if (anUI.minBid > 0 && (r.bid == null || r.bid < anUI.minBid - 1e-9)) return false;
    return true;
  }
  function anVisible() {
    var out = [];
    if (!anUI) return out;
    for (var i = 0; i < anUI.rows.length; i++) if (anRowPass(anUI.rows[i])) out.push(anUI.rows[i]);
    return out;
  }
  function pruneAnSel() {
    if (!anUI) return;
    var keep = {};
    var vis = anVisible();
    for (var i = 0; i < vis.length; i++) {
      var r = vis[i];
      if (anUI.sel[r.cid] && r.bid != null && r.shares > 0) keep[r.cid] = 1;
    }
    anUI.sel = keep;
  }
  function anSelected() {
    var plan = [];
    if (!anUI) return plan;
    var vis = anVisible();
    for (var i = 0; i < vis.length; i++) {
      var r = vis[i];
      if (anUI.sel[r.cid] && r.bid != null && r.shares > 0) plan.push(r);
    }
    return plan;
  }
  function anMoney(n) {
    n = Math.round((Number(n) || 0) * 100) / 100;
    var neg = n < 0; n = Math.abs(n);
    var i = Math.floor(n), f = Math.round((n - i) * 100);
    if (f === 100) { i++; f = 0; }
    return (neg ? '-' : '') + '₵' + fmt(i) + '.' + (f < 10 ? '0' : '') + f;
  }
  /* 价格显示：整数不带小数（₵510），有零头保留两位（₵128.49） */
  function anPriceTxt(n) {
    n = Math.round((Number(n) || 0) * 100) / 100;
    if (Math.abs(n - Math.round(n)) < 1e-9) return '₵' + fmt(Math.round(n));
    return '₵' + n.toFixed(2);
  }

  function renderAnChips() {
    if (!anUI) return;
    anUI.root.querySelectorAll('.tgs-an-flt .tgs-an-chip').forEach(function (chip) {
      var isOn = chip.getAttribute('data-f') === 'fuel' ? anUI.fFuel : false;
      chip.classList.toggle('on', isOn);
    });
    var box = anUI.root.querySelector('.tgs-an-minbox');
    if (box) box.classList.toggle('on', anUI.minBid > 0);
  }

  function anPagerHtml(visN, pages, pg, from, to) {
    return '<span class="tgs-an-pgbtn' + (pg <= 1 ? ' disabled' : '') + '" data-pg="prev" title="上一页">‹ 上一页</span>' +
      '<span class="tgs-an-pginfo">第 ' + pg + ' / ' + pages + ' 页 · 本页 ' + (from + 1) + '–' + to + ' / 共 ' + fmt(visN) + ' 条（每页 ' + AN_PAGE_SIZE + ' 个）</span>' +
      '<span class="tgs-an-pgbtn' + (pg >= pages ? ' disabled' : '') + '" data-pg="next" title="下一页">下一页 ›</span>';
  }

  function renderAnList() {
    if (!anUI) return;
    var body = anUI.root.querySelector('.tgs-an-body');
    if (!body) return;
    var pager = anUI.root.querySelector('.tgs-an-pager');
    function setPager(html) { if (pager) pager.innerHTML = html; }
    if (!anUI.loaded) { anUI.rowMap = {}; setPager(''); body.innerHTML = '<div class="tgs-an-empty">加载持股中…</div>'; return; }
    if (anUI.holdErr) { anUI.rowMap = {}; setPager(''); body.innerHTML = '<div class="tgs-an-empty">持股加载失败，请刷新重试</div>'; return; }
    if (!anUI.rows.length) { anUI.rowMap = {}; setPager(''); body.innerHTML = '<div class="tgs-an-empty">没有可用持股（可用股 &gt; 0）</div>'; return; }
    var vis = anVisible();
    if (!vis.length) {
      anUI.rowMap = {}; setPager('');
      body.innerHTML = '<div class="tgs-an-empty">没有符合筛选条件的持股</div>';
      return;
    }
    var pages = Math.max(1, Math.ceil(vis.length / AN_PAGE_SIZE));
    var pg = anUI.page = clamp(parseInt(anUI.page, 10) || 1, 1, pages);
    var from = (pg - 1) * AN_PAGE_SIZE, to = Math.min(vis.length, from + AN_PAGE_SIZE);
    var html = '', rowMap = anUI.rowMap = {};
    for (var i = from; i < to; i++) {
      var r = vis[i];
      rowMap[r.cid] = r;
      var sellable = r.bid != null && r.shares > 0;
      var on = !!anUI.sel[r.cid];
      var rd = r.depth === 0;
      var cls = sellable ? '' : (rd ? ' wait' : (r.depth === 2 ? ' err' : ' nobid'));
      var curTxt = r.cur != null ? anPriceTxt(r.cur) : '—';
      var bidTxt = r.bid != null ? anPriceTxt(r.bid) : (rd ? '读取中…' : (r.depth === 2 ? '读取失败' : '无买单'));
      var fue = anFuelOf(r.lv);
      var thrHtml;
      if (r.bid != null) {
        var okF = r.bid >= fue - 1e-9;
        thrHtml = '<i class="' + (okF ? 'yes' : 'no') + '" title="燃料价（最低拿股价）' + anPriceTxt(fue) + '（≥ 含等于）">燃料价 ' + anPriceTxt(fue) + ' ' + (okF ? '✓' : '✗') + '</i>';
      } else {
        thrHtml = '<i class="no" title="没有普通买单 / 还没读到盘口，不能卖">燃料价 ' + anPriceTxt(fue) + '</i>';
      }
      html += '<div class="tgs-an-row' + cls + (on ? ' sel' : '') + '" data-cid="' + escapeAttr(r.cid) + '">' +
        '<input type="checkbox"' + (on ? ' checked' : '') + (sellable ? '' : ' disabled') + '>' +
        avaHtml(r.h) +
        '<span class="tgs-an-name"><span class="tgsx-cname" data-tgsx-cid="' + escapeAttr(r.cid) + '" title="点击看角色详情">' + escapeAttr(r.name) + '</span>' +
          (r.lv ? ' <small>Lv' + r.lv + '</small>' : ' <small class="st">ST</small>') + '</span>' +
        '<span class="tgs-an-meta" title="现价 = Current；最高买单 = 盘口最高普通买单价（不等于现价）">现价 ' + curTxt + ' · 最高买单 <b>' + bidTxt + '</b>' +
          (r.bid != null && r.bidAmt > 0 ? ' <i>×' + fmt(r.bidAmt) + '</i>' : '') + '</span>' +
        '<span class="tgs-an-shares">可用 ' + fmt(r.shares) + '</span>' +
        '<span class="tgs-an-thr">' + thrHtml + '</span>' +
        '</div>';
    }
    var keepTop = body.scrollTop;
    body.innerHTML = html;
    if (keepTop) body.scrollTop = keepTop;
    setPager(anPagerHtml(vis.length, pages, pg, from, to));
  }

  function onAnCbChange(e) {
    if (!anUI || anUI.running) return;
    var cb = e.target;
    if (!cb || cb.tagName !== 'INPUT' || cb.type !== 'checkbox') return;
    var row = cb.closest ? cb.closest('.tgs-an-row') : null;
    if (!row || !anUI.root.contains(row)) return;
    var cid = row.getAttribute('data-cid');
    var r = anUI.rowMap[cid];
    if (!r || r.bid == null || !(r.shares > 0)) { cb.checked = false; return; }
    var on = !!cb.checked;
    if (on) anUI.sel[cid] = 1; else delete anUI.sel[cid];
    if (row.classList.contains('sel') !== on) row.classList.toggle('sel', on);
    anUI.confirming = false;
    updateAnInfo();
  }

  function onAnRowClick(e) {
    if (!anUI || anUI.running) return;
    var t = e.target;
    if (!t || !t.closest) return;
    /* 点角色名 → 打开站点角色详情（角色交易盒，showModal 在顶层层叠，盖在面板之上），不切换勾选 */
    var nm = t.closest('.tgsx-cname');
    if (nm && anUI.root.contains(nm)) {
      if (e.stopPropagation) e.stopPropagation();
      var ncid = nm.getAttribute('data-tgsx-cid') || '';
      if (ncid) openCharDetail(ncid);
      return;
    }
    if (t.tagName === 'INPUT') return;
    var row = t.closest('.tgs-an-row');
    if (!row || !anUI.root.contains(row)) return;
    var cid = row.getAttribute('data-cid');
    var r = anUI.rowMap[cid];
    if (!r || r.bid == null || !(r.shares > 0)) return;
    var on = !anUI.sel[cid];
    if (on) anUI.sel[cid] = 1; else delete anUI.sel[cid];
    if (row.classList.contains('sel') !== on) row.classList.toggle('sel', on);
    var cb = row.querySelector('input[type="checkbox"]');
    if (cb && cb.checked !== on) cb.checked = on;
    anUI.confirming = false;
    updateAnInfo();
  }

  function updateAnInfo() {
    if (!anUI) return;
    var stat = anUI.root.querySelector('.tgs-an-stat');
    var info = anUI.root.querySelector('.tgs-an-info');
    var okBtn = anUI.root.querySelector('.tgs-an-btn.ok');
    var selN = 0, selSh = 0, selAmt = 0;
    var plan = anSelected();
    for (var i = 0; i < plan.length; i++) { selN++; selSh += plan[i].shares; selAmt += plan[i].bid * plan[i].shares; }
    var statTxt;
    if (!anUI.loaded) statTxt = '加载持股中…';
    else {
      var vis = anVisible(), sellN = 0;
      for (var v = 0; v < vis.length; v++) if (vis[v].bid != null && vis[v].shares > 0) sellN++;
      statTxt = '符合 ' + fmt(vis.length) + ' / ' + fmt(anUI.rows.length) + ' 个 · 可卖 ' + fmt(sellN) + ' 个';
      if (anUI.dDone < anUI.total) statTxt += ' · 读取中：盘口 ' + fmt(anUI.dDone) + ' / ' + fmt(anUI.total);
    }
    if (stat) setText(stat, statTxt);
    if (info && !anUI.confirming && !anUI.running) {
      var txt = '已选 ' + selN + ' 个 · ' + fmt(selSh) + ' 股 · 预计 ' + anMoney(selAmt);
      if (info.textContent !== txt) info.textContent = txt;
    }
    if (okBtn) {
      var dis = anUI.running || anUI.finished || anUI.phase !== 'ready' || selN === 0;
      if (okBtn.classList.contains('disabled') !== dis) okBtn.classList.toggle('disabled', dis);
      if (!anUI.running && !anUI.confirming && okBtn.textContent !== '确认卖出') okBtn.textContent = '确认卖出';
    }
  }

  function openAnConfirm() {
    if (!anUI || anUI.running || anUI.phase !== 'ready') return;
    var plan = anSelected();
    if (!plan.length) return;
    var totalSh = 0, totalAmt = 0, rows = '';
    for (var i = 0; i < plan.length; i++) { totalSh += plan[i].shares; totalAmt += plan[i].bid * plan[i].shares; }
    for (var j = 0; j < plan.length && j < 40; j++) {
      var r = plan[j];
      var fueOk = r.bid >= anFuelOf(r.lv) - 1e-9;
      var tag = fueOk ? '≥燃料价' : '低于燃料价';
      rows += '<div>「' + escapeAttr(r.name) + '」按 <b>' + anPriceTxt(r.bid) + '</b> 卖 <b>' + fmt(r.shares) + '</b> 股 ≈ ' +
        anMoney(r.bid * r.shares) + '（现价 ' + (r.cur != null ? anPriceTxt(r.cur) : '—') + ' · 该价买单 ' + fmt(r.bidAmt) + ' 股 · ' + tag + '）</div>';
    }
    if (plan.length > 40) rows += '<div style="color:#aaa">…… 其余 ' + (plan.length - 40) + ' 个（计入合计）</div>';
    var body = anUI.root.querySelector('.tgs-an-body');
    body.innerHTML =
      '<div class="tgs-an-sect">确认批量卖给最高买单</div>' +
      '<div class="tgs-an-warn">⚠ <b>提醒：现价最高买单不一定是最高买单</b> —— 这里按每个角色盘口的「最高普通买单价」定价，和「现价」（Current）不是一回事。<br>' +
        '执行时对每个角色挂一张「该买单价」的卖单（股数 = 可用全部）：该价位买单还在就立刻成交；如果买单已被撤 / 数量不够，多出的部分会变成同价卖单挂着，不一定马上成交（可到资产记录里撤单）。</div>' +
      '<div class="tgs-an-plan">' + rows + '</div>' +
      '<div class="tgs-an-total">共 <b>' + plan.length + '</b> 个角色 · 合计卖出 <b>' + fmt(totalSh) + '</b> 股 · 预计 <b>' + anMoney(totalAmt) + '</b></div>';
    var pgEl = anUI.root.querySelector('.tgs-an-pager');
    if (pgEl) pgEl.innerHTML = '';
    var info = anUI.root.querySelector('.tgs-an-info');
    if (info) info.textContent = '确认后开始卖出 · 共 ' + plan.length + ' 个';
    var okBtn = anUI.root.querySelector('.tgs-an-btn.ok');
    if (okBtn) {
      if (okBtn.classList.contains('disabled')) okBtn.classList.remove('disabled');
      okBtn.textContent = '确认执行';
    }
    anUI.confirming = true;
  }

  function runAn() {
    if (!anUI || anUI.running) return;
    var plan = anSelected();
    if (!plan.length) return;
    var root = anUI.root;
    anUI.running = true;
    var body = root.querySelector('.tgs-an-body');
    var info = root.querySelector('.tgs-an-info');
    var okBtn = root.querySelector('.tgs-an-btn.ok');
    var pgEl = root.querySelector('.tgs-an-pager');
    if (pgEl) pgEl.innerHTML = '';
    if (okBtn) {
      if (!okBtn.classList.contains('disabled')) okBtn.classList.add('disabled');
      okBtn.textContent = '执行中…';
    }
    body.innerHTML = '<div class="tgs-an-sect">卖出执行中…</div>' +
      '<div id="tgsx-an-prog" class="tgs-an-empty">准备中…</div>';
    var i = 0, ok = 0, fail = 0, sold = 0, got = 0, errs = [];
    function next() {
      if (!anUI || anUI.root !== root) return;
      if (i >= plan.length) {
        var msg = '卖出完成：成功 ' + ok + ' 个，失败 ' + fail + ' 个，共挂卖 ' + fmt(sold) + ' 股' +
          (ok ? '（按挂单价约 ' + anMoney(got) + '）' : '');
        if (errs.length) msg += '<br><span class="tgs-an-err">' + escapeAttr(errs.join('；')) + '</span>';
        body.innerHTML = '<div class="tgs-an-sect">执行结果</div>' +
          '<div class="tgs-an-total">' + msg + '</div>' +
          '<div class="tgs-an-warn">提醒：现价最高买单不一定是最高买单；若该价位买单不足或被撤，未成交部分会以同价卖单挂着。</div>' +
          '<div style="text-align:center;color:#999;font-size:11px">正在刷新持股…</div>';
        if (info) info.textContent = '卖出完成';
        anUI.running = false;
        anUI.finished = true;
        anClearDepthCache();    /* 卖完盘口肯定变了 → 清盘口缓存 */
        state.full = null;
        invalidateHold();
        kickLoad(state.username, function () { refreshBar(); decorate(); });
        setTimeout(function () { if (anUI && anUI.root === root) closeAnPanel(); }, 3500);
        return;
      }
      var r = plan[i++];
      var el = root.querySelector('#tgsx-an-prog');
      if (el) el.textContent = '执行中 ' + i + ' / ' + plan.length + '：「' + r.name + '」按 ' + anPriceTxt(r.bid) + ' 卖 ' + fmt(r.shares) + ' 股…';
      if (info) info.textContent = '执行中 ' + i + ' / ' + plan.length + ' · 已挂卖 ' + fmt(sold + r.shares) + ' 股…';
      apiPost('chara/ask/' + r.cid + '/' + r.bid + '/' + r.shares, null, function (d) {
        if (d && d.State === 0) { ok++; sold += r.shares; got += r.bid * r.shares; }
        else { fail++; errs.push('「' + r.name + '」：' + ((d && d.Message) || '未知错误')); }
        setTimeout(next, 350);
      });
    }
    next();
  }

  /* ================= 9.8c 角色详情 · 发行价（按需读取，20261225a） =================
     不在持股分析面板里预拉全部发行价（chara/charts 响应大，全量预拉很慢）；
     改为打开「角色详情（角色交易盒）」时才拉当前这一个角色：
       GET chara/charts/{cid}/{上市日期}（角色 ListedDate 的日期部分；缺省 2019-08-08）
       → 最早一条 K 线的 Begin（四舍五入到分）= 真实发行价。
     显示位置（幂等补挂，站点重绘后再补）：
       · 交易盒头部信息行（现价 / 股息 / 流通 / 奖池 / 英灵殿 / 幻想乡 / 上市时间）的「上市时间」后
         → 小标签「发行价：₵x」（.tgsx-issue-tag，data-state=load|ok|fail）；
       · 手机端「角色详细信息」弹窗（#tg-trade-box-details-modal）的「上市时间」格后
         → 「发行价」一格（.tgsx-issue-cell）。
     取到后长期缓存在 localStorage tgsx_an_issue_v1（按 cid；发行价不会变），下次打开直接显示；
     读取中显示「读取中…」，取不到显示「—」（关掉角色详情再打开会重试）。 */
  var ISSUE_LS = 'tgsx_an_issue_v1';
  var ISSUE_GO = 25000;        /* 单次 charts 请求兜底超时（响应大时可能要几秒） */
  var ISSUE_RETRY = 1;         /* 失败重试次数 */
  var issueMem = null;         /* cid -> price（内存镜像） */
  var issuePending = {};       /* cid -> true（请求中） */

  function issueCache() {
    if (issueMem) return issueMem;
    var o = anLsJson(ISSUE_LS);
    issueMem = (o && typeof o === 'object') ? o : {};
    return issueMem;
  }
  function issueRead(cid) {
    var v = issueCache()[cid];
    return (typeof v === 'number' && isFinite(v) && v > 0) ? v : null;
  }
  function issuePut(cid, price) {
    price = Math.round(price * 100) / 100;
    if (!(price > 0) || !isFinite(price)) return;
    var m = issueCache();
    m[cid] = price;
    anLsSetJson(ISSUE_LS, m);
  }
  /* 真实发行价 = charts 日线里最早一条（Time 最小）的 Begin。数组升序返回；这里仍按 Time 找最小，容错乱序 */
  function anFirstBegin(arr) {
    if (!arr || !arr.length) return null;
    var idx = -1, bt = '';
    for (var i = 0; i < arr.length; i++) {
      var k = arr[i];
      if (!k || typeof k !== 'object') continue;
      var t = String(k.Time || '');
      if (idx < 0) { idx = i; bt = t; continue; }
      if (t && (bt === '' || t < bt)) { idx = i; bt = t; }
    }
    if (idx >= 0) {
      var p0 = Number(arr[idx].Begin);
      if (p0 > 0 && isFinite(p0)) return p0;
    }
    for (var j = 0; j < arr.length; j++) {
      var p = Number(arr[j] && arr[j].Begin);
      if (p > 0 && isFinite(p)) return p;
    }
    return null;
  }
  function fetchIssuePrice(cid, listed, tries, cb) {
    var done = false;
    var guard = setTimeout(function () {
      if (done) return;
      done = true;
      cb(null);
    }, ISSUE_GO);
    apiGet('chara/charts/' + cid + '/' + listed, function (d) {
      if (done) return;
      clearTimeout(guard);
      done = true;
      if (d && d.State === 0) {
        if (d.Value && d.Value.length) {
          var v = anFirstBegin(d.Value);
          if (v != null && v > 0) { cb(Math.round(v * 100) / 100); return; }
          cb(null); return;       /* 有返回但解析不出发行价：重试也没用 */
        }
        /* 空数组：可能当天没数据，重试一次（同日期） */
      }
      if (tries > 0) { setTimeout(function () { fetchIssuePrice(cid, listed, tries - 1, cb); }, 400); return; }
      cb(null);
    });
  }

  function decorateIssuePrice() {
    var boxes = document.querySelectorAll('#tg-character-box[data-character-id], #tg-trade-box-details-modal[data-character-id]');
    for (var i = 0; i < boxes.length; i++) {
      var box = boxes[i];
      var cid = parseInt(box.getAttribute('data-character-id'), 10);
      if (!(cid > 0)) continue;
      var isModal = box.id === 'tg-trade-box-details-modal';
      var host = isModal ? box.querySelector('#tg-modal-listed-date') : box.querySelector('#tg-trade-box-header-details-info');
      if (!host || !host.parentNode) continue;
      var ld = box.querySelector('#listed-date[data-listed-date], #tg-modal-listed-date[data-listed-date]');
      var raw = ld ? String(ld.getAttribute('data-listed-date') || '') : '';
      var md = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
      var listed = md ? md[1] : '2019-08-08';
      var price = issueRead(cid);
      var failed = !!box.__tgsxIssueFail;
      if (price == null && !failed && !issuePending[cid]) {
        /* 只在角色详情打开时按需拉这一个；同一角色请求中不重复发 */
        issuePending[cid] = 1;
        (function (c, day) {
          fetchIssuePrice(c, day, ISSUE_RETRY, function (v) {
            delete issuePending[c];
            if (v != null && v > 0) {
              issuePut(c, v);
            } else {
              /* 失败标在当前打开着的盒子上（关掉重开会是新节点 → 自动再试） */
              var bs = document.querySelectorAll('#tg-character-box[data-character-id="' + c + '"], #tg-trade-box-details-modal[data-character-id="' + c + '"]');
              for (var q = 0; q < bs.length; q++) bs[q].__tgsxIssueFail = 1;
            }
            decorateIssuePrice();
          });
        })(cid, listed);
      }
      var st, fullTxt, tip;
      if (price != null) {
        st = 'ok';
        fullTxt = '发行价：' + anPriceTxt(price);
        tip = '真实发行价 ' + anPriceTxt(price) + '（chara/charts 上市首条 K 线的 Begin；按需读取，已长期缓存）';
      } else if (failed) {
        st = 'fail';
        fullTxt = '发行价：—';
        tip = '没能读取发行价（chara/charts 没有返回 K 线）；关掉角色详情再打开会重试';
      } else {
        st = 'load';
        fullTxt = '发行价：读取中…';
        tip = '正在读取真实发行价（chara/charts 上市首条 K 线的 Begin）…';
      }
      if (isModal) {
        var cell = box.querySelector('.tgsx-issue-cell');
        if (!cell) {
          cell = document.createElement('div');
          cell.className = 'tgsx-issue-cell flex flex-col gap-1 border-t border-gray-200 pt-2 dark:border-gray-700';
          var lb = document.createElement('span');
          lb.className = 'tgsx-issue-label text-xs text-gray-600 dark:text-gray-400';
          lb.textContent = '发行价';
          var vl = document.createElement('span');
          vl.className = 'tgsx-issue-val text-sm font-medium';
          cell.appendChild(lb); cell.appendChild(vl);
          host.parentNode.insertBefore(cell, host.nextSibling);
        }
        var vEl = cell.querySelector('.tgsx-issue-val');
        setText(vEl, fullTxt.replace(/^发行价：/, ''));
        if (cell.getAttribute('data-state') !== st) cell.setAttribute('data-state', st);
        if (cell.title !== tip) cell.title = tip;
      } else {
        var tag = host.querySelector('.tgsx-issue-tag');
        if (!tag) {
          tag = document.createElement('span');
          tag.className = 'tgsx-issue-tag';
          var anchor = host.querySelector('#listed-date');
          if (anchor && anchor.parentNode === host) host.insertBefore(tag, anchor.nextSibling);
          else host.appendChild(tag);
        }
        setText(tag, fullTxt);
        if (tag.getAttribute('data-state') !== st) tag.setAttribute('data-state', st);
        if (tag.title !== tip) tag.title = tip;
      }
    }
  }

/* ================= 9.8b 隐藏「总资产」卡片（20261225a） =================
     站点「我的资产 / 番市首富」顶部那张总资产卡片在 #tg-home-wealth 的 Shadow DOM 里
     （section#mine；站点每次刷新会重写 #mine.innerHTML 并重设 hidden）。
     做法：在 shadow root 里「#mine」前面插一个小条 + 按钮「隐藏总资产 / 显示总资产」；
     隐藏时给 #mine 加 data-tgsx-hidden="1"，并往 shadow root 追加一条自己的样式
     #mine[data-tgsx-hidden="1"]{display:none !important}（站点重写 innerHTML 不会动这个属性）。
     开关状态记 localStorage tgsx_wealth_hide_v1（'1' 隐藏，默认显示）；每次 sync 幂等重挂
     （换页回来 / 宿主重建都会补上）；站点把 #mine.hidden 设 true（没登录 / 没数据）时小条也一起藏。 */
  function syncWealthHide() {
    var host = document.getElementById('tg-home-wealth');
    if (!host) return;
    var sh = null;
    try { sh = host.shadowRoot; } catch (e) { }
    if (!sh) return;
    var mine = sh.querySelector('#mine');
    if (!mine || !mine.parentNode) return;
    var st = sh.querySelector('#tgsx-wealth-style');
    if (!st) {
      st = document.createElement('style');
      st.id = 'tgsx-wealth-style';
      st.textContent = '#mine[data-tgsx-hidden="1"]{display:none !important;}';
      sh.appendChild(st);
    }
    var hidden = lsGet(LS.wealthhide, '0') === '1';
    if (hidden) { if (mine.getAttribute('data-tgsx-hidden') !== '1') mine.setAttribute('data-tgsx-hidden', '1'); }
    else if (mine.hasAttribute('data-tgsx-hidden')) mine.removeAttribute('data-tgsx-hidden');
    var bar = sh.querySelector('#tgsx-wealth-bar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'tgsx-wealth-bar';
      bar.setAttribute('style', 'display:flex;justify-content:flex-end;align-items:center;gap:6px;margin:0 0 4px;');
      var btn0 = document.createElement('button');
      btn0.id = 'tgsx-wealth-btn';
      btn0.type = 'button';
      btn0.setAttribute('style', 'cursor:pointer;user-select:none;display:inline-flex;align-items:center;gap:4px;margin:0;padding:2px 10px;border-radius:10px;font-size:11px;line-height:1.6;font-weight:600;background:rgba(240,145,153,.14);color:#c2566a;border:1px solid rgba(240,145,153,.45);font-family:inherit;');
      btn0.addEventListener('click', function () {
        var now = lsGet(LS.wealthhide, '0') === '1';
        lsSet(LS.wealthhide, now ? '0' : '1');
        setHint(now ? '已显示总资产卡片' : '已隐藏总资产卡片（点「显示总资产」恢复）');
        syncWealthHide();
      });
      bar.appendChild(btn0);
      mine.parentNode.insertBefore(bar, mine);
    }
    var b = bar.querySelector('#tgsx-wealth-btn');
    if (b) {
      var txt = hidden ? '显示总资产' : '隐藏总资产';
      if (b.textContent !== txt) b.textContent = txt;
      var tip = hidden ? '点一下恢复显示总资产卡片' : '点一下隐藏上面的总资产卡片（再点「显示总资产」恢复）';
      if (b.title !== tip) b.title = tip;
    }
    var disp = mine.hidden ? 'none' : 'flex';
    if (bar.style.display !== disp) bar.style.display = disp;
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

  /* ================= 9.9 资金日志（我的买单 / 我的卖单）增强 =================
     站点「资产记录」弹窗（#tg-user-assets-log）里：
       我的买单 / 我的卖单 列表（chara/bids|asks/0/{页}/{每页}）每行只有角色行情和数量，
       没有「我的委托价 / 委托 ID / 挂单时间」。
     做法：
       · 工具栏插在 #tg-user-assets-log 外面（同级的 contentContainer 里），不随站点整块重渲染被清掉；
       · 挂单列表全量（分页 200 并发 4）→ 去重 cid → chara/user/{cid} 的 Bids/Asks 明细
         （{Id, Price, Amount, Begin, Type}）→ 按「数量」对到每一行，显示我的价 + 现价；
       · 超过 n 天（默认 3，可改）的笔数与冻结资金（买单 Price×Amount）/ 冻结股数（卖单 Amount）；
       · 按我的委托价排序（只移动已有 li，不重建 DOM）；
       · 一键撤回超过 n 天的挂单（POST chara/bid/cancel/{Id} | chara/ask/cancel/{Id}），逐笔提交并统计成功/失败。 */
  var LOG_ROW_TTL = 20 * 1000;
  var LOG_DET_TTL = 10 * 60 * 1000;    /* 我的挂单明细（委托价 / 挂单时间）基本不变，缓存久一点：翻页不重拉 */
  var LOG_STAT_TTL = 5 * 60 * 1000;    /* 统计结果缓存：第一次统计完，翻页 / 切出再切回直接复用 */
  var LOG_DET_MAX = 4;
  var LOG_DAYS_LS = 'tgsx_log_days_v1';

  var log = {
    mode: '',                /* '' | 'bid' | 'ask' */
    days: (function () {
      var n = parseInt(lsGet(LOG_DAYS_LS, '3'), 10);
      return isFinite(n) && n >= 0 ? Math.min(365, n) : 3;
    })(),
    sortBy: { bid: 0, ask: 0 },   /* 0 原序 / 1 低→高 / -1 高→低 */
    rows: {
      bid: { items: null, time: 0, loading: false, q: [], failT: 0 },
      ask: { items: null, time: 0, loading: false, q: [], failT: 0 }
    },
    info: { bid: {}, ask: {} },   /* mode -> cid -> { current, name } */
    det: {},                      /* cid -> { v, time, loading, q, failT } */
    detQ: [],
    detRun: 0,
    allOrders: [],
    oldOrders: [],
    statText: '',
    statReady: false,
    statFail: false,
    statCache: { bid: null, ask: null },  /* mode -> { time, days, text, all, old } 第一次统计完的结果缓存 */
    statBusy: '',                         /* 正在统计的 mode */
    dirty: false,                         /* 挂单在别处变动过 → 下次 sync 强制重算 */
    gen: 0,
    canceling: false,
    msg: '',
    msgT: 0,
    msgTm: null,
    daysT: null,
    ordSeq: 0,
    bar: null
  };

  function logEl(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;
    return e;
  }

  function fmtMoney(n) {
    n = Number(n) || 0;
    var r = Math.round(n * 100) / 100;
    try { return r.toLocaleString('en-US', { maximumFractionDigits: 2 }); }
    catch (e) { return String(r); }
  }

  function logAgo(ms) {
    if (!ms) return '';
    var sec = Math.max(0, (Date.now() - ms) / 1000);
    if (sec < 60) return '刚刚';
    if (sec < 3600) return Math.floor(sec / 60) + '分钟前';
    if (sec < 86400) return Math.floor(sec / 3600) + '小时前';
    return Math.floor(sec / 86400) + '天前';
  }

  function logBeginMs(o) {
    if (o.__tgsxMs === undefined) {
      var t = o.Begin ? Date.parse(o.Begin) : NaN;
      o.__tgsxMs = isFinite(t) ? t : 0;
    }
    return o.__tgsxMs;
  }

  function logOrderOld(o, now, days) {
    var b = logBeginMs(o);
    return b > 0 && (now - b) > (Number(days) || 0) * 86400000;
  }

  /* 当前页签：只在「资产记录」弹窗的 4 个 tab 里认「我的买单 / 我的卖单」 */
  function logActiveTab() {
    var root = document.getElementById('tg-user-assets-log');
    if (!root) return null;
    var btns = root.querySelectorAll('#tg-tabs-nav button');
    for (var i = 0; i < btns.length; i++) {
      var cls = String(btns[i].className || '');
      if (cls.indexOf('border-transparent') >= 0) continue;
      var txt = String(btns[i].textContent || '').trim();
      if (txt === '我的买单') return { root: root, mode: 'bid', btn: btns[i] };
      if (txt === '我的卖单') return { root: root, mode: 'ask', btn: btns[i] };
    }
    return { root: root, mode: '', btn: null };
  }

  function logBarUpdate(bar, mode) {
    if (!bar || !mode) return;
    var title = bar.querySelector('.tgsx-log-mode');
    if (title) setText(title, mode === 'bid' ? '我的买单' : '我的卖单');
    var sortBtn = bar.querySelector('[data-act="sort"]');
    if (sortBtn) {
      var s = log.sortBy[mode] || 0;
      setText(sortBtn, s === 0 ? '价格排序' : (s > 0 ? '价格 ↑' : '价格 ↓'));
      var onNow = s !== 0;
      if (sortBtn.classList.contains('on') !== onNow) sortBtn.classList.toggle('on', onNow);
    }
    var dayIn = bar.querySelector('#tgsx-log-days-input');
    if (dayIn && document.activeElement !== dayIn && String(dayIn.value) !== String(log.days)) {
      dayIn.value = String(log.days);
    }
    var stat = bar.querySelector('#tgsx-log-stat');
    if (stat) setText(stat, log.statText || '');
    var canc = bar.querySelector('[data-act="cancel"]');
    if (canc) {
      setText(canc, log.canceling ? '撤回中…' : (mode === 'bid' ? '一键撤回买单' : '一键撤回卖单'));
      var dis = log.canceling || !log.statReady || log.statFail || !(log.oldOrders && log.oldOrders.length);
      if (canc.classList.contains('disabled') !== !!dis) canc.classList.toggle('disabled', !!dis);
    }
    var msgEl = bar.querySelector('#tgsx-log-msg');
    if (msgEl) {
      var show = log.msg && (Date.now() - log.msgT < 12000) ? log.msg : '';
      setText(msgEl, show);
      var disp = show ? '' : 'none';
      if (msgEl.style.display !== disp) msgEl.style.display = disp;
    }
  }

  function logSetMsg(txt) {
    log.msg = txt || '';
    log.msgT = txt ? Date.now() : 0;
    if (log.msgTm) { clearTimeout(log.msgTm); log.msgTm = null; }
    if (txt) {
      log.msgTm = setTimeout(function () {
        log.msgTm = null;
        if (Date.now() - log.msgT >= 8000) {
          log.msg = ''; log.msgT = 0;
          logBarUpdate(log.bar, log.mode);
        }
      }, 8400);
    }
    logBarUpdate(log.bar, log.mode);
  }

  function logBarEnsure(root) {
    var bar = document.getElementById('tgsx-logbar');
    var host = root.parentNode;
    if (!bar || bar.parentNode !== host) {
      if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
      bar = document.createElement('div');
      bar.id = 'tgsx-logbar';
      bar.className = 'tgsx-logbar';
      var modeEl = logEl('span', 'tgsx-log-mode', '我的买单');
      bar.appendChild(modeEl);

      var sortBtn = logEl('span', 'tgsx-log-btn', '价格排序');
      sortBtn.setAttribute('data-act', 'sort');
      sortBtn.setAttribute('role', 'button');
      sortBtn.title = '按我的委托价排序（点击切换：原序 → 低→高 → 高→低）';
      sortBtn.addEventListener('click', function (e) {
        try { e.stopPropagation(); } catch (e2) { }
        logCycleSort();
      });
      bar.appendChild(sortBtn);

      var daysWrap = logEl('span', 'tgsx-log-days');
      daysWrap.appendChild(document.createTextNode('超 '));
      var inp = document.createElement('input');
      inp.id = 'tgsx-log-days-input';
      inp.type = 'number';
      inp.min = '0';
      inp.max = '365';
      inp.step = '1';
      inp.value = String(log.days);
      inp.title = '超过多少天的挂单计入统计与一键撤回（0 = 全部）';
      inp.addEventListener('input', function () { scheduleLogDays(inp); });
      inp.addEventListener('change', function () { logDaysInput(inp); });
      daysWrap.appendChild(inp);
      daysWrap.appendChild(document.createTextNode(' 天'));
      bar.appendChild(daysWrap);

      var stat = logEl('span', 'tgsx-log-stat', '统计中…');
      stat.id = 'tgsx-log-stat';
      stat.title = '翻页 / 切回本页签会直接复用缓存，点击这里可强制重新统计';
      stat.style.cursor = 'pointer';
      stat.addEventListener('click', function (e) {
        try { e.stopPropagation(); } catch (e2) { }
        logForceStat();
      });
      bar.appendChild(stat);

      var canc = logEl('span', 'tgsx-log-btn danger', '一键撤回买单');
      canc.setAttribute('data-act', 'cancel');
      canc.setAttribute('role', 'button');
      canc.addEventListener('click', function (e) {
        try { e.stopPropagation(); } catch (e2) { }
        openLogConfirm();
      });
      bar.appendChild(canc);

      var msg = logEl('span', 'tgsx-log-msg', '');
      msg.id = 'tgsx-log-msg';
      msg.style.display = 'none';
      bar.appendChild(msg);

      host.insertBefore(bar, root);
      log.bar = bar;
    }
    return bar;
  }

  function parseLogDays(v) {
    var n = parseInt(v, 10);
    if (!isFinite(n) || n < 0) n = 0;
    if (n > 365) n = 365;
    return n;
  }

  function logDaysInput(inp) {
    if (!inp) return;
    if (log.daysT) { clearTimeout(log.daysT); log.daysT = null; }
    var v = parseLogDays(inp.value);
    if (String(inp.value) !== String(v)) inp.value = String(v);
    if (v === log.days) return;
    log.days = v;
    lsSet(LOG_DAYS_LS, String(v));
    log.msg = ''; log.msgT = 0;
    log.statCache = { bid: null, ask: null };
    log.dirty = false;
    if (log.mode) {
      computeLogStats();
      decorateLogRows(log.mode);
    }
  }

  function scheduleLogDays(inp) {
    if (log.daysT) clearTimeout(log.daysT);
    log.daysT = setTimeout(function () {
      log.daysT = null;
      logDaysInput(inp);
    }, 300);
  }

  function logCycleSort() {
    var mode = log.mode;
    if (!mode) return;
    var cur = log.sortBy[mode] || 0;
    log.sortBy[mode] = cur === 0 ? 1 : (cur === 1 ? -1 : 0);
    logBarUpdate(log.bar, mode);
    decorateLogRows(mode);
  }

  function parseLogQty(li) {
    var txt = String(li.textContent || '');
    var m = /数量[：:]\s*([\d,]+)/.exec(txt);
    if (!m) return 0;
    var n = parseInt(m[1].replace(/,/g, ''), 10);
    return isFinite(n) ? n : 0;
  }

  function logRowCurrent(li, mode, cid) {
    var inf = log.info[mode] && log.info[mode][cid];
    if (inf && inf.current > 0) return inf.current;
    var e = log.det[cid];
    if (e && e.v && Number(e.v.Current) > 0) return Number(e.v.Current);
    var badge = li.querySelector('.self-center');
    var m = badge ? /₵\s*([\d,]+(?:\.\d+)?)/.exec(badge.textContent || '') : null;
    if (m) {
      var n = parseFloat(m[1].replace(/,/g, ''));
      if (n > 0) return n;
    }
    return 0;
  }

  function logRowSortKey(row, mode) {
    if (row.__tgsxAssignedFor !== mode) return null;
    var arr = row.__tgsxAssigned;
    if (!arr || !arr.length) return null;
    var amt = 0, val = 0;
    for (var i = 0; i < arr.length; i++) {
      var a = Number(arr[i].Amount) || 0;
      amt += a;
      val += (Number(arr[i].Price) || 0) * a;
    }
    return amt > 0 ? val / amt : null;
  }

  function logApplyRowOrder(rows, desired) {
    if (!rows.length) return;
    var ul = rows[0].parentNode;
    if (!ul) return;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].parentNode !== ul) return;
    }
    var cur = [];
    for (var n = ul.firstElementChild; n; n = n.nextElementSibling) {
      if (n.tagName === 'LI') cur.push(n);
    }
    if (cur.length === desired.length) {
      var same = true;
      for (i = 0; i < cur.length; i++) {
        if (cur[i] !== desired[i]) { same = false; break; }
      }
      if (same) return;
    }
    for (i = 0; i < desired.length; i++) ul.appendChild(desired[i]);
  }

  function renderLogInfo(li, mode, cid, orders, loading, failed) {
    var box = li.querySelector('.flex-1') || li;
    var info = li.querySelector('.tgsx-log-info');
    if (!info) {
      info = document.createElement('div');
      info.className = 'tgsx-log-info';
      box.appendChild(info);
    }
    var now = Date.now();
    var days = Number(log.days) || 0;
    var current = logRowCurrent(li, mode, cid);
    var list = orders || [];
    var parts = [loading ? 'L' : '', failed ? 'F' : '', days, current || 0];
    var hasOld = false;
    for (var i = 0; i < list.length; i++) {
      var o = list[i];
      var old = logOrderOld(o, now, days);
      if (old) hasOld = true;
      parts.push([o.Id, o.Price, o.Amount, logBeginMs(o), old ? 1 : 0, logAgo(logBeginMs(o))].join(':'));
    }
    var sig = parts.join('|');
    if (info.__tgsxSig === sig) {
      if (li.classList.contains('tgsx-row-old') !== hasOld) li.classList.toggle('tgsx-row-old', hasOld);
      return;
    }
    info.__tgsxSig = sig;
    if (li.classList.contains('tgsx-row-old') !== hasOld) li.classList.toggle('tgsx-row-old', hasOld);
    while (info.firstChild) info.removeChild(info.firstChild);

    if (loading) {
      info.appendChild(logEl('span', 'tgsx-log-ago', '实际委托价读取中…'));
      if (current > 0) info.appendChild(logEl('span', 'tgsx-log-cur', '现价 ₵' + fmtPrice(current)));
      return;
    }
    if (failed) {
      info.appendChild(logEl('span', 'tgsx-log-err', '我的委托明细读取失败'));
      if (current > 0) info.appendChild(logEl('span', 'tgsx-log-cur', '现价 ₵' + fmtPrice(current)));
      return;
    }
    if (!list.length) {
      info.appendChild(logEl('span', 'tgsx-log-ago', '我的委托明细暂无'));
    } else {
      info.appendChild(logEl('span', 'tgsx-log-ago', '我的价'));
      for (var j = 0; j < list.length; j++) {
        if (j > 0) info.appendChild(logEl('span', 'tgsx-log-ago', '/'));
        var o2 = list[j];
        var b = logBeginMs(o2);
        var old2 = logOrderOld(o2, now, days);
        var px = logEl('span', 'tgsx-log-px', '₵' + fmtPrice(o2.Price) + ' × ' + fmt(o2.Amount));
        if (b > 0) px.setAttribute('title', '挂单时间：' + new Date(b).toLocaleString());
        info.appendChild(px);
        if (old2) info.appendChild(logEl('span', 'tgsx-log-old', '超' + days + '天'));
        if (b > 0) info.appendChild(logEl('span', 'tgsx-log-ago', logAgo(b)));
      }
    }
    if (current > 0) info.appendChild(logEl('span', 'tgsx-log-cur', '现价 ₵' + fmtPrice(current)));
  }

  function decorateLogRows(mode) {
    var tab = document.getElementById(mode === 'bid' ? 'tg-my-bids-tab' : 'tg-my-asks-tab');
    if (!tab) return;
    var lis = tab.querySelectorAll('li[data-character-id]');
    if (!lis.length) return;
    var rows = [], i;
    for (i = 0; i < lis.length; i++) {
      if (lis[i].__tgsxOrd == null) lis[i].__tgsxOrd = (log.ordSeq = (log.ordSeq || 0) + 1);
      rows.push(lis[i]);
    }
    var assignRows = rows.slice().sort(function (a, b) { return a.__tgsxOrd - b.__tgsxOrd; });
    var groups = {}, cidOrder = [];
    for (i = 0; i < assignRows.length; i++) {
      var row = assignRows[i];
      var cid = String(row.getAttribute('data-character-id') || '');
      if (!cid) continue;
      if (!groups[cid]) { groups[cid] = []; cidOrder.push(cid); }
      groups[cid].push(row);
    }
    for (var gi = 0; gi < cidOrder.length; gi++) {
      var c = cidOrder[gi];
      var grow = groups[c];
      var e = log.det[c];
      var det = e && e.v;
      if (!det) {
        var failed = !!(e && !e.loading && e.failT && Date.now() < e.failT);
        if (!e || (!e.loading && Date.now() >= (e.failT || 0))) {
          ensureLogDetail(c, function () { if (log.mode === mode) scheduleSync(); });
        }
        for (var rr = 0; rr < grow.length; rr++) {
          grow[rr].__tgsxAssigned = null;
          grow[rr].__tgsxAssignedFor = mode;
          renderLogInfo(grow[rr], mode, c, [], !failed, failed);
        }
        continue;
      }
      var sideArr = (mode === 'bid' ? det.Bids : det.Asks) || [];
      var sorted = sideArr.slice().sort(function (a, b) {
        return (Number(a.Id) || 0) - (Number(b.Id) || 0);
      });
      var used = {}, assigns = [];
      for (rr = 0; rr < grow.length; rr++) {
        var qty = parseLogQty(grow[rr]);
        var pick = -1, k;
        if (qty > 0) {
          for (k = 0; k < sorted.length; k++) {
            if (!used[sorted[k].Id] && Number(sorted[k].Amount) === qty) { pick = k; break; }
          }
        }
        if (pick < 0) {
          for (k = 0; k < sorted.length; k++) {
            if (!used[sorted[k].Id]) { pick = k; break; }
          }
        }
        var one = [];
        if (pick >= 0) { used[sorted[pick].Id] = 1; one.push(sorted[pick]); }
        assigns.push(one);
      }
      var leftover = [];
      for (k = 0; k < sorted.length; k++) {
        if (!used[sorted[k].Id]) leftover.push(sorted[k]);
      }
      if (leftover.length && assigns.length) assigns[assigns.length - 1] = assigns[assigns.length - 1].concat(leftover);
      for (rr = 0; rr < grow.length; rr++) {
        grow[rr].__tgsxAssigned = assigns[rr];
        grow[rr].__tgsxAssignedFor = mode;
        renderLogInfo(grow[rr], mode, c, assigns[rr], false, false);
      }
    }
    var dir = log.sortBy[mode] || 0;
    var desired = rows.slice();
    if (dir !== 0) {
      desired.sort(function (a, b) {
        var ka = logRowSortKey(a, mode);
        var kb = logRowSortKey(b, mode);
        if (ka == null && kb == null) return a.__tgsxOrd - b.__tgsxOrd;
        if (ka == null) return 1;
        if (kb == null) return -1;
        if (ka !== kb) return dir > 0 ? ka - kb : kb - ka;
        return a.__tgsxOrd - b.__tgsxOrd;
      });
    } else {
      desired.sort(function (a, b) { return a.__tgsxOrd - b.__tgsxOrd; });
    }
    logApplyRowOrder(rows, desired);
  }

  function logFillInfo(mode, rows) {
    var map = log.info[mode] || (log.info[mode] = {});
    for (var i = 0; i < rows.length; i++) {
      var it = rows[i];
      var cid = String(it.CharacterId != null ? it.CharacterId : (it.Id || ''));
      if (!cid) continue;
      map[cid] = { current: Number(it.Current) || 0, name: it.Name || '' };
    }
  }

  /* 我的买单/卖单列表全量（站点每页 50，我们这里一次 200、最多 4 路并发） */
  function fetchLogRows(mode, cb) {
    var c = log.rows[mode];
    cb = cb || function () { };
    if (c.items && Date.now() - c.time < LOG_ROW_TTL) {
      logFillInfo(mode, c.items);
      cb(true, c.items);
      return;
    }
    if (c.loading) { c.q.push(cb); return; }
    if (Date.now() < c.failT) { cb(false, []); return; }
    c.loading = true;
    c.q = [cb];
    var base = mode === 'bid' ? 'chara/bids/0/' : 'chara/asks/0/';
    var PER = 200;
    function finish(ok, items) {
      c.loading = false;
      if (ok) { c.items = items; c.time = Date.now(); c.failT = 0; logFillInfo(mode, items); }
      else { c.failT = Date.now() + 8000; }
      var q = c.q; c.q = [];
      for (var i = 0; i < q.length; i++) { try { q[i](ok, items || []); } catch (e) { } }
    }
    apiGet(base + '1/' + PER, function (d) {
      var v = d && d.State === 0 ? d.Value : null;
      if (!v || !v.Items) { finish(false, []); return; }
      var total = Math.max(v.Items.length, Number(v.TotalItems) || 0);
      /* 服务端若把每页上限压小了（返回条数少于请求），按实际每页条数继续翻，保证全量不漏 */
      var eff = PER;
      var want = Math.min(PER, total);
      if (v.Items.length > 0 && v.Items.length < want) eff = v.Items.length;
      var pages = Math.max(1, Math.ceil(total / eff));
      if (pages <= 1) { finish(true, v.Items.slice()); return; }
      var slots = {};
      slots[1] = v.Items;
      var nextP = 2, active = 0, got = 1, failed = false;
      function pump() {
        while (active < 4 && nextP <= pages && !failed) {
          (function (p) {
            active++;
            apiGet(base + p + '/' + eff, function (dd) {
              active--;
              if (failed) return;
              var vv = dd && dd.State === 0 ? dd.Value : null;
              if (!vv || !vv.Items) { failed = true; finish(false, []); return; }
              slots[p] = vv.Items;
              got++;
              if (got >= pages) {
                var all = [];
                for (var pi = 1; pi <= pages; pi++) all = all.concat(slots[pi] || []);
                finish(true, all);
                return;
              }
              pump();
            });
          })(nextP++);
        }
      }
      pump();
    });
  }

  function pumpLogDetail() {
    while (log.detRun < LOG_DET_MAX && log.detQ.length) {
      var job = log.detQ.shift();
      log.detRun++;
      (function (cid, e) {
        apiGet('chara/user/' + encodeURIComponent(cid), function (d) {
          var v = d && d.State === 0 ? d.Value : null;
          e.loading = false;
          if (v) { e.v = v; e.time = Date.now(); e.failT = 0; }
          else { e.failT = Date.now() + 15000; }
          var q = e.q; e.q = [];
          log.detRun--;
          for (var i = 0; i < q.length; i++) { try { q[i](!!v, v); } catch (err) { } }
          pumpLogDetail();
        });
      })(job.cid, job.e);
    }
  }

  function ensureLogDetail(cid, cb) {
    cid = String(cid);
    var e = log.det[cid];
    if (!e) e = log.det[cid] = { v: null, time: 0, loading: false, q: [], failT: 0 };
    if (e.v && Date.now() - e.time < LOG_DET_TTL) { if (cb) cb(true, e.v); return; }
    if (e.loading) { if (cb) e.q.push(cb); return; }
    if (Date.now() < e.failT) { if (cb) cb(false, null); return; }
    e.loading = true;
    if (cb) e.q.push(cb);
    log.detQ.push({ cid: cid, e: e });
    pumpLogDetail();
  }

  function logStatText(mode, allN, oldN, frozen, missing) {
    var d = Number(log.days) || 0;
    var s = '共 ' + fmt(allN) + ' 笔 · 超' + d + '天 ' + fmt(oldN) + ' 笔';
    if (mode === 'bid') s += ' · 冻结 ₵' + fmtMoney(frozen);
    else s += ' · 冻结 ' + fmt(frozen) + ' 股';
    if (missing > 0) s += ' · ' + missing + ' 个角色读取失败';
    return s;
  }

  function logStatValid(mode) {
    var sc = log.statCache && log.statCache[mode];
    return !!(sc && sc.time && sc.days === log.days && Date.now() - sc.time < LOG_STAT_TTL);
  }

  function logStatApply(sc) {
    log.statReady = true;
    log.statFail = false;
    log.statText = sc.text || '';
    log.allOrders = sc.all || [];
    log.oldOrders = sc.old || [];
  }

  /* 别处下了单 / 撤了单（hookMutWatch 监听站点 POST 成功后调用）：
     统计结果、列表、明细缓存全部作废，留在资金日志里时下次 sync 会重算 */
  function invalidateLogOrderCache() {
    log.statCache = { bid: null, ask: null };
    log.gen++;
    log.statBusy = '';
    var modes = ['bid', 'ask'];
    for (var i = 0; i < modes.length; i++) {
      var c = log.rows[modes[i]];
      c.items = null; c.time = 0; c.failT = 0;
      log.info[modes[i]] = {};
    }
    log.det = {};
    log.dirty = true;
  }

  function logBuildOrders(mode, cids, missing, gen) {
    if (gen !== log.gen || log.mode !== mode) return;
    var now = Date.now();
    var days = Number(log.days) || 0;
    var threshold = days * 86400000;
    var all = [], old = [], i, j;
    for (i = 0; i < cids.length; i++) {
      var cid = cids[i];
      var e = log.det[cid];
      var v = e && e.v;
      if (!v) continue;
      var side = (mode === 'bid' ? v.Bids : v.Asks) || [];
      for (j = 0; j < side.length; j++) {
        var o = side[j];
        var amt = Number(o.Amount) || 0;
        if (!(amt > 0)) continue;
        var price = Number(o.Price) || 0;
        var b = logBeginMs(o);
        var isOld = b > 0 ? (now - b) > threshold : false;
        var item = { id: String(o.Id), cid: cid, price: price, amount: amt, beginMs: b, total: price * amt, old: isOld };
        all.push(item);
        if (isOld) old.push(item);
      }
    }
    var frozen = 0;
    for (i = 0; i < old.length; i++) frozen += mode === 'bid' ? old[i].total : old[i].amount;
    log.allOrders = all;
    log.oldOrders = old;
    log.statReady = true;
    log.statFail = false;
    log.statText = logStatText(mode, all.length, old.length, frozen, missing);
    log.statCache[mode] = { time: Date.now(), days: days, text: log.statText, all: all, old: old };
    log.statBusy = '';
    logBarUpdate(log.bar, log.mode);
    if (log.mode === mode) decorateLogRows(mode);
  }

  function computeLogStats() {
    var mode = log.mode;
    if (!mode) return;
    var gen = ++log.gen;
    log.statBusy = mode;
    log.statCache[mode] = null;
    log.statReady = false;
    log.statFail = false;
    log.statText = '统计中…';
    log.allOrders = [];
    log.oldOrders = [];
    logBarUpdate(log.bar, mode);
    fetchLogRows(mode, function (ok, rows) {
      if (gen !== log.gen || log.mode !== mode) return;
      if (!ok) {
        log.statFail = true;
        log.statBusy = '';
        log.statText = '挂单读取失败';
        logBarUpdate(log.bar, log.mode);
        return;
      }
      var cids = [], seen = {};
      for (var i = 0; i < rows.length; i++) {
        var cid = String(rows[i].CharacterId != null ? rows[i].CharacterId : (rows[i].Id || ''));
        if (cid && !seen[cid]) { seen[cid] = 1; cids.push(cid); }
      }
      if (!cids.length) {
        log.allOrders = [];
        log.oldOrders = [];
        log.statReady = true;
        log.statText = logStatText(mode, 0, 0, 0, 0);
        log.statCache[mode] = { time: Date.now(), days: Number(log.days) || 0, text: log.statText, all: [], old: [] };
        log.statBusy = '';
        logBarUpdate(log.bar, log.mode);
        decorateLogRows(mode);
        return;
      }
      var left = cids.length, failed = 0, done = false;
      for (var j = 0; j < cids.length; j++) {
        (function (cid) {
          ensureLogDetail(cid, function (ok2) {
            if (gen !== log.gen || log.mode !== mode) return;
            if (!ok2) failed++;
            left--;
            if (left > 0 || done) return;
            done = true;
            logBuildOrders(mode, cids, failed, gen);
          });
        })(cids[j]);
      }
    });
  }

  /* 点统计文字：清掉本页签的缓存强制重拉一次（下单 / 撤单后想立刻看最新数字时用） */
  function logForceStat() {
    var mode = log.mode;
    if (!mode || log.canceling) return;
    if (log.statBusy === mode) return;
    log.statCache[mode] = null;
    var c = log.rows[mode];
    c.items = null; c.time = 0; c.failT = 0;
    log.det = {};
    log.info[mode] = {};
    log.dirty = false;
    computeLogStats();
  }

  function logRemoveOrder(mode, cid, id) {
    var e = log.det[String(cid)];
    if (e && e.v) {
      var arr = mode === 'bid' ? e.v.Bids : e.v.Asks;
      if (arr && arr.length) {
        for (var i = arr.length - 1; i >= 0; i--) {
          if (String(arr[i].Id) === String(id)) arr.splice(i, 1);
        }
      }
    }
    log.oldOrders = (log.oldOrders || []).filter(function (o) { return String(o.id) !== String(id); });
    log.allOrders = (log.allOrders || []).filter(function (o) { return String(o.id) !== String(id); });
  }

  function closeLogConfirm() {
    var ov = document.getElementById('tgsx-logov');
    if (ov && ov.parentNode) ov.parentNode.removeChild(ov);
  }

  function openLogConfirm() {
    if (log.canceling) return;
    var mode = log.mode;
    if (!mode) return;
    if (!log.statReady) {
      logSetMsg(log.statFail ? '挂单读取失败，请稍后再试' : '正在统计挂单，请稍候…');
      return;
    }
    var list = (log.oldOrders || []).slice();
    if (!list.length) {
      logSetMsg('没有超过 ' + log.days + ' 天的' + (mode === 'bid' ? '买单' : '卖单'));
      return;
    }
    closeLogConfirm();
    var frozen = 0, i;
    for (i = 0; i < list.length; i++) frozen += mode === 'bid' ? list[i].total : list[i].amount;
    var ov = logEl('div', 'tgsx-popov');
    ov.id = 'tgsx-logov';
    var box = logEl('div', 'tgsx-popov-box');
    box.appendChild(logEl('div', 'tgsx-popov-title', mode === 'bid' ? '一键撤回我的买单' : '一键撤回我的卖单'));
    var info = logEl('div', 'tgsx-popov-info');
    info.appendChild(document.createTextNode('将撤回超过 ' + log.days + ' 天的 '));
    info.appendChild(logEl('b', '', String(list.length)));
    info.appendChild(document.createTextNode(' 笔' + (mode === 'bid' ? '买单' : '卖单') + '，冻结' + (mode === 'bid' ? '资金 ' : ' ')));
    info.appendChild(logEl('b', '', mode === 'bid' ? ('₵' + fmtMoney(frozen)) : (fmt(frozen) + ' 股')));
    info.appendChild(document.createTextNode('。撤回后不可恢复。'));
    box.appendChild(info);

    var listEl = logEl('div', 'tgsx-popov-list');
    var maxShow = Math.min(list.length, 20);
    for (i = 0; i < maxShow; i++) {
      var o = list[i];
      var nm = (log.info[mode] && log.info[mode][o.cid] && log.info[mode][o.cid].name) || ('#' + o.cid);
      var ago = o.beginMs ? logAgo(o.beginMs) : '';
      listEl.appendChild(logEl('div', '', nm + ' · ₵' + fmtPrice(o.price) + ' × ' + fmt(o.amount) + (ago ? ' · ' + ago : '')));
    }
    if (list.length > maxShow) listEl.appendChild(logEl('div', 'tgsx-popov-more', '… 还有 ' + (list.length - maxShow) + ' 笔'));
    box.appendChild(listEl);

    var btns = logEl('div', 'tgsx-popov-btns');
    var no = logEl('span', 'tgsx-popov-btn', '取消');
    no.setAttribute('data-act', 'no');
    no.addEventListener('click', closeLogConfirm);
    var yes = logEl('span', 'tgsx-popov-btn ok', '确认撤回 ' + list.length + ' 笔');
    yes.setAttribute('data-act', 'ok');
    yes.addEventListener('click', function () {
      if (ov.__tgsxRun) return;
      ov.__tgsxRun = true;
      closeLogConfirm();
      runLogCancel(mode, list);
    });
    btns.appendChild(no);
    btns.appendChild(yes);
    box.appendChild(btns);
    ov.appendChild(box);
    document.body.appendChild(ov);
  }

  function reloadLogTab() {
    var root = document.getElementById('tg-user-assets-log');
    if (!root) return;
    var btns = root.querySelectorAll('#tg-tabs-nav button');
    if (btns.length < 2) return;
    var cur = -1, i;
    for (i = 0; i < btns.length; i++) {
      if (String(btns[i].className || '').indexOf('border-transparent') < 0) { cur = i; break; }
    }
    if (cur < 0) return;
    var other = btns[cur === 0 ? 1 : cur - 1];
    try { other.click(); } catch (e) { return; }
    setTimeout(function () {
      var r2 = document.getElementById('tg-user-assets-log');
      if (!r2) return;
      var b2 = r2.querySelectorAll('#tg-tabs-nav button');
      if (b2[cur]) { try { b2[cur].click(); } catch (e2) { } }
    }, 140);
  }

  function runLogCancel(mode, list) {
    log.canceling = true;
    log.msg = ''; log.msgT = 0;
    logBarUpdate(log.bar, log.mode);
    var okN = 0, errs = [], i = 0;
    function finish() {
      log.canceling = false;
      var c = log.rows[mode];
      if (c) { c.items = null; c.time = 0; c.failT = 0; }
      log.info[mode] = {};
      log.statCache[mode] = null;
      log.dirty = false;
      var side = mode === 'bid' ? '买单' : '卖单';
      var msg = '撤回' + side + '完成：成功 ' + okN + ' 笔' + (errs.length ? '，失败 ' + errs.length + ' 笔（' + errs[0] + '）' : '');
      if (log.mode === mode) {
        log.statText = '统计中…';
        log.statReady = false;
        computeLogStats();
      }
      logSetMsg(msg);
      if (log.mode === mode) reloadLogTab();
    }
    function next() {
      if (i >= list.length) { finish(); return; }
      var o = list[i++];
      var path = 'chara/' + (mode === 'bid' ? 'bid' : 'ask') + '/cancel/' + encodeURIComponent(o.id);
      apiPost(path, {}, function (d) {
        if (d && d.State === 0) {
          okN++;
          logRemoveOrder(mode, o.cid, o.id);
        } else {
          errs.push((d && d.Message) || '未知错误');
        }
        setTimeout(next, 120);
      });
    }
    next();
  }

  function decorateLog() {
    var act = logActiveTab();
    if (!act) {
      if (log.mode) { log.mode = ''; log.gen++; log.statBusy = ''; }
      return;
    }
    if (!act.mode) {
      var b0 = document.getElementById('tgsx-logbar');
      if (b0 && b0.style.display !== 'none') b0.style.display = 'none';
      if (log.mode) { log.mode = ''; log.gen++; log.statBusy = ''; }
      return;
    }
    var mode = act.mode;
    var bar = logBarEnsure(act.root);
    if (bar.style.display === 'none') bar.style.display = '';
    var changed = log.mode !== mode;
    var need = false;
    if (changed) {
      log.mode = mode;
      log.gen++;
      log.statBusy = '';
      if (logStatValid(mode)) {
        /* 统计完就缓存：翻页 / 切出再切回同一页签，直接复用，不重新拉全量 */
        logStatApply(log.statCache[mode]);
      } else {
        log.statReady = false;
        log.statFail = false;
        log.statText = '统计中…';
        log.allOrders = [];
        log.oldOrders = [];
        need = true;
      }
    } else if (log.dirty) {
      need = true;
    }
    log.dirty = false;
    logBarUpdate(bar, mode);
    if (need) computeLogStats();
    decorateLogRows(mode);
    logBarUpdate(bar, mode);
  }

  /* ================= 9.10 圣殿对战：点角色名看角色详情 =================
     站点对战弹窗（#tg-duel-modal）里的 .tg-duel 完全由站点整块重绘：
       · 结算页「选择要保留的股份」/ 结算回执：.duel-prizes > .duel-prize >
         button.duel-pick[data-card="{CharacterId}"]，内含 strong.duel-card-name；
         点整张卡是「保留 / 取消保留」，所以点名字在捕获阶段截住并只开角色交易盒；
       · 回执页的 pick 是 disabled 按钮（浏览器不会把点击派进 disabled 里）→ 旁边补「角色详情」小按钮；
       · 对战中的手牌 / 亮牌 .duel-card-name 的 DOM 上没有角色 ID → 用 hookMutWatch 旁听
         duel/* 接口响应收下的「名字 → CharacterId」映射（duel.nameMap；重名有歧义就不认）。
     打开方式与星光碎片一致：postMessage({type:'openCharacterModal', characterId})。 */
  var duel = {
    nameMap: {},   /* Name -> CharacterId（来自 duel/* 响应里的卡牌对象） */
    amb: {}        /* 同名不同 Id → 歧义，不标注 */
  };

  function duelApiPath(url) {
    url = String(url || '');
    var q = url.indexOf('?');
    if (q >= 0) url = url.slice(0, q);
    return /(?:^|\/)duel\//.test(url);
  }

  /* 递归找响应里的卡牌对象（有 Name / specialty 数字 / Id）：不依赖具体接口结构 */
  function collectDuelCards(res) {
    if (!duel || !res || typeof res !== 'object') return 0;
    var added = 0, visited = 0;
    function visit(o, depth) {
      if (!o || typeof o !== 'object' || depth > 12 || visited > 40000) return;
      if (Array.isArray(o)) {
        for (var i = 0; i < o.length; i++) { visited++; visit(o[i], depth + 1); }
        return;
      }
      if (typeof o.Name === 'string' && typeof o.specialty === 'number' && o.Id != null) {
        var nm = String(o.Name).trim();
        var id = Number(o.Id);
        if (nm && id > 0 && isFinite(id)) {
          var prev = duel.nameMap[nm];
          if (prev == null) { duel.nameMap[nm] = id; added++; }
          else if (prev !== id) duel.amb[nm] = 1;
        }
      }
      for (var k in o) {
        if (!Object.prototype.hasOwnProperty.call(o, k)) continue;
        var v = o[k];
        if (v && typeof v === 'object') visit(v, depth + 1);
      }
    }
    try { visit(res, 0); } catch (e) { }
    return added;
  }

  function duelIdOfName(txt) {
    var nm = String(txt == null ? '' : txt).replace(/^\s*✦\s*/, '').trim();
    if (!nm || duel.amb[nm]) return null;
    var id = duel.nameMap[nm];
    return id == null ? null : String(id);
  }

  function duelNameOn(el, cid, tip) {
    if (!el || !cid) return;
    cid = String(cid);
    if (el.getAttribute('data-tgsx-cid') !== cid) el.setAttribute('data-tgsx-cid', cid);
    if (!el.classList.contains('tgsx-duel-name')) el.classList.add('tgsx-duel-name');
    if (tip && el.title !== tip) el.title = tip;
  }

  function duelNameOff(el) {
    if (!el) return;
    if (el.classList.contains('tgsx-duel-name')) el.classList.remove('tgsx-duel-name');
    if (el.removeAttribute && el.getAttribute('data-tgsx-cid') != null) el.removeAttribute('data-tgsx-cid');
  }

  function decorateDuel() {
    var roots = document.querySelectorAll ? document.querySelectorAll('.tg-duel') : [];
    for (var r = 0; r < roots.length; r++) {
      var root = roots[r];
      /* 1) 结算 / 回执网格：pick 自带 data-card（角色 ID） */
      var picks = root.querySelectorAll('.duel-pick[data-card]');
      for (var i = 0; i < picks.length; i++) {
        var pick = picks[i];
        var cid = String(pick.getAttribute('data-card') || '').trim();
        if (!cid) continue;
        var nm = pick.querySelector('.duel-card-name');
        var box = pick.parentNode && pick.parentNode.classList && pick.parentNode.classList.contains('duel-prize') ? pick.parentNode : null;
        if (pick.disabled) {
          duelNameOff(nm);
          if (box) {
            var link = box.querySelector('.tgsx-duel-more');
            if (!link) {
              link = document.createElement('span');
              link.className = 'tgsx-duel-more';
              link.setAttribute('role', 'button');
              link.setAttribute('tabindex', '0');
              link.textContent = '角色详情';
              link.title = '点击查看角色详情';
              try { box.insertBefore(link, pick.nextSibling); } catch (e) { box.appendChild(link); }
            }
            if (link.getAttribute('data-tgsx-cid') !== cid) link.setAttribute('data-tgsx-cid', cid);
          }
        } else {
          if (box) {
            var stale = box.querySelector('.tgsx-duel-more');
            if (stale && stale.parentNode) stale.parentNode.removeChild(stale);
          }
          duelNameOn(nm, cid, '点击查看角色详情（点卡片其它区域保留 / 取消保留）');
        }
      }
      /* 2) 对战牌面等其它角色名（DOM 没有 data-card）→ 用名字映射认 */
      var names = root.querySelectorAll('.duel-card-name');
      for (var j = 0; j < names.length; j++) {
        var el = names[j];
        if (el.closest && el.closest('.duel-pick[data-card]')) continue;
        var id2 = duelIdOfName(el.textContent);
        if (id2) duelNameOn(el, id2, '点击查看角色详情');
        else duelNameOff(el);
      }
    }
  }

  /* ================= 9.5 ICO 发起人标注 =================
     数据：chara/mvi|rai|mri/1/999999（首页 ICO 三个排序页签的接口），项里
     Id(ICO id) / CharacterId / Name / Total / Users / UserId(发起人)；
     三接口并集按 Id 去重 → byChar / byName 两个索引。
     昵称：chara/initial/users/{icoId}/1/200 按 UserId 匹配（发起人不一定是注资
     第一名，不能取首条；匿名可用）→ 按 icoId 缓存 10 分钟，失败 60s 内不重试。
     兜底：用户 #id。组件附加模块也会装饰同一 DOM，看到对方 class 就跳过，
     不叠两个标。 */
  var ICO_TTL = 10 * 60 * 1000;
  var ICO_FAIL_TTL = 60 * 1000;
  var ICO_ORDER = ['mvi', 'rai', 'mri'];

  function ensureIcoMap(cb) {
    cb = cb || function () { };
    var ic = state.ico;
    var m = ic.map;
    if (m && Date.now() - m.time < ICO_TTL) { cb(m); return; }
    if (ic.loading) { ic.q.push(cb); return; }
    if (Date.now() < ic.failT) { cb(m || null); return; }
    ic.loading = true;
    ic.q.push(cb);
    var byId = {}, done = 0, okCnt = 0, finished = false;
    function finish(okFlag) {
      if (finished) return;
      finished = true;
      ic.loading = false;
      var q = ic.q; ic.q = [];
      if (okFlag && Object.keys(byId).length) {
        if (m && m._byId) for (var k in m._byId) if (!byId[k]) byId[k] = m._byId[k];
        var byChar = {}, byName = {}, n = 0;
        for (var id in byId) {
          var it = byId[id];
          if (!it || !it.cid) continue;
          n++;
          byChar[String(it.cid)] = it;
          if (it.name) byName[String(it.name)] = it;
        }
        ic.map = { byChar: byChar, byName: byName, _byId: byId, n: n, time: Date.now() };
        ic.failT = 0;
      } else {
        okFlag = false;
        ic.failT = Date.now() + ICO_FAIL_TTL;
      }
      for (var i = 0; i < q.length; i++) { try { q[i](okFlag ? ic.map : (m || null)); } catch (e) { } }
    }
    for (var oi = 0; oi < ICO_ORDER.length; oi++) {
      (function (kind) {
        apiGet('chara/' + kind + '/1/999999', function (d) {
          if (d && d.State === 0 && d.Value && d.Value.length) {
            okCnt++;
            var arr = d.Value;
            for (var j = 0; j < arr.length; j++) {
              var it = arr[j];
              if (!it || !it.Id || !it.CharacterId) continue;
              var id = String(it.Id);
              if (!byId[id]) {
                byId[id] = {
                  icoId: it.Id, userId: Number(it.UserId) || 0, name: it.Name || '',
                  cid: it.CharacterId, total: Number(it.Total) || 0, users: Number(it.Users) || 0
                };
              }
            }
          }
          done++;
          if (done >= ICO_ORDER.length) finish(okCnt > 0);
        });
      })(ICO_ORDER[oi]);
    }
  }

  function requestOrgNick(icoId, userId, cb) {
    cb = cb || function () { };
    icoId = Number(icoId) || 0;
    userId = Number(userId) || 0;
    if (!icoId || !userId) { cb(null); return; }
    var ic = state.ico, c = ic.nicks[icoId];
    if (c && c.ok && c.userId === userId && Date.now() - c.time < ICO_TTL) { cb(c); return; }
    if (ic.nickQ[icoId]) { ic.nickQ[icoId].push(cb); return; }
    if (Date.now() < (ic.nickFail[icoId] || 0)) { cb(c && c.userId === userId ? c : null); return; }
    ic.nickQ[icoId] = [cb];
    function finish(res) {
      var q = ic.nickQ[icoId] || []; delete ic.nickQ[icoId];
      if (res && res.ok) { ic.nicks[icoId] = res; ic.nickFail[icoId] = 0; }
      else { res = null; ic.nickFail[icoId] = Date.now() + ICO_FAIL_TTL; }
      for (var i = 0; i < q.length; i++) { try { q[i](res || ic.nicks[icoId] || null); } catch (e) { } }
    }
    function fromHit(hit) {
      return {
        ok: true, userId: userId,
        nick: String((hit && (hit.NickName || hit.Name)) || ''),
        name: String((hit && hit.Name) || ''),
        amount: Number(hit && hit.Amount) || 0,
        time: Date.now()
      };
    }
    var maxPages = 1;
    function searchPage(pg) {
      apiGet('chara/initial/users/' + icoId + '/' + pg + '/200', function (d) {
        if (!d || d.State !== 0 || !d.Value) {
          if (pg === 1) { finish(null); return; }
          finish(fromHit(null)); return;
        }
        var v = d.Value, items = v.Items || [];
        if (pg === 1) maxPages = Math.min(6, Number(v.TotalPages) || 1);
        for (var i = 0; i < items.length; i++) {
          if (Number(items[i] && items[i].UserId) === userId) { finish(fromHit(items[i])); return; }
        }
        if (pg < maxPages) searchPage(pg + 1);
        else finish(fromHit(null));
      });
    }
    searchPage(1);
  }

  function orgTextOf(u, userId) {
    if (u) {
      var nick = String(u.nick || '').trim();
      if (nick) return nick;
      var nm = String(u.name || '').trim();
      if (nm) return nm;
    }
    var id = (u && u.userId) || userId;
    return id ? ('用户 #' + id) : '';
  }
  function orgTextFor(info) {
    if (!info || !info.userId) return '';
    var c = state.ico.nicks[info.icoId];
    return orgTextOf(c && c.ok && c.userId === info.userId ? c : null, info.userId);
  }
  function icoChipOf(host) {
    if (!host) return null;
    var kids = host.children;
    for (var i = 0; i < kids.length; i++) {
      if (kids[i].classList && kids[i].classList.contains('tgsx-ico-org')) return kids[i];
    }
    return null;
  }
  function putIcoChip(host, info, withDot) {
    if (!host || !info || !info.userId) return;
    if (host.querySelector && host.querySelector('.tgx-ico-org')) return;   /* 组件附加模块已标 → 让位 */
    var txt = orgTextFor(info);
    var tip = 'ICO「' + (info.name || '') + '」发起人：' + txt + '（用户 #' + info.userId + '）';
    var chip = icoChipOf(host);
    if (!chip) {
      chip = document.createElement('span');
      chip.className = 'tgsx-ico-org';
      host.appendChild(chip);
    }
    var key = txt + '|' + info.userId;
    if (chip.__tgsxOrg !== key) {
      chip.innerHTML = '<span>发起人</span>' + (withDot ? '<span>·</span>' : '') +
        '<span class="tgsx-ico-org-nick" style="max-width:12em;overflow:hidden;text-overflow:ellipsis;">' + escHtml(txt) + '</span>';
      chip.title = tip;
      chip.__tgsxOrg = key;
    }
  }
  function decorateIcoCard(el, info) {
    if (!el || !info || !info.userId) return;
    var nmEl = el.querySelector('span[title]');
    var host = (nmEl && nmEl.parentNode) || el;
    putIcoChip(host, info, true);
  }
  function decorateIcoBoxLine(hd, info) {
    if (!hd || !info || !info.userId) return;
    var infoBox = hd.querySelector('#tg-ico-box-header-info');
    if (!infoBox) return;
    if (infoBox.querySelector('.tgx-ico-org-line')) return;   /* 组件附加模块已标 */
    var line = infoBox.querySelector('.tgsx-ico-org-line');
    if (!line) {
      line = document.createElement('div');
      line.className = 'tgsx-ico-org-line';
      infoBox.appendChild(line);
    }
    var txt = orgTextFor(info);
    var key = txt + '|' + info.userId;
    if (line.__tgsxOrg !== key) {
      line.innerHTML = '<span>发起人：</span><span class="tgsx-ico-org-nick">' + escHtml(txt) + '</span>' +
        '<span style="opacity:.6">（用户 #' + escHtml(String(info.userId)) + '）</span>';
      line.title = 'ICO「' + (info.name || '') + '」发起人：' + txt + '（用户 #' + info.userId + '）';
      line.__tgsxOrg = key;
    }
  }

  /* 页面上是否出现 ICO 相关容器（没有就不必拉 ICO 映射，免得白打 3 个接口） */
  function hasIcoDom() {
    return !!(document.getElementById('tg-rakuen-home-ico-tab') || document.getElementById('tg-ico-box-header') ||
      document.getElementById('tg-user-tinygrail') || document.getElementById('tg-rakuen-home-assets-tab') ||
      document.querySelector('#tg-level-badge[title="ICO"]'));
  }

  /* ICO「显示发起人」开关（20261225a）：
     按钮挂在 ICO 页签头部（`/ 最多资金` 标题后面），切换 .tgsx-ico-org 小标 /
     .tgsx-ico-org-line 头部行 的显示与隐藏；状态存 tgsx_ico_org_v1（默认开，'0' 关）。
     站点每次 setState 会整块换掉头部节点，所以按钮按幂等重挂、点击走文档级捕获监听
     （不直接绑在按钮上，免得重绘后失效）；关掉只清本脚本自己的标，组件附加模块的
     .tgx-ico-org / .tgx-ico-org-line 不碰。 */
  function icoOrgOn() { return !!state.icoOrg; }

  function clearIcoOrg() {
    var olds = document.querySelectorAll('.tgsx-ico-org, .tgsx-ico-org-line');
    for (var i = 0; i < olds.length; i++) {
      if (olds[i].parentNode) olds[i].parentNode.removeChild(olds[i]);
    }
  }

  function syncIcoOrgBtn() {
    var hdr = document.getElementById('tg-rakuen-home-ico-tab-header');
    if (!hdr) return;
    var btn = document.getElementById('tgsx-ico-btn');
    if (!btn) {
      btn = document.createElement('span');
      btn.id = 'tgsx-ico-btn';
      btn.className = 'tgsx-ico-btn';
      btn.setAttribute('role', 'button');
      btn.textContent = '显示发起人';
      btn.__tgsxTxt = '显示发起人';
    }
    var title = document.getElementById('tg-rakuen-home-ico-tab-title');
    if (title && title.parentNode) {
      if (title.nextElementSibling !== btn) title.parentNode.insertBefore(btn, title.nextElementSibling);
    } else if (btn.parentNode !== hdr) {
      hdr.appendChild(btn);
    }
    var onNow = icoOrgOn();
    var cls = 'tgsx-ico-btn' + (onNow ? ' on' : '');
    if (btn.className !== cls) btn.className = cls;
    var tip = onNow ? 'ICO 发起人标当前：显示（点一下隐藏）' : 'ICO 发起人标当前：隐藏（点一下显示）';
    if (btn.title !== tip) btn.title = tip;
  }

  function toggleIcoOrg() {
    state.icoOrg = !state.icoOrg;
    lsSet(LS.icoorg, state.icoOrg ? '1' : '0');
    syncIcoOrgBtn();
    if (!state.icoOrg) { clearIcoOrg(); return; }
    decorateIco();
  }

  function decorateIco() {
    syncIcoOrgBtn();
    if (!hasIcoDom()) return;
    if (!icoOrgOn()) { clearIcoOrg(); return; }
    var ic = state.ico;
    var m = ic.map;
    if (!m) {
      ensureIcoMap(function () { if (state.ico.map) scheduleSync(); });
      return;
    }
    if (Date.now() - m.time >= ICO_TTL && !ic.loading) {
      /* 过期：先照旧数据装饰，后台静默刷新 */
      ensureIcoMap(function () { if (state.ico.map && state.ico.map !== m) scheduleSync(); });
    }
    var pending = {}, anyPending = false;
    function need(info) {
      if (!info || !info.userId) return;
      var c = ic.nicks[info.icoId];
      if (c && c.ok && c.userId === info.userId && Date.now() - c.time < ICO_TTL) return;
      if (ic.nickQ[info.icoId]) return;
      if (Date.now() < (ic.nickFail[info.icoId] || 0)) return;
      var k = String(info.icoId);
      if (!pending[k]) { pending[k] = info; anyPending = true; }
    }
    /* 1) 首页 ICO 页签卡片 */
    var tab = document.getElementById('tg-rakuen-home-ico-tab');
    if (tab) {
      var cards = tab.querySelectorAll('[data-character-id]');
      for (var i = 0; i < cards.length; i++) {
        var el = cards[i];
        var info = m.byChar[String(el.getAttribute('data-character-id') || '')];
        if (!info) continue;
        need(info);
        decorateIcoCard(el, info);
      }
    }
    /* 2) ICO 盒子头部 */
    var hdrs = document.querySelectorAll('#tg-ico-box-header[data-character-id]');
    for (var h = 0; h < hdrs.length; h++) {
      var info2 = m.byChar[String(hdrs[h].getAttribute('data-character-id') || '')];
      if (!info2) continue;
      need(info2);
      decorateIcoBoxLine(hdrs[h], info2);
    }
    /* 3) 我的资产 → ICO 页签（无 data-character-id，按名字匹配，只在「已筹集」项内认） */
    var uts = document.querySelectorAll('#tg-user-tinygrail, #tg-rakuen-home-assets-tab');
    for (var u = 0; u < uts.length; u++) {
      var spans = uts[u].querySelectorAll('span.min-w-0.truncate');
      for (var s2 = 0; s2 < spans.length; s2++) {
        var sp = spans[s2];
        var nm2 = String(sp.textContent || '').trim();
        var info3 = m.byName[nm2];
        if (!info3) continue;
        var box3 = sp.parentNode, isIcoItem = false;
        for (var up3 = 0; up3 < 3 && box3; up3++) {
          if (String(box3.textContent || '').indexOf('已筹集') >= 0) { isIcoItem = true; break; }
          box3 = box3.parentNode;
        }
        if (!isIcoItem) continue;
        need(info3);
        putIcoChip(sp.parentNode, info3, true);
      }
    }
    /* 4) 收藏夹 / 搜索等列表：带 ico 徽章（#tg-level-badge[title="ICO"]）的卡片 */
    var badges = document.querySelectorAll('#tg-level-badge[title="ICO"]');
    for (var b = 0; b < badges.length; b++) {
      var node = badges[b], found = null;
      for (var up = 0; up < 4 && node && node.querySelector; up++) {
        var nmSpan = node.querySelector('span[title]');
        if (nmSpan) {
          var nm3 = String(nmSpan.getAttribute('title') || nmSpan.textContent || '').trim();
          if (m.byName[nm3]) { found = { el: node, nameEl: nmSpan, info: m.byName[nm3] }; break; }
        }
        node = node.parentNode;
      }
      if (!found) continue;
      need(found.info);
      putIcoChip(found.nameEl.parentNode || found.el, found.info, true);
    }
    /* 5) 异步补昵称：拉完后统一再跑一轮（命中缓存） */
    if (anyPending) {
      for (var k in pending) {
        (function (inf) { requestOrgNick(inf.icoId, inf.userId, function () { scheduleSync(); }); })(pending[k]);
      }
    }
  }

  /* ================= 9.6 角色详情（角色交易盒）· 别人塔贡献的星之力 =================
     站点 Temple / TempleLink 的星之力图标是绝对定位 div，title=`已贡献星之力: N`
     （含 LINK 左右两侧）。这里贴一个 .tgsx-sfmark 小标（✦ N），只在「显示贡献」
     开启时出现：本脚本 tgsx_sfshow_v1 或 组件 tg_temple_sfshow_v2 任一为 '1'。
     组件附加模块也会标（.tgx-sfmark），看到对方已标就跳过该格，不叠两个。 */
  function sfShowOn() {
    return state.sfShow || lsGet('tg_temple_sfshow_v2', '0') === '1';
  }
  function parseSfTitle(t) {
    if (!t) return null;
    var m = /已贡献星之力\s*[:：]\s*([\d,]+)/.exec(String(t));
    if (!m) return null;
    return Number(String(m[1]).replace(/,/g, '')) || 0;
  }
  function clearSfMarks() {
    var olds = document.querySelectorAll('.tgsx-sfmark');
    for (var i = 0; i < olds.length; i++) {
      if (olds[i].parentNode) olds[i].parentNode.removeChild(olds[i]);
    }
  }
  function markSfHost(host, num) {
    if (!host) return;
    if (host.querySelector && host.querySelector('.tgx-sfmark')) return;   /* 组件附加模块已标 */
    var mk = null, kids = host.children;
    for (var i = 0; i < kids.length; i++) {
      if (kids[i].classList && kids[i].classList.contains('tgsx-sfmark')) { mk = kids[i]; break; }
    }
    if (!mk) {
      mk = document.createElement('span');
      mk.className = 'tgsx-sfmark';
      host.appendChild(mk);
    }
    var cls = 'tgsx-sfmark' + (num > 0 ? (num >= 10000 ? ' hi' : '') : ' zero');
    if (mk.className !== cls) mk.className = cls;
    var txt = '✦ ' + fmt(num);
    if (mk.textContent !== txt) mk.textContent = txt;
  }
  function decorateTradeStar() {
    if (!sfShowOn()) { clearSfMarks(); return; }
    /* 1) 固定资产列表：每座塔 #tg-temple-star-forces[title] */
    var sfEls = document.querySelectorAll('#tg-trade-box-temple-list #tg-temple-star-forces');
    for (var i = 0; i < sfEls.length; i++) {
      var el = sfEls[i];
      var num = parseSfTitle(el.getAttribute('title') || el.title);
      if (num === null) continue;
      markSfHost(el, num);
    }
    /* 2) LINK 联名塔：左右两侧内 title=已贡献星之力 的绝对定位块 */
    var linkSides = document.querySelectorAll('#tg-trade-box-link-content #tg-temple-link-left, #tg-trade-box-link-content #tg-temple-link-right');
    for (var s = 0; s < linkSides.length; s++) {
      var sideEl = linkSides[s];
      var blocks = sideEl.querySelectorAll('div[title]');
      for (var b = 0; b < blocks.length; b++) {
        var blk = blocks[b];
        if (String(blk.getAttribute('title') || '').indexOf('已贡献星之力') !== 0) continue;
        var n2 = parseSfTitle(blk.getAttribute('title'));
        if (n2 === null) continue;
        if (/\brelative\b/.test(sideEl.className || '') || sideEl.classList.contains('tgsx-sf-rel') || (sideEl.style && sideEl.style.position === 'relative')) { }
        else sideEl.classList.add('tgsx-sf-rel');
        if (!blk.classList.contains('tgsx-tlink-sf')) blk.classList.add('tgsx-tlink-sf');
        /* 左侧块贴着卡片左缘：小标必须向右伸进卡面，沿用「右锚点往左伸」会被
           #tg-temple-link-left 的 overflow-hidden 裁掉（20261225a 修 32,000 被遮） */
        var isLeft = sideEl.id === 'tg-temple-link-left';
        if (isLeft && !blk.classList.contains('tgsx-tlink-l')) blk.classList.add('tgsx-tlink-l');
        if (!isLeft && blk.classList.contains('tgsx-tlink-l')) blk.classList.remove('tgsx-tlink-l');
        markSfHost(blk, n2);
      }
    }
  }



/* ================= 9.95 LINK 联名卡：左右互换（20261225a） =================
     个人页（/rakuen/home「我的资产」页签 #tg-rakuen-home-assets-tab、/user/ 页 #tg-user-tinygrail 的 #tg-temple-link；旧版 .link_list 的 .chara_link）
     每张 LINK 卡右下角贴一颗小按钮（.tgsx-swapbtn）：点一下把左右两半对调，再点换回来。
     偏好存本地 LS.linkswap（[{k:'小#大', left:'左角色id'}]，按角色对记忆），角色详情页的 LINK 卡
     也按同一份偏好显示（名字 / 边框色 / data-* / 画面一起换，点哪半开哪座塔）。
     新版画面是 <canvas>（逐帧重画）：搬节点不搬像素，动画跟着走；<img> / 背景图则只换 src / backgroundImage。
     站点整块重绘会换掉节点 → 缓存首次看到的「自然顺序」当基准，节点不认识时把当前当新的自然顺序。
     小圣杯工具箱若也记着这一对（tgtk:linkswap:v1）以它的记录为准（同向显示、不跟它翻）；点我们的按钮时
     把工具箱那一对同步成同一个左角色；工具箱的换序键已经贴在同一张卡上时不自建按钮（不叠两颗）。 */
  var TGSX_SWAP_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M3.6 8.4h13.2"/><path d="M13.9 5.3l3.1 3.1-3.1 3.1"/>' +
    '<path d="M20.4 15.6H7.2"/><path d="M10.1 12.5l-3.1 3.1 3.1 3.1"/></svg>';
  function linkSwapList() {
    try {
      var v = JSON.parse(lsGet(LS.linkswap, '[]') || '[]');
      return Object.prototype.toString.call(v) === '[object Array]' ? v : [];
    } catch (e) { return []; }
  }
  function linkSwapSave(list) { lsSet(LS.linkswap, JSON.stringify(list)); }
  function linkPairKey(a, b) {
    var x = String(a || ''), y = String(b || '');
    if (!/^\d+$/.test(x) || !/^\d+$/.test(y) || x === y) return '';
    return x < y ? x + '#' + y : y + '#' + x;
  }
  function linkSwapWant(a, b) {
    var k = linkPairKey(a, b);
    if (!k) return '';
    var list = linkSwapList();
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].k === k) return String(list[i].left || '');
    }
    return '';
  }
  /* 小圣杯工具箱的换序偏好（只读）：它管着这一对时返回它记的「左角色 id」 */
  function linkToolboxPref(a, b) {
    var k = linkPairKey(a, b);
    if (!k) return '';
    try {
      var v = JSON.parse(lsGet('tgtk:linkswap:v1', '[]') || '[]');
      if (Object.prototype.toString.call(v) === '[object Array]') {
        for (var i = 0; i < v.length; i++) {
          if (v[i] && v[i].k === k) return String(v[i].left || '');
        }
      }
    } catch (e) { }
    return '';
  }
  /* 记「希望谁在左边」：把当前右边换到左边；工具箱若也记着这一对，改成同一个左角色 */
  function linkSwapToggle(leftCid, rightCid) {
    var k = linkPairKey(leftCid, rightCid);
    if (!k) return false;
    var newLeft = String(rightCid), list = linkSwapList(), out = [], i;
    for (i = 0; i < list.length; i++) { if (list[i] && list[i].k !== k) out.push(list[i]); }
    out.push({ k: k, left: newLeft });
    linkSwapSave(out);
    try {
      var tv = JSON.parse(lsGet('tgtk:linkswap:v1', '[]') || '[]');
      if (Object.prototype.toString.call(tv) === '[object Array]') {
        var has = false, o2 = [];
        for (i = 0; i < tv.length; i++) { if (tv[i] && tv[i].k === k) has = true; }
        if (has) {
          for (i = 0; i < tv.length; i++) { if (tv[i] && tv[i].k !== k) o2.push(tv[i]); }
          o2.push({ k: k, left: newLeft });
          lsSet('tgtk:linkswap:v1', JSON.stringify(o2));
        }
      }
    } catch (e) { }
    return true;
  }
  /* 个人 LINK 页才有换序按钮：新版 = #tg-user-tinygrail 的「N 组连接」；旧版 = .link_list */
  function linkIsPersonal(card) {
    try {
      if (card.closest('#tg-user-tinygrail')) return true;
      if (card.closest('#tg-rakuen-home-assets-tab')) return true;   /* 20261225a：/rakuen/home「我的资产」页签（2.3.x） */
      if (card.closest('.link_list')) return true;
    } catch (e) { }
    return false;
  }
  /* 读一张 LINK 卡的两半：当前左右两半节点 + 角色 id + 内层（边框色） */
  function linkSwapSides(card, kind) {
    if (kind === 'new') {
      var L = card.querySelector('#tg-temple-link-left');
      var R = card.querySelector('#tg-temple-link-right');
      if (!L || !R) return null;
      return {
        L: L, R: R,
        cidL: String(L.getAttribute('data-character-id') || ''),
        cidR: String(R.getAttribute('data-character-id') || ''),
        iL: L.firstElementChild, iR: R.firstElementChild
      };
    }
    var oL = card.querySelector('.left');
    var oR = card.querySelector('.right');
    if (!oL || !oR) return null;
    var cidOf = function (el) {
      var c = el.querySelector('.card');
      return c ? String(c.getAttribute('data-id') || '').split('_')[0] : '';
    };
    return { L: oL, R: oR, cidL: cidOf(oL), cidR: cidOf(oR), iL: oL.firstElementChild, iR: oR.firstElementChild };
  }
  function linkSwapNameSpans(card, kind) {
    if (kind === 'new') {
      var nm = card.querySelector('#tg-temple-link-names');
      return nm ? nm.querySelectorAll('span') : [];
    }
    /* 旧版 renderLink 把「A」×「B」放在 .chara_link 的兄弟节点 .content 里，直接查 card 查不到 */
    var cn = null;
    try { cn = (card.parentElement && card.parentElement.querySelector('.content')) || null; } catch (e) { cn = null; }
    if (!cn) cn = card.querySelector('.content');
    return cn ? cn.querySelectorAll('span') : [];
  }
  /* 新版那半张卡里的塔图是 <canvas> 画的：找真正承载画面的那块（没尺寸的不算） */
  function linkSwapCanvasOf(el) {
    if (!el) return null;
    try {
      var c = el.querySelector('canvas');
      if (c && c.width && c.height) return c;
    } catch (e) { }
    return null;
  }
  /* 两张画布互换位置（搬节点不搬像素：站点逐帧重画，拷像素会被下一帧盖回去） */
  function linkSwapCanvasNodes(cvA, cvB) {
    try {
      if (!cvA || !cvB || cvA === cvB || !cvA.parentNode || !cvB.parentNode) return false;
      var doc = cvA.ownerDocument || document;
      var mark = doc.createComment('tgsx-swap');
      cvA.parentNode.insertBefore(mark, cvA);
      cvB.parentNode.insertBefore(cvA, cvB);
      mark.parentNode.replaceChild(cvB, mark);
      return true;
    } catch (e) { return false; }
  }
  /* 认不出图片元素时的兜底：两半的子节点整块互换 */
  function linkSwapHalfContents(L, R) {
    try {
      if (!L || !R || L === R) return false;
      var doc = L.ownerDocument || document;
      var a = Array.prototype.slice.call(L.childNodes), b = Array.prototype.slice.call(R.childNodes), i;
      var frag = doc.createDocumentFragment();
      for (i = 0; i < a.length; i++) frag.appendChild(a[i]);
      for (i = 0; i < b.length; i++) L.appendChild(b[i]);
      R.appendChild(frag);
      return true;
    } catch (e) { return false; }
  }
  var LINK_SWAP_ATTRS = ['data-character-id', 'data-user-id', 'data-name'];
  function linkReadAttrs(el) {
    var out = {};
    if (!el) return out;
    for (var i = 0; i < LINK_SWAP_ATTRS.length; i++) {
      var v = el.getAttribute(LINK_SWAP_ATTRS[i]);
      if (v != null) out[LINK_SWAP_ATTRS[i]] = v;
    }
    return out;
  }
  function linkWriteAttrs(el, attrs) {
    if (!el || !attrs) return;
    for (var i = 0; i < LINK_SWAP_ATTRS.length; i++) {
      var k = LINK_SWAP_ATTRS[i], v = attrs[k];
      if (v == null) continue;
      if (el.getAttribute(k) !== v) el.setAttribute(k, v);
    }
  }
  function linkSwapClassName(el, a, b) {
    if (!el || !el.classList) return;
    if (el.classList.contains(a)) { el.classList.remove(a); el.classList.add(b); return; }
    if (!el.classList.contains(b)) el.classList.add(b);
  }
  var LINK_SWAP_BORDER = ['border-top-color', 'border-bottom-color', 'border-left-color', 'border-right-color'];
  /* 按偏好把一张 LINK 卡换成「要的样子」；所有写入都是「值不同才写」，重复执行不产生新变动 */
  function applyLinkSwap(card, kind) {
    if (!card) return;
    var s = linkSwapSides(card, kind);
    if (!s || !s.cidL || !s.cidR) return;

    if (kind === 'new') {
      if (!card.__tgsxLink) {
        var sp0 = linkSwapNameSpans(card, 'new');
        var bL = '', bR = '';
        try {
          var w = (card.ownerDocument && card.ownerDocument.defaultView) || window;
          if (s.iL) bL = w.getComputedStyle(s.iL).borderTopColor || '';
          if (s.iR) bR = w.getComputedStyle(s.iR).borderTopColor || '';
        } catch (e0) { }
        var imL0 = s.L.querySelector('img'), imR0 = s.R.querySelector('img');
        /* 自然时两半内层的行内边框色（站点用 Tailwind 类上色时为空 → 换回来时移除行内值即可） */
        var bIn0 = function (el) {
          var o = { top: '', bottom: '', left: '', right: '' };
          if (!el || !el.style) return o;
          o.top = el.style.borderTopColor || ''; o.bottom = el.style.borderBottomColor || '';
          o.left = el.style.borderLeftColor || ''; o.right = el.style.borderRightColor || '';
          return o;
        };
        card.__tgsxLink = {
          /* 自然顺序（站点刚渲染出来的样子）——所有判断都拿它当基准，
             否则换过一次之后按当前 DOM 再算就会来回翻 */
          cidL: s.cidL, cidR: s.cidR,
          aL: linkReadAttrs(s.L), aR: linkReadAttrs(s.R),
          cvL: linkSwapCanvasOf(s.L), cvR: linkSwapCanvasOf(s.R),
          vL: s.L.firstElementChild, vR: s.R.firstElementChild,
          srcL: imL0 ? String(imL0.getAttribute('src') || '') : '',
          srcR: imR0 ? String(imR0.getAttribute('src') || '') : '',
          ssL: imL0 ? String(imL0.getAttribute('srcset') || '') : '',
          ssR: imR0 ? String(imR0.getAttribute('srcset') || '') : '',
          dsL: imL0 ? String(imL0.getAttribute('data-src') || '') : '',
          dsR: imR0 ? String(imR0.getAttribute('data-src') || '') : '',
          alL: imL0 ? String(imL0.getAttribute('alt') || '') : '',
          alR: imR0 ? String(imR0.getAttribute('alt') || '') : '',
          bgL: s.iL ? (s.iL.style.backgroundImage || '') : '',
          bgR: s.iR ? (s.iR.style.backgroundImage || '') : '',
          bL: bL, bR: bR, ibL: bIn0(s.iL), ibR: bIn0(s.iR),
          n1: sp0 && sp0.length >= 2 ? sp0[0].textContent : '',
          n2: sp0 && sp0.length >= 2 ? sp0[1].textContent : ''
        };
      }
      var nat = card.__tgsxLink;
      /* 工具箱若也记着这一对（tgtk:linkswap:v1），以它的记录为准（点我们的键时会把两边同步成同一个）；
         都没记 = 站点自然顺序 */
      var want = linkToolboxPref(nat.cidL, nat.cidR) || linkSwapWant(nat.cidL, nat.cidR);
      var need = want === nat.cidR;
      var cvL = linkSwapCanvasOf(s.L) || nat.cvL;
      var cvR = linkSwapCanvasOf(s.R) || nat.cvR;
      if (cvL && cvR && cvL !== cvR) {
        /* 站点重绘会连 canvas 节点一起换掉：当前节点既不是 L 的也不是 R 的 → 把当前当新的自然顺序 */
        var knownCv = (cvL === nat.cvL && cvR === nat.cvR) || (cvL === nat.cvR && cvR === nat.cvL);
        if (!knownCv) { nat.cvL = cvL; nat.cvR = cvR; }
        var isSwapped = cvL === nat.cvR && cvR === nat.cvL;
        if (need !== isSwapped) linkSwapCanvasNodes(cvL, cvR);
      } else {
        /* 两半里没有画布（<img> 或背景图）：只换「图片内容」，容器（挂着站点斜切/位移样式）不动 */
        var imL = s.L.querySelector('img'), imR = s.R.querySelector('img');
        if (imL && imR) {
          var curSrcL = String(imL.getAttribute('src') || ''), curSrcR = String(imR.getAttribute('src') || '');
          var knownS = (curSrcL === nat.srcL && curSrcR === nat.srcR) || (curSrcL === nat.srcR && curSrcR === nat.srcL);
          if (!knownS) { nat.srcL = curSrcL; nat.srcR = curSrcR; }
          var wSrcL = need ? nat.srcR : nat.srcL, wSrcR = need ? nat.srcL : nat.srcR;
          if (imL.getAttribute('src') !== wSrcL) imL.setAttribute('src', wSrcL);
          if (imR.getAttribute('src') !== wSrcR) imR.setAttribute('src', wSrcR);
          /* 懒加载 / 高分屏 / 说明文字一起换，否则 src 换了站点又按 data-src 画回来 */
          var optKeys = ['srcset', 'data-src', 'alt'], natKeys = ['ssL', 'ssR', 'dsL', 'dsR', 'alL', 'alR'];
          for (var q = 0; q < optKeys.length; q++) {
            var kk = optKeys[q], keyL = natKeys[q * 2], keyR = natKeys[q * 2 + 1];
            var kl = nat[keyL] || '', kr = nat[keyR] || '';
            var ca = String(imL.getAttribute(kk) || ''), cb = String(imR.getAttribute(kk) || '');
            var kn = (ca === kl && cb === kr) || (ca === kr && cb === kl);
            if (!kn) { kl = ca; kr = cb; nat[keyL] = ca; nat[keyR] = cb; }
            var wA = need ? kr : kl, wB = need ? kl : kr;
            if (String(imL.getAttribute(kk) || '') !== wA) imL.setAttribute(kk, wA);
            if (String(imR.getAttribute(kk) || '') !== wB) imR.setAttribute(kk, wB);
          }
        } else {
          var bgOf = function (half) {
            var all = half.querySelectorAll('*');
            for (var i = 0; i < all.length; i++) {
              var st = all[i].style && all[i].style.backgroundImage;
              if (st && st !== 'none') return all[i];
            }
            return null;
          };
          var eL = bgOf(s.L), eR = bgOf(s.R);
          if (eL && eR) {
            var vL = eL.style.backgroundImage || '', vR = eR.style.backgroundImage || '';
            var knownB = (vL === nat.bgL && vR === nat.bgR) || (vL === nat.bgR && vR === nat.bgL);
            if (!knownB) { nat.bgL = vL; nat.bgR = vR; }
            var wbL = need ? nat.bgR : nat.bgL, wbR = need ? nat.bgL : nat.bgR;
            if (eL.style.backgroundImage !== wbL) eL.style.backgroundImage = wbL;
            if (eR.style.backgroundImage !== wbR) eR.style.backgroundImage = wbR;
          } else {
            var cL = s.L.firstElementChild, cR = s.R.firstElementChild;
            if (cL && cR && cL !== cR) {
              var knownC = (cL === nat.vL && cR === nat.vR) || (cL === nat.vR && cR === nat.vL);
              if (!knownC) { nat.vL = cL; nat.vR = cR; }
              var swappedC = cL === nat.vR && cR === nat.vL;
              if (need !== swappedC) linkSwapHalfContents(s.L, s.R);
            } else {
              var putBg = function (el, v) { if (v && el && el.style.backgroundImage !== v) el.style.backgroundImage = v; };
              putBg(s.L, need ? nat.bgR : nat.bgL);
              putBg(s.R, need ? nat.bgL : nat.bgR);
            }
          }
        }
      }
      /* 属性跟着一起换：不然画面是 B、点开却是 A */
      linkWriteAttrs(s.L, need ? nat.aR : nat.aL);
      linkWriteAttrs(s.R, need ? nat.aL : nat.aR);
      /* 上面可能把两半的子节点整体搬过，边框要贴到「现在的」图片容器上 */
      var iL = s.L.firstElementChild || s.iL, iR = s.R.firstElementChild || s.iR;
      var setBd = function (el, c) {
        if (!el) return;
        if (c) {
          if (el.style.borderTopColor !== c) el.style.borderTopColor = c;
          if (el.style.borderBottomColor !== c) el.style.borderBottomColor = c;
          if (el.style.borderLeftColor !== c) el.style.borderLeftColor = c;
          if (el.style.borderRightColor !== c) el.style.borderRightColor = c;
        } else {
          for (var bi = 0; bi < LINK_SWAP_BORDER.length; bi++) el.style.removeProperty(LINK_SWAP_BORDER[bi]);
        }
      };
      var restBd = function (el, orig) {
        if (!el || !el.style) return;
        var keys = ['top', 'bottom', 'left', 'right'], props = LINK_SWAP_BORDER;
        for (var ri = 0; ri < keys.length; ri++) {
          var ov = orig ? orig[keys[ri]] : '';
          var cur = el.style.getPropertyValue(props[ri]);
          if (ov) { if (cur !== ov) el.style.setProperty(props[ri], ov); }
          else if (cur) el.style.removeProperty(props[ri]);
        }
      };
      if (need) { setBd(iL, nat.bR); setBd(iR, nat.bL); }
      else { restBd(iL, nat.ibL); restBd(iR, nat.ibR); }
      var sp = linkSwapNameSpans(card, 'new');
      if (sp && sp.length >= 2 && nat.n1 && nat.n2) {
        var w1 = need ? nat.n2 : nat.n1, w2 = need ? nat.n1 : nat.n2;
        if (sp[0].textContent !== w1) sp[0].textContent = w1;
        if (sp[1].textContent !== w2) sp[1].textContent = w2;
      }
      /* 只在真的变化时写属性，免得每轮都产生 mutation 再把观察器叫醒 */
      if (need) {
        if (card.getAttribute('data-tgsx-swapped') !== '1') card.setAttribute('data-tgsx-swapped', '1');
      } else if (card.hasAttribute('data-tgsx-swapped')) {
        card.removeAttribute('data-tgsx-swapped');
      }
      return;
    }

    /* 旧版：对调 left/right 布局类（图片留在原节点，点哪张打开哪张）；名字 / data-id 跟着换 */
    if (!card.__tgsxLinkO) {
      var spO0 = linkSwapNameSpans(card, 'old');
      card.__tgsxLinkO = {
        nL: s.cidL, nR: s.cidR,
        t1: spO0 && spO0.length >= 2 ? spO0[0].textContent : '',
        t2: spO0 && spO0.length >= 2 ? spO0[1].textContent : '',
        d1: spO0 && spO0.length >= 2 ? (spO0[0].getAttribute('data-id') || '') : '',
        d2: spO0 && spO0.length >= 2 ? (spO0[1].getAttribute('data-id') || '') : ''
      };
    }
    var natO = card.__tgsxLinkO;
    if (!natO.nL || !natO.nR) return;
    var wantO = linkToolboxPref(natO.nL, natO.nR) || linkSwapWant(natO.nL, natO.nR);
    var needO = wantO === natO.nR;
    var desired = needO ? natO.nR : natO.nL;
    if (s.cidL !== desired) {
      linkSwapClassName(s.L, 'left', 'right');
      linkSwapClassName(s.R, 'right', 'left');
    }
    var spO = linkSwapNameSpans(card, 'old');
    if (spO && spO.length >= 2 && natO.t1 && natO.t2) {
      var v1 = needO ? natO.t2 : natO.t1, v2 = needO ? natO.t1 : natO.t2;
      if (spO[0].textContent !== v1) spO[0].textContent = v1;
      if (spO[1].textContent !== v2) spO[1].textContent = v2;
      if (natO.d1 && natO.d2) {
        var id1 = needO ? natO.d2 : natO.d1, id2 = needO ? natO.d1 : natO.d2;
        if (spO[0].getAttribute('data-id') !== id1) spO[0].setAttribute('data-id', id1);
        if (spO[1].getAttribute('data-id') !== id2) spO[1].setAttribute('data-id', id2);
      }
    }
    var flagO = needO ? '1' : '0';
    if (card.getAttribute('data-tgsx-swapped') !== flagO) card.setAttribute('data-tgsx-swapped', flagO);
  }

  /* 换序按钮：只在个人 LINK 页出现，贴卡片右下角；工具箱的 .tgtk-swapbtn 已在这张卡上就不叠 */
  function ensureLinkSwapBtn(card, kind) {
    if (!linkIsPersonal(card)) {
      if (card.__tgsxSwapBtn) {
        try { if (card.__tgsxSwapBtn.parentNode) card.__tgsxSwapBtn.parentNode.removeChild(card.__tgsxSwapBtn); } catch (e0) { }
        card.__tgsxSwapBtn = null;
      }
      return;
    }
    var btn = card.__tgsxSwapBtn;
    if (btn && btn.isConnected) return;
    var s = linkSwapSides(card, kind);
    if (!s || !s.cidL || !s.cidR) return;
    var host = kind === 'new' ? card.parentElement : ((card.closest && card.closest('.link.item')) || card.parentElement);
    if (!host) return;
    try {
      var w = (host.ownerDocument && host.ownerDocument.defaultView) || window;
      if (w.getComputedStyle(host).position === 'static') host.style.position = 'relative';
    } catch (e1) { host.style.position = 'relative'; }
    host.classList.add('tgsx-linkwrap');
    var tb = null;
    try { tb = host.querySelector('.tgtk-swapbtn'); } catch (e2) { tb = null; }
    if (tb) { card.__tgsxSwapBtn = null; return; }
    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tgsx-swapbtn';
    btn.title = '交换这两座 LINK 圣殿的左右顺序（本地记忆，角色页同步生效）';
    btn.innerHTML = TGSX_SWAP_SVG;
    btn.addEventListener('click', function (e) {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      var cur = linkSwapSides(card, kind);
      if (!cur || !cur.cidL || !cur.cidR) return;
      if (!linkSwapToggle(cur.cidL, cur.cidR)) return;
      linkPass();
      setHint('已交换 LINK 顺序（角色页同步生效）', 3000);
    });
    host.appendChild(btn);
    card.__tgsxSwapBtn = btn;
  }

  /* 每轮：给所有 LINK 卡应用换序偏好、补换序按钮（角色详情页的 LINK 卡只应用、不出按钮） */
  function linkPass() {
    var news = document.querySelectorAll('#tg-temple-link');
    for (var i = 0; i < news.length; i++) {
      applyLinkSwap(news[i], 'new');
      ensureLinkSwapBtn(news[i], 'new');
    }
    var olds = document.querySelectorAll('.chara_link');
    for (var j = 0; j < olds.length; j++) {
      applyLinkSwap(olds[j], 'old');
      ensureLinkSwapBtn(olds[j], 'old');
    }
  }
  var linkPassBusy = false;
  var linkPassRaf = 0;
  /* DOM 一变当场同步补一轮（比 120ms 防抖的 sync 早，React 重绘不会看到换序闪回去），下一帧再兜一轮；
     全部写入「值不同才写」，第二轮不会再产生 mutation，不自激 */
  function linkPassSoon() {
    if (linkPassBusy) return;
    linkPassBusy = true;
    try { linkPass(); } catch (e0) { }
    linkPassBusy = false;
    if (linkPassRaf) return;
    if (typeof requestAnimationFrame !== 'function') return;
    try {
      linkPassRaf = requestAnimationFrame(function () {
        linkPassRaf = 0;
        if (linkPassBusy) return;
        linkPassBusy = true;
        try { linkPass(); } catch (e1) { }
        linkPassBusy = false;
      });
    } catch (e2) { }
  }
  function decorateLinkSwap() {
    try { linkPass(); } catch (e0) { }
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
      decorateLog();
      decorateDuel();
      decorateIco();
      decorateTradeStar();
      decorateIssuePrice();
      syncAnBtn();
      syncWealthHide();
      decorateLinkSwap();
      if (state.mutTime && !state.mutT && !anyDialogOpen()) refreshAfterMut();
    } catch (e) {
      /* 站点结构变了也不能把页面搞崩 */
      try { console.warn('[圣殿增强]', e); } catch (e2) { }
    }
    syncing = false;
  }

  function scheduleSync() {
    try { linkPassSoon(); } catch (eL0) { }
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
      '.tgsx-sfbar .tgsx-sfb-minbox{display:inline-flex;align-items:center;gap:3px;font-size:12px;color:#666;padding:2px 8px;border-radius:9px;background:rgba(0,0,0,.05);white-space:nowrap;}',
      '.tgsx-sfbar .tgsx-sfb-minbox.on{background:rgba(240,145,153,.16);color:#b04a52;}',
      '.tgsx-sfbar .tgsx-sfb-min{width:62px;padding:2px 5px;border:1px solid #e5d5d7;border-radius:7px;font-size:12px;outline:none;text-align:center;background:transparent;color:inherit;}',
      '.tgsx-sfbar .tgsx-sfb-min:focus{border-color:#F09199;}',
      '.tgsx-sfbar .tgsx-sfb-minunit{font-size:11px;color:#999;}',
      'html[data-theme="dark"] .tgsx-sfbar .tgsx-sfb-minbox{background:rgba(255,255,255,.08);color:#c9c9d4;}',
      'html[data-theme="dark"] .tgsx-sfbar .tgsx-sfb-minbox.on{background:rgba(196,86,106,.3);color:#ffb3bb;}',
      'html[data-theme="dark"] .tgsx-sfbar .tgsx-sfb-min{background:#24262e;color:#ddd;border-color:#4a4d57;}',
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
      'html[data-theme="dark"] #tgsx-sacpop .tgs-sac-custom input{background:#333;border-color:#555;color:#eee;}',
      /* 资金日志：我的买单 / 我的卖单 */
      '#tgsx-logbar{position:sticky;top:0;z-index:30;display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 8px;padding:7px 10px;border-radius:10px;background:rgba(240,145,153,.08);border:1px solid rgba(240,145,153,.25);font-size:12px;line-height:1.4;}',
      '#tgsx-logbar .tgsx-log-mode{font-weight:700;color:#b04a52;white-space:nowrap;}',
      '#tgsx-logbar .tgsx-log-btn{cursor:pointer;user-select:none;white-space:nowrap;padding:4px 10px;border-radius:12px;background:rgba(0,0,0,.05);color:#666;border:1px solid transparent;transition:all .15s;}',
      '#tgsx-logbar .tgsx-log-btn:hover{background:#f8cdd1;color:#b04a52;}',
      '#tgsx-logbar .tgsx-log-btn.on{background:#F09199;color:#fff;font-weight:600;}',
      '#tgsx-logbar .tgsx-log-btn.danger{background:rgba(210,69,69,.1);color:#d24545;border-color:rgba(210,69,69,.35);font-weight:600;}',
      '#tgsx-logbar .tgsx-log-btn.danger:hover{background:#d24545;color:#fff;}',
      '#tgsx-logbar .tgsx-log-btn.disabled{opacity:.4;pointer-events:none;}',
      '#tgsx-logbar .tgsx-log-days{display:inline-flex;align-items:center;gap:4px;color:#888;white-space:nowrap;}',
      '#tgsx-logbar .tgsx-log-days input{width:48px;padding:2px 5px;border:1px solid #e5d5d7;border-radius:7px;font-size:12px;outline:none;text-align:center;background:transparent;color:inherit;}',
      '#tgsx-logbar .tgsx-log-days input:focus{border-color:#F09199;}',
      '#tgsx-logbar .tgsx-log-stat{color:#888;font-size:11.5px;flex:1 1 170px;line-height:1.5;}',
      '#tgsx-logbar .tgsx-log-msg{color:#2e9e5b;font-size:11.5px;flex:1 1 100%;line-height:1.5;}',
      '.tgsx-log-info{display:flex;flex-wrap:wrap;align-items:center;gap:4px 5px;margin-top:3px;font-size:11.5px;line-height:1.55;color:#7a6a8a;}',
      '.tgsx-log-px{font-weight:700;color:#b04a52;white-space:nowrap;}',
      '.tgsx-log-cur{color:#3d8fc9;font-weight:600;white-space:nowrap;margin-left:2px;}',
      '.tgsx-log-ago{color:#999;font-size:10.5px;white-space:nowrap;}',
      '.tgsx-log-old{padding:0 5px;border-radius:8px;background:rgba(210,69,69,.12);color:#d24545;font-size:10px;font-weight:700;white-space:nowrap;}',
      '.tgsx-log-err{color:#d24545;font-size:11px;}',
      '#tg-my-bids-list li.tgsx-row-old, #tg-my-asks-list li.tgsx-row-old{box-shadow:inset 3px 0 0 rgba(210,69,69,.55);}',
      'html[data-theme="dark"] #tgsx-logbar{background:rgba(196,86,106,.14);border-color:rgba(196,86,106,.35);}',
      'html[data-theme="dark"] #tgsx-logbar .tgsx-log-mode{color:#ff9ab0;}',
      'html[data-theme="dark"] #tgsx-logbar .tgsx-log-btn{background:rgba(255,255,255,.08);color:#c9c9d4;}',
      'html[data-theme="dark"] #tgsx-logbar .tgsx-log-btn:hover{background:#4a2b34;color:#ffb3bb;}',
      'html[data-theme="dark"] #tgsx-logbar .tgsx-log-btn.on{background:#c4566a;color:#fff;}',
      'html[data-theme="dark"] #tgsx-logbar .tgsx-log-btn.danger{background:rgba(210,69,69,.22);color:#ff9b9b;border-color:rgba(210,69,69,.5);}',
      'html[data-theme="dark"] #tgsx-logbar .tgsx-log-days input{background:rgba(255,255,255,.06);border-color:#4a4d57;color:#ddd;}',
      'html[data-theme="dark"] #tgsx-logbar .tgsx-log-stat{color:#b3a8c4;}',
      'html[data-theme="dark"] .tgsx-log-info{color:#b9aec8;}',
      'html[data-theme="dark"] .tgsx-log-px{color:#ff9ab0;}',
      'html[data-theme="dark"] .tgsx-log-cur{color:#6db8ef;}',
      'html[data-theme="dark"] .tgsx-log-ago{color:#8f8f9a;}',
      'html[data-theme="dark"] .tgsx-log-old{background:rgba(210,69,69,.25);color:#ff9b9b;}',
      /* 圣殿对战：点角色名 / 「角色详情」看角色交易盒（同星光碎片） */
      '.tgsx-duel-name{cursor:pointer;text-decoration:underline dotted rgba(240,145,153,.9);text-underline-offset:3px;}',
      '.tgsx-duel-name:hover,.tgsx-duel-more:hover{color:#e95690;}',
      'html[data-theme="dark"] .tgsx-duel-name:hover,html[data-theme="dark"] .tgsx-duel-more:hover{color:#ff9ab0;}',
      '.tgsx-duel-more{display:block;width:max-content;margin:2px auto 0;padding:1px 9px;border-radius:9px;font-size:11px;line-height:1.6;color:#b04a52;background:rgba(240,145,153,.13);cursor:pointer;user-select:none;}',
      'html[data-theme="dark"] .tgsx-duel-more{color:#ffb3bb;background:rgba(196,86,106,.22);}',
      /* ICO 发起人标注 + 页签头部的「显示发起人」按钮 */
      '.tgsx-ico-btn{cursor:pointer;user-select:none;display:inline-flex;align-items:center;padding:1px 9px;border-radius:10px;font-size:11px;line-height:1.6;font-weight:600;white-space:nowrap;background:rgba(0,0,0,.06);color:#777;border:1px solid transparent;transition:all .15s;}',
      '.tgsx-ico-btn:hover{background:#f8cdd1;color:#b04a52;}',
      '.tgsx-ico-btn.on{background:#F09199;color:#fff;box-shadow:0 1px 4px rgba(240,145,153,.45);}',
      'html[data-theme="dark"] .tgsx-ico-btn{background:rgba(255,255,255,.08);color:#c9c9d4;}',
      'html[data-theme="dark"] .tgsx-ico-btn:hover{background:#4a2b34;color:#ffb3bb;}',
      'html[data-theme="dark"] .tgsx-ico-btn.on{background:#c4566a;color:#fff;}',
      '.tgsx-ico-org{display:inline-flex;align-items:center;gap:3px;margin-left:6px;padding:0 6px;border-radius:8px;background:rgba(240,145,153,.14);color:#b04a52;font-size:10.5px;line-height:1.6;font-weight:600;white-space:nowrap;vertical-align:middle;max-width:100%;overflow:hidden;text-overflow:ellipsis;}',
      'html[data-theme="dark"] .tgsx-ico-org{background:rgba(196,86,106,.24);color:#ffb3bb;}',
      '.tgsx-ico-org-line{display:flex;align-items:center;gap:2px;margin-top:2px;color:#b04a52;font-size:11.5px;line-height:1.5;}',
      '.tgsx-ico-org-line .tgsx-ico-org-nick{color:#8a5a2a;font-weight:600;max-width:14em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      'html[data-theme="dark"] .tgsx-ico-org-line{color:#ffb3bb;}',
      'html[data-theme="dark"] .tgsx-ico-org-line .tgsx-ico-org-nick{color:#ffd08a;}',
      /* 角色详情 · 别人塔贡献的星之力 */
      '.tgsx-sfmark{position:absolute;right:-2px;bottom:-6px;z-index:5;display:inline-flex;align-items:center;gap:1px;padding:0 4px;border-radius:7px;background:rgba(255,255,255,.92);color:#b0741a;font:700 10px/1.5 system-ui,sans-serif;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,.35);pointer-events:none;}',
      '.tgsx-sfmark.zero{color:#999;background:rgba(255,255,255,.7);font-weight:600;}',
      '.tgsx-sfmark.hi{color:#8a5a00;background:#ffe27a;}',
      '.tgsx-tlink-sf .tgsx-sfmark{right:-1px;bottom:-5px;font-size:9px;padding:0 3px;line-height:1.35;}',
      '.tgsx-tlink-l .tgsx-sfmark{left:-1px;right:auto;}',
      'html[data-theme="dark"] .tgsx-sfmark{background:rgba(20,24,34,.88);color:#ffd57a;}',
      'html[data-theme="dark"] .tgsx-sfmark.zero{color:#9aa0ad;}',
      'html[data-theme="dark"] .tgsx-sfmark.hi{color:#3a2a00;background:#ffd24d;}',
      '.tgsx-sf-rel{position:relative;}',
      '.tgsx-swapbtn{cursor:pointer;user-select:none;box-sizing:border-box;position:absolute;right:0;bottom:0;z-index:6;'
      + 'display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:2px;margin:0;'
      + 'border-radius:5px;border:1px solid rgba(212,86,142,.55);background:rgba(255,255,255,.9);color:#d4568e;}',
      '.tgsx-swapbtn:hover{background:#d4568e;border-color:#d4568e;color:#fff;}',
      '.tgsx-swapbtn svg{width:15px;height:15px;display:block;}',
      '.tgsx-linkwrap{position:relative;}',
      'html[data-theme="dark"] .tgsx-swapbtn{background:rgba(38,43,54,.92);color:#ffb3cf;border-color:rgba(255,179,207,.5);}',
      'html[data-theme="dark"] .tgsx-swapbtn:hover{background:#d4568e;border-color:#d4568e;color:#fff;}',
/* 20261225a：资产明细标题右边的「持股分析」按钮（flex 里 margin-right:auto → 紧贴标题，把「红包记录」推最右） */
      '.tgsx-an-btn{cursor:pointer;user-select:none;display:inline-flex;align-items:center;margin-right:auto;padding:1px 10px;border-radius:10px;font-size:11px;line-height:1.6;font-weight:600;white-space:nowrap;background:rgba(240,145,153,.14);color:#b0565f;border:1px solid rgba(240,145,153,.4);transition:all .15s;}',
      '.tgsx-an-btn:hover{background:#F09199;color:#fff;border-color:#F09199;}',
      '.tgsx-an-btn.on{background:#F09199;color:#fff;border-color:#F09199;box-shadow:0 1px 4px rgba(240,145,153,.45);}',
      'html[data-theme="dark"] .tgsx-an-btn{background:rgba(240,145,153,.16);color:#ffb3bb;border-color:rgba(240,145,153,.45);}',
      'html[data-theme="dark"] .tgsx-an-btn:hover{background:#c4566a;color:#fff;border-color:#c4566a;}',
      'html[data-theme="dark"] .tgsx-an-btn.on{background:#c4566a;color:#fff;border-color:#c4566a;}',
      /* 20261225a：角色名可点（一键献祭 / 持股分析列表里点名字看角色详情） */
      '.tgsx-cname{cursor:pointer;text-decoration:underline dotted rgba(240,145,153,.8);text-underline-offset:3px;}',
      '.tgsx-cname:hover{color:#e95690;text-decoration-style:solid;}',
      'html[data-theme="dark"] .tgsx-cname:hover{color:#ff9ab0;}',
      /* 20261225a：角色详情 · 发行价（交易盒头部信息行里的标签） */
      '.tgsx-issue-tag{display:inline-flex;align-items:center;border-radius:4px;background:#f3f4f6;padding:2px 6px;font-size:12px;line-height:1.5;white-space:nowrap;}',
      'html[data-theme="dark"] .tgsx-issue-tag{background:#1f2937;}',
      /* 20261225a：持股分析 · 卖给最高买单 面板（风格同一键献祭；标题栏可拖动、分页条、读取中占位） */
      '#tgsx-anpop{position:fixed;inset:0;z-index:2147483100;background:rgba(0,0,0,.34);display:flex;align-items:center;justify-content:center;}',
      '#tgsx-anpop .tgs-an-box{width:860px;max-width:calc(100vw - 36px);max-height:86vh;display:flex;flex-direction:column;background:#fff;border-radius:14px;overflow:hidden;box-shadow:0 18px 60px rgba(0,0,0,.32);font-size:12.5px;color:#333;}',
      '#tgsx-anpop .tgs-an-head{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;font-weight:700;font-size:14px;background:linear-gradient(90deg,#fdeef0,#fff);border-bottom:1px solid #f3e3e6;cursor:move;user-select:none;-webkit-user-select:none;}',
      '#tgsx-anpop .tgs-an-grip{color:#d9b3b7;font-size:13px;margin-right:8px;letter-spacing:-2px;flex:none;}',
      '#tgsx-anpop .tgs-an-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '#tgsx-anpop .tgs-an-dragtip{margin-left:8px;font-weight:400;font-size:11px;color:#c2a3a8;}',
      '#tgsx-anpop .tgs-an-close{cursor:pointer;color:#999;font-size:18px;line-height:1;flex:none;padding-left:8px;}',
      '#tgsx-anpop .tgs-an-sub{padding:9px 16px;color:#888;font-size:11.5px;line-height:1.6;background:#fcf7f8;}',
      '#tgsx-anpop .tgs-an-alert{color:#d24545;}',
      '#tgsx-anpop .tgs-an-flt{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 16px 6px;font-size:12px;color:#666;}',
      '#tgsx-anpop .tgs-an-chip{cursor:pointer;user-select:none;padding:4px 14px;border-radius:12px;background:rgba(240,145,153,.12);color:#b0565f;border:1px solid rgba(240,145,153,.45);font-weight:600;}',
      '#tgsx-anpop .tgs-an-chip.on{background:#F09199;color:#fff;border-color:#F09199;}',
      '#tgsx-anpop .tgs-an-minbox{display:inline-flex;align-items:center;gap:3px;font-size:12px;color:#666;padding:2px 9px;border-radius:12px;background:rgba(0,0,0,.05);white-space:nowrap;}',
      '#tgsx-anpop .tgs-an-minbox.on{background:rgba(240,145,153,.16);color:#b04a52;}',
      '#tgsx-anpop .tgs-an-min{width:84px;padding:2px 5px;border:1px solid #e5d5d7;border-radius:7px;font-size:12px;outline:none;text-align:center;background:transparent;color:inherit;}',
      '#tgsx-anpop .tgs-an-min:focus{border-color:#F09199;}',
      '#tgsx-anpop .tgs-an-minunit{font-size:11px;color:#999;}',
      '#tgsx-anpop .tgs-an-stat{margin-left:auto;color:#888;font-size:11.5px;}',
      '#tgsx-anpop .tgs-an-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:4px 16px 8px;font-size:11.5px;color:#888;}',
      '#tgsx-anpop .tgs-an-btn{cursor:pointer;user-select:none;padding:4px 12px;border-radius:10px;background:rgba(240,145,153,.14);color:#b0565f;border:1px solid rgba(240,145,153,.45);font-weight:600;}',
      '#tgsx-anpop .tgs-an-btn:hover{background:#F09199;color:#fff;}',
      '#tgsx-anpop .tgs-an-btn.disabled{opacity:.45;pointer-events:none;}',
      '#tgsx-anpop .tgs-an-body{flex:1;overflow-y:auto;padding:2px 10px 8px;min-height:160px;}',
      '#tgsx-anpop .tgs-an-empty{padding:26px 0;text-align:center;color:#999;}',
      '#tgsx-anpop .tgs-an-row{display:flex;align-items:center;gap:9px;padding:7px 8px;border-bottom:1px dashed #f2e6e8;cursor:pointer;border-radius:8px;}',
      '#tgsx-anpop .tgs-an-row:hover{background:rgba(240,145,153,.07);}',
      '#tgsx-anpop .tgs-an-row.sel{background:rgba(240,145,153,.14);}',
      '#tgsx-anpop .tgs-an-row.nobid{opacity:.55;cursor:default;}',
      '#tgsx-anpop .tgs-an-row.err{opacity:.55;cursor:default;}',
      '#tgsx-anpop .tgs-an-row.wait{opacity:.62;cursor:default;}',
      '#tgsx-anpop .tgs-an-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;}',
      '#tgsx-anpop .tgs-an-name small{font-weight:400;color:#999;}',
      '#tgsx-anpop .tgs-an-name small.st{color:#b04a52;}',
      '#tgsx-anpop .tgs-an-meta{color:#3d8fc9;font-size:11.5px;white-space:nowrap;}',
      '#tgsx-anpop .tgs-an-meta b{color:#d24545;}',
      '#tgsx-anpop .tgs-an-meta i{font-style:normal;color:#999;font-size:11px;}',
      '#tgsx-anpop .tgs-an-row.nobid .tgs-an-meta b,#tgsx-anpop .tgs-an-row.err .tgs-an-meta b,#tgsx-anpop .tgs-an-row.wait .tgs-an-meta b{color:#999;}',
      '#tgsx-anpop .tgs-an-shares{color:#666;font-size:11.5px;white-space:nowrap;}',
      '#tgsx-anpop .tgs-an-thr{display:inline-flex;flex-direction:column;gap:1px;font-size:11px;white-space:nowrap;min-width:118px;text-align:right;}',
      '#tgsx-anpop .tgs-an-thr i{font-style:normal;color:#aaa;}',
      '#tgsx-anpop .tgs-an-thr i.yes{color:#3cb371;}',
      '#tgsx-anpop .tgs-an-thr i.no{color:#c9a0a4;}',
      '#tgsx-anpop .tgs-an-pager{display:flex;align-items:center;justify-content:center;gap:10px;padding:5px 16px 8px;font-size:11.5px;color:#888;}',
      '#tgsx-anpop .tgs-an-pager:empty{display:none;}',
      '#tgsx-anpop .tgs-an-pgbtn{cursor:pointer;user-select:none;padding:3px 12px;border-radius:10px;background:rgba(240,145,153,.14);color:#b0565f;border:1px solid rgba(240,145,153,.45);font-weight:600;}',
      '#tgsx-anpop .tgs-an-pgbtn:hover{background:#F09199;color:#fff;}',
      '#tgsx-anpop .tgs-an-pgbtn.disabled{opacity:.4;pointer-events:none;}',
      '#tgsx-anpop .tgs-an-pginfo{color:#888;}',
      '#tgsx-anpop .tgs-an-foot{display:flex;align-items:center;gap:9px;padding:10px 16px;border-top:1px solid #f3e3e6;background:#fdfafb;}',
      '#tgsx-anpop .tgs-an-info{flex:1;color:#666;font-size:12px;}',
      '#tgsx-anpop .tgs-an-foot .tgs-an-btn.ok{background:#F09199;color:#fff;border-color:#F09199;}',
      '#tgsx-anpop .tgs-an-sect{padding:10px 6px 6px;font-weight:700;color:#b0565f;}',
      '#tgsx-anpop .tgs-an-warn{margin:4px 6px 8px;padding:9px 11px;border-radius:9px;background:#fff6e8;border:1px solid #f3d9ae;color:#a4681f;font-size:11.5px;line-height:1.7;}',
      '#tgsx-anpop .tgs-an-plan{padding:0 6px;font-size:11.5px;line-height:1.9;max-height:34vh;overflow-y:auto;}',
      '#tgsx-anpop .tgs-an-plan b{color:#d24545;}',
      '#tgsx-anpop .tgs-an-total{padding:10px 6px;font-size:12.5px;color:#666;}',
      '#tgsx-anpop .tgs-an-total b{color:#d24545;}',
      '#tgsx-anpop .tgs-an-err{color:#d24545;font-size:11px;}',
      'html[data-theme="dark"] #tgsx-anpop .tgs-an-box{background:#2b2b2b;color:#eee;}',
      'html[data-theme="dark"] #tgsx-anpop .tgs-an-head{background:linear-gradient(90deg,#3a2a2e,#2b2b2b);border-color:#4a3a3e;}',
      'html[data-theme="dark"] #tgsx-anpop .tgs-an-grip{color:#7a5f63;}',
      'html[data-theme="dark"] #tgsx-anpop .tgs-an-dragtip{color:#9a8084;}',
      'html[data-theme="dark"] #tgsx-anpop .tgs-an-sub{background:#262626;color:#b3a8c4;}',
      'html[data-theme="dark"] #tgsx-anpop .tgs-an-alert{color:#ff8a8a;}',
      'html[data-theme="dark"] #tgsx-anpop .tgs-an-row{border-color:#3a3a3a;}',
      'html[data-theme="dark"] #tgsx-anpop .tgs-an-name small{color:#9a91a8;}',
      'html[data-theme="dark"] #tgsx-anpop .tgs-an-meta{color:#6cb6e8;}',
      'html[data-theme="dark"] #tgsx-anpop .tgs-an-meta b{color:#ff9aa2;}',
      'html[data-theme="dark"] #tgsx-anpop .tgs-an-shares{color:#c9c9d4;}',
      'html[data-theme="dark"] #tgsx-anpop .tgs-an-thr i.no{color:#8a7a80;}',
      'html[data-theme="dark"] #tgsx-anpop .tgs-an-thr i.yes{color:#57c98a;}',
      'html[data-theme="dark"] #tgsx-anpop .tgs-an-pgbtn{background:rgba(196,86,106,.25);color:#ffb3bb;border-color:rgba(240,145,153,.45);}',
      'html[data-theme="dark"] #tgsx-anpop .tgs-an-pgbtn:hover{background:#c4566a;color:#fff;}',
      'html[data-theme="dark"] #tgsx-anpop .tgs-an-foot{background:#262626;border-color:#4a3a3e;}',
      'html[data-theme="dark"] #tgsx-anpop .tgs-an-warn{background:#3a2f20;border-color:#6a5230;color:#e8b06a;}',
      'html[data-theme="dark"] #tgsx-anpop .tgs-an-minbox{background:rgba(255,255,255,.08);color:#c9c9d4;}',
      'html[data-theme="dark"] #tgsx-anpop .tgs-an-minbox.on{background:rgba(196,86,106,.3);color:#ffb3bb;}',
      'html[data-theme="dark"] #tgsx-anpop .tgs-an-min{background:#24262e;color:#ddd;border-color:#4a4d57;}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(st);
  }

  /* ================= 11. 启动 ================= */
  /* 用户自己点圣殿分页器 / 在「跳至 __ 页」回车 → 记下时刻，transport 以此区分「用户翻页」
     与「站点内部页码漂移」（后者要按屏幕页纠正）。我们 reloadList 代点的（state.probe）不算。 */
  function markUserPaged(e) {
    if (state.probe) return;
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('dialog, #tg-modal')) return;        /* 弹窗里（圣殿搜索等）的分页器不算 */
    if (!t.closest('#tg-pagination')) return;
    state.pagUser = Date.now();
  }
  function boot() {
    ensureStyle();

    document.addEventListener('click', markUserPaged, true);
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      var t = e.target;
      if (t && t.tagName === 'INPUT' && t.closest && t.closest('#tg-pagination')) markUserPaged(e);
    }, true);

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

    /* 圣殿对战：点角色名 / 「角色详情」→ 打开角色交易盒（同星光碎片）。
       捕获阶段截住，结算卡片的「保留 / 取消保留」不跟着切换；结果页 disabled 按钮走 .tgsx-duel-more */
    document.addEventListener('click', function (e) {
      var t = e.target;
      var el = t && t.closest ? t.closest('.tgsx-duel-name, .tgsx-duel-more') : null;
      if (!el) return;
      var cid = el.getAttribute('data-tgsx-cid');
      if (!cid) {
        var pk = el.closest ? el.closest('.duel-pick[data-card]') : null;
        if (pk) cid = pk.getAttribute('data-card');
      }
      if (!cid) return;
      e.stopPropagation();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      e.preventDefault();
      openCharDetail(cid);
    }, true);
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
      var t = e.target;
      var el = t && t.closest ? t.closest('.tgsx-duel-more') : null;
      if (!el) return;
      var cid = el.getAttribute('data-tgsx-cid');
      if (!cid) return;
      e.stopPropagation();
      e.preventDefault();
      openCharDetail(cid);
    }, true);

    /* ICO 页签头部的「显示发起人」按钮：捕获阶段接住（站点头部重绘会换掉节点，不能直接绑按钮） */
    document.addEventListener('click', function (e) {
      var t = e.target;
      var btn = t && t.closest ? t.closest('#tgsx-ico-btn') : null;
      if (!btn) return;
      e.stopPropagation();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      e.preventDefault();
      toggleIcoOrg();
      setHint(state.icoOrg ? '已显示 ICO 发起人' : '已隐藏 ICO 发起人', 3000);
    }, true);

    /* 20261225a 资产明细旁的「持股分析」按钮：捕获阶段接住（站点整块重绘会换掉节点，不能直接绑按钮） */
    document.addEventListener('click', function (e) {
      var t = e.target;
      var abtn = t && t.closest ? t.closest('#tgsx-an-btn') : null;
      if (!abtn) return;
      e.stopPropagation();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      e.preventDefault();
      if (anUI) closeAnPanel(); else startAn();
    }, true);

    /* 站点的渲染是「整块 innerHTML 重刷」型的，用 MutationObserver 跟着走 */
    try {
      var mo = new MutationObserver(function () { scheduleSync(); });
      mo.observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) { }

    /* 兜底巡检：某些重渲染不一定改 DOM 结构，隔一会儿对一遍 */
    setInterval(function () {
      var grid = activeGrid();
      if (grid) {
        var bar = document.getElementById(BAR_ID);
        var host = grid.parentElement;
        if (!bar || bar.parentElement !== host || bar.nextElementSibling !== grid) scheduleSync();
      }
      /* ICO 卡片 / 角色交易盒：徽章文案异步补昵称、站点局部刷新时也补一轮 */
      if (document.getElementById('tg-rakuen-home-ico-tab') || document.getElementById('tg-ico-box-header') ||
          document.getElementById('tg-user-tinygrail') || document.getElementById('tg-rakuen-home-assets-tab') ||
          document.getElementById('tg-trade-box-temple') || document.getElementById('tg-trade-box-link') ||
          document.getElementById('tg-character-box')) scheduleSync();
    }, 1200);

    scheduleSync();

    /* 打开页面时如果上次是折叠状态，先把按钮摆对 */
    setTimeout(sync, 300);
    setTimeout(sync, 1200);

    console.log('[圣殿增强] 已启动（ICO 发起人 · 角色详情别人塔星之力 · 持股分析·卖给最高买单 · build ' + VERSION + '）');
  }

  /* 调试 / 测试口（不覆盖同名对象，别的脚本也可以读） */
  window.__tgsx = window.__tgsx || {};
  window.__tgsx.state = state;
  window.__tgsx.dataset = dataset;
  window.__tgsx.payload = buildPayload;
  window.__tgsx.sync = sync;
  window.__tgsx.decorate = decorate;
  window.__tgsx.reload = reloadList;
  window.__tgsx.patchTempleCard = patchTempleCard;
  window.__tgsx.patchTempleCards = patchTempleCards;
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
  window.__tgsx.popFilterOn = popFilterOn;
  window.__tgsx.kickPopReload = kickPopReload;
  window.__tgsx.version = VERSION;
  window.__tgsx.installTransport = installTransport;
  window.__tgsx.hookMutWatch = hookMutWatch;
  window.__tgsx.templeMutPath = templeMutPath;
  window.__tgsx.onTempleMutated = onTempleMutated;
  window.__tgsx.refreshAfterMut = refreshAfterMut;
  window.__tgsx.anyDialogOpen = anyDialogOpen;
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
  window.__tgsx.AN_FUEL = AN_FUEL;
  window.__tgsx.AN_PAGE_SIZE = AN_PAGE_SIZE;
  window.__tgsx.anFirstBegin = anFirstBegin;
  window.__tgsx.anFuelOf = anFuelOf;
  window.__tgsx.anBestBid = anBestBid;
  window.__tgsx.anRowPass = anRowPass;
  window.__tgsx.anVisible = anVisible;
  window.__tgsx.anSelected = anSelected;
  window.__tgsx.syncAnBtn = syncAnBtn;
  window.__tgsx.startAn = startAn;
  window.__tgsx.openAnPanel = openAnPanel;
  window.__tgsx.closeAnPanel = closeAnPanel;
  window.__tgsx.buildAnRows = buildAnRows;
  window.__tgsx.loadAnDepth = loadAnDepth;
  window.__tgsx.updateAnInfo = updateAnInfo;
  window.__tgsx.openAnConfirm = openAnConfirm;
  window.__tgsx.runAn = runAn;
  window.__tgsx.anClearDepthCache = anClearDepthCache;
  window.__tgsx.avaUrl = avaUrl;
  window.__tgsx.decorateIssuePrice = decorateIssuePrice;
  window.__tgsx.issueRead = issueRead;
  window.__tgsx.syncWealthHide = syncWealthHide;
  window.__tgsx.openLvInfo = openLvInfo;
  window.__tgsx.syncLvPanel = syncLvPanel;
  window.__tgsx.buildLvPanel = buildLvPanel;
  window.__tgsx.levelOfTotal = levelOfTotal;
  window.__tgsx.decorateDetail = decorateDetail;
  window.__tgsx.lvInfoCache = lvInfoCache;
  window.__tgsx.log = log;
  window.__tgsx.decorateLog = decorateLog;
  window.__tgsx.decorateLogRows = decorateLogRows;
  window.__tgsx.fetchLogRows = fetchLogRows;
  window.__tgsx.ensureLogDetail = ensureLogDetail;
  window.__tgsx.computeLogStats = computeLogStats;
  window.__tgsx.logForceStat = logForceStat;
  window.__tgsx.logStatValid = logStatValid;
  window.__tgsx.invalidateLogOrderCache = invalidateLogOrderCache;
  window.__tgsx.orderMutPath = orderMutPath;
  window.__tgsx.logCycleSort = logCycleSort;
  window.__tgsx.logDaysInput = logDaysInput;
  window.__tgsx.openLogConfirm = openLogConfirm;
  window.__tgsx.runLogCancel = runLogCancel;
  window.__tgsx.closeLogConfirm = closeLogConfirm;
  window.__tgsx.duel = duel;
  window.__tgsx.decorateDuel = decorateDuel;
  window.__tgsx.collectDuelCards = collectDuelCards;
  window.__tgsx.duelIdOfName = duelIdOfName;
  window.__tgsx.duelApiPath = duelApiPath;
  window.__tgsx.ico = state.ico;
  window.__tgsx.ensureIcoMap = ensureIcoMap;
  window.__tgsx.requestOrgNick = requestOrgNick;
  window.__tgsx.orgTextOf = orgTextOf;
  window.__tgsx.decorateIco = decorateIco;
  window.__tgsx.icoOrgOn = icoOrgOn;
  window.__tgsx.toggleIcoOrg = toggleIcoOrg;
  window.__tgsx.syncIcoOrgBtn = syncIcoOrgBtn;
  window.__tgsx.clearIcoOrg = clearIcoOrg;
  window.__tgsx.sfShowOn = sfShowOn;
  window.__tgsx.parseSfTitle = parseSfTitle;
  window.__tgsx.decorateTradeStar = decorateTradeStar;
  window.__tgsx.LINK_SWAP_KEY = LS.linkswap;
  window.__tgsx.linkPairKey = linkPairKey;
  window.__tgsx.linkSwapList = linkSwapList;
  window.__tgsx.linkSwapWant = linkSwapWant;
  window.__tgsx.linkSwapToggle = linkSwapToggle;
  window.__tgsx.linkSwapSides = linkSwapSides;
  window.__tgsx.applyLinkSwap = applyLinkSwap;
  window.__tgsx.ensureLinkSwapBtn = ensureLinkSwapBtn;
  window.__tgsx.linkPass = linkPass;
  window.__tgsx.decorateLinkSwap = decorateLinkSwap;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
