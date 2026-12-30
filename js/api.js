// ===== Supabase 配置（与 Budget 同一项目）=====
const SUPABASE_URL = 'https://wcstsltmdcmenxkepyzk.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Indjc3RzbHRtZGNtZW54a2VweXprIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODUwNjI4MTAsImV4cCI6MjEwMDYzODgxMH0.Hx6nJlZwcCyML7DaqDUUNRx-Po6K6bd6At6PeDVWJ5Q';

let supabaseClient = null;

function getSupabase() {
  if (supabaseClient) return supabaseClient;
  const lib = window.supabase || window;
  if (lib && lib.createClient) {
    supabaseClient = lib.createClient(SUPABASE_URL, SUPABASE_KEY);
    return supabaseClient;
  }
  return null;
}

function waitForSupabase() {
  return new Promise((resolve) => {
    if (getSupabase()) return resolve();
    let tries = 0;
    const timer = setInterval(() => {
      if (getSupabase()) { clearInterval(timer); resolve(); }
      else if (++tries > 100) { clearInterval(timer); console.error('Supabase SDK 加载超时'); resolve(); }
    }, 100);
  });
}

// ============ 认证 ============
// 会话由 Supabase 自动保存在浏览器，登录一次长期有效
async function getCurrentUser() {
  const sb = getSupabase();
  if (!sb) return null;
  const { data: { user } } = await sb.auth.getUser();
  return user;
}

async function signIn(email, password) {
  await waitForSupabase();
  const { data, error } = await getSupabase().auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

async function signUp(email, password) {
  await waitForSupabase();
  const { data, error } = await getSupabase().auth.signUp({ email, password });
  if (error) throw error;
  // 邮箱已注册时 identities 为空数组
  if (data.user && data.user.identities && data.user.identities.length === 0) {
    throw new Error('该邮箱已注册，请直接登录');
  }
  return { user: data.user, needConfirm: !data.session };
}

async function signOut() {
  await waitForSupabase();
  await getSupabase().auth.signOut();
}

// ============ 打卡数据 ============
const signApi = {
  // 读取某月全部记录（month 为 0-11）
  async getMonth(year, month) {
    const sb = getSupabase();
    const user = await getCurrentUser();
    if (!user) throw new Error('未登录');
    const mm = String(month + 1).padStart(2, '0');
    const last = new Date(year, month + 1, 0).getDate();
    const start = `${year}-${mm}-01`;
    const end = `${year}-${mm}-${String(last).padStart(2, '0')}`;
    const { data, error } = await sb.from('sign_records')
      .select('check_date, first_at, second_at')
      .eq('user_id', user.id)
      .gte('check_date', start)
      .lte('check_date', end);
    if (error) throw error;
    return data || [];
  },

  // 写入某天打卡时间：patch 形如 { first_at } 或 { second_at }
  async save(dateKey, patch) {
    const sb = getSupabase();
    const user = await getCurrentUser();
    if (!user) throw new Error('未登录');
    const row = Object.assign(
      { user_id: user.id, check_date: dateKey, updated_at: new Date().toISOString() },
      patch
    );
    const { error } = await sb.from('sign_records')
      .upsert(row, { onConflict: 'user_id,check_date' });
    if (error) throw error;
  },

  // 删除某天记录
  async remove(dateKey) {
    const sb = getSupabase();
    const user = await getCurrentUser();
    if (!user) throw new Error('未登录');
    const { error } = await sb.from('sign_records')
      .delete().eq('user_id', user.id).eq('check_date', dateKey);
    if (error) throw error;
  }
};

// ============ 健身打卡数据 ============
const fitnessApi = {
  // 读取全部打卡日期
  async getAll() {
    const sb = getSupabase();
    const user = await getCurrentUser();
    if (!user) throw new Error('未登录');
    const dates = [];
    const batch = 500;
    for (let offset = 0; ; offset += batch) {
      const { data, error } = await sb.from('fitness_records')
        .select('check_date').eq('user_id', user.id)
        .order('check_date').range(offset, offset + batch - 1);
      if (error) throw error;
      dates.push(...data.map(row => row.check_date));
      if (data.length < batch) return dates;
    }
  },

  async add(dateKey) {
    const sb = getSupabase();
    const user = await getCurrentUser();
    if (!user) throw new Error('未登录');
    const { error } = await sb.from('fitness_records')
      .upsert({ user_id: user.id, check_date: dateKey }, { onConflict: 'user_id,check_date' });
    if (error) throw error;
  },

  async remove(dateKey) {
    const sb = getSupabase();
    const user = await getCurrentUser();
    if (!user) throw new Error('未登录');
    const { error } = await sb.from('fitness_records')
      .delete().eq('user_id', user.id).eq('check_date', dateKey);
    if (error) throw error;
  }
};
