// api/stats.js — Vercel Serverless Function
// 使用 GitHub API 持久化统计数据（项目在 GitHub 上，无需额外数据库）
// 环境变量：
//   GITHUB_TOKEN  — GitHub Personal Access Token（需 repo 权限）
//   GITHUB_REPO   — 格式 "owner/repo"
//   GITHUB_STATS_PATH — 统计文件路径，默认 "stats.json"（仓库内路径）

const TOKEN = process.env.GITHUB_TOKEN;
const REPO = process.env.GITHUB_REPO;
const PATH = process.env.GITHUB_STATS_PATH || 'stats.json';

export default async function handler(req, res) {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();

  if (!TOKEN || !REPO) {
    return res.status(500).json({ error: '服务器未配置 GITHUB_TOKEN 或 GITHUB_REPO' });
  }

  const apiUrl = `https://api.github.com/repos/${REPO}/contents/${PATH}`;
  const headers = {
    Authorization: `token ${TOKEN}`,
    Accept: 'application/vnd.github.v3+json',
    'User-Agent': 'excel-toolbox-stats',
  };

  try {
    if (req.method === 'GET') {
      const r = await fetch(apiUrl, { headers });
      if (r.status === 404) return res.status(200).json({});
      if (!r.ok) return res.status(r.status).json({ error: '读取失败' });
      const data = await r.json();
      const stats = JSON.parse(Buffer.from(data.content, 'base64').toString('utf-8'));
      return res.status(200).json(stats);
    }

    if (req.method === 'POST') {
      // 读取现有数据以获取 SHA（GitHub 更新需要）
      let sha = null;
      const getR = await fetch(apiUrl, { headers });
      if (getR.ok) {
        sha = (await getR.json()).sha;
      } else if (getR.status !== 404) {
        return res.status(getR.status).json({ error: '读取失败' });
      }

      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      const content = Buffer.from(JSON.stringify(body, null, 2)).toString('base64');

      // 带重试（处理并发写冲突）
      for (let attempt = 0; attempt < 3; attempt++) {
        const putR = await fetch(apiUrl, {
          method: 'PUT',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: 'update excel-toolbox stats',
            content,
            sha: sha || undefined,
          }),
        });
        if (putR.ok) return res.status(200).json({ ok: true });
        if (putR.status === 409) {
          // 冲突：重新获取 SHA 后重试
          const retry = await fetch(apiUrl, { headers });
          if (retry.ok) sha = (await retry.json()).sha;
          continue;
        }
        return res.status(putR.status).json({ error: '写入失败' });
      }
      return res.status(409).json({ error: '并发写冲突，请重试' });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    return res.status(500).json({ error: String(e) });
  }
}
