function createTrendChart() {
  'use strict';
  const find = id => document.getElementById(id);
  const card = find('trend');
  const canvas = find('plot');
  const form = find('dates-form');
  const from = find('from-date');
  const to = find('to-date');
  const choices = [...card.querySelectorAll('[data-range]')];
  const titles = { weight: '体重趋势', tennis: '年度网球场次', calendar: '年度补贴天数', fitness: '年度健身次数', cooking: '年度做饭次数' };
  const units = { weight: 'kg', tennis: '场', calendar: '天', fitness: '次', cooking: '次' };
  let title, unit;
  let countDays = false;
  const dateKey = date => date.toISOString().slice(0, 10);
  const round = number => Math.round(number * 100) / 100;
  const dayMs = 86400000;
  let page, rows, month, today, target;
  let range = 'month';
  let custom = null;
  let points = [];
  let selection = -1;
  let bounds;
  let stats;
  let positions = [];

  function hide(reset) {
    card.hidden = true;
    rows = [];
    points = [];
    if (reset) {
      range = 'month';
      custom = null;
    }
    toggleForm(false);
  }

  function show(section, data, prefix, day, goal) {
    page = section;
    month = prefix;
    today = day;
    target = section === 'weight' ? goal : null;
    rows = data.slice().sort((left, right) => left.check_date.localeCompare(right.check_date));
    card.hidden = false;
    find('periods').hidden = find('filter-dates').hidden = page !== 'weight';
    find('trend-year').hidden = page === 'weight';
    find('year-label').textContent = month.slice(0, 4) + ' 年';
    find('next-year').disabled = month.slice(0, 4) >= today.slice(0, 4);
    find('cook-metrics').hidden = page !== 'cooking';
    find('share-status').textContent = '';
    from.max = to.max = today;
    refresh();
  }

  function dateRange() {
    if (page !== 'weight') {
      const year = month.slice(0, 4);
      return [year + '-01-01', year + '-12-31'];
    }
    if (range === 'custom') return custom;
    if (range === 'all') return [rows[0]?.check_date || today, rows[rows.length - 1]?.check_date || today];
    if (range === 'month') {
      const [year, number] = month.split('-').map(Number);
      const end = dateKey(new Date(Date.UTC(year, number, 0)));
      return [month + '-01', today.startsWith(month) ? today : end];
    }
    const days = range === 'one' ? 30 : 90;
    return [dateKey(new Date(Date.parse(today) - (days - 1) * dayMs)), today];
  }

  function refresh() {
    const cooking = page === 'cooking';
    title = cooking && countDays ? '年度做饭天数' : titles[page];
    unit = cooking && countDays ? '天' : units[page];
    find('trend-heading').textContent = title;
    find('trend-unit').textContent = page === 'weight' ? '单位 · 千克' : '单位 · ' + unit;
    find('cook-times').setAttribute('aria-pressed', String(!countDays));
    find('cook-days').setAttribute('aria-pressed', String(countDays));
    const [start, end] = dateRange();
    bounds = [Date.parse(start), Date.parse(end)];
    const filtered = rows.filter(row => row.check_date >= start && row.check_date <= end);
    const weight = page === 'weight';
    const format = key => key.replaceAll('-', '.');
    for (const button of choices) button.setAttribute('aria-pressed', String(button.dataset.range === range));
    if (weight) {
      find('trend-period').textContent = format(start) + ' – ' + format(end);
      points = filtered.map(row => ({ date: row.check_date, value: Number(row.weight_kg) }));
      const readings = points.map(point => point.value);
      const change = round(readings[readings.length - 1] - readings[0]);
      stats = [
        ['记录天数', readings.length],
        ['数值变化', readings.length < 2 ? '—' : (change > 0 ? '+' : '') + change],
        ['最高', readings.length ? Math.max(...readings) : '—'],
        ['最低', readings.length ? Math.min(...readings) : '—']
      ];
    } else {
      points = Array.from({ length: 12 }, (_, index) => ({ date: (index + 1) + '月', value: 0 }));
      for (const row of filtered) {
        const point = points[Number(row.check_date.slice(5, 7)) - 1];
        point.value += cooking && !countDays ? row.cook_count : 1;
      }
      const total = points.reduce((sum, point) => sum + point.value, 0);
      find('trend-period').textContent = month.slice(0, 4) + ' 年合计 ' + total + ' ' + unit;
      stats = [];
    }
    const summary = find('trend-summary');
    summary.hidden = !weight;
    summary.replaceChildren();
    for (const [label, value] of stats) {
      const item = document.createElement('div');
      const number = document.createElement('strong');
      number.textContent = value;
      item.append(number, label);
      summary.append(item);
    }
    selection = -1;
    find('share-status').textContent = '';
    find('point').textContent = weight ? (target ? '┄ 预期体重 ' + target + ' kg' : '') : '轻触月份查看记录数量';
    canvas.hidden = find('share-trend').disabled = !points.length;
    const empty = find('plot-empty');
    empty.hidden = !!points.length;
    empty.textContent = rows.length ? '所选日期暂无记录' : '记录第一次体重后，这里会显示趋势';
    canvas.setAttribute('aria-label', title + '，' + find('trend-period').textContent + '，' +
      points.map(point => point.date + ' ' + point.value + unit).join('，'));
    draw();
  }

  function draw() {
    if (card.hidden || canvas.hidden || !canvas.clientWidth) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const density = Math.max(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    const context = canvas.getContext('2d');
    context.scale(density, density);
    const weight = page === 'weight';
    const values = points.map(point => point.value);
    if (target) values.push(target);
    const low = weight ? Math.min(...values) : 0;
    const high = Math.max(...values);
    const span = high - low;
    const gap = Math.max(0.2, span * 0.12);
    const lower = Math.max(0, low - gap);
    const rawStep = (high + gap - lower) / 4;
    const scale = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(size => size * scale >= rawStep) * scale;
    const min = weight ? Math.floor(lower / step) * step : 0;
    const intervals = weight ? Math.ceil((high + gap - min) / step) : 4;
    const max = weight ? min + step * intervals : Math.max(4, Math.ceil(high / 4) * 4);
    const left = weight ? 45 : 22;
    const right = width - 7;
    const top = 14;
    const bottom = height - 26;
    const mapY = value => bottom - (value - min) / (max - min) * (bottom - top);
    const distance = bounds[1] - bounds[0];
    const mapX = date => left + (right - left) * (distance ? (Date.parse(date) - bounds[0]) / distance : 0.5);
    const segment = (startX, startY, endX, endY, color, thickness = 1) => {
      context.beginPath();
      context.moveTo(startX, startY);
      context.lineTo(endX, endY);
      context.strokeStyle = color;
      context.lineWidth = thickness;
      context.stroke();
    };
    const label = (text, horizontal, vertical, align = 'center') => {
      context.fillStyle = '#e2fffa';
      context.textAlign = align;
      context.fillText(String(text), horizontal, vertical);
    };
    context.font = '11px system-ui, sans-serif';
    context.textBaseline = 'middle';
    for (let index = 0; index <= intervals; index++) {
      const value = min + index * (max - min) / intervals;
      const vertical = mapY(value);
      segment(left, vertical, right, vertical, '#ffffff30');
      label(round(value), left - 5, vertical, 'right');
    }
    if (weight) {
      const slots = Math.min(width < 280 ? 3 : 4, distance / dayMs);
      for (let index = 0; index <= slots; index++) {
        const timestamp = bounds[0] + Math.round(index / (slots || 1) * distance / dayMs) * dayMs;
        const date = dateKey(new Date(timestamp));
        const horizontal = mapX(date);
        segment(horizontal, top, horizontal, bottom, '#ffffff1c');
        label(date.slice(5).replace('-', '/'), horizontal, bottom + 16, slots && index === slots ? 'right' : 'center');
      }
      if (target) {
        context.setLineDash([5, 4]);
        segment(left, mapY(target), right, mapY(target), '#ffdf90', 1.6);
        context.setLineDash([]);
      }
      positions = points.map(point => [mapX(point.date), mapY(point.value)]);
      context.beginPath();
      positions.forEach(([horizontal, vertical]) => context.lineTo(horizontal, vertical));
      context.lineJoin = 'round';
      context.strokeStyle = '#ffffff';
      context.lineWidth = 2.5;
      context.stroke();
      positions.forEach(([horizontal, vertical], index) => {
        if (positions.length > 35 && index !== selection && index !== positions.length - 1) return;
        context.beginPath();
        context.arc(horizontal, vertical, index === selection ? 5 : 3, 0, Math.PI * 2);
        context.fillStyle = index === selection ? '#ffdf90' : '#ffffff';
        context.fill();
      });
    } else {
      const step = (right - left) / points.length;
      const size = Math.min(30, step * 0.55);
      positions = points.map((point, index) => {
        const horizontal = left + step * (index + 0.5);
        const vertical = mapY(point.value);
        context.fillStyle = index === selection ? '#ffdf90' : '#bcf5d7';
        context.beginPath();
        context.roundRect(horizontal - size / 2, vertical, size, bottom - vertical, 5);
        context.fill();
        if (context.measureText(String(point.value)).width < step - 1) label(point.value, horizontal, vertical - 8);
        label(step < 29 ? index + 1 : point.date, horizontal, bottom + 16);
        return [horizontal, vertical];
      });
    }
  }

  function toggleForm(open) {
    form.hidden = !open;
    find('filter-dates').setAttribute('aria-expanded', String(open));
    find('range-error').textContent = '';
    if (open) {
      const [start, end] = dateRange();
      from.value = start > today ? today : start;
      to.value = end > today ? today : end;
    }
  }

  find('cook-times').onclick = () => { countDays = false; refresh(); };
  find('cook-days').onclick = () => { countDays = true; refresh(); };
  choices.forEach(button => {
    button.onclick = () => {
      range = button.dataset.range;
      toggleForm(false);
      refresh();
    };
  });
  find('filter-dates').onclick = () => toggleForm(form.hidden);
  form.onsubmit = event => {
    event.preventDefault();
    if (from.value > to.value) {
      find('range-error').textContent = '开始日期不能晚于结束日期';
      return;
    }
    custom = [from.value, to.value];
    range = 'custom';
    toggleForm(false);
    refresh();
  };

  function inspect(event) {
    const horizontal = event.clientX - canvas.getBoundingClientRect().left;
    selection = positions.reduce((best, current, index) =>
      Math.abs(current[0] - horizontal) < Math.abs(positions[best][0] - horizontal) ? index : best, 0);
    const point = points[selection];
    find('point').textContent = point.date + '　' + point.value + ' ' + unit +
      (target ? '　预期 ' + target + ' kg' : '');
    draw();
  }
  canvas.onpointerdown = inspect;
  canvas.onpointermove = event => { if (event.buttons) inspect(event); };
  new ResizeObserver(draw).observe(canvas);

  find('share-trend').onclick = async () => {
    const picture = document.createElement('canvas');
    picture.width = 1080;
    picture.height = 270 + Math.round(canvas.height / canvas.width * 960) + (stats.length ? 125 : 0);
    const context = picture.getContext('2d');
    context.fillStyle = '#007e7d';
    context.fillRect(0, 0, picture.width, picture.height);
    context.fillStyle = 'white';
    context.font = 'bold 46px sans-serif';
    context.fillText(title + ' · ' + unit, 60, 80);
    context.font = '32px sans-serif';
    context.fillText(find('trend-period').textContent + (target ? '   预期 ' + target + ' kg' : ''), 60, 148);
    context.drawImage(canvas, 60, 196, 960, picture.height - 270 - (stats.length ? 125 : 0));
    stats.forEach(([name, value], index) => {
      context.textAlign = 'center';
      context.fillText(value, 180 + index * 240, picture.height - 116);
      context.fillText(name, 180 + index * 240, picture.height - 60);
    });
    try {
      const blob = await new Promise(resolve => picture.toBlob(resolve));
      if (!blob) throw new Error();
      const file = new File([blob], title + '.png', { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
      } else {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = file.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      }
    } catch (error) {
      if (error.name !== 'AbortError') find('share-status').textContent = '图片未能分享，请截屏保存。';
    }
  };
  return { show, hide };
}
