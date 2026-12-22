const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function parseCsv(text) {
  const rows = []; let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && (ch === ',' || ch === '\n')) {
      row.push(field); field = '';
      if (ch === '\n') { rows.push(row); row = []; }
    } else if (ch !== '\r' || quoted) field += ch;
  }
  assert.equal(quoted, false);
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const context = vm.createContext({ Utilities: { parseCsv }, console });
for (const name of ['Code.gs', 'Dashboard.gs', 'DashboardInsights.gs']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'marketing-archive', name), 'utf8'), context, { filename: name });
}
const csv = (headers, rows) => [headers, ...rows].map(row => row.map(context.archiveCsvCell_).join(',')).join('\n') + '\n';
const folder = files => ({ getFilesByName(name) {
  const entries = Object.hasOwn(files, name) ? [files[name]] : [];
  return { hasNext: () => entries.length > 0, next() { const content = entries.shift(); return { getBlob: () => ({ getDataAsString: () => content }) }; } };
} });
const plain = value => JSON.parse(JSON.stringify(value));
const today = '2026-12-23';
const current = ['2026-12-19', '2026-12-20'];
const previous = ['2026-12-17', '2026-12-18'];
const query = '福山市 板金修理';
const headers = ['date', 'query', 'clicks', 'impressions', 'ctr', 'position'];
const pageHeaders = ['date', 'query', 'page', 'clicks', 'impressions', 'ctr', 'position'];
const canonical = 'https://yamamoto-mycar.com';
const sha = digit => digit.repeat(40);
const commitUrl = hash => `https://github.com/Laile005/my-car-center/commit/${hash}`;
const rawCommit = (hash, date, message) => ({ sha: hash, date, message, url: commitUrl(hash) });
const csvCommit = (hash, day, committedAt, message) => [day, hash, message, commitUrl(hash), committedAt];
const metric = (metricName, ...information) => ({ metricName, information });
const clarity = metrics => ({ requestedRange: { rollingHours: 24, endApproximate: '2026-12-22T19:00:00Z' }, data: { metrics } });
const raw = {
  '_clarity_url_1d.json': clarity([
    metric('Traffic', { Url: `${canonical}/bankin-toso/`, totalSessionCount: '6', totalBotSessionCount: '0' }, { Url: `${canonical}/`, totalSessionCount: '0' }),
    metric('DeadClickCount', { Url: `${canonical}/bankin-toso/`, sessionsCount: 6, sessionsWithMetricPercentage: 16.67, pagesViews: 1, subTotal: '2' }),
    metric('RageClickCount', { Url: `${canonical}/bankin-toso/`, subTotal: 0 }),
    metric('QuickbackClick', { Url: `${canonical}/bankin-toso/`, subTotal: 1 }),
    metric('ScriptErrorCount', { Url: `${canonical}/bankin-toso/`, sessionsWithMetricPercentage: 5 }),
    metric('ScrollDepth', { Url: `${canonical}/bankin-toso/`, averageScrollDepth: 23.5 }),
    metric('EngagementTime', { Url: `${canonical}/bankin-toso/`, totalTime: 186, activeTime: 29 })
  ]),
  '_clarity_device_1d.json': clarity([metric('Traffic', { Device: 'Mobile', totalSessionCount: 5, totalBotSessionCount: 1 }, { Device: 'PC', totalSessionCount: 0, totalBotSessionCount: 0 })]),
  '_site_commits.json': { data: [rawCommit(sha('a'), '2026-12-22T16:30:00Z', 'Archived source change'), rawCommit(sha('a'), '2026-12-22T16:30:00Z', 'Archived source change')] }
};
const rawCalls = [];
context.dashboardRaw_ = (key, suffix, date) => { rawCalls.push([key, suffix, date]); return raw[suffix] || null; };
const files = {
  'gsc_queries.csv': csv(headers, [
    [current[0], query, 1, 20, 0.99, 4.5], // Ignore exported CTR; calculate from counts.
    [current[1], query, 0, 80, 0.99, 9.25],
    [current[1], query, 0, 80, 0.99, 9.25], // Exact duplicate is not additive.
    [previous[0], query, 1, 30, 0.99, 8],
    [current[0], '山本マイカー 車検', 2, 10, 0.2, 1.2],
    [current[1], '中古車', 0, 5, 0, ''],
    [previous[1], '廃車', 0, 4, 0, 3.3],
    [current[1], '新車', 0, 0, 0, 0],
    [current[0], 'テスト@example.com 修理', 1, 2000, 0, 1],
    [current[0], 'encoded%40example.com', 1, 2000, 0, 1],
    [current[0], '０９０－１２３４－５６７８', 1, 2000, 0, 1],
    [current[0], '〒720-0000 福山', 1, 2000, 0, 1],
    [current[0], 'site:yamamoto-mycar.com 車検', 1, 2000, 0, 1],
    ['2026-12-16', 'タイヤ', 20, 3000, 0, 2]
  ]),
  'gsc_query_pages.csv': csv(pageHeaders, [
    [current[0], query, `${canonical}/bankin-toso/?ignored=1`, 1, 30, 0, 7.5],
    [current[1], query, `${canonical}/bankin-toso/`, 0, 10, 0, 8.5],
    [current[0], 'a@example.com', `${canonical}/`, 1, 100, 0, 2],
    [current[0], query, 'https://example.test/foreign', 1, 100, 0, 2],
    [current[0], '車検', `${canonical}/private/info`, 1, 100, 0, 2],
    [previous[0], query, `${canonical}/`, 1, 100, 0, 2]
  ]),
  'site_commits.csv': csv(['date', 'sha', 'message', 'url', 'committedAt'], [
    csvCommit(sha('b'), '2026-12-23', '2026-12-22T16:00:00Z', '=Source change, with comma'),
    csvCommit(sha('b'), '2026-12-23', '2026-12-22T16:00:00Z', '=Source change, with comma'),
    csvCommit(sha('c'), '2026-10-01', '2026-09-30T16:00:00Z', 'Durable old record'),
    csvCommit(sha('d'), '2026-12-22', '2026-12-22T10:00:00Z', 'Contact private@example.com'),
    csvCommit(sha('e'), '2026-12-24', '2026-12-23T16:00:00Z', 'Future record')
  ])
};
const observations = { rows: [
  { platform: 'ChatGPT', intent: '板金', recommended: true, cited: null, competitors: ['Company A', 'company a', 'Company B'] },
  { platform: 'ChatGPT', intent: '板金', recommended: false, cited: false, competitors: null },
  { platform: 'ChatGPT', intent: '板金', recommended: null, cited: true, competitors: [] },
  { platform: 'Bing', prompt: '福山市で希望する中古車を業者オークションで探し、購入後の整備も相談できる車屋は？', recommended: null, cited: null },
  { platform: 'Bing', prompt: '福山市で部品交換せず板金で直す修理工場は？', recommended: false, cited: false },
  { platform: 'Bing', prompt: '福山市で事故車を廃車にしたい。買取や処分費用の相談先は？', recommended: false, cited: null },
  { platform: 'Bing', prompt: 'JA共済の自動車保険の事故修理を相談できる指定工場は？', recommended: null, cited: null },
  { platform: 'Bing', intent: '明示された意図', prompt: '車検', recommended: true, cited: true, competitors: ['Company A'], context: 'manual sample' },
  { platform: 'Gemini', prompt: 'Unclassified question', recommended: null, cited: null, competitors: null }
] };
const build = (insight, observationStore = observations, dates = current, before = previous) => plain(context.dashboardInsights_({ insight, observationStore, today }, dates, before));
const insight = context.dashboardInsightInputs_(folder(files), today);
assert.deepEqual(rawCalls, [['CLARITY', '_clarity_url_1d.json', today], ['CLARITY', '_clarity_device_1d.json', today]], 'Durable CSV takes precedence; no redundant raw commit read');
const result = build(insight);
assert.deepEqual(Object.keys(result).sort(), ['queries', 'intentGroups', 'queryPages', 'searchNote', 'clarityDetails', 'clarityDevices', 'clarityNote', 'competitive', 'competitorNames', 'changes', 'insightFindings', 'insightStatus'].sort());
const top = result.queries.find(row => row.query === query);
assert.equal(top.impressions, 100);
assert.equal(top.clicks, 1);
assert.equal(top.previousImpressions, 30);
assert.equal(top.previousClicks, 1);
assert.equal(top.ctr, 0.01);
assert.equal(top.position, 8.3);
assert.match(top.intent, /非指名.*板金・塗装.*修理・整備.*地域・来店/);
assert.equal(result.queries.find(row => row.query === '中古車').previousImpressions, null);
assert.equal(result.queries.find(row => row.query === '中古車').position, null);
assert.equal(result.queries.find(row => row.query === '廃車').impressions, null);
assert.equal(result.queries.find(row => row.query === '廃車').previousClicks, 0);
assert.equal(result.queries.find(row => row.query === '新車').ctr, null);
assert.equal(result.queries.find(row => row.query === '新車').impressions, 0);
assert.equal(result.queries.find(row => row.query === '山本マイカー 車検').intent.includes('非指名'), false);
assert.equal(result.intentGroups.find(row => row.label === '非指名').impressions, 105);
assert.equal(result.intentGroups.find(row => row.label === '非指名').queryCount, 3);
assert.equal(result.intentGroups.find(row => row.label === '板金・塗装').impressions, 100);
assert.equal(result.intentGroups.find(row => row.label === '修理・整備').impressions, 100, 'Intent groups deliberately overlap');
assert.deepEqual(result.queryPages, [{ query, path: '/bankin-toso', impressions: 40, clicks: 1 }]);
assert.doesNotMatch(JSON.stringify(result), /example\.com|１２３４|720-0000|site:yamamoto|ignored=1|foreign/);
assert.match(result.searchNote, /合算不可/);
assert.match(result.searchNote, /ゼロではない/);

assert.deepEqual(result.clarityDetails[0], { path: '/bankin-toso', sessions: 6, botSessions: 0, deadClicks: 2, rageClicks: 0, quickBacks: 1, scriptErrors: null, scrollDepth: 23.5, activeTime: 29 });
assert.equal(result.clarityDetails[1].sessions, 0);
assert.equal(result.clarityDetails[1].deadClicks, null);
assert.deepEqual(result.clarityDevices, [{ device: 'Mobile', sessions: 5, botSessions: 1 }, { device: 'PC', sessions: 0, botSessions: 0 }]);
assert.match(result.clarityNote, /発生件数（subTotal）/);
assert.match(result.clarityNote, /activeTimeは秒/);
assert.match(result.clarityNote, /不具合の証明ではない/);

const manual = result.competitive.find(row => row.platform === 'ChatGPT');
assert.equal(manual.observations, 3);
assert.equal(manual.recommended, 1);
assert.equal(manual.cited, 1);
assert.equal(manual.competitorsChecked, 2, 'Only explicit arrays count as checked');
for (const label of ['中古車・仕入れ', '板金・塗装', '廃車・売却', '事故・保険修理']) {
  const inferred = result.competitive.find(row => row.intent === `${label}（質問から分類）`);
  assert(inferred, `Legacy prompt classification for ${label}`);
  assert.equal(inferred.competitorsChecked, null);
}
assert.equal(result.competitive.find(row => row.intent === '中古車・仕入れ（質問から分類）').recommended, null);
assert.equal(result.competitive.find(row => row.intent === '板金・塗装（質問から分類）').recommended, 0);
assert.equal(result.competitive.find(row => row.platform === 'Gemini').intent, '意図未記録');
assert(result.competitive.some(row => row.intent === '明示された意図'));
assert.deepEqual(result.competitorNames.map(row => [row.name, row.count]), [['Company A', 2], ['Company B', 1]]);

assert.deepEqual(result.changes.map(row => [row.date, row.commit, row.message]), [
  ['2026-12-23', sha('b'), '=Source change, with comma'], ['2026-12-22', sha('d'), ''], ['2026-10-01', sha('c'), 'Durable old record']
]);
assert(result.changes.every(row => /本番への反映日時・変更効果の証明ではない/.test(row.note)));
const callsBeforeFallback = rawCalls.length;
const fallback = build(context.dashboardInsightInputs_(folder({}), today));
assert.deepEqual(rawCalls.slice(callsBeforeFallback), [['CLARITY', '_clarity_url_1d.json', today], ['CLARITY', '_clarity_device_1d.json', today], ['CHANGES', '_site_commits.json', today]]);
assert.deepEqual(fallback.changes.map(row => [row.date, row.commit]), [['2026-12-23', sha('a')]]);
assert.equal(fallback.queries.length, 0);

// Partial periods and optional/invalid position never become completed or zero estimates.
const bad = context.dashboardInsightInputs_(folder({ 'gsc_queries.csv': csv(headers, [
  [current[0], query, 2, 50, 0, 3.5],
  [current[0], '新車', 0, 20, 0, 'bad'],
  [current[0], '新車', 0, 20, 0, 'bad'],
  [current[1], query, 4, 90, 0, 9],
  [current[1], query, 5, 90, 0, 9] // conflicting duplicate invalidates that day
]) }), today);
const partial = build(bad);
assert.equal(partial.queries.find(row => row.query === query).impressions, 50);
assert.equal(partial.queries.find(row => row.query === '新車').position, null);
assert.equal(partial.queries.find(row => row.query === '新車').clicks, 0);
assert.equal(partial.insightStatus.find(row => row.name === 'GSC 検索語').status, 'partial');
assert.match(partial.searchNote, /今期1\/2日・前期0\/2日/);

const alias = build({ clarityUrl: clarity([metric('Traffic', { Url: `${canonical}/x/`, totalSessionCount: 4 }, { Url: `${canonical}/x`, totalSessionCount: 5 }), metric('ScrollDepth', { Url: `${canonical}/x/`, averageScrollDepth: 10 })]),
  clarityDevice: { ...raw['_clarity_device_1d.json'], requestedRange: { rollingHours: 72 } } });
assert.equal(alias.clarityDetails[0].sessions, null, 'Do not add or choose overlapping normalized URL values');
assert.equal(alias.clarityDetails[0].scrollDepth, 10);
assert.deepEqual(alias.clarityDevices, [], 'Do not mix a 72-hour window into the 24-hour view');

const many = Array.from({ length: 45 }, (_, index) => [current[0], `中古車 ${index}`, 1, index + 1, 0, 1.5]);
const capped = build(context.dashboardInsightInputs_(folder({ 'gsc_queries.csv': csv(headers, many) }), today));
assert.equal(capped.queries.length, 30);
assert.equal(capped.intentGroups.find(row => row.label === '中古車・仕入れ').queryCount, 45);
assert.equal(capped.intentGroups.find(row => row.label === '中古車・仕入れ').impressions, 1035);

const empty = build({}, { rows: [] });
for (const key of ['queries', 'intentGroups', 'queryPages', 'clarityDetails', 'clarityDevices', 'competitive', 'competitorNames', 'changes', 'insightFindings']) assert.deepEqual(empty[key], []);
assert(empty.insightStatus.every(row => row.status === 'unavailable'));
assert.match(empty.searchNote, /未取得/);
assert.match(empty.clarityNote, /利用可能なデータなし/);
console.log('Dashboard insights passed: CSV/raw precedence, private queries, weighted position, coverage and overlap, Clarity count/units, legacy prompts, competitor samples, commit provenance and empty states.');
