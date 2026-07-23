// api/stats.js — Vercel Serverless Function (Node.js)
// 统计存储改用 Supabase 数据库（键值表 + 原子自增 RPC）
// 使用 Supabase REST API（纯 fetch，零依赖，避免 npm 包加载失败）
//
// 环境变量：
//   SUPABASE_URL         — 例如 https://xxxx.supabase.co
//   SUPABASE_SERVICE_KEY — service_role key（仅服务端使用，切勿暴露到浏览器）
//
// 数据库需先执行：
//   create table if not exists public.stats (
//     key text primary key,
//     value bigint not null default 0,
//     updated_at timestamptz not null default now()
//   );
//   create or replace function public.increment_stat(p_key text, p_amount int default 1)
//   returns void language sql as $$
//     insert into public.stats (key, value, updated_at)
//     values (p_key, p_amount, now())
//     on conflict (key) do update set value = public.stats.value + p_amount, updated_at = now();
//   $$;

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY;

function headers() {
  return {
    'apikey': SUPABASE_KEY,
    'Authorization': `Bearer ${SUPABASE_KEY}`,
    'Content-Type': 'application/json',
  };
}

export default async function handler(req, res) {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();

  if (!SUPABASE_URL || !SUPABASE_KEY) {
    return res.status(500).json({ error: '服务器未配置 SUPABASE_URL 或 SUPABASE_SERVICE_KEY' });
  }

  try {
    if (req.method === 'GET') {
      // 读取整张统计表
      const r = await fetch(`${SUPABASE_URL}/rest/v1/stats?select=key,value`, {
        method: 'GET',
        headers: headers(),
      });
      if (!r.ok) {
        const txt = await r.text();
        return res.status(500).json({ error: `Supabase 查询失败: ${r.status} ${txt}` });
      }
      const data = await r.json();
      const map = {};
      (data || []).forEach((row) => { map[row.key] = row.value; });
      return res.status(200).json(map);
    }

    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      const op = body && body.op;
      if (!op) return res.status(400).json({ error: '缺少 op 参数' });

      // 原子自增：操作计数 +1，合计 _total +1
      const rpcUrl = `${SUPABASE_URL}/rest/v1/rpc/increment_stat`;
      const opt = {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ p_key: op, p_amount: 1 }),
      };
      const r1 = await fetch(rpcUrl, opt);
      if (!r1.ok) {
        const txt = await r1.text();
        return res.status(500).json({ error: `increment(${op}) 失败: ${r1.status} ${txt}` });
      }
      const opt2 = {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ p_key: '_total', p_amount: 1 }),
      };
      const r2 = await fetch(rpcUrl, opt2);
      if (!r2.ok) {
        const txt = await r2.text();
        return res.status(500).json({ error: `increment(_total) 失败: ${r2.status} ${txt}` });
      }
      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    return res.status(500).json({ error: String(e) });
  }
}
