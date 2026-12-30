(function () {
  'use strict';

  const params = new URLSearchParams(location.search);
  const wait = params.has('wait') ? Math.max(1, parseInt(params.get('wait'), 10) || 1) * 1000 : 4 * 3600000;
  const goal = 20;
  const price = 1098;
  const byId = id => document.getElementById(id);
  const write = (id, value) => { byId(id).textContent = value; };
  const pad = number => String(number).padStart(2, '0');
  const keyOf = date => [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
  const todayKey = () => keyOf(new Date());
  const monthStart = () => new Date(new Date().setDate(1));
  const time = value => value ? pad(new Date(value).getHours()) + ':' + pad(new Date(value).getMinutes()) : '--:--';
  const dateName = key => new Date(key + 'T12:00:00').toLocaleDateString('zh-CN', { dateStyle: 'long' });
  const sheet = byId('sheet');
  const tabs = document.querySelectorAll('[data-page]');
  const records = new Map();
  const months = new Set();
  let fitness = null;
  let user = null;
  let page = 'login';
  let month = monthStart();
  let day = todayKey();
  let busy = false;
  let registering = false;
  let request = 0;
  let toastTimer;

  function message(error) {
    const reason = error?.message || '请稍后重试';
    if (/Invalid login credentials/i.test(reason)) return '邮箱或密码不正确';
    if (/Email not confirmed/i.test(reason)) return '请先点击邮件中的确认链接';
    if (/Failed to fetch|NetworkError/i.test(reason)) return '网络连接失败，请检查网络';
    if (/relation .* does not exist/i.test(reason)) return '数据表不存在，请检查 Supabase 配置';
    return reason;
  }

  function toast(text) {
    clearTimeout(toastTimer);
    write('toast', text);
    byId('toast').hidden = false;
    toastTimer = setTimeout(() => { byId('toast').hidden = true; }, 2400);
  }

  function state(key) {
    const { first_at: first, second_at: second } = records.get(key) || {};
    const earliest = Date.parse(first) + wait;
    const done = !!first && Date.parse(second) >= earliest;
    return { first, second, earliest, done };
  }

  function renderToday() {
    const now = new Date();
    const { first, second, earliest, done } = state(day);
    const left = Math.ceil((earliest - now.getTime()) / 1000);
    const waiting = !!first && !done && left > 0;
    const countdown = [Math.floor(left / 3600), Math.floor(left / 60) % 60, left % 60].map(pad).join(':');
    const status = done ? '已完成' : first ? '已签 1 / 2 次' : '未签到';
    if (byId('status').textContent !== status) write('status', status);
    write('first', time(first));
    write('second', time(second));
    byId('checkin').disabled = busy || waiting || done;
    byId('action-icon').setAttribute('href', waiting ? '#clock' : '#check');
    write('action', busy ? '保存中…' : done ? '今日已完成' : waiting ? '还需等待 ' + countdown : first ? '第二次打卡' : '第一次打卡');
    let hint = params.has('wait') ? '两次打卡至少间隔 ' + wait / 1000 + ' 秒' : '每天打卡两次，间隔至少 4 小时';
    if (waiting) hint = keyOf(new Date(earliest)) === day ? time(earliest) + ' 后可第二次打卡' : '今天剩余时间不足，明天可在日历补签';
    else if (done) hint = '两次打卡已完成，明天见';
    else if (first) hint = '现在可以完成今天的签到';
    write('hint', hint);
  }

  function renderGoal() {
    const prefix = keyOf(month).slice(0, 7);
    const count = [...records.keys()].filter(key => key.startsWith(prefix) && state(key).done).length;
    write('goal-title', prefix === day.slice(0, 7) ? '本月目标' : (month.getMonth() + 1) + ' 月目标');
    write('count', count);
    write('remaining', count >= goal ? '目标已达成' : '还差 ' + (goal - count) + ' 天达标');
    byId('progress').innerHTML = '<i class="filled"></i>'.repeat(Math.min(count, goal)) + '<i></i>'.repeat(Math.max(0, goal - count));
    byId('view-month').hidden = page !== 'today';
  }

  function renderDates() {
    const isFit = page === 'fitness';
    const year = month.getFullYear();
    const number = month.getMonth();
    const prefix = keyOf(month).slice(0, 8);
    const isCurrent = day.startsWith(prefix);
    const days = new Date(year, number + 1, 0).getDate();
    write('month', year + '年' + (number + 1) + '月');
    byId('current').hidden = isCurrent;
    write('date-hint', isFit ? '点日期打卡或取消' : '点日期查看详情');
    const cells = document.createDocumentFragment();
    let count = 0;
    for (let index = 1; index <= days; index++) {
      const key = prefix + pad(index);
      const done = isFit ? fitness.has(key) : state(key).done;
      const button = document.createElement('button');
      if (index === 1) button.style.gridColumnStart = month.getDay() + 1;
      if (done) {
        count++;
        button.className = 'done';
      }
      if (key === day) button.setAttribute('aria-current', 'date');
      button.disabled = !isFit && key > day;
      button.setAttribute('aria-label', dateName(key) + (done ? ' 已完成' : ' 未完成'));
      button.dataset.date = key;
      button.innerHTML = '<span>' + index + '</span>';
      cells.appendChild(button);
    }
    byId('grid').replaceChildren(cells);
    if (!isFit) return;
    write('month-caption', isCurrent ? '本月次数' : '该月次数');
    write('month-count', count);
    write('total-count', fitness.size);
    write('cost', fitness.size ? '¥' + (price / fitness.size).toFixed(2) : '—');
  }

  function render() {
    const isToday = page === 'today';
    const isFit = page === 'fitness';
    byId('boot').hidden = true;
    byId('today').hidden = !isToday;
    byId('goal').hidden = isFit;
    byId('dates').hidden = isToday;
    byId('stats').hidden = !isFit;
    if (isToday) renderToday();
    else renderDates();
    if (!isFit) renderGoal();
  }

  async function show(target, selected = monthStart()) {
    if (busy) return;
    const version = ++request;
    page = target;
    month = selected;
    byId('app').dataset.screen = page;
    for (const id of ['error', 'login', 'today', 'dates', 'goal', 'stats', 'boot']) byId(id).hidden = true;
    byId('account').hidden = byId('nav').hidden = !user;
    tabs.forEach(tab => {
      if (tab.dataset.page === page) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    });
    window.scrollTo(0, 0);
    if (!user) {
      byId('login').hidden = false;
      write('heading', '签到打卡');
      write('subtitle', '每日签到 · 健身记录');
      return;
    }
    const now = new Date();
    const weekday = now.toLocaleDateString('zh-CN', { weekday: 'long' });
    write('heading', page === 'today' ? (now.getMonth() + 1) + '月' + now.getDate() + '日' : page === 'fitness' ? '健身打卡' : '签到日历');
    write('subtitle', page === 'today' ? now.getFullYear() + '年 · ' + weekday : page === 'fitness' ? '记录每一次锻炼' : '查看记录与月度进度');
    byId('boot').hidden = false;
    try {
      const prefix = keyOf(month).slice(0, 7);
      if (page === 'fitness') {
        if (!fitness) {
          const keys = await fitnessApi.getAll();
          if (request !== version) return;
          fitness = new Set(keys);
        }
      } else if (!months.has(prefix)) {
        const rows = await signApi.getMonth(month.getFullYear(), month.getMonth());
        if (request !== version) return;
        rows.forEach(row => records.set(row.check_date, row));
        months.add(prefix);
      }
      render();
    } catch (error) {
      if (request !== version) return;
      byId('boot').hidden = true;
      byId('error').hidden = false;
      write('reason', '加载失败，' + message(error));
    }
  }

  async function save(key, patch) {
    await signApi.save(key, patch);
    records.set(key, { ...records.get(key), ...patch });
  }

  function makeup(key) {
    return save(key, {
      first_at: new Date(key + 'T09:18:00').toISOString(),
      second_at: new Date(key + 'T14:00:00').toISOString()
    });
  }

  async function perform(task, success) {
    if (busy) return;
    busy = true;
    if (sheet.open) sheet.querySelectorAll('button').forEach(button => { button.disabled = true; });
    else renderToday();
    try {
      await task();
      if (sheet.open) sheet.close();
      toast(success);
      if (navigator.vibrate) navigator.vibrate(20);
    } catch (error) {
      if (sheet.open) write('dialog-error', message(error));
      else toast('保存失败，' + message(error));
    } finally {
      busy = false;
      sheet.querySelectorAll('button').forEach(button => { button.disabled = false; });
      if (!user) show('login');
      else if (!byId('boot').hidden || !byId('error').hidden) show(page, month);
      else render();
    }
  }

  byId('checkin').onclick = () => {
    if (day !== todayKey()) return refreshDay();
    const { first, done, earliest } = state(day);
    const now = new Date();
    if (done || now < earliest) return;
    const field = first ? 'second_at' : 'first_at';
    perform(() => save(day, { [field]: now.toISOString() }), first ? '今日打卡完成' : '第一次打卡成功');
  };

  function openSheet(title, description, actions) {
    write('dialog-title', title);
    write('description', description);
    write('dialog-error', '');
    byId('options').replaceChildren();
    for (const [label, style, handler] of actions) {
      const button = document.createElement('button');
      button.textContent = label;
      button.className = style;
      button.onclick = handler;
      byId('options').appendChild(button);
    }
    if (!sheet.open) sheet.showModal();
    byId('close').focus();
  }

  function details(key) {
    const title = dateName(key);
    if (page === 'fitness') {
      const exists = fitness.has(key);
      const action = exists ? '取消打卡' : '打卡';
      openSheet(title, exists ? '已完成健身打卡' : '这一天还没有健身记录', [
        [action, exists ? 'danger' : 'primary', () => perform(async () => {
          if (exists) {
            await fitnessApi.remove(key);
            fitness.delete(key);
          } else {
            await fitnessApi.add(key);
            fitness.add(key);
          }
        }, '健身' + action + '成功')]
      ]);
      return;
    }
    const { first, second, done } = state(key);
    const actions = [];
    const canMakeup = key < todayKey() && !done;
    let text = (done ? '已完成' : '未完成') + '\n第一次 ' + time(first) + '　第二次 ' + time(second);
    if (canMakeup) {
      text += '\n补签会将两次时间设为 09:18 和 14:00。';
      actions.push(['补签这一天', 'primary', () => perform(() => makeup(key), '已补签')]);
    }
    if (key < todayKey() && first) {
      actions.push(['清除该日记录', 'danger', () => openSheet(title, '确定清除这一天的签到记录吗？', [
        ['确认清除', 'danger', () => perform(async () => {
          await signApi.remove(key);
          records.delete(key);
        }, '记录已清除')],
        ['取消', '', () => details(key)]
      ])]);
    }
    openSheet(title, text, actions);
  }

  byId('close').onclick = () => sheet.close();
  sheet.oncancel = event => { if (busy) event.preventDefault(); };
  sheet.onclick = event => {
    if (busy || event.target !== sheet) return;
    const rect = sheet.getBoundingClientRect();
    if (event.clientY < rect.top || event.clientY > rect.bottom || event.clientX < rect.left || event.clientX > rect.right) sheet.close();
  };
  byId('grid').onclick = event => {
    const cell = event.target.closest('[data-date]');
    if (cell && !cell.disabled) details(cell.dataset.date);
  };
  tabs.forEach(tab => { tab.onclick = () => show(tab.dataset.page); });
  byId('view-month').onclick = () => show('calendar');
  byId('prev').onclick = () => show(page, new Date(month.getFullYear(), month.getMonth() - 1, 1));
  byId('next-month').onclick = () => show(page, new Date(month.getFullYear(), month.getMonth() + 1, 1));
  byId('current').onclick = () => show(page);
  byId('retry').onclick = () => show(page, month);
  byId('account').onclick = () => {
    if (busy) return;
    openSheet('我的账号', user.email, [
      ['退出登录', 'danger', () => perform(async () => {
        await signOut();
        user = null;
        records.clear();
        fitness = null;
        months.clear();
        byId('auth').reset();
        setRegister(false);
      }, '已退出登录')]
    ]);
  };

  function setRegister(enabled) {
    registering = enabled;
    write('form-title', enabled ? '创建账号' : '欢迎回来');
    write('auth-submit', enabled ? '注册' : '登录');
    write('switch-label', enabled ? '已有账号？' : '还没有账号？');
    write('switch', enabled ? '返回登录' : '注册账号');
    write('auth-message', '');
    byId('auth-message').className = '';
    const password = byId('password');
    password.value = '';
    password.minLength = enabled ? 6 : 1;
    password.placeholder = enabled ? '设置密码（至少 6 位）' : '请输入密码';
    password.autocomplete = enabled ? 'new-password' : 'current-password';
  }

  async function enter(account) {
    if (!account) throw new Error('请重新登录');
    user = account;
    day = todayKey();
    byId('password').value = '';
    const seed = params.get('seed');
    if (seed) {
      const keys = seed.split(',').map(key => key.trim()).filter(key => /^\d{4}-\d{2}-\d{2}$/.test(key));
      try {
        for (const key of keys) await makeup(key);
        if (keys.length) toast('已补充 ' + keys.length + ' 天打卡记录');
      } catch (error) { toast('补录失败，' + message(error)); }
    }
    await show('today');
  }

  byId('switch').onclick = () => setRegister(!registering);
  byId('auth').onsubmit = async event => {
    event.preventDefault();
    const email = byId('email').value.trim();
    const password = byId('password').value;
    byId('auth-submit').disabled = byId('switch').disabled = true;
    write('auth-submit', '请稍候…');
    write('auth-message', '');
    byId('auth-message').className = '';
    try {
      if (registering) {
        const result = await signUp(email, password);
        if (result.needConfirm) {
          setRegister(false);
          byId('auth-message').className = 'success';
          write('auth-message', '注册成功，请点击邮件中的确认链接后登录。');
          return;
        }
      } else {
        await signIn(email, password);
      }
      await enter(await getCurrentUser());
    } catch (error) {
      write('auth-message', message(error));
    } finally {
      byId('auth-submit').disabled = byId('switch').disabled = false;
      write('auth-submit', registering ? '注册' : '登录');
    }
  };

  function refreshDay() {
    day = todayKey();
    if (sheet.open) sheet.close();
    show(page, page === 'today' ? monthStart() : month);
  }

  setInterval(() => {
    if (!user || busy || page === 'login') return;
    if (day !== todayKey()) return refreshDay();
    if (page === 'today' && !byId('today').hidden && byId('checkin').disabled && !state(day).done) renderToday();
  }, 1000);

  (async function init() {
    await waitForSupabase();
    try {
      const account = await getCurrentUser();
      if (account) return await enter(account);
    } catch (error) { toast(message(error)); }
    await show('login');
  })();
})();
