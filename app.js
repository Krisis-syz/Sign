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
  const loadedYears = new Set();
  let fitness = null;
  let journal = null;
  let journals = {};
  const trend = createTrendChart();
  const entries = {
    tennis: { name: '网球', label: '打球时长（分钟，选填）', example: '90', unit: '场', field: 'duration_minutes' },
    cooking: { name: '做饭', label: '当天做饭次数', example: '2', unit: '次', field: 'cook_count' },
    weight: { name: '体重', label: '体重（千克）', example: '65.5', unit: '千克', field: 'weight_kg' }
  };
  const isJournal = () => Object.hasOwn(entries, page);
  const headings = {
    calendar: ['补贴', '查看记录与月度进度'],
    fitness: ['健身打卡', '记录每一次锻炼'],
    tennis: ['网球打卡', '查看打球次数与时长'],
    cooking: ['做饭打卡', '记录每天做饭的次数'],
    weight: ['体重记录', '记录每日体重 · 千克']
  };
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
    if (waiting) hint = keyOf(new Date(earliest)) === day ? time(earliest) + ' 后可第二次打卡' : '今天剩余时间不足，明天可在「补贴」补签';
    else if (done) hint = '两次打卡已完成，明天见';
    else if (first) hint = '现在可以完成今天的签到';
    write('hint', hint);
  }

  function completedDays(prefix) {
    return [...records.keys()].filter(key => key.startsWith(prefix) && state(key).done);
  }

  function targetWeight() {
    const value = Number(user.user_metadata?.daily_target_kg);
    return value > 0 && value < 1000 ? value : null;
  }

  function difference(latest, other) {
    const gap = Math.round(latest * 100) - Math.round(other * 100);
    return gap === 0 ? '持平' : (gap > 0 ? '高 ' : '低 ') + Math.abs(gap) / 100 + ' kg';
  }

  function renderOverview() {
    const prefix = day.slice(0, 7);
    const count = completedDays(prefix).length;
    write('summary-month', Number(day.slice(5, 7)) + ' 月');
    write('home-sign', count + ' 天');
    write('home-progress', count >= goal ? '已达标' : '目标 ' + goal + ' 天');
    write('home-fit', fitness ? [...fitness].filter(key => key.startsWith(prefix)).length + ' 次' : '—');
    const matches = journals.tennis?.records.filter(row => row.check_date.startsWith(prefix));
    write('home-tennis', matches ? matches.length + ' 场' : '—');
    const hours = matches && tennisHours(matches);
    write('home-hours', !matches ? '暂未加载' : hours === '—' ? '暂无时长' : hours + ' 小时');
    const meals = journals.cooking?.records.filter(row => row.check_date.startsWith(prefix));
    write('home-cooking', meals ? meals.length + ' 天' : '—');
    write('home-cook-count', meals ? cookingCount(meals) + ' 次' : '暂未加载');

    const weights = journals.weight?.records.filter(row => row.check_date <= day)
      .sort((left, right) => right.check_date.localeCompare(left.check_date));
    const [latest, previous] = weights || [];
    const target = targetWeight();
    write('weighed-at', latest ? latest.check_date.replaceAll('-', '.') : '');
    write('last-weight', latest ? Number(latest.weight_kg) + ' kg' : weights ? '去记录' : '—');
    write('to-target', !weights ? '体重暂未加载' : !target ? '设置预期体重' : !latest ? '预期 ' + target + ' kg' :
      Number(latest.weight_kg) === target ? '已达预期体重' : '比预期' + difference(latest.weight_kg, target));
    write('to-previous', previous ? Number(latest.weight_kg) === Number(previous.weight_kg) ? '与上次持平' : '比上次' + difference(latest.weight_kg, previous.weight_kg) :
      latest ? '暂无上次记录' : '');
  }

  async function updateTarget(value) {
    const { data, error } = await getSupabase().auth.updateUser({ data: { daily_target_kg: value } });
    if (error) throw error;
    user = data.user;
  }

  function validWeight(raw) {
    return /^\d{1,3}(\.\d{1,2})?$/.test(raw) && Number(raw) > 0;
  }

  byId('set-target').onclick = () => {
    const current = targetWeight();
    const actions = current ? [['清除预期体重', 'danger', () => perform(() => updateTarget(null), '已清除预期体重')]] : [];
    openSheet('设置预期体重', '保存后可在今日页和体重趋势图中查看。', actions);
    const form = byId('entry');
    const input = byId('entry-value');
    form.hidden = false;
    write('entry-label', '预期体重（千克）');
    input.inputMode = 'decimal';
    input.placeholder = '例如 65.5';
    input.value = current ?? '';
    write('entry-save', '保存预期体重');
    form.onsubmit = event => {
      event.preventDefault();
      const raw = input.value.trim().replace(',', '.');
      if (!validWeight(raw)) return write('dialog-error', '请填写大于 0 且小于 1000 的体重，最多两位小数。');
      perform(() => updateTarget(Number(raw)), '预期体重已保存');
    };
    input.focus();
  };

  function renderGoal() {
    const prefix = keyOf(month).slice(0, 7);
    const count = completedDays(prefix).length;
    write('goal-title', prefix === day.slice(0, 7) ? '本月目标' : (month.getMonth() + 1) + ' 月目标');
    write('count', count);
    write('remaining', count >= goal ? '目标已达成' : '还差 ' + (goal - count) + ' 天达标');
    byId('progress').innerHTML = '<i class="filled"></i>'.repeat(Math.min(count, goal)) + '<i></i>'.repeat(Math.max(0, goal - count));
  }

  function tennisHours(sessions) {
    const timed = sessions.filter(row => row.duration_minutes != null);
    const minutes = timed.reduce((sum, row) => sum + row.duration_minutes, 0);
    return timed.length ? Number((minutes / 60).toFixed(2)) : '—';
  }

  function cookingCount(rows) {
    return rows.reduce((sum, row) => sum + row.cook_count, 0);
  }

  function renderJournal(prefix, current) {
    const tennis = page === 'tennis';
    const rows = journal.records.filter(row => row.check_date.startsWith(prefix));
    const period = current ? '本月' : '该月';
    const metrics = [];
    byId('set-target').hidden = page !== 'weight';
    write('target-value', targetWeight() ? targetWeight() + ' kg' : '去设置');
    if (tennis) {
      const year = prefix.slice(0, 4);
      const yearly = journal.records.filter(row => row.check_date.startsWith(year + '-'));
      const currentYear = year === day.slice(0, 4);
      metrics.push([period + '次数', rows.length],
        [currentYear ? '本年次数' : year + ' 年次数', yearly.length],
        [period + '小时', tennisHours(rows)],
        [currentYear ? '本年度小时' : year + ' 年小时', tennisHours(yearly)]);
    } else if (page === 'cooking') {
      metrics.push([period + '做饭天数', rows.length], [period + '做饭次数', cookingCount(rows)]);
    } else {
      rows.sort((left, right) => left.check_date.localeCompare(right.check_date));
      const average = rows.reduce((sum, row) => sum + Number(row.weight_kg), 0) / rows.length;
      metrics.push([period + '最新 kg', rows.length ? Number(rows[rows.length - 1].weight_kg) : '—'],
        [period + '平均 kg', rows.length ? average.toFixed(2) : '—'], ['记录天数', rows.length]);
    }
    metrics.forEach(([label, value], index) => {
      write('metric-label-' + (index + 1), label);
      write('metric-' + (index + 1), value);
    });
    write('log-today', current ? page === 'cooking' ? '记录今天做饭次数' : '记录今天的' + entries[page].name : '回到本月');
    byId('storage-note').hidden = !journal.local;
    write('storage-note', '仅存此浏览器，清除网站数据会丢失记录。云端表启用后将自动同步。');
  }

  function changeRecord(key, value, existing, remove = false) {
    perform(async () => {
      const { row, matches } = await journalApi.change(page, user.id, journal.local, key, value, existing, remove);
      journal.records = journal.records.filter(item => !matches(item));
      if (!remove) journal.records.push(row);
    }, remove ? '记录已删除' : journal.local ? '已保存到此浏览器' : '记录已保存');
  }

  function journalDetails(key) {
    const rows = journal.records.filter(row => row.check_date === key);
    if (!rows.length || page !== 'tennis') return editRecord(key, rows[0]);
    const options = rows.map((row, index) => {
      const duration = row.duration_minutes ? row.duration_minutes + ' 分钟' : '时长未填';
      return ['第 ' + (index + 1) + ' 场 · ' + duration + '　编辑', 'session', () => editRecord(key, row)];
    });
    options.push(['再记一场', 'primary', () => editRecord(key)]);
    openSheet(dateName(key), '已打球 ' + rows.length + ' 次', options);
  }

  function editRecord(key, existing) {
    const tennis = page === 'tennis';
    const entry = entries[page];
    const title = dateName(key);
    const options = [];
    if (existing) {
      options.push(['删除记录', 'danger', () => openSheet(title, tennis ? '确认删除这场网球记录吗？' : '确认删除当天的' + entry.name + '记录吗？', [
        ['确认删除', 'danger', () => changeRecord(key, null, existing, true)],
        ['取消', '', () => editRecord(key, existing)]
      ])]);
    }
    openSheet(title, page === 'weight' ? '每日体重' : entry.name + '打卡', options);
    const form = byId('entry');
    const input = byId('entry-value');
    form.hidden = false;
    write('entry-label', entry.label);
    input.inputMode = page === 'weight' ? 'decimal' : 'numeric';
    input.placeholder = '例如 ' + entry.example;
    input.value = existing?.[entry.field] ?? (page === 'cooking' ? '1' : '');
    write('entry-save', existing ? '保存修改' : page === 'weight' ? '保存体重' : '确认打卡');
    form.onsubmit = event => {
      event.preventDefault();
      const raw = input.value.trim().replace(',', '.');
      const value = raw ? Number(raw) : null;
      if (tennis && raw && (!/^\d+$/.test(raw) || value < 1 || value > 1440)) {
        return write('dialog-error', '时长请填写 1 至 1440 的整数，或留空。');
      }
      if (page === 'cooking' && (!/^\d+$/.test(raw) || value < 1 || value > 2147483647)) {
        return write('dialog-error', '请填写有效的正整数，如 1、2 或 3。');
      }
      if (page === 'weight' && !validWeight(raw)) {
        return write('dialog-error', '请填写大于 0 且小于 1000 的体重，最多两位小数。');
      }
      changeRecord(key, value, existing);
    };
    input.focus();
    if (page === 'cooking') input.select();
  }

  byId('log-today').onclick = () => {
    if (day !== todayKey()) return refreshDay();
    if (keyOf(month).slice(0, 7) !== day.slice(0, 7)) return show(page);
    journalDetails(day);
  };

  function renderDates() {
    const isFit = page === 'fitness';
    const year = month.getFullYear();
    const number = month.getMonth();
    const prefix = keyOf(month).slice(0, 8);
    const isCurrent = day.startsWith(prefix);
    const days = new Date(year, number + 1, 0).getDate();
    write('month', year + '年' + (number + 1) + '月');
    byId('current').hidden = isCurrent;
    write('legend-label', isJournal() ? '已记录' : '已完成');
    write('date-hint', ({ tennis: '点日期记录场次', cooking: '点日期记录做饭次数', weight: '点日期记录体重', fitness: '点日期打卡或取消' })[page] || '点日期查看详情');
    const logged = new Map();
    if (isJournal()) {
      journal.records.forEach(row => {
        const previous = logged.get(row.check_date) || 0;
        logged.set(row.check_date, page === 'tennis' ? previous + 1 : Number(row[entries[page].field]));
      });
    }
    const cells = document.createDocumentFragment();
    let count = 0;
    for (let index = 1; index <= days; index++) {
      const key = prefix + pad(index);
      const done = isJournal() ? logged.has(key) : isFit ? fitness.has(key) : state(key).done;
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
      if (isJournal()) {
        const value = logged.get(key);
        const label = value ? value + ' ' + entries[page].unit : '未记录';
        button.setAttribute('aria-label', dateName(key) + ' ' + label);
        if (value && page !== 'tennis') {
          button.className = 'measurement';
          const measurement = document.createElement('small');
          measurement.textContent = page === 'cooking' ? value + '次' : value;
          button.append(measurement);
        }
      }
      cells.appendChild(button);
    }
    byId('grid').replaceChildren(cells);
    if (isJournal()) renderJournal(prefix, isCurrent);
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
    byId('goal').hidden = page !== 'calendar';
    byId('overview').hidden = !isToday;
    byId('journal').hidden = !isJournal();
    byId('dates').hidden = isToday;
    byId('stats').hidden = !isFit;
    if (isToday) {
      renderToday();
      renderOverview();
      return;
    }
    renderDates();
    if (page === 'calendar') renderGoal();
    const prefix = keyOf(month).slice(0, 7);
    const days = isFit ? [...fitness] : page === 'calendar' ? completedDays(prefix.slice(0, 5)) : null;
    const rows = days ? days.map(check_date => ({ check_date })) : journal.records;
    trend.show(page, rows, prefix, day, targetWeight());
  }

  async function show(target, selected = monthStart(), focusTrend = false) {
    if (busy) return;
    const version = ++request;
    trend.hide(target !== page);
    page = target;
    month = selected;
    byId('app').dataset.screen = page;
    for (const id of ['error', 'login', 'today', 'dates', 'goal', 'overview', 'stats', 'journal', 'boot']) byId(id).hidden = true;
    byId('account').hidden = byId('nav').hidden = !user;
    tabs.forEach(tab => {
      if (tab.dataset.page === page) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    });
    if (!focusTrend) window.scrollTo(0, 0);
    if (!user) {
      byId('login').hidden = false;
      write('heading', '每日记录');
      write('subtitle', '签到 · 健身 · 网球 · 做饭 · 体重');
      return;
    }
    const now = new Date();
    const weekday = now.toLocaleDateString('zh-CN', { weekday: 'long' });
    write('heading', page === 'today' ? (now.getMonth() + 1) + '月' + now.getDate() + '日' : headings[page][0]);
    write('subtitle', page === 'today' ? now.getFullYear() + '年 · ' + weekday : headings[page][1]);
    byId('boot').hidden = false;
    try {
      const year = month.getFullYear();
      if (isJournal()) {
        const data = await journalApi.load(page, user.id);
        if (version !== request) return;
        journal = journals[page] = data;
      } else if (page === 'fitness') {
        if (!fitness) {
          const keys = await fitnessApi.getAll();
          if (request !== version) return;
          fitness = new Set(keys);
        }
      } else if (!loadedYears.has(year)) {
        const rows = await signApi.getYear(year);
        if (request !== version) return;
        rows.forEach(row => records.set(row.check_date, row));
        loadedYears.add(year);
      }
      render();
      if (focusTrend) byId('trend').scrollIntoView({ block: 'center' });
      if (page === 'today') loadOverview(version);
    } catch (error) {
      if (request !== version) return;
      byId('boot').hidden = true;
      byId('error').hidden = false;
      write('reason', '加载失败，' + message(error));
    }
  }

  function loadOverview(version) {
    const id = user.id;
    for (const section of ['fitness', ...Object.keys(entries)]) {
      const data = section === 'fitness' ? fitnessApi.getAll() : journalApi.load(section, id);
      data.then(result => {
        if (version !== request || user?.id !== id) return;
        if (section === 'fitness') fitness = new Set(result);
        else journals[section] = result;
        renderOverview();
      }).catch(() => {
        if (version !== request || user?.id !== id) return;
        if (section === 'fitness') fitness = null;
        else delete journals[section];
        renderOverview();
        toast(headings[section][0] + '读取失败，请点入重试');
      });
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
    byId('entry').hidden = true;
    byId('entry').onsubmit = null;
    byId('entry-value').value = '';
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
    if (isJournal()) return journalDetails(key);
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
  document.querySelectorAll('[data-open]').forEach(button => {
    button.onclick = () => show(button.dataset.open);
  });
  byId('prev').onclick = () => show(page, new Date(month.getFullYear(), month.getMonth() - 1, 1));
  byId('next-month').onclick = () => show(page, new Date(month.getFullYear(), month.getMonth() + 1, 1));
  byId('current').onclick = () => show(page);
  function changeYear(offset) {
    const selected = new Date(month.getFullYear() + offset, month.getMonth(), 1);
    const current = monthStart();
    show(page, offset > 0 && selected > current ? current : selected, true);
  }
  byId('prev-year').onclick = () => changeYear(-1);
  byId('next-year').onclick = () => changeYear(1);
  byId('retry').onclick = () => show(page, month);
  byId('account').onclick = () => {
    if (busy) return;
    openSheet('我的账号', user.email, [
      ['退出登录', 'danger', () => perform(async () => {
        await signOut();
        user = null;
        records.clear();
        fitness = null;
        journal = null;
        journals = {};
        loadedYears.clear();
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
