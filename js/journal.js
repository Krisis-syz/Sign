const journalApi = (() => {
  const table = { tennis: 'tennis_records', weight: 'weight_records', cooking: 'cooking_records' };
  const fields = { tennis: 'duration_minutes', weight: 'weight_kg', cooking: 'cook_count' };
  const localKey = (page, userId) => 'daily-records:' + page + ':' + userId;

  async function load(page, userId) {
    const tennis = page === 'tennis';
    const records = [];
    const name = localKey(page, userId);
    const batch = 500;
    const pending = JSON.parse(localStorage.getItem(name) || '[]');
    if (pending.length) {
      const { error } = await getSupabase().from(table[page]).upsert(pending, {
        onConflict: tennis ? 'id' : 'user_id,check_date', ignoreDuplicates: true
      });
      if (error) {
        if (!['PGRST205', '42P01'].includes(error.code)) throw error;
        return { local: true, records: pending };
      }
      if (localStorage.getItem(name) === JSON.stringify(pending)) localStorage.removeItem(name);
    }
    for (let offset = 0; ; offset += batch) {
      let query = getSupabase().from(table[page])
        .select((tennis ? 'id,' : '') + 'check_date,' + fields[page])
        .eq('user_id', userId)
        .order('check_date');
      if (tennis) query = query.order('id');
      const { data, error } = await query.range(offset, offset + batch - 1);
      if (error) {
        if (!['PGRST205', '42P01'].includes(error.code)) throw error;
        const local = JSON.parse(localStorage.getItem(name) || '[]');
        return { local: true, records: local };
      }
      records.push(...data);
      if (data.length < batch) break;
    }
    return { local: false, records };
  }

  async function change(page, userId, local, key, value, existing, remove = false) {
    const tennis = page === 'tennis';
    const field = fields[page];
    const row = { user_id: userId, check_date: key, [field]: value };
    if (tennis) row.id = existing?.id || crypto.randomUUID();
    const matches = item => tennis ? item.id === row.id : item.check_date === key;
    if (local) {
      const name = localKey(page, userId);
      const all = JSON.parse(localStorage.getItem(name) || '[]').filter(item => !matches(item));
      if (!remove) all.push(row);
      localStorage.setItem(name, JSON.stringify(all));
    } else {
      const source = getSupabase().from(table[page]);
      const result = remove
        ? await source.delete().eq('user_id', userId).eq(tennis ? 'id' : 'check_date', tennis ? row.id : key)
        : await source.upsert(row, { onConflict: tennis ? 'id' : 'user_id,check_date' });
      if (result.error) throw result.error;
    }
    return { row, matches };
  }

  return { load, change };
})();
