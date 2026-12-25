const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const source = fs.readFileSync('scripts/marketing-archive/Code.gs', 'utf8');
const stores = new Map();
let sequence = 0;
class Folder {
  constructor(name) { this.name = name; this.id = `folder-${++sequence}`; this.files = []; this.folders = []; stores.set(this.id, this); }
  getId() { return this.id; }
  getUrl() { return `https://drive.google.com/drive/folders/${this.id}`; }
  createFolder(name) { const folder = new Folder(name); this.folders.push(folder); return folder; }
  getFoldersByName(name) { return iterator(this.folders.filter(folder => folder.name === name)); }
  getFilesByName(name) { return iterator(this.files.filter(file => file.name === name)); }
  createFile(name, content) {
    const file = { name, content, id: `file-${++sequence}`, getId() { return this.id; }, getUrl() { return `https://drive.google.com/file/d/${this.id}`; }, setContent(value) { this.content = value; return this; }, getBlob() { return { getDataAsString: () => this.content }; } };
    this.files.push(file);
    return file;
  }
}
function iterator(items) { let i = 0; return { hasNext: () => i < items.length, next: () => items[i++] }; }
function parseCsv(text) {
  const result = []; let row = [], value = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') { if (quoted && text[i + 1] === '"') { value += '"'; i++; } else quoted = !quoted; }
    else if (!quoted && (c === ',' || c === '\n')) { row.push(value); value = ''; if (c === '\n') { result.push(row); row = []; } }
    else value += c;
  }
  if (value || row.length) { row.push(value); result.push(row); }
  return result;
}
const props = new Map(Object.entries({ GA4_PROPERTY_ID: '123', GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ type: 'service_account', private_key: 'test-key', client_email: 'test@example.test' }), CLARITY_TOKEN: 'clarity-secret', CRAWLER_TOKEN: 'crawler-secret', BACKFILL_START: '2026-07-01' }));
const triggers = [];
const calls = [];
const failures = new Set();
let busy = false;
let googlePageSize = null;
let aiMode = 'normal';
const properties = { getProperty: key => props.get(key) || null, getProperties: () => Object.fromEntries(props), setProperties: values => { Object.entries(values).forEach(([key, value]) => props.set(key, String(value))); return properties; }, setProperty: (key, value) => { props.set(key, String(value)); return properties; }, deleteProperty: key => props.delete(key) };
const context = vm.createContext({
  console: { log() {} },
  Date, JSON, Math,
  MimeType: { PLAIN_TEXT: 'text/plain' },
  PropertiesService: { getScriptProperties: () => properties },
  DriveApp: { createFolder: name => new Folder(name), getFolderById: id => { assert(stores.has(id)); return stores.get(id); } },
  Drive: { Files: { get: id => ({ id }), create: meta => ({ id: new Folder(meta.name).id }) } },
  LockService: { getScriptLock: () => ({ tryLock: () => !busy, releaseLock() {} }) },
  CacheService: { getScriptCache: () => ({ get: () => null, put() {} }) },
  ScriptApp: { getProjectTriggers: () => triggers, deleteTrigger: trigger => { const i = triggers.indexOf(trigger); if (i >= 0) triggers.splice(i, 1); }, newTrigger(handler) { const builder = { timeBased() { return this; }, atHour(hour) { this.hour = hour; return this; }, at(date) { this.atDate = date; return this; }, everyDays(days) { assert.equal(days, 1); return this; }, inTimezone(zone) { assert.equal(zone, 'Asia/Tokyo'); return this; }, create() { const id = crypto.randomUUID(); const trigger = { handler, hour: this.hour, atDate: this.atDate, getHandlerFunction: () => handler, getEventType: () => 'CLOCK', getUniqueId: () => id }; triggers.push(trigger); return trigger; } }; return builder; } },
  Utilities: { getUuid: () => crypto.randomUUID(), base64EncodeWebSafe: input => Buffer.from(input).toString('base64url'), computeRsaSha256Signature: () => Buffer.from('test-signature'), formatDate: date => { const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date); return ['year', 'month', 'day'].map(key => parts.find(part => part.type === key).value).join('-'); }, parseCsv },
  UrlFetchApp: { fetch(url, options) {
    calls.push({ url, options });
    if ([...failures].some(name => url.includes(name))) return { getResponseCode: () => 503, getContentText: () => 'secret-error-body' };
    let body;
    if (url.includes('oauth2.googleapis.com')) body = { access_token: 'google-test-token' };
    else if (url.includes('analyticsdata.googleapis.com')) {
      const request = JSON.parse(options.payload);
      const day = request.dateRanges[0].startDate.replace(/-/g, '');
      const count = googlePageSize === null ? 1 : googlePageSize;
      body = { rowCount: count, dimensionHeaders: request.dimensions, metricHeaders: request.metrics, metadata: { timeZone: 'Asia/Tokyo' }, rows: (Number(request.offset) ? [] : Array.from({ length: count }, () => ({ dimensionValues: request.dimensions.map(d => ({ value: d.name === 'date' ? day : '/' })), metricValues: request.metrics.map(() => ({ value: '2' })) }))) };
    } else if (url.includes('searchconsole.googleapis.com')) {
      const request = JSON.parse(options.payload);
      const ai = request.scope === 'generativeAi';
      if (ai) {
        assert.equal(request.type, 'web');
        assert.equal(request.dataState, 'final');
        assert(request.startDate >= '2026-05-18');
        assert(['date', 'date,page'].includes(request.dimensions.join(',')));
        if (aiMode === 'failure' || (aiMode === 'page-failure' && request.startRow > 0)) return { getResponseCode: () => 503, getContentText: () => 'secret-error-body' };
      }
      const row = { keys: request.dimensions.map(d => d === 'date' ? request.startDate : '/'), clicks: 1, impressions: 8, ctr: 0.125 };
      if (!ai) row.position = 4;
      body = ai && aiMode === 'empty' ? {} : { rows: ai && ['page-failure', 'capped'].includes(aiMode) ? Array(request.rowLimit).fill(row) : [row], responseAggregationType: request.dimensions.includes('page') ? 'byPage' : 'byProperty' };
    }
    else if (url.includes('clarity.ms')) body = [{ metricName: 'Traffic', information: [{ totalSessionCount: '2', Url: 'https://yamamoto-mycar.com/?email=private@example.test' }] }];
    else if (url.includes('crawler-report')) body = { start: '2026-08-12', end: '2026-11-09', timezone: 'Asia/Tokyo', observations: [] };
    else if (url.includes('api.github.com')) body = [{ sha: 'test-sha', commit: { committer: { date: '2026-11-09T01:00:00Z' }, message: 'Test release' }, html_url: 'https://github.com/Laile005/my-car-center/commit/test-sha' }];
    else if (url.startsWith('https://yamamoto-mycar.com/')) body = 'Public site file';
    else throw new Error(`Unexpected endpoint ${url}`);
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify(body), getContent: () => Buffer.from(JSON.stringify(body)), getAllHeaders: () => ({ ETag: 'test-etag' }) };
  } }
});
vm.runInContext(source, context);
context.archiveDriveFolder_ = metadata => stores.get(metadata.id);
context.Utilities.DigestAlgorithm = { SHA_256: 'sha256' };
context.Utilities.computeDigest = (_, data) => [...crypto.createHash('sha256').update(data).digest()];
assert.equal(context.archiveShift_('2026-03-01', -1), '2026-02-28');
assert.equal(context.archiveShift_('2024-03-01', -1), '2024-02-29');
assert.equal(context.archiveCsvCell_('=SUM(A1)'), '"\'=SUM(A1)"');
assert.equal(context.archiveSafeError_(new Error('Bearer private-secret')), 'Bearer [redacted]');
const cleaned = JSON.parse(JSON.stringify(context.archiveSanitize_({ access_token: 'not-saved', userId: 'not-saved', rows: [{ url: 'https://yamamoto-mycar.com/?phone=123#private', visits: 2 }] })));
assert.deepEqual(cleaned, { rows: [{ url: 'https://yamamoto-mycar.com/', visits: 2 }] });
let result = context.installArchive();
assert.equal(result.status, 'success');
assert.equal(triggers.length, 2);
assert.deepEqual(triggers.map(t => t.hour), [9, 15]);
const root = stores.get(props.get('ARCHIVE_FOLDER_ID'));
const firstRawFiles = root.folders.find(f => f.name === 'raw').folders[0].files;
const clarityFile = firstRawFiles.find(f => f.name.endsWith('_clarity_url_1d.json'));
const claritySnapshot = JSON.parse(clarityFile.content);
assert.equal(claritySnapshot.requestedRange.rollingHours, 24);
assert.deepEqual(claritySnapshot.data.metrics, [{ metricName: 'Traffic', information: [{ totalSessionCount: '2', Url: 'https://yamamoto-mycar.com/' }] }]);
assert.equal(clarityFile.content, JSON.stringify(claritySnapshot), 'Source snapshots must be compact without changing fields');
const firstManifest = firstRawFiles.find(f => f.name.endsWith('_run_manifest.json'));
assert.match(firstManifest.content, /\n  "schemaVersion":/, 'Keep run manifests readable in Drive');
const exported = root.folders.find(f => f.name === 'exports');
assert.equal(exported.files.length, 14);
const commitHistory = exported.files.find(f => f.name === 'site_commits.csv');
assert.deepEqual(parseCsv(commitHistory.content)[0], ['date', 'sha', 'message', 'url', 'committedAt']);
assert.equal(parseCsv(commitHistory.content).length, 2);
const actionSources = exported.files.find(f => f.name === 'ga4_action_sources.csv');
const actionCoverage = exported.files.find(f => f.name === 'ga4_action_sources_coverage.csv');
assert.deepEqual(parseCsv(actionSources.content)[0], ['date', 'eventName', 'sessionSourceMedium', 'pagePath', 'eventCount']);
assert.deepEqual(parseCsv(actionCoverage.content)[0], ['date', 'complete']);
assert.equal(parseCsv(actionCoverage.content).length, 8);
const aiDaily = exported.files.find(f => f.name === 'gsc_ai_daily.csv');
const aiPages = exported.files.find(f => f.name === 'gsc_ai_pages.csv');
const webDaily = exported.files.find(f => f.name === 'gsc_daily.csv');
const aiBefore = aiDaily.content;
const webBefore = webDaily.content;
assert.deepEqual(parseCsv(aiDaily.content)[0], ['date', 'clicks', 'impressions', 'ctr']);
assert.deepEqual(parseCsv(aiPages.content)[0], ['date', 'page', 'clicks', 'impressions', 'ctr']);
assert.deepEqual(parseCsv(webDaily.content)[0], ['date', 'clicks', 'impressions', 'ctr', 'position']);
const aiFile = firstRawFiles.find(f => f.name.endsWith('_gsc_ai_daily.json'));
const aiSnapshot = JSON.parse(aiFile.content);
assert.equal(aiSnapshot.requestedRange.scope, 'generativeAi');
assert.equal(aiSnapshot.requestedRange.type, 'web');
assert.equal(aiSnapshot.requestedRange.state, 'final');
assert.equal(aiSnapshot.data.rows[0].position, undefined);
assert.equal(aiFile.content, JSON.stringify(aiSnapshot));
assert.equal(calls.filter(c => c.url.includes('searchconsole.googleapis.com') && JSON.parse(c.options.payload).scope === 'generativeAi').length, 2);
const daily = exported.files.find(f => f.name === 'ga4_daily.csv');
const before = daily.content;
props.set('CLARITY_REQUEST_TIMES', '[]');
context.installArchive();
assert.equal(triggers.length, 2, 'Installing again must not duplicate triggers');
assert.equal(daily.content, before, 'Replaying the same dates must not double counts');
assert.equal(JSON.parse(context.archiveFile_(root, 'latest.json').content).captures.length, 17);
assert.equal(parseCsv(commitHistory.content).length, 2, 'Replayed site versions do not duplicate commit history');
assert.equal(aiDaily.content, aiBefore, 'AI replay must not double counts');
assert.equal(webDaily.content, webBefore, 'AI must not alter overall Web counts');
props.delete('LAST_SUCCESS_GSC_AI');
aiMode = 'failure';
props.set('CLARITY_REQUEST_TIMES', '[]');
assert.throws(() => context.runDailyArchive(), /Archive incomplete: GSC_AI/);
assert.equal(props.has('LAST_SUCCESS_GSC_AI'), false);
assert(props.has('LAST_SUCCESS_GSC'), 'Overall GSC must succeed independently');
assert.equal(aiDaily.content, aiBefore, 'Failed AI fetch must preserve CSV');
assert.equal(webDaily.content, webBefore);
aiMode = 'normal';
const priorProps = new Map(props);
const priorHistoryCalls = calls.length;
aiMode = 'failure';
assert.throws(() => context.backfillGenerativeAiHistory(), /AI history incomplete/);
const initialAiState = JSON.parse(props.get('GSC_AI_BACKFILL_STATE'));
assert.equal(initialAiState.cursor, '2026-07-01');
assert.equal(initialAiState.end, context.archiveShift_(context.archiveDate_(new Date(), 'Asia/Tokyo'), -3));
aiMode = 'normal';
let history;
for (let i = 0; i < 10; i++) {
  history = context.backfillGenerativeAiHistory();
  if (history.status === 'complete') break;
}
assert.equal(history.status, 'complete');
assert.equal(history.end, initialAiState.end);
assert.equal(history.cursor, context.archiveShift_(history.end, 1));
assert(calls.slice(priorHistoryCalls).every(c => c.url.includes('oauth2.googleapis.com') || (c.url.includes('searchconsole.googleapis.com') && JSON.parse(c.options.payload).scope === 'generativeAi')));
const completedHistoryCalls = calls.length;
assert.equal(context.backfillGenerativeAiHistory().status, 'complete');
assert.equal(calls.length, completedHistoryCalls, 'Completed AI backfill must not refetch');
assert.deepEqual([...props].filter(([key]) => key !== 'GSC_AI_BACKFILL_STATE'), [...priorProps], 'AI backfill must not mutate existing properties');
assert.equal(triggers.length, 2);
const actionHistoryCalls = calls.length;
let actionHistory;
for (let i = 0; i < 10; i++) {
  actionHistory = context.backfillActionSourcesHistory();
  if (actionHistory.status === 'complete') break;
}
assert.equal(actionHistory.status, 'complete');
assert.equal(parseCsv(actionCoverage.content)[1][0], '2026-07-01');
assert(calls.slice(actionHistoryCalls).every(c => c.url.includes('oauth2.googleapis.com') || (c.url.includes('analyticsdata.googleapis.com') && JSON.parse(c.options.payload).dimensions.some(d => d.name === 'sessionSourceMedium'))));
const completedActionHistoryCalls = calls.length;
assert.equal(context.backfillActionSourcesHistory().status, 'complete');
assert.equal(calls.length, completedActionHistoryCalls);
assert.equal(new Set(parseCsv(aiDaily.content).slice(1).map(r => r[0])).size, parseCsv(aiDaily.content).length - 1);
assert.equal(webDaily.content, webBefore);
busy = true;
assert.throws(() => context.backfillGenerativeAiHistory(), /Another archive is running/);
busy = false;
const recoveryCalls = calls.length;
const originalBackfillEnd = props.get('BACKFILL_END');
props.set('BACKFILL_END', '2026-06-30');
context.runRecoveryArchive();
props.set('BACKFILL_END', originalBackfillEnd);
const recovered = calls.slice(recoveryCalls).filter(c => c.url.includes('searchconsole.googleapis.com')).map(c => JSON.parse(c.options.payload));
assert.equal(recovered.filter(r => r.scope === 'generativeAi').length, 2);
assert.equal(recovered.length, 2, 'Overall GSC must not be retried after an AI-only failure');
assert(props.has('LAST_SUCCESS_GSC_AI'));
// Exercise the same bounded pagination and missing-row behavior on isolated exports.
const aiRoot = new Folder('ai-test');
const aiContext = { root: aiRoot, config: context.archiveConfig_(), runId: 'ai-test', day: '2026-12-10', results: [] };
const startCalls = calls.length;
context.archiveGscAi_(aiContext, '2026-05-01', '2026-05-17');
assert.equal(calls.length, startCalls);
context.archiveGscAi_(aiContext, '2026-05-01', '2026-05-20');
const isolated = aiRoot.folders.find(f => f.name === 'exports').files.find(f => f.name === 'gsc_ai_daily.csv');
const isolatedBefore = isolated.content;
assert.equal(parseCsv(isolatedBefore)[1][0], '2026-05-18');
aiMode = 'page-failure';
assert.throws(() => context.archiveGscAi_(aiContext, '2026-05-18', '2026-05-20'), /HTTP 503/);
assert.equal(isolated.content, isolatedBefore);
aiMode = 'capped';
context.archiveGscAi_(aiContext, '2026-05-19', '2026-05-20');
assert.equal(parseCsv(isolated.content).length, 3);
const cappedSnapshot = JSON.parse(aiRoot.folders.find(f => f.name === 'raw').folders[0].files.at(-2).content);
assert.equal(cappedSnapshot.data.paginationComplete, false);
aiMode = 'empty';
context.archiveGscAi_(aiContext, '2026-05-18', '2026-05-20');
assert.equal(parseCsv(isolated.content).length, 1, 'Complete empty response removes stale rows without inventing zeros');
aiMode = 'normal';
assert.equal(JSON.stringify([...stores.values()].flatMap(f => f.files.map(file => file.content))).includes('clarity-secret'), false);
assert.equal(JSON.stringify([...stores.values()].flatMap(f => f.files.map(file => file.content))).includes('private@example.test'), false);
failures.add('analyticsdata.googleapis.com');
props.set('CLARITY_REQUEST_TIMES', '[]');
assert.throws(() => context.runDailyArchive(), /Archive incomplete: GA4/);
const partial = JSON.parse(context.archiveFile_(root, 'latest.json').content);
assert.equal(partial.status, 'partial-failure');
assert.equal(partial.failures[0].error, 'API request failed (HTTP 503)');
assert(partial.captures.some(c => c.source === 'clarity'), 'Other sources must survive one source failing');
assert.equal(daily.content, before, 'A failed fetch must not replace stored data with zero');
failures.clear();
failures.add('api.github.com');
context.archiveChanges_({ root, config: context.archiveConfig_(), runId: 'fallback-test', day: '2026-11-09', results: [] });
assert([...stores.values()].some(folder => folder.files.some(file => file.name.endsWith('site_public_version.json'))), 'Public-version evidence must work without GitHub quota or a new token');
failures.clear();
props.set('BACKFILL_END', '2026-07-28');
const priorClarity = calls.filter(call => call.url.includes('clarity.ms')).length;
context.runRecoveryArchive();
assert.equal(calls.filter(call => call.url.includes('clarity.ms')).length, priorClarity, 'Recovery must not reread a successful Clarity window');
assert.equal(props.get('BACKFILL_CURSOR'), '2026-07-29');
context.backfillArchiveHistory();
assert.equal(props.get('BACKFILL_CURSOR'), '2026-07-29', 'Completed historical backfill must stop at its fixed endpoint');
props.set('CLARITY_REQUEST_TIMES', JSON.stringify(Array(6).fill(Date.now())));
assert.throws(() => context.archiveClarity_({ config: context.archiveConfig_() }), /request budget/);
assert.equal(triggers.filter(t => t.handler === 'runClarityRecovery').length, 1, 'Quota deferral schedules one cloud retry');
assert.throws(() => context.archiveClarity_({ config: context.archiveConfig_() }), /request budget/);
assert.equal(triggers.filter(t => t.handler === 'runClarityRecovery').length, 1, 'Repeated quota failures must not duplicate retry triggers');
assert(Date.parse(props.get('CLARITY_RETRY_AT')) > Date.now() + 23 * 3600000);
props.set('CLARITY_REQUEST_TIMES', JSON.stringify(Array(4).fill(Date.now())));
const beforeBudgetCalls = calls.length;
assert.throws(() => context.archiveClarity_({ config: context.archiveConfig_() }), /request budget/);
assert.equal(calls.length, beforeBudgetCalls, 'Reserve the whole three-dimension window before any API call');
const lastClaritySuccess = props.get('LAST_SUCCESS_CLARITY');
assert.equal(context.runDailyArchive().status, 'deferred', 'Expected quota waiting is recorded, not thrown as a hard provider failure');
assert.equal(props.get('LAST_SUCCESS_CLARITY'), lastClaritySuccess, 'Deferred data must not be marked newly collected');
props.set('CLARITY_REQUEST_TIMES', '[]');
context.runClarityRecovery();
assert.equal(triggers.filter(t => t.handler === 'runClarityRecovery').length, 0, 'One-shot recovery cleans up only its own trigger');
assert.equal(props.has('CLARITY_RETRY_AT'), false);
busy = true;
assert.equal(context.runDailyArchive().skipped, 'another archive is running');
assert(calls.every(call => !call.url.includes('secret')), 'Secrets must not appear in URLs');
const manifest = JSON.parse(fs.readFileSync('scripts/marketing-archive/appsscript.json', 'utf8'));
assert(!JSON.stringify(manifest).includes('webapp'), 'No public web app should be created');
assert(manifest.oauthScopes.includes('https://www.googleapis.com/auth/drive.file'));
assert(!manifest.oauthScopes.includes('https://www.googleapis.com/auth/drive'), 'Do not request full-Drive access');
console.log('Marketing archive passed: full collection, cloud triggers, idempotent CSV updates, partial failures, recovery/backfill, request budget, locking, secret redaction and privacy.');

// Exercise the private dashboard against a fully controlled archive rather than live data.
busy = false;
vm.runInContext(fs.readFileSync('scripts/marketing-archive/Dashboard.gs', 'utf8'), context);
vm.runInContext(fs.readFileSync('scripts/marketing-archive/DashboardInsights.gs', 'utf8'), context);
vm.runInContext(fs.readFileSync('scripts/marketing-archive/DashboardHistory.gs', 'utf8'), context);
const html = fs.readFileSync('scripts/marketing-archive/Dashboard.html', 'utf8');
new vm.Script(html.split('<script>')[1].split('</script>')[0]);
assert.match(html, /name="robots" content="noindex, nofollow"/);
const dashboardRoot = new Folder('dashboard-fixture');
const dashboardExports = dashboardRoot.createFolder('exports');
props.set('ARCHIVE_FOLDER_ID', dashboardRoot.id);
context.Drive.Files.get = id => ({ id, mimeType: 'application/vnd.google-apps.folder' });
const end = '2026-12-01';
const dates = Array.from({ length: 14 }, (_, i) => context.archiveShift_(end, i - 13));
const csv = (name, headers, rows) => dashboardExports.createFile(name, [headers, ...rows].map(row => row.map(context.archiveCsvCell_).join(',')).join('\n'));
csv('ga4_daily.csv', ['date', 'sessions', 'screenPageViews'], dates.map(date => [date.replaceAll('-', ''), 5, 10]));
csv('ga4_acquisition.csv', ['date', 'sessionSourceMedium', 'landingPage', 'sessions', 'screenPageViews'], dates.flatMap(date => [[date, 'chatgpt.com / referral', '/', 2, 4], [date, 'other / ai-assistant', '/', 1, 2], [date, 'google / organic', '/', 2, 4]]));
csv('gsc_daily.csv', ['date', 'clicks', 'impressions'], dates.map(date => [date, 1, 20]));
csv('gsc_ai_daily.csv', ['date', 'clicks', 'impressions'], dates.slice(0, -1).map(date => [date, 0, 4]));
csv('ga4_action_sources.csv', ['date', 'eventName', 'sessionSourceMedium', 'pagePath', 'eventCount'], dates.map(date => [date, 'phone_dial', 'chatgpt.com / referral', '/', 1]));
csv('ga4_action_sources_coverage.csv', ['date', 'complete'], dates.map(date => [date, 1]));
const data = context.getDashboardData(7, end);
const kpi = id => data.kpis.find(row => row.id === id);
assert.equal(kpi('sessions').value, 35);
assert.equal(kpi('aiSessions').value, 21);
assert.equal(kpi('aiActions').value, 7);
assert.equal(data.actionGroups.find(row => row.label === '中古車・相談の流れ').count, null, 'No fabricated pre-launch zero');
{
  const split = context.dashboardLoadInputs_();
  split.today = '2027-01-15';
  for (let i = -14; i < 15; i++) {
    const day = context.archiveShift_('2026-12-26', i);
    split.coverage.byDate[day] = [{ complete: 1 }];
    split.attributed.byDate[day] = [];
  }
  const event = (eventName, eventCount) => ({eventName, eventCount, sessionSourceMedium: 'chatgpt.com / referral', pagePath: '/used-cars/'});
  split.attributed.byDate['2026-12-23'] = [event('used_car_consultation_click', 2)];
  split.attributed.byDate['2026-12-27'] = [event('used_car_flow_click', 3), event('used_car_phone_click', 2), event('used_car_phone_dial', 1), event('phone_dial', 1)];
  const report = date => context.dashboardBuildData_(7, date, split);
  const byAction = data => Object.fromEntries(data.actionGroups.map(r => [r.label, r]));
  const transition = report('2026-12-28');
  const mixed = byAction(transition);
  assert.equal(mixed['中古車・旧合算（内訳不明）'].count, 2);
  assert.equal(mixed['中古車・相談の流れ'].count, null);
  assert.equal(mixed['中古車・相談の流れ'].partialCount, 3);
  assert.equal(mixed['中古車・電話相談ボタン'].partialCount, 2);
  assert.equal(mixed['中古車・発信操作'].partialCount, 1);
  assert.equal(transition.kpis.find(r => r.id === 'aiActions').value, 1, 'Only the site-wide dial counts toward high intent, not flow, button, subset or legacy');
  const full = byAction(report('2027-01-01'));
  assert.equal(full['中古車・相談の流れ'].count, 3);
  assert.equal(full['中古車・発信操作'].count, 1);
  assert.equal(full['中古車・発信操作'].previous, null);
  assert.equal(full['中古車・旧合算（内訳不明）'].previous, 2);
  for (const name of ['used_car_flow_click', 'used_car_phone_click', 'used_car_phone_dial', 'used_car_consultation_click']) assert(context.ACTION_EVENTS.includes(name));
}
assert.equal(kpi('searchImpressions').value, 140);
assert.match(data.analysisBrief, /検索意図/);
assert.match(data.analysisBrief, /対応・検証履歴/);
assert.equal(kpi('googleAiImpressions').value, null, 'Missing days must not be reported as complete or zero');
assert.equal(kpi('googleAiImpressions').observed, 24, 'Partial observations remain visible');
assert.equal(context.dashboardAiSource_('unrecognized / ai-assistant'), 'その他の識別AI');
assert.equal(context.dashboardAiSource_('chatgpt.com.example.org / referral'), null);
assert.equal(context.dashboardAiSource_('google / organic'), null);
assert.equal(context.dashboardAiSource_('chat.deepseek.com / referral'), 'DeepSeek');
assert.equal(data.aiSources.find(row => row.source === 'ChatGPT').sessions, 14);
assert(!JSON.stringify(data).includes('clarity-secret'));
const sample = { date: end, platform: 'ChatGPT', prompt: '福山市で中古車を探してくれる店は？', recommended: true, cited: false, url: '', note: '' };
assert.equal(context.saveAiObservation(sample).ok, true);
assert.throws(() => context.saveAiObservation({ ...sample, note: 'secret@example.test' }), /入力/);
const bing = { start: dates[0], end, citations: 12, avgDailyCitedPages: 2.5, note: 'official UI' };
assert.equal(context.saveBingAiSnapshot(bing).ok, true);
assert.equal(context.saveBingAiSnapshot({ ...bing, citations: 14 }).ok, true);
const savedData = context.getDashboardData(7, end);
assert.equal(savedData.observations.length, 1);
assert.equal(savedData.bingSnapshots.length, 1, 'A repeated snapshot for the same range must not double-count');
assert.equal(savedData.bingSnapshots[0].citations, 14);
assert.throws(() => context.getDashboardData(8, end), /期間/);
// Emulate the private snapshot file read and hot cache. A ready-made report must not read individual source files.
const hotCache = new Map();
context.CacheService.getScriptCache = () => ({ get: key => hotCache.get(key) || null, put: (key, value) => hotCache.set(key, value) });
const blob = input => { const bytes = Buffer.from(input); return { getBytes: () => bytes, getDataAsString: () => bytes.toString('utf8') }; };
Object.assign(context.Utilities, { newBlob: blob, gzip: value => blob(zlib.gzipSync(value.getBytes())), ungzip: value => blob(zlib.gunzipSync(value.getBytes())), base64Encode: bytes => Buffer.from(bytes).toString('base64'), base64Decode: value => Buffer.from(value, 'base64') });
let directSnapshotReads = 0;
context.archiveDriveFile_ = metadata => {
  directSnapshotReads++;
  const file = [...stores.values()].flatMap(folder => folder.files).find(file => file.id === metadata.id);
  assert(file, 'Expected a private snapshot file');
  return file;
};
context.refreshDashboardSnapshots();
const savedManifest = JSON.parse(props.get(context.DASHBOARD_SNAPSHOT_KEY_));
assert.equal(typeof savedManifest.file, 'string');
assert.match(hotCache.get(context.dashboardCacheKey_(savedManifest.generation)), /^gz:/, 'The hot snapshot is compressed');
assert(savedManifest.propertyChunks > 0, 'Persist compressed viewing data outside the expiring cache');
const packedKeys = Array.from(props.keys()).filter(key => key.startsWith(context.DASHBOARD_PACKED_PREFIX_));
assert.equal(packedKeys.length, savedManifest.propertyChunks);
assert(packedKeys.every(key => props.get(key).length <= 8000));
assert.equal(props.get('CLARITY_TOKEN'), 'clarity-secret', 'Unrelated private properties must not be modified');
const originalLoadInputs = context.dashboardLoadInputs_;
context.dashboardLoadInputs_ = () => { throw new Error('Ready-made snapshots must not aggregate raw files'); };
assert.equal(context.getDashboardData(28).range.days, 28);
assert.deepEqual(Object.keys(context.getDashboardBundle().periods).sort(), ['28', '7', '90']);
assert.equal(context.getDashboardBundle().periods[28].observations, undefined, 'Period-independent data is stored only once');
assert.equal(directSnapshotReads, 0, 'Warm snapshot should not read Drive');
hotCache.clear();
assert.equal(context.getDashboardData(7).range.days, 7);
assert.equal(directSnapshotReads, 0, 'An expired cache still reads only the persisted packed snapshot');
const readTiming = {};
assert.equal(context.dashboardReadBundle_(readTiming).periods[28].range.days, 28);
assert.equal(readTiming.source, 'properties');
assert.equal(context.dashboardPackedWrite_(properties, { generation: 'oversize' }, 'gz:' + 'a'.repeat(120000)), 0, 'Do not overflow the private property store');
props.delete(packedKeys[0]);
assert.equal(context.getDashboardData(7).range.days, 7);
assert.equal(directSnapshotReads, 1, 'Cold snapshot should access only one Drive file');
assert.equal(context.getDashboardData(90).range.days, 90);
assert.equal(directSnapshotReads, 1, 'All periods share a single warmed cache entry');
assert.equal(context.dashboardInlineJson_({ text: '</script><script>&\u2028' }).includes('</script>'), false, 'Embedded JSON must not close the script element');
assert.equal(JSON.parse(context.dashboardInlineJson_({ text: '</script><script>&\u2028' })).text, '</script><script>&\u2028');
context.dashboardLoadInputs_ = originalLoadInputs;
const nextSave = context.saveAiObservation({ ...sample, prompt: '別の確認用質問' });
assert.equal(nextSave.ok, true);
assert.notEqual(JSON.parse(props.get(context.DASHBOARD_SNAPSHOT_KEY_)).generation, savedManifest.generation, 'Manual data changes refresh all snapshot pointers');
assert(packedKeys.every(key => !props.has(key)), 'Only the previous dashboard snapshot keys are removed');
assert.equal(props.get('CLARITY_TOKEN'), 'clarity-secret');
assert.equal(context.getDashboardData(28).observations.length, 2);
props.delete(context.DASHBOARD_SNAPSHOT_KEY_);
assert.equal(context.getDashboardBundle().periods[28].range.days, 28, 'A missing snapshot is rebuilt and published once');
assert(props.has(context.DASHBOARD_SNAPSHOT_KEY_));
const reportContext = { root: dashboardRoot, day: '2026-12-15' };
context.archiveDashboardReports_(reportContext);
const savedReports = dashboardRoot.folders.find(folder => folder.name === 'reports');
assert.equal(savedReports.files.length, 2);
assert.equal(JSON.parse(savedReports.files.find(file => file.name === 'monthly-2026-11.json').content).range.start, '2026-11-01');
context.archiveDashboardReports_(reportContext);
assert.equal(savedReports.files.length, 2, 'Weekly/monthly snapshots must be idempotent');
console.log('Private dashboard passed: date windows, partial coverage, AI attribution, manual observations, Bing snapshot deduplication, and period reports.');
