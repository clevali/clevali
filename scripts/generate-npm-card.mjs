#!/usr/bin/env node
// 生成仿 github-readme-stats 的 npm 下载卡片（浅色，480x195，内部左右布局）。
// 依赖：Node 18+（内置 fetch），无需 npm install。
// 用法：node scripts/generate-npm-card.mjs [--name dsh-guidedog] [--out assets/npm-card.svg] [--theme light|dark]
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, cur, i, arr) => {
    if (cur.startsWith('--')) acc.push([cur.slice(2), arr[i + 1]]);
    return acc;
  }, [])
);

const NAME = args.name || 'dsh-guidedog';
const OUT = args.out || 'assets/npm-card.svg';
const THEME = args.theme || 'light';

const W = 480;
const H = 195;

const P = {
  light: { bg: '#fffefe', border: '#e4e2e2', title: '#0969da', text: '#1f2328', muted: '#59636e', track: '#eaeef2', pill: '#f6f8fa' },
  dark: { bg: '#0d1117', border: '#30363d', title: '#58a6ff', text: '#e6edf3', muted: '#8b949e', track: '#21262d', pill: '#21262d' },
};

const fmt = (n) => {
  if (n == null) return '0';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1).replace(/\.0$/, '') + 'k';
  return String(n);
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

async function json(url) {
  let lastErr;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': 'npm-card-generator' } });
      if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      lastErr = e;
      await new Promise((res) => setTimeout(res, 400 * (i + 1)));
    }
  }
  throw lastErr;
}

async function collect() {
  const [latest, month, week, day, year] = await Promise.all([
    json(`https://registry.npmjs.org/${NAME}/latest`),
    json(`https://api.npmjs.org/downloads/point/last-month/${NAME}`),
    json(`https://api.npmjs.org/downloads/point/last-week/${NAME}`),
    json(`https://api.npmjs.org/downloads/point/last-day/${NAME}`),
    json(`https://api.npmjs.org/downloads/point/last-year/${NAME}`),
  ]);
  return {
    version: latest.version,
    description: latest.description || '',
    month: month.downloads,
    week: week.downloads,
    day: day.downloads,
    total: year.downloads,
  };
}

function build({ version, description, month, week, day, total }, theme) {
  const p = P[theme];
  const max = Math.max(month, week, day, 1);
  const barX = 212;
  const barW = 250;
  const rows = [
    { label: 'last 30 days', value: month },
    { label: 'last 7 days', value: week },
    { label: 'last 24 hours', value: day },
  ];
  const rowsSvg = rows
    .map((r, i) => {
      const base = 74 + i * 30;
      const w = Math.max(0, Math.round((r.value / max) * barW));
      return `
  <text fill="${p.text}" x="${barX}" y="${base}" font-size="9.5" font-weight="600">${r.label}</text>
  <text fill="${p.muted}" x="${barX + barW}" y="${base}" font-size="9.5" text-anchor="end">${fmt(r.value)}</text>
  <rect fill="${p.track}" x="${barX}" y="${base + 5}" width="${barW}" height="7" rx="3.5"/>
  <rect fill="url(#grad)" x="${barX}" y="${base + 5}" width="${w}" height="7" rx="3.5"/>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="npm downloads for ${NAME}">
  <defs>
    <linearGradient id="grad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#cb3837"/>
      <stop offset="100%" stop-color="#e06a6a"/>
    </linearGradient>
  </defs>

  <rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="10" fill="${p.bg}" stroke="${p.border}"/>

  <text x="18" y="28" font-size="15" font-weight="700" fill="${p.title}" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Ubuntu,sans-serif">npm Downloads</text>

  <line x1="196" y1="40" x2="196" y2="168" stroke="${p.border}" stroke-width="1"/>

  <!-- 左栏：包信息 -->
  <rect x="18" y="42" width="30" height="30" rx="6" fill="#cb3837"/>
  <text x="33" y="62" font-size="11" font-weight="700" fill="#ffffff" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Ubuntu,sans-serif">npm</text>

  <text x="56" y="61" font-size="15" font-weight="700" fill="${p.text}" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Ubuntu,sans-serif">${NAME}</text>

  <rect x="56" y="70" width="50" height="17" rx="8.5" fill="${p.pill}" stroke="${p.border}"/>
  <text x="81" y="82.5" font-size="9.5" fill="${p.muted}" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Ubuntu,sans-serif">v${version}</text>

  <text x="18" y="120" font-size="22" font-weight="700" fill="${p.text}" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Ubuntu,sans-serif">${fmt(total)}</text>
  <text x="18" y="136" font-size="9" fill="${p.muted}" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Ubuntu,sans-serif">total downloads</text>

  <text x="18" y="154" font-size="9" fill="${p.muted}" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Ubuntu,sans-serif">${esc(trunc(description, 30))}</text>
  <text x="18" y="169" font-size="8.5" fill="${p.title}" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Ubuntu,sans-serif">npmjs.com/package/${NAME}</text>

  <!-- 右栏：下载条形图 -->
  <text x="${barX}" y="46" font-size="8.5" fill="${p.muted}" letter-spacing="1" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Ubuntu,sans-serif">DOWNLOADS</text>
  ${rowsSvg}
  <text x="${barX}" y="169" font-size="8" fill="${p.muted}" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Ubuntu,sans-serif">source: api.npmjs.org</text>
</svg>
`;
}

const data = await collect();
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, build(data, THEME));
console.log(`[npm-card] wrote ${OUT} (theme=${THEME}) ${JSON.stringify(data)}`);
