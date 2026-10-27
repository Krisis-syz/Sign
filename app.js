(function () {
  'use strict';

  /* ---------- config ---------- */
  var params = new URLSearchParams(location.search);
  // 正式规则：第一次打卡后 4 小时才能打第二次卡。
  // 测试用：网址后加 ?wait=10 表示间隔改为 10 秒，方便本地核验流程。
  var WAIT_MS = params.has('wait')
    ? Math.max(1, parseInt(params.get('wait'), 10) || 1) * 1000
    : 4 * 60 * 60 * 1000;
  var RING_C = 2 * Math.PI * 86; // 与 SVG r=86 对应
  var MONTH_GOAL = 20;           // 每月打满 20 天即达标

  /* ---------- state ---------- */
  var records = {};        // 'YYYY-MM-DD' -> [ms1, ms2?]
  var loadedMonths = {};   // 'YYYY-MM' -> true
  var currentUser = null;
  var busy = false;

  /* ---------- helpers ---------- */
  function pad(n) { return String(n).padStart(2, '0'); }
  function keyOf(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function todayKey() { return keyOf(new Date()); }
  function fmtTime(ts) { var d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }

  // 单日状态机
  function dayState(rec, now) {
    if (!rec || !rec.length) return { state: 'none', progress: 0 };
    var t1 = rec[0];
    var earliest = t1 + WAIT_MS;
    if (rec.length < 2) {
      return now >= earliest
        ? { state: 'ready', progress: 0.5, t1: t1, earliest: earliest }
        : { state: 'waiting', progress: 0.5, t1: t1, earliest: earliest };
    }
    var t2 = rec[1];
    if (t2 >= earliest) return { state: 'done', progress: 1, t1: t1, t2: t2 };
    return { state: 'waiting', progress: 0.5, t1: t1, earliest: earliest };
  }

  /* ---------- elements ---------- */
  var $ = function (id) { return document.getElementById(id); };
  var el = {
    weekday: $('weekday'), fullDate: $('full-date'),
    ring: $('ring-progress'), btn: $('checkin-btn'), btnLabel: $('btn-label'), btnSub: $('btn-sub'),
    status: $('status-text'), sub: $('sub-text'),
    step1: $('step-1'), step2: $('step-2'), stepLine: $('step-line'),
    card1: $('card-1'), card2: $('card-2'), time1: $('time-1'), time2: $('time-2'),
    toast: $('toast'), userEmail: $('user-email'),
    monthLabel: $('month-label'), btnToday: $('btn-today'), grid: $('cal-grid'),
    statDone: $('stat-done'), statProg: $('stat-prog'), statBar: $('stat-bar'),
    sheet: $('detail-sheet'), sheetDate: $('sheet-date'), sheetBadge: $('sheet-badge'),
    sheetT1: $('sheet-t1'), sheetT2: $('sheet-t2'),
    sheetMakeup: $('sheet-makeup'), sheetClear: $('sheet-clear'),
    fitMonthLabel: $('fit-month-label'), fitGrid: $('fit-grid'),
    fitMonthCount: $('fit-month-count'), fitMonthCap: $('fit-month-cap'),
    fitTotalCount: $('fit-total-count'), fitAvg: $('fit-avg'),
    fitSheet: $('fit-sheet'), fitSheetDate: $('fit-sheet-date'),
    fitSheetBadge: $('fit-sheet-badge'), fitSheetAction: $('fit-sheet-action')
  };

  /* ---------- toast ---------- */
  var toastTimer;
  function toast(msg, warn) {
    el.toast.textContent = msg;
    el.toast.className = 'toast' + (warn ? ' warn' : '') + ' show';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.classList.remove('show'); }, 2600);
  }
  function buzz(p) { if (navigator.vibrate) try { navigator.vibrate(p); } catch (e) {} }

  /* ---------- views / boot ---------- */
  function showView(name) {
    ['login', 'checkin', 'calendar', 'fitness'].forEach(function (v) {
      var node = $('view-' + v);
      if (node) node.classList.toggle('is-active', v === name);
    });
    window.scrollTo(0, 0);
  }
  function hideBoot() { var b = $('boot'); if (b) b.classList.add('hidden'); }

  function friendlyError(err) {
    var m = (err && err.message) || '网络错误';
    if (/Invalid login credentials/i.test(m)) return '邮箱或密码不正确';
    if (/Email not confirmed/i.test(m)) return '邮箱还没确认，请先去邮箱点确认链接';
    if (/Failed to fetch|NetworkError/i.test(m)) return '网络连接失败，请检查网络';
    if (/relation .* does not exist/i.test(m)) return '数据表不存在，请先在 Supabase 建好 sign_records 表';
    return m;
  }

  /* ---------- data ---------- */
  async function loadMonth(y, m, force) {
    var mk = y + '-' + pad(m + 1);
    if (loadedMonths[mk] && !force) return;
    var rows = await signApi.getMonth(y, m);
    rows.forEach(function (r) {
      var arr = [];
      if (r.first_at) arr.push(new Date(r.first_at).getTime());
      if (r.second_at) arr.push(new Date(r.second_at).getTime());
      records[r.check_date] = arr;
    });
    loadedMonths[mk] = true;
  }

  /* ---------- render main ---------- */
  var lastState = '';
  function renderMain() {
    var now = new Date();
    var wd = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
    el.weekday.textContent = wd[now.getDay()];
    el.fullDate.textContent = now.getFullYear() + '年' + (now.getMonth() + 1) + '月' + now.getDate() + '日';

    var st = dayState(records[todayKey()] || [], now);

    el.ring.style.strokeDashoffset = String(RING_C * (1 - st.progress));
    el.time1.textContent = st.t1 ? fmtTime(st.t1) : '--:--';
    el.time2.textContent = st.t2 ? fmtTime(st.t2) : '--:--';
    el.card1.classList.toggle('active', !!st.t1);
    el.card2.classList.toggle('active', !!st.t2);
    el.step1.classList.toggle('done', !!st.t1);
    el.step2.classList.toggle('done', st.state === 'done');
    el.stepLine.classList.toggle('half', !!st.t1);

    el.btn.classList.remove('can', 'locked', 'done');
    if (st.state === 'none') {
      el.status.textContent = '今天还未打卡';
      el.sub.textContent = '点击下方按钮完成第一次打卡';
      el.btnLabel.textContent = '打卡';
      el.btnSub.textContent = '点击签到';
      el.btn.classList.add('can');
    } else if (st.state === 'waiting') {
      el.status.innerHTML = '请于 <em>' + fmtTime(st.earliest) + '</em> 后打第二次卡';
      el.btnLabel.textContent = '等待中';
      el.btnSub.textContent = fmtTime(st.earliest) + ' 后可打卡';
      el.btn.classList.add('locked');
      updateCountdown(st.earliest);
    } else if (st.state === 'ready') {
      el.status.innerHTML = '现在可以进行 <em>第二次</em> 打卡';
      el.sub.textContent = '距离完成今日打卡只差一步';
      el.btnLabel.textContent = '打卡';
      el.btnSub.textContent = '第二次签到';
      el.btn.classList.add('can');
    } else {
      el.status.innerHTML = '今日已完成打卡 <em>✓</em>';
      el.sub.textContent = '坚持得好，明天继续';
      el.btnLabel.textContent = '已完成';
      el.btnSub.textContent = '今日打卡完毕';
      el.btn.classList.add('done');
    }
    lastState = st.state + '|' + (st.t1 || '') + '|' + (st.t2 || '');
    return st;
  }

  function updateCountdown(earliest) {
    var left = earliest - Date.now();
    if (left <= 0) { renderMain(); return; }
    var s = Math.floor(left / 1000);
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    el.sub.innerHTML = '还需等待 <span class="cd">' + pad(h) + ':' + pad(m) + ':' + pad(sec) + '</span>';
  }

  /* ---------- check-in ---------- */
  async function doCheckIn() {
    if (busy || !currentUser) return;
    var now = Date.now();
    var key = todayKey();
    var rec = records[key] || [];
    var st = dayState(rec, new Date(now));

    if (st.state === 'done') { toast('今日已完成打卡'); return; }
    if (st.state === 'waiting') {
      toast('还没到时间，' + fmtTime(st.earliest) + ' 后才能打第二次卡', true);
      buzz(30);
      return;
    }

    busy = true;
    el.btn.disabled = true;
    try {
      if (st.state === 'none') {
        await signApi.save(key, { first_at: new Date(now).toISOString() });
        records[key] = [now];
        toast('第一次打卡成功 · ' + fmtTime(now));
        buzz(20);
      } else { // ready
        await signApi.save(key, { second_at: new Date(now).toISOString() });
        records[key] = [rec[0], now];
        toast('今日打卡完成 ✓');
        buzz([20, 40, 20]);
      }
      renderMain();
    } catch (e) {
      console.error(e);
      toast('保存失败：' + friendlyError(e), true);
    } finally {
      busy = false;
      el.btn.disabled = false;
    }
  }

  /* ---------- calendar ---------- */
  var view = new Date(); view.setDate(1);
  async function refreshCalendar() {
    try {
      await loadMonth(view.getFullYear(), view.getMonth());
    } catch (e) {
      console.error(e);
      toast('读取失败：' + friendlyError(e), true);
    }
    renderCalendar();
  }

  function renderCalendar() {
    var y = view.getFullYear(), m = view.getMonth();
    el.monthLabel.textContent = y + '年' + (m + 1) + '月';

    var firstDay = new Date(y, m, 1).getDay();
    var daysInMonth = new Date(y, m + 1, 0).getDate();
    var now = new Date();
    var todayK = todayKey();

    el.btnToday.classList.toggle('hidden', y === now.getFullYear() && m === now.getMonth());

    var html = '';
    for (var i = 0; i < firstDay; i++) html += '<div class="cal-cell empty"></div>';

    var doneCount = 0;
    for (var d = 1; d <= daysInMonth; d++) {
      var date = new Date(y, m, d);
      var key = keyOf(date);
      // 只有两次都有效才算「打卡成功」，只打一次视为未打卡
      var done = dayState(records[key], now).state === 'done';
      var cls = 'cal-cell';
      var pip = '';
      if (done) { cls += ' done'; pip = '<i class="pip"></i>'; doneCount++; }
      if (key === todayK) cls += ' today';
      else if (date > now) cls += ' future';
      html += '<div class="' + cls + '" data-key="' + key + '">' + d + pip + '</div>';
    }
    el.grid.innerHTML = html;

    el.statDone.textContent = String(doneCount);
    el.statProg.textContent = String(doneCount);
    el.statBar.style.width = Math.min(100, (doneCount / MONTH_GOAL) * 100) + '%';
  }

  /* ---------- day detail ---------- */
  var detailKey = null;
  function openDetail(key) {
    detailKey = key;
    var rec = records[key] || [];
    var st = dayState(rec, new Date());
    var parts = key.split('-');
    el.sheetDate.textContent = parts[0] + '年' + parseInt(parts[1], 10) + '月' + parseInt(parts[2], 10) + '日';
    el.sheetT1.textContent = st.t1 ? fmtTime(st.t1) : '--:--';
    el.sheetT2.textContent = st.t2 ? fmtTime(st.t2) : '--:--';
    var badgeCls = 'sheet-badge', text = '未打卡';
    if (st.state === 'done') { badgeCls += ' done'; text = '打卡成功'; }
    el.sheetBadge.className = badgeCls; el.sheetBadge.textContent = text;

    // 过往日期才可补签；已有记录（且非今天）才可清除
    var isPast = key < todayKey();
    el.sheetMakeup.hidden = !(isPast && st.state !== 'done');
    el.sheetClear.hidden = !(isPast && rec.length > 0);

    el.sheet.classList.add('open'); el.sheet.setAttribute('aria-hidden', 'false');
  }
  function closeDetail() {
    el.sheet.classList.remove('open'); el.sheet.setAttribute('aria-hidden', 'true');
  }

  // 补签：为过往某天写入一组有效的两次打卡（09:18 / 14:00）
  async function doMakeup() {
    if (!detailKey || busy) return;
    var key = detailKey;
    busy = true; el.sheetMakeup.disabled = true;
    try {
      var p = key.split('-').map(Number);
      var t1 = new Date(p[0], p[1] - 1, p[2], 9, 18, 0);
      var t2 = new Date(p[0], p[1] - 1, p[2], 14, 0, 0);
      await signApi.save(key, { first_at: t1.toISOString(), second_at: t2.toISOString() });
      records[key] = [t1.getTime(), t2.getTime()];
      closeDetail();
      renderCalendar();
      toast('已为 ' + p[1] + '月' + p[2] + '日 补签');
      buzz(20);
    } catch (e) {
      console.error(e);
      toast('补签失败：' + friendlyError(e), true);
    } finally {
      busy = false; el.sheetMakeup.disabled = false;
    }
  }

  // 清除某天记录（用于撤销补签或修正误操作）
  async function doClear() {
    if (!detailKey || busy) return;
    var key = detailKey;
    busy = true; el.sheetClear.disabled = true;
    try {
      await signApi.remove(key);
      delete records[key];
      closeDetail();
      renderCalendar();
      toast('已清除该日记录');
    } catch (e) {
      console.error(e);
      toast('清除失败：' + friendlyError(e), true);
    } finally {
      busy = false; el.sheetClear.disabled = false;
    }
  }

  /* ---------- navigation ---------- */
  async function openCalendar() {
    view = new Date(); view.setDate(1);
    showView('calendar');
    await refreshCalendar();
  }
  function backToCheckin() {
    showView('checkin');
    renderMain();
  }

  /* ---------- fitness（健身打卡）---------- */
  var FITNESS_PRICE = 1098;   // 健身卡总价
  var fitDates = null;        // { 'YYYY-MM-DD': true }，null 表示未加载
  var fitView = new Date(); fitView.setDate(1);
  var fitBusy = false;

  async function loadFitness(force) {
    if (fitDates && !force) return;
    var keys = await fitnessApi.getAll();
    fitDates = {};
    keys.forEach(function (k) { fitDates[k] = true; });
  }

  function fmtShort(key) {
    var p = key.split('-');
    return parseInt(p[1], 10) + '月' + parseInt(p[2], 10) + '日';
  }

  async function openFitness() {
    showView('fitness');
    try { await loadFitness(); }
    catch (e) { console.error(e); toast('读取健身数据失败：' + friendlyError(e), true); }
    renderFitness();
  }

  function renderFitness() {
    var dates = fitDates || {};
    var y = fitView.getFullYear(), m = fitView.getMonth();
    el.fitMonthLabel.textContent = y + '年' + (m + 1) + '月';

    var firstDay = new Date(y, m, 1).getDay();
    var daysInMonth = new Date(y, m + 1, 0).getDate();
    var now = new Date();
    var todayK = todayKey();
    var prefix = y + '-' + pad(m + 1);

    $('fit-today').classList.toggle('hidden', y === now.getFullYear() && m === now.getMonth());

    var html = '';
    for (var i = 0; i < firstDay; i++) html += '<div class="cal-cell empty"></div>';

    var monthCount = 0;
    for (var d = 1; d <= daysInMonth; d++) {
      var key = prefix + '-' + pad(d);
      var on = !!dates[key];
      var cls = 'cal-cell fit-cell';
      var mark = '';
      if (on) { cls += ' fit-on'; mark = '<i class="fitcheck">✓</i>'; monthCount++; }
      if (key === todayK) cls += ' today';
      html += '<div class="' + cls + '" data-fitkey="' + key + '">' + d + mark + '</div>';
    }
    el.fitGrid.innerHTML = html;

    var total = Object.keys(dates).length;
    el.fitMonthCount.textContent = String(monthCount);
    el.fitMonthCap.textContent = (y === now.getFullYear() && m === now.getMonth()) ? '本月打卡次数' : '该月打卡次数';
    el.fitTotalCount.textContent = String(total);
    el.fitAvg.textContent = total > 0 ? '¥' + (FITNESS_PRICE / total).toFixed(2) : '—';
  }

  async function toggleFitness(key) {
    if (fitBusy || !fitDates) return;
    fitBusy = true;
    var had = !!fitDates[key];
    try {
      if (had) { await fitnessApi.remove(key); delete fitDates[key]; }
      else { await fitnessApi.add(key); fitDates[key] = true; }
      renderFitness();
      toast(had ? '已取消 ' + fmtShort(key) + ' 的打卡' : '已打卡 ' + fmtShort(key));
      buzz(had ? 15 : 20);
    } catch (e) {
      console.error(e);
      toast('操作失败：' + friendlyError(e), true);
    } finally {
      fitBusy = false;
    }
  }

  // 两步确认：先点日期弹出选项，再点选项才执行
  var fitDetailKey = null;
  function openFitSheet(key) {
    fitDetailKey = key;
    var on = !!(fitDates && fitDates[key]);
    var p = key.split('-');
    el.fitSheetDate.textContent = p[0] + '年' + parseInt(p[1], 10) + '月' + parseInt(p[2], 10) + '日';
    el.fitSheetBadge.className = 'sheet-badge' + (on ? ' done' : '');
    el.fitSheetBadge.textContent = on ? '已打卡' : '未打卡';
    el.fitSheetAction.textContent = on ? '取消打卡' : '打卡';
    el.fitSheetAction.className = 'sheet-action ' + (on ? 'danger' : 'primary');
    el.fitSheet.classList.add('open');
    el.fitSheet.setAttribute('aria-hidden', 'false');
  }
  function closeFitSheet() {
    el.fitSheet.classList.remove('open');
    el.fitSheet.setAttribute('aria-hidden', 'true');
  }
  async function doFitAction() {
    if (!fitDetailKey || fitBusy) return;
    var key = fitDetailKey;
    await toggleFitness(key);
    closeFitSheet();
  }

  /* ---------- seed（可选，一次性补录历史数据）---------- */
  // 用法：登录后打开 ?seed=2026-10-03,2026-10-04,2026-10-05
  async function maybeSeed() {
    var s = params.get('seed');
    if (!s) return;
    var keys = s.split(',').map(function (x) { return x.trim(); })
      .filter(function (k) { return /^\d{4}-\d{2}-\d{2}$/.test(k); });
    if (!keys.length) return;
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var p = k.split('-').map(Number);
      var t1 = new Date(p[0], p[1] - 1, p[2], 9, 18, 0);
      var t2 = new Date(p[0], p[1] - 1, p[2], 14, 0, 0);
      await signApi.save(k, { first_at: t1.toISOString(), second_at: t2.toISOString() });
      records[k] = [t1.getTime(), t2.getTime()];
    }
    loadedMonths = {};
    toast('已补充 ' + keys.length + ' 天打卡记录');
  }

  /* ---------- auth ---------- */
  async function enterApp() {
    showView('checkin');
    if (el.userEmail) el.userEmail.textContent = currentUser ? currentUser.email : '';
    try {
      var now = new Date();
      await loadMonth(now.getFullYear(), now.getMonth(), true);
      await maybeSeed();
    } catch (e) {
      console.error(e);
      toast(friendlyError(e), true);
    }
    renderMain();
  }

  function setFormBusy(id, on) {
    var b = $(id + '-submit');
    if (b) { b.disabled = on; b.textContent = on ? '请稍候…' : (id === 'login' ? '登 录' : '注 册'); }
  }

  $('login-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var email = $('login-email').value.trim();
    var pass = $('login-password').value;
    if (!email || !pass) return;
    $('login-error').textContent = '';
    setFormBusy('login', true);
    try {
      await signIn(email, pass);
      currentUser = await getCurrentUser();
      if (!currentUser) throw new Error('登录失败，请重试');
      await enterApp();
    } catch (err) {
      $('login-error').textContent = friendlyError(err);
    } finally {
      setFormBusy('login', false);
    }
  });

  $('register-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var email = $('register-email').value.trim();
    var pass = $('register-password').value;
    if (!email || !pass) return;
    $('register-error').textContent = '';
    $('register-success').textContent = '';
    setFormBusy('register', true);
    try {
      var res = await signUp(email, pass);
      if (res.needConfirm) {
        $('register-success').textContent = '注册成功！请到邮箱点击确认链接后再登录';
      } else {
        currentUser = await getCurrentUser();
        await enterApp();
      }
    } catch (err) {
      $('register-error').textContent = friendlyError(err);
    } finally {
      setFormBusy('register', false);
    }
  });

  $('switch-to-register').addEventListener('click', function (e) {
    e.preventDefault();
    $('login-form').hidden = true; $('register-form').hidden = false;
  });
  $('switch-to-login').addEventListener('click', function (e) {
    e.preventDefault();
    $('register-form').hidden = true; $('login-form').hidden = false;
  });

  $('btn-logout').addEventListener('click', async function () {
    try { await signOut(); } catch (e) {}
    currentUser = null; records = {}; loadedMonths = {};
    fitDates = null; fitView = new Date(); fitView.setDate(1);
    showView('login');
  });

  /* ---------- wire up ---------- */
  el.btn.addEventListener('click', doCheckIn);
  $('brand-home').addEventListener('click', openFitness);
  $('btn-calendar').addEventListener('click', openCalendar);
  $('btn-back').addEventListener('click', backToCheckin);
  $('btn-fitness-back').addEventListener('click', backToCheckin);
  $('fit-prev').addEventListener('click', function () { fitView.setMonth(fitView.getMonth() - 1); renderFitness(); });
  $('fit-next').addEventListener('click', function () { fitView.setMonth(fitView.getMonth() + 1); renderFitness(); });
  $('fit-today').addEventListener('click', function () { fitView = new Date(); fitView.setDate(1); renderFitness(); });
  el.fitGrid.addEventListener('click', function (e) {
    var cell = e.target.closest('.fit-cell');
    if (cell && cell.dataset.fitkey) openFitSheet(cell.dataset.fitkey);
  });
  el.fitSheetAction.addEventListener('click', doFitAction);
  el.fitSheet.addEventListener('click', function (e) {
    if (e.target.hasAttribute('data-fitclose')) closeFitSheet();
  });
  $('prev-month').addEventListener('click', function () { view.setMonth(view.getMonth() - 1); refreshCalendar(); });
  $('next-month').addEventListener('click', function () { view.setMonth(view.getMonth() + 1); refreshCalendar(); });
  $('btn-today').addEventListener('click', function () { view = new Date(); view.setDate(1); refreshCalendar(); });

  el.grid.addEventListener('click', function (e) {
    var cell = e.target.closest('.cal-cell');
    if (cell && cell.dataset.key) openDetail(cell.dataset.key);
  });
  el.sheetMakeup.addEventListener('click', doMakeup);
  el.sheetClear.addEventListener('click', doClear);
  el.sheet.addEventListener('click', function (e) { if (e.target.hasAttribute('data-close')) closeDetail(); });

  // 每秒刷新：等待第二次卡时走倒计时；状态变化（如跨天）时重绘
  var lastToday = todayKey();
  setInterval(function () {
    if (!currentUser) return;
    var t = todayKey();
    if (t !== lastToday) { lastToday = t; renderMain(); return; }
    if (!el.btn || $('view-checkin').classList.contains('is-active') === false) return;
    var st = dayState(records[todayKey()], new Date());
    if (st.state === 'waiting') updateCountdown(st.earliest);
    var sig = st.state + '|' + (st.t1 || '') + '|' + (st.t2 || '');
    if (sig !== lastState) renderMain();
  }, 1000);

  /* ---------- init ---------- */
  (async function init() {
    await waitForSupabase();
    try { currentUser = await getCurrentUser(); } catch (e) { currentUser = null; }
    hideBoot();
    if (currentUser) await enterApp();
    else showView('login');
  })();
})();
