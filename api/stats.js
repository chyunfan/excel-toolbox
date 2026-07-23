// api/stats.js — Vercel Serverless Function (Node.js)
// 统计存储改用 Supabase 数据库（键值表 + 原子自增 RPC）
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

import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY;

export default async function handler(req, res) {
  // CORS（同源其实不需要，但保留以防子域/协议差异）
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();

  if (!SUPABASE_URL || !SUPABASE_KEY) {
    return res.status(500).json({ error: '服务器未配置 SUPABASE_URL 或 SUPABASE_SERVICE_KEY' });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    if (req.method === 'GET') {
      const { data, error } = await supabase
        .from('stats')
        .select('key, value');
      if (error) return res.status(500).json({ error: error.message });
      const map = {};
      (data || []).forEach((r) => { map[r.key] = r.value; });
      return res.status(200).json(map);
    }

    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      const op = body && body.op;
      if (!op) return res.status(400).json({ error: '缺少 op 参数' });

      // 原子自增：该操作计数 +1，合计 _total +1
      const { error: e1 } = await supabase.rpc('increment_stat', { p_key: op, p_amount: 1 });
      const { error: e2 } = await supabase.rpc('increment_stat', { p_key: '_total', p_amount: 1 });
      if (e1) return res.status(500).json({ error: e1.message });
      if (e2) return res.status(500).json({ error: e2.message });
      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    return res.status(500).json({ error: String(e) });
  }
}
