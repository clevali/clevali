#!/usr/bin/env node
// 生成自建的 GitHub 统计卡片（浅色，480x195，风格与 assets/npm-card.svg 一致）。
// 数据全部取自 GitHub REST API，不依赖任何第三方卡片服务。
// 依赖：Node 18+（内置 fetch），无需 npm install。
// 用法：node scripts/generate-github-stats-card.mjs [--user clevali] [--out assets/github-stats-card.svg] [--theme light|dark]
// 令牌：--token 或环境变量 GITHUB_TOKEN / GH_TOKEN（可选，仅用于提升 API 速率限制）
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, cur, i, arr) => {
    if (cur.startsWith('--')) acc.push([cur.slice(2), arr[i + 1]]);
    return acc;
  }, [])
);

const USER = args.user || 'clevali';
const OUT = args.out || 'assets/github-stats-card.svg';
const THEME = args.theme || 'light';
const TOKEN = args.token || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';

const W = 480;
const H = 195;
const API = 'https://api.github.com';

const P = {
  light: { bg: '#fffefe', border: '#e4e2e2', title: '#0969da', text: '#1f2328', muted: '#59636e', track: '#eaeef2', pill: '#f6f8fa' },
  dark: { bg: '#0d1117', border: '#30363d', title: '#58a6ff', text: '#e6edf3', muted: '#8b949e', track: '#21262d', pill: '#21262d' },
};

// GitHub 语言配色（linguist 官方色），未知语言用灰色兜底
const LANG_COLORS = {
  TypeScript: '#3178c6',
  JavaScript: '#f1e05a',
  Vue: '#41b883',
  CSS: '#563d7c',
  SCSS: '#c6538c',
  Sass: '#a53b70',
  Less: '#1d365d',
  HTML: '#e34c26',
  MDX: '#fcb32c',
  Shell: '#89e051',
  Dockerfile: '#384d54',
  Python: '#3572A5',
  Java: '#b07219',
  Go: '#00ADD8',
  Rust: '#dea584',
  'C++': '#f34b7d',
  C: '#555555',
  Ruby: '#701516',
  PHP: '#4F5D95',
  Kotlin: '#A97BFF',
  Swift: '#F05138',
  Lua: '#000080',
  Makefile: '#427819',
};

const fmt = (n) => {
  if (n == null) return '0';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1).replace(/\.0$/, '') + 'k';
  return String(n);
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const lighten = (hex, amt = 0.42) => {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c) => Math.round(c + (255 - c) * amt);
  return '#' + [n >> 16, (n >> 8) & 255, n & 255].map((c) => mix(c).toString(16).padStart(2, '0')).join('');
};

async function get(url) {
  let lastErr;
  for (let i = 0; i < 5; i++) {
    try {
      const r = await fetch(url, {
        headers: {
          'user-agent': 'github-stats-card-generator',
          accept: 'application/vnd.github+json',
          ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}),
        },
      });
      if (r.ok) return { data: await r.json(), link: r.headers.get('link') || '' };
      const err = new Error(`${url} -> HTTP ${r.status}`);
      err.status = r.status;
      // 命中二级限流（403/429）时按 Retry-After 等待，其余错误指数退避
      const retryAfter = Number(r.headers.get('retry-after'));
      err.wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 800 * 2 ** i;
      throw err;
    } catch (e) {
      lastErr = e;
      if (e.status && e.status !== 403 && e.status !== 429) throw e;
      await new Promise((res) => setTimeout(res, Math.min(e.wait || 800 * 2 ** i, 30_000)));
    }
  }
  throw lastErr;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const i = cursor++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

// 用分页 Link 头里的 rel="last" 拿作者在该仓库的提交总数（per_page=1 时页码即条数）
async function commitsBy(repo) {
  try {
    const { data, link } = await get(`${API}/repos/${repo}/commits?author=${USER}&per_page=1`);
    const last = link.match(/[?&]page=(\d+)>;\s*rel="last"/);
    if (last) return Number(last[1]);
    return Array.isArray(data) && data.length ? 1 : 0;
  } catch (e) {
    // 空仓库返回 409、无权访问返回 404，按 0 处理；其余错误直接抛出，避免把错数据写进卡片
    if (e.status === 409 || e.status === 404) return 0;
    throw e;
  }
}

async function languagesOf(repo) {
  try {
    return (await get(`${API}/repos/${repo}/languages`)).data;
  } catch (e) {
    if (e.status === 404) return {};
    throw e;
  }
}

async function searchCount(q) {
  try {
    return (await get(`${API}/search/issues?q=${encodeURIComponent(q)}&per_page=1`)).data.total_count || 0;
  } catch (e) {
    if (e.status === 422) return 0;
    throw e;
  }
}

async function collect() {
  const profile = (await get(`${API}/users/${USER}`)).data;

  const repos = [];
  for (let page = 1; page <= 5; page++) {
    const batch = (await get(`${API}/users/${USER}/repos?type=owner&sort=pushed&per_page=100&page=${page}`)).data;
    repos.push(...batch);
    if (batch.length < 100) break;
  }
  const owned = repos.filter((r) => !r.fork);

  const stars = owned.reduce((s, r) => s + r.stargazers_count, 0);

  const [commits, langMaps, prs, issues] = await Promise.all([
    mapLimit(owned.map((r) => r.full_name), 4, commitsBy),
    mapLimit(owned.map((r) => r.full_name), 4, languagesOf),
    searchCount(`author:${USER} type:pr`),
    searchCount(`author:${USER} type:issue`),
  ]);

  const bytes = {};
  for (const map of langMaps) {
    for (const [name, size] of Object.entries(map)) bytes[name] = (bytes[name] || 0) + size;
  }
  const totalBytes = Object.values(bytes).reduce((a, b) => a + b, 0);
  const languages = Object.entries(bytes)
    .map(([name, size]) => ({ name, pct: totalBytes ? (size / totalBytes) * 100 : 0 }))
    .sort((a, b) => b.pct - a.pct)
    .slice(0, 4);

  return {
    repos: owned.length,
    stars,
    commits: commits.reduce((a, b) => a + b, 0),
    prs,
    issues,
    since: (profile.created_at || '').slice(0, 4),
    languages,
  };
}

function build({ repos, stars, commits, prs, issues, since, languages }, theme) {
  const p = P[theme];
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Ubuntu,sans-serif";
  const barX = 212;
  const barW = 250;

  const gradients = languages
    .map(
      (l, i) => `    <linearGradient id="lang${i}" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${LANG_COLORS[l.name] || '#8b949e'}"/>
      <stop offset="100%" stop-color="${lighten(LANG_COLORS[l.name] || '#8b949e')}"/>
    </linearGradient>`
    )
    .join('\n');

  const rowsSvg = languages
    .map((l, i) => {
      const base = 74 + i * 24;
      const w = Math.max(2, Math.round((l.pct / 100) * barW));
      return `
  <text fill="${p.text}" x="${barX}" y="${base}" font-size="9.5" font-weight="600" font-family="${font}">${esc(l.name)}</text>
  <text fill="${p.muted}" x="${barX + barW}" y="${base}" font-size="9.5" text-anchor="end" font-family="${font}">${l.pct.toFixed(1)}%</text>
  <rect fill="${p.track}" x="${barX}" y="${base + 5}" width="${barW}" height="7" rx="3.5"/>
  <rect fill="url(#lang${i})" x="${barX}" y="${base + 5}" width="${w}" height="7" rx="3.5"/>`;
    })
    .join('');

  const statsLine = trunc(
    `${fmt(commits)} commits · ${fmt(prs)} PR${prs === 1 ? '' : 's'} · ${fmt(issues)} issue${issues === 1 ? '' : 's'}`,
    34
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="GitHub stats for ${USER}">
  <defs>
${gradients}
  </defs>

  <rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="10" fill="${p.bg}" stroke="${p.border}"/>

  <text x="18" y="28" font-size="15" font-weight="700" fill="${p.title}" font-family="${font}">GitHub Stats</text>

  <line x1="196" y1="40" x2="196" y2="168" stroke="${p.border}" stroke-width="1"/>

  <!-- 左栏：账号信息 -->
  <rect x="18" y="42" width="30" height="30" rx="6" fill="${p.text}"/>
  <g transform="translate(24 48) scale(0.75)">
    <path fill="${p.bg}" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/>
  </g>

  <text x="56" y="61" font-size="15" font-weight="700" fill="${p.text}" font-family="${font}">${esc(USER)}</text>

  <rect x="56" y="70" width="56" height="17" rx="8.5" fill="${p.pill}" stroke="${p.border}"/>
  <text x="84" y="82.5" font-size="9.5" fill="${p.muted}" text-anchor="middle" font-family="${font}">${fmt(repos)} repos</text>

  <text x="18" y="120" font-size="22" font-weight="700" fill="${p.text}" font-family="${font}">${fmt(stars)}</text>
  <text x="18" y="136" font-size="9" fill="${p.muted}" font-family="${font}">total stars</text>

  <text x="18" y="154" font-size="9" fill="${p.muted}" font-family="${font}">${esc(statsLine)}</text>
  <text x="18" y="169" font-size="8.5" fill="${p.title}" font-family="${font}">github.com/${esc(USER)} · since ${esc(since)}</text>

  <!-- 右栏：语言分布 -->
  <text x="${barX}" y="46" font-size="8.5" fill="${p.muted}" letter-spacing="1" font-family="${font}">TOP LANGUAGES</text>
  ${rowsSvg}
  <text x="${barX}" y="169" font-size="8" fill="${p.muted}" font-family="${font}">source: api.github.com</text>
</svg>
`;
}

const data = await collect();
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, build(data, THEME));
console.log(`[github-stats-card] wrote ${OUT} (theme=${THEME}) ${JSON.stringify(data)}`);
