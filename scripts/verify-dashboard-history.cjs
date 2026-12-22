const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const archive = path.join(__dirname, 'marketing-archive');
const today = '2027-02-15';
class FixedDate extends Date {
  constructor(...args) { super(...(args.length ? args : [`${today}T03:00:00.000Z`])); }
  static now() { return new FixedDate().getTime(); }
}
const copy = value => JSON.parse(JSON.stringify(value));
const properties = new Map();
let locked = false, refreshes = 0, writes = 0, failRefresh = false, snapshot;
function newFolder() {
  return { files: [], getFilesByName(name) {
    const files = this.files.filter(file => file.name === name);
    let index = 0;
    return { hasNext: () => index < files.length, next: () => files[index++] };
  }, createFile(name, content) {
    assert(locked, 'History creation must hold the script lock');
    assert.equal(name, 'marketing_history.json');
    const file = { name, content, getBlob() { return { getDataAsString: () => this.content }; }, setContent(value) {
      assert(locked, 'History update must hold the script lock');
      if (this.failWrite) throw new Error('simulated Drive write failure');
      this.content = value; writes++;
    } };
    this.files.push(file); writes++;
    return file;
  } };
}
let exportsFolder = newFolder();
const root = {};
const context = vm.createContext({ Date: FixedDate, console: { log() {} }, MimeType: { PLAIN_TEXT: 'text/plain' },
  Utilities: { formatDate: () => today, getUuid: () => crypto.randomUUID() },
  PropertiesService: { getScriptProperties: () => ({ deleteProperty: key => properties.delete(key) }) },
  LockService: { getScriptLock: () => ({ tryLock() { if (locked) return false; locked = true; return true; }, releaseLock() { assert(locked); locked = false; } }) },
  UrlFetchApp: { fetch() { throw new Error('History must never fetch external analytics'); } }
});
for (const name of ['Code.gs', 'Dashboard.gs', 'DashboardHistory.gs']) vm.runInContext(fs.readFileSync(path.join(archive, name), 'utf8'), context, { filename: name });

const table = () => ({ available: true, issues: false, byDate: Object.create(null), invalid: Object.create(null) });
const release = '2026-12-10';
const shift = context.archiveShift_;
const pageA = '/used-cars', pageB = '/new-cars';
function measurements(date = release) {
  const input = { today, ga: table(), gaPages: table(), webPages: table(), aiPages: table(), attributed: table(), coverage: table(), actions: table() };
  for (let offset = -28; offset <= 28; offset++) {
    const day = shift(date, offset);
    const after = offset > 0;
    const a = offset === 0 ? 10000 : after ? 4 : 2, b = after ? 3 : 1;
    input.ga.byDate[day] = [{ screenPageViews: a + b + 99 }];
    input.gaPages.byDate[day] = [{ pagePath: `${pageA}/`, screenPageViews: a }, { pagePath: `${pageB}/index.html`, screenPageViews: b }, { pagePath: `${pageA}/detail`, screenPageViews: 99 }];
    input.webPages.byDate[day] = [{ page: `https://yamamoto-mycar.com${pageA}/`, impressions: after ? 20 : 10, clicks: after ? 2 : 1 }, { page: pageB, impressions: after ? 30 : 20, clicks: after ? 3 : 2 }, { page: `${pageA}/detail`, impressions: 1000, clicks: 100 }];
    input.aiPages.byDate[day] = [{ page: pageA, impressions: after ? 4 : 2 }, { page: pageB, impressions: after ? 3 : 1 }];
    input.coverage.byDate[day] = [{ complete: 1 }];
    input.attributed.byDate[day] = [{ pagePath: pageA, eventName: 'phone_dial', eventCount: after ? 3 : 1 }, { pagePath: pageB, eventName: 'directions_click', eventCount: 1 }, { pagePath: '/other', eventName: 'phone_dial', eventCount: 100 }, { pagePath: pageA, eventName: 'phone_prompt_open', eventCount: 100 }];
    input.actions.byDate[day] = [{ pagePath: pageA, eventName: 'phone_dial', eventCount: 500 }];
  }
  return input;
}
const payload = (overrides = {}) => ({ kind: 'decision', date: release, status: 'implemented', service: 'Web search', title: 'Clarify consultation scope',
  evidence: 'Public page lacked context', action: 'Clarified consultation links', hypothesis: 'More relevant visits', paths: [`${pageA}/`, `https://yamamoto-mycar.com${pageB}/index.html`, pageA], reviewDate: '2027-03-01', outcome: '', commit: 'ABCDEF012', ...overrides });
const read = () => context.dashboardHistoryInput_(exportsFolder, today);
const resultFor = (input = measurements(), rows = read().rows) => copy(context.dashboardHistory_({ ...input, historyStore: { rows, error: false } }));
const metric = (impact, label) => impact.rows.find(row => row.label.includes(label));
const pair = row => [row.before, row.after];
const observed = row => [row.beforeObserved, row.afterObserved];
context.dashboardExports_ = () => exportsFolder;
context.dashboardRoot_ = () => root;
context.dashboardLoadInputs_ = () => ({ ...measurements(), historyStore: read() });
context.dashboardRefreshSnapshots_ = (actualRoot, input) => {
  assert.equal(actualRoot, root);
  assert(locked, 'Refresh must remain under the write lock');
  assert(!properties.has(context.DASHBOARD_SNAPSHOT_KEY_), 'Invalidate prior bundle before refresh');
  assert.deepEqual(copy(input.historyStore.rows), copy(read().rows), 'Refresh must see persisted history');
  refreshes++;
  if (failRefresh) throw new Error('simulated refresh failure');
  snapshot = resultFor(input, input.historyStore.rows);
  properties.set(context.DASHBOARD_SNAPSHOT_KEY_, 'new manifest');
};

assert.equal(read().error, false);
assert.deepEqual(copy(read().rows), []);
assert.equal(exportsFolder.files.length, 0, 'A read never creates or seeds history');
assert.deepEqual(resultFor().history, []);
assert.deepEqual(resultFor().impacts, []);
assert.equal(context.dashboardHistoryInput_(null, today).error, true);
properties.set(context.DASHBOARD_SNAPSHOT_KEY_, 'old manifest');
const first = context.saveMarketingDecision(payload());
assert.equal(first.ok, true);
assert.equal(writes, 1);
assert.equal(refreshes, 1);
assert.equal(snapshot.history[0].id, first.id);
const saved = copy(read().rows[0]);
assert.deepEqual(saved.paths, [pageA, pageB]);
assert.equal(saved.evidence, payload().evidence);
assert.equal(saved.action, payload().action);
assert.equal(saved.hypothesis, payload().hypothesis);
assert.equal(saved.commit, 'abcdef012');
assert.equal(saved.reviewDate, '2027-03-01');
assert.equal(saved.recordedAt, new FixedDate().toISOString());
assert.equal(Object.keys(saved).length, 15, 'Persist exactly the server record contract');

const impact = snapshot.impacts[0];
assert.deepEqual([impact.windowDays, impact.preStart, impact.preEnd, impact.postStart, impact.postEnd], [28, '2026-11-12', '2026-12-09', '2026-12-11', '2027-01-07']);
assert.equal(impact.status, 'ok');
assert.deepEqual(pair(metric(impact, 'ページ閲覧')), [84, 196]);
assert.deepEqual(pair(metric(impact, '検索表示')), [840, 1400]);
assert.deepEqual(pair(metric(impact, '検索クリック')), [84, 140]);
assert.deepEqual(pair(metric(impact, '生成AI表示')), [84, 196]);
assert.deepEqual(pair(metric(impact, '高意向行動')), [56, 112]);
for (const row of impact.rows) assert.deepEqual(observed(row), pair(row));
assert.match(impact.note, /因果関係/);

// A missing GSC page, including one of several target paths, is not zero.
const sparse = measurements();
const beforeDay = shift(release, -2), anotherBefore = shift(release, -3), afterDay = shift(release, 2);
sparse.webPages.byDate[beforeDay] = sparse.webPages.byDate[beforeDay].filter(row => row.page !== pageB);
delete sparse.webPages.byDate[anotherBefore];
for (let offset = 1; offset <= 28; offset++) {
  const day = shift(release, offset);
  sparse.webPages.byDate[day] = sparse.webPages.byDate[day].filter(row => row.page !== pageB);
}
delete sparse.aiPages.byDate[afterDay];
const sparseImpact = resultFor(sparse).impacts[0];
assert.equal(sparseImpact.status, 'partial');
assert.deepEqual(pair(metric(sparseImpact, '検索表示')), [null, null]);
assert.deepEqual(observed(metric(sparseImpact, '検索表示')), [790, 560]);
assert.deepEqual(observed(metric(sparseImpact, '検索クリック')), [79, 56]);
assert.deepEqual(pair(metric(sparseImpact, '生成AI表示')), [84, null]);
assert.deepEqual(observed(metric(sparseImpact, '生成AI表示')), [84, 189]);
assert.match(metric(sparseImpact, '検索表示').note, /下限参考値/);

const noData = resultFor({ today }).impacts[0];
assert.equal(noData.status, 'unavailable');
for (const row of noData.rows) {
  assert.deepEqual(pair(row), [null, null]);
  assert.deepEqual(observed(row), [null, null]);
}
const onlyZero = { today, webPages: table() };
onlyZero.webPages.byDate[beforeDay] = [{ page: pageA, impressions: 0, clicks: 0 }];
const onlyZeroImpact = resultFor(onlyZero).impacts[0];
assert.equal(onlyZeroImpact.status, 'partial');
assert.deepEqual(pair(metric(onlyZeroImpact, '検索表示')), [null, null]);
assert.deepEqual(observed(metric(onlyZeroImpact, '検索表示')), [0, null]);

const zeros = measurements();
zeros.gaPages.byDate[beforeDay] = [{ pagePath: '/other', screenPageViews: 99 }];
zeros.ga.byDate[beforeDay] = [{ screenPageViews: 99 }];
zeros.ga.byDate[afterDay] = [{ screenPageViews: 0 }];
delete zeros.gaPages.byDate[afterDay];
zeros.webPages.byDate[beforeDay] = [{ page: pageA, impressions: 0, clicks: 0 }, { page: pageB, impressions: 0, clicks: 0 }];
delete zeros.attributed.byDate[afterDay];
const zeroImpact = resultFor(zeros).impacts[0];
assert.deepEqual(pair(metric(zeroImpact, 'ページ閲覧')), [81, 189]);
assert.deepEqual(pair(metric(zeroImpact, '検索表示')), [810, 1400]);
assert.deepEqual(pair(metric(zeroImpact, '高意向行動')), [56, 108]);

const incomplete = measurements();
incomplete.gaPages.byDate[beforeDay].pop();
incomplete.webPages.invalid[afterDay] = true;
incomplete.aiPages.byDate[afterDay][0].impressions = null;
delete incomplete.coverage.byDate[afterDay];
const incompleteImpact = resultFor(incomplete).impacts[0];
assert.deepEqual(pair(metric(incompleteImpact, 'ページ閲覧')), [null, 196]);
assert.deepEqual(observed(metric(incompleteImpact, 'ページ閲覧')), [81, 196]);
assert.deepEqual(pair(metric(incompleteImpact, '検索表示')), [840, null]);
assert.deepEqual(observed(metric(incompleteImpact, '検索表示')), [840, 1350]);
assert.deepEqual(observed(metric(incompleteImpact, '生成AI表示')), [84, 192]);
assert.deepEqual(pair(metric(incompleteImpact, '高意向行動')), [56, null]);
assert.deepEqual(observed(metric(incompleteImpact, '高意向行動')), [56, 108]);

const pending = resultFor({ ...measurements(), today: '2026-12-21' }).impacts[0];
assert.equal(pending.status, 'pending');
assert.equal(metric(pending, 'ページ閲覧').after, null);
assert.equal(metric(pending, 'ページ閲覧').afterObserved, 56, 'Only days through the three-day cutoff may contribute');
const phase = resultFor(measurements('2026-05-18'), [{ ...saved, date: '2026-05-18' }]).impacts[0];
assert.deepEqual(pair(metric(phase, '生成AI表示')), [null, 196]);
assert.deepEqual(observed(metric(phase, '生成AI表示')), [null, 196]);
assert.deepEqual(pair(metric(phase, '高意向行動')), [null, null]);
assert.deepEqual(observed(metric(phase, '高意向行動')), [null, null]);
const actionPhase = resultFor(measurements('2026-11-09'), [{ ...saved, date: '2026-11-09' }]).impacts[0];
assert.deepEqual(pair(metric(actionPhase, '高意向行動')), [null, 112]);
assert.deepEqual(observed(metric(actionPhase, '高意向行動')), [null, 112]);

const review = context.saveMarketingDecision(payload({ kind: 'review', status: 'reviewed', date: '2026-12-30', title: 'Check observed changes', relatedId: first.id, paths: [], outcome: 'Insufficient evidence for causation' }));
const revision = context.saveMarketingDecision(payload({ status: 'monitoring', date: '2027-01-01', relatedId: first.id }));
context.saveMarketingDecision(payload({ status: 'planned', title: 'Future work' }));
context.saveMarketingDecision(payload({ title: 'Unspecified pages', paths: [] }));
assert.notEqual(review.id, revision.id);
assert.deepEqual(copy(read().rows[0]), saved, 'Reviews and revisions cannot alter the original');
assert.equal(read().rows[1].relatedId, first.id);
assert.equal(read().rows[1].outcome, 'Insufficient evidence for causation');
assert.deepEqual(snapshot.impacts.map(row => row.id), [first.id]);
assert.deepEqual(resultFor(measurements(), [{ ...saved, kind: 'review', relatedId: first.id }]).impacts, [], 'A review date is not a second release date');

const unchanged = exportsFolder.files[0].content;
const beforeInvalid = refreshes;
for (const bad of [
  { kind: 'other' }, { status: 'done' }, { date: '2027-02-16' }, { date: '2026-02-30' }, { date: '20261201' }, { reviewDate: 'invalid' },
  { title: ' ' }, { service: '' }, { action: {} }, { title: 'x'.repeat(181) }, { evidence: '<img src=x>' }, { evidence: '&amp;lt;script&amp;gt;' },
  { evidence: 'person@example.test' }, { evidence: '０９０-１２３４-５６７８' }, { evidence: 'Bearer abc' }, { action: 'API key: private-value' },
  { evidence: 'https://yamamoto-mycar.com/?lookup=private' }, { evidence: 'data:text/html;base64,abc' }, { commit: 'https://example.test/commit/abc' },
  { paths: ['/api/feedback'] }, { paths: ['/used-cars?x=private'] }, { paths: ['/used-cars#x'] }, { paths: ['https://unrelated.example/'] },
  { paths: ['/public/*'] }, { paths: ['/public/../used-cars'] }, { paths: 'not an array' }, { paths: Array(21).fill('/') },
  { kind: 'review', relatedId: '' }, { relatedId: crypto.randomUUID() }, { relatedId: 'not an ID' }, { id: crypto.randomUUID() }, { recordedAt: today }, { customer: 'not a ledger field' }
]) assert.throws(() => context.saveMarketingDecision(payload(bad)));
assert.equal(exportsFolder.files[0].content, unchanged);
assert.equal(refreshes, beforeInvalid);

// Import is an all-or-nothing append; duplicate keys skip within a seed and on replay.
const seed = [payload({ date: '2026-10-20', title: 'Verified historical decision', paths: [], outcome: 'No comparable measurements' }), payload({ title: 'Second historical record', commit: 'abcdef123' })];
const beforeSeed = refreshes, writesBeforeSeed = writes;
const seedResult = context.dashboardImportHistory_([seed[0], seed[0], seed[1], payload()]);
assert.deepEqual(copy(seedResult), { added: 2, total: 7 });
assert.equal(refreshes, beforeSeed + 1);
assert.equal(writes, writesBeforeSeed + 1);
const seedContent = exportsFolder.files[0].content;
assert.deepEqual(copy(context.dashboardImportHistory_(seed)), { added: 0, total: 7 });
assert.equal(exportsFolder.files[0].content, seedContent);
assert.equal(refreshes, beforeSeed + 1);
assert.throws(() => context.dashboardImportHistory_([payload({ title: 'Would otherwise be added' }), payload({ relatedId: crypto.randomUUID() })]));
assert.equal(exportsFolder.files[0].content, seedContent);
assert.throws(() => context.dashboardImportHistory_([seed[0], payload({ evidence: '<script>' })]));
assert.equal(exportsFolder.files[0].content, seedContent);

locked = true;
assert.throws(() => context.saveMarketingDecision(payload()));
assert.throws(() => context.dashboardImportHistory_(seed));
assert.equal(exportsFolder.files[0].content, seedContent);
locked = false;
const persistedFile = exportsFolder.files[0];
persistedFile.failWrite = true;
assert.throws(() => context.saveMarketingDecision(payload()));
assert.equal(locked, false);
assert.equal(refreshes, beforeSeed + 1);
persistedFile.failWrite = false;
const validRows = JSON.parse(seedContent);
for (const invalid of ['{', JSON.stringify({ rows: validRows }), JSON.stringify([...validRows, validRows[0]]), JSON.stringify([{ ...saved, relatedId: crypto.randomUUID() }]), JSON.stringify([{ ...saved, evidence: '<script>' }]), JSON.stringify([{ ...saved, recordedAt: 'unknown' }]), JSON.stringify([{ ...saved, unknown: 'extra' }])]) {
  persistedFile.content = invalid;
  assert.equal(read().error, true);
  const report = copy(context.dashboardHistory_({ today, historyStore: read() }));
  assert.equal(report.historyStatus.status, 'partial');
  assert.deepEqual(report.history, []);
  assert.throws(() => context.saveMarketingDecision(payload()));
  assert.throws(() => context.dashboardImportHistory_(seed));
  assert.equal(persistedFile.content, invalid, 'Invalid archive must not be replaced');
  assert.equal(locked, false);
}
persistedFile.content = seedContent;
exportsFolder.files.push({ ...persistedFile });
assert.equal(read().error, true, 'Ambiguous Drive files are not silently selected');
assert.throws(() => context.saveMarketingDecision(payload()));
exportsFolder.files.pop();
failRefresh = true;
const refreshFailure = context.saveMarketingDecision(payload({ title: 'Durable despite refresh failure' }));
assert.equal(refreshFailure.ok, true);
assert.equal(read().rows.at(-1).id, refreshFailure.id);
assert.equal(properties.has(context.DASHBOARD_SNAPSHOT_KEY_), false);
assert.equal(locked, false);
failRefresh = false;

const many = Array.from({ length: 75 }, (_, i) => payload({ title: `Bounded fixture ${i}` }));
context.dashboardImportHistory_(many);
const bounded = resultFor();
assert.equal(bounded.history.length, 60);
assert.equal(bounded.impacts.length, 20);
assert.equal(read().rows.length, 83, 'The durable file must keep records outside the display caps');
assert.equal(bounded.history[0].id, revision.id, 'Sort by effective date, latest first');
assert.equal(bounded.impacts[0].title, many.at(-1).title, 'Break equal-date ties by append order');

// Optional private baseline validation; deliberately do not print entries, metric values, or counts.
const baseline = path.join(__dirname, '..', 'reports', 'marketing-archive-bootstrap', 'decision-baseline-2026-12-22.json');
if (fs.existsSync(baseline)) {
  let entries;
  try { entries = JSON.parse(fs.readFileSync(baseline, 'utf8')); }
  catch { throw new Error('Private baseline is not valid JSON'); }
  assert(Array.isArray(entries), 'Private baseline must be a payload array');
  for (const entry of entries) context.dashboardHistoryRecord_(entry, '2026-12-22');
  exportsFolder = newFolder();
  const imported = context.dashboardImportHistory_(entries);
  assert(imported.added === entries.length && imported.total === entries.length, 'Private baseline failed unique-key import');
  const replay = context.dashboardImportHistory_(entries);
  assert(replay.added === 0 && replay.total === imported.total && !read().error, 'Private baseline is not replay-safe');
  console.log('Private baseline validation passed (no contents printed).');
}
console.log('Dashboard history passed: append-only and linked records, safe import, locking, durable refresh, bounded display, exact windows, coverage, and observed-only totals.');
