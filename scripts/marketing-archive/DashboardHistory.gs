/* Private, owner-only archive. Install alongside Dashboard.gs; never expose the import as an RPC. */
var DASHBOARD_HISTORY_ = 'marketing_history.json';
var DASHBOARD_HISTORY_FIELDS_ = ['kind', 'date', 'status', 'service', 'title', 'evidence', 'action', 'hypothesis', 'paths', 'reviewDate', 'relatedId', 'outcome', 'commit'];
var DASHBOARD_HISTORY_WINDOW_ = 28;

function dashboardHistoryText_(value, limit, required) {
  var text = dashboardText_(value, limit, required);
  // Also screen common encoded/full-width contact details and credential formats.
  // Free text must still be entered without customer names or other identifying details.
  var normalized = text.normalize('NFKC');
  if (dashboardSensitive_(normalized) || /[<>]|&(?:amp;)*(?:lt|gt|#0*60|#0*62|#x0*3[ce]);|(?:javascript|vbscript)\s*:|data\s*:\s*text\/html/i.test(normalized) ||
      /\b(?:api[_ -]?key|authorization|secret|token|password|credential)["']?\s*[:=]|\b(?:AIza[\w-]{35}|gh[pousr]_[\w-]+|github_pat_[\w-]+|sk-[\w-]{16,}|xox[baprs]-[\w-]+|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/i.test(normalized) ||
      /https?:\/\/[^\s]*(?:[?#]|@)/i.test(normalized)) throw new Error('個人情報・認証情報・HTML・クエリ付きURLは保存できません。');
  return text;
}

function dashboardHistoryDate_(value, today, optional) {
  if (optional && (value == null || value === '')) return '';
  var date = dashboardDate_(value);
  if (!date || date !== value || (!optional && date > today)) throw new Error('日付はYYYY-MM-DD形式で指定してください。実施・判断・評価日は未来にできません。');
  return date;
}

function dashboardHistoryId_(value, optional) {
  if (optional && (value == null || value === '')) return '';
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value)) throw new Error('関連記録IDが不正です。');
  return value;
}

function dashboardHistoryRecord_(input, today) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(function(key) { return DASHBOARD_HISTORY_FIELDS_.indexOf(key) < 0; })) throw new Error('履歴の項目が不正です。');
  if (['decision', 'review'].indexOf(input.kind) < 0 || ['planned', 'implemented', 'monitoring', 'hold', 'no-change', 'reviewed'].indexOf(input.status) < 0) throw new Error('記録の種類・状態を確認してください。');
  var paths = input.paths == null ? [] : input.paths;
  if (!Array.isArray(paths) || paths.length > 20) throw new Error('対象ページは20件以内で指定してください。');
  paths = Array.from(new Set(Array.from(paths, function(value) {
    var text = dashboardHistoryText_(value, 250, true);
    var path = dashboardPagePath_(text);
    if (!path || /[?#]/.test(text)) throw new Error('対象はクエリ・フラグメントのない公開サイトの個別パスで指定してください。');
    return path;
  })));
  var relatedId = dashboardHistoryId_(input.relatedId, true);
  if (input.kind === 'review' && !relatedId) throw new Error('評価には関連する既存記録を指定してください。');
  var commit = input.commit == null ? '' : input.commit;
  if (typeof commit !== 'string' || (commit !== '' && !/^[a-f0-9]{7,64}$/i.test(commit))) throw new Error('コミットはハッシュのみで指定してください。');
  return { kind: input.kind, date: dashboardHistoryDate_(input.date, today, false), status: input.status,
    service: dashboardHistoryText_(input.service, 80, true), title: dashboardHistoryText_(input.title, 180, true),
    evidence: dashboardHistoryText_(input.evidence, 1000, false), action: dashboardHistoryText_(input.action, 1000, false),
    hypothesis: dashboardHistoryText_(input.hypothesis, 1000, false), paths: paths,
    reviewDate: dashboardHistoryDate_(input.reviewDate, today, true), relatedId: relatedId,
    outcome: dashboardHistoryText_(input.outcome, 1000, false), commit: commit.toLowerCase() };
}

// Only app-created canonical records are accepted. A damaged/ambiguous file is never replaced.
function dashboardHistoryInput_(exports, today) {
  try {
    var file = dashboardFile_(exports, DASHBOARD_HISTORY_);
    if (!file) return { rows: [], file: null, error: !exports };
    var rows = JSON.parse(file.getBlob().getDataAsString('UTF-8'));
    if (!Array.isArray(rows)) throw new Error('Invalid history format');
    var ids = new Set();
    rows.forEach(function(row) {
      if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).some(function(key) { return key !== 'id' && key !== 'recordedAt' && DASHBOARD_HISTORY_FIELDS_.indexOf(key) < 0; })) throw new Error('Invalid history row');
      var id = dashboardHistoryId_(row.id, false);
      if (ids.has(id) || typeof row.recordedAt !== 'string' || !isFinite(Date.parse(row.recordedAt)) || new Date(row.recordedAt).toISOString() !== row.recordedAt) throw new Error('Invalid history metadata');
      var payload = Object.assign({}, row);
      delete payload.id;
      delete payload.recordedAt;
      var record = dashboardHistoryRecord_(payload, today);
      if (DASHBOARD_HISTORY_FIELDS_.some(function(key) { return JSON.stringify(payload[key]) !== JSON.stringify(record[key]); }) || (record.relatedId && !ids.has(record.relatedId))) throw new Error('Invalid stored history');
      ids.add(id);
    });
    return { rows: rows, file: file, error: false };
  } catch (error) { return { rows: [], file: null, error: true }; }
}

function dashboardHistoryKey_(record) {
  return JSON.stringify([record.date, record.kind, record.title, record.commit]);
}

function dashboardHistoryAppend_(entries, dedupe) {
  if (!Array.isArray(entries)) throw new Error('履歴の配列を指定してください。');
  var today = archiveDate_(new Date(), ARCHIVE_ZONE);
  var records = Array.from(entries, function(entry) { return dashboardHistoryRecord_(entry, today); });
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) throw new Error('集計中です。少し待ってから保存してください。');
  try {
    var folder;
    try { folder = dashboardExports_(); } catch (error) { throw new Error('既存履歴を読み取れないため保存できません。'); }
    var store = dashboardHistoryInput_(folder, today);
    if (store.error) throw new Error('既存履歴を読み取れないため保存できません。');
    var rows = store.rows.slice();
    var ids = new Set(rows.map(function(row) { return row.id; }));
    var keys = new Set(rows.map(dashboardHistoryKey_));
    var added = 0, id = '';
    records.forEach(function(record) {
      if (record.relatedId && !ids.has(record.relatedId)) throw new Error('関連記録が既存履歴にありません。');
      var key = dashboardHistoryKey_(record);
      if (dedupe && keys.has(key)) return;
      id = dashboardHistoryId_(Utilities.getUuid(), false);
      if (ids.has(id)) throw new Error('記録IDの生成に失敗しました。');
      ids.add(id);
      keys.add(key);
      rows.push(Object.assign({ id: id }, record, { recordedAt: new Date().toISOString() }));
      added++;
    });
    if (added) {
      try {
        var content = JSON.stringify(rows, null, 2);
        if (store.file) store.file.setContent(content);
        else store.file = folder.createFile(DASHBOARD_HISTORY_, content, MimeType.PLAIN_TEXT);
      } catch (error) { throw new Error('履歴を保存できませんでした。'); }
      // Save first, then invalidate/rebuild the rolling bundle; a refresh failure must not invite a duplicate save.
      try {
        PropertiesService.getScriptProperties().deleteProperty(DASHBOARD_SNAPSHOT_KEY_);
        var input = dashboardLoadInputs_();
        if (!input.historyStore || input.historyStore.error) {
          input.historyStore = { rows: rows, file: store.file, error: false };
          input.historyComputed = dashboardHistory_(input);
        }
        dashboardRefreshSnapshots_(dashboardRoot_(), input);
      } catch (error) { console.log('Marketing history saved; dashboard snapshot refresh deferred.'); }
    }
    return { added: added, total: rows.length, id: id };
  } finally { lock.releaseLock(); }
}

function saveMarketingDecision(payload) {
  var result = dashboardHistoryAppend_([payload], false);
  return { ok: true, id: result.id };
}

// One-time editor-only seed: pass verified, owner-reviewed payloads (no raw customer data).
// date + kind + title + commit is the stable key; reruns skip it, never edit earlier rows.
// A review must reference an existing ID; a historical decision can instead carry an outcome note.
// Never invent release dates, affected paths, or past measurements to fill gaps.
function dashboardImportHistory_(entries) {
  var result = dashboardHistoryAppend_(entries, true);
  return { added: result.added, total: result.total };
}

function dashboardHistoryPathTotal_(rows, dimension, field, paths, predicate) {
  if (rows === null) return null;
  return dashboardSumRows_(rows, field, function(row) {
    return paths.has(dashboardPagePath_(row[dimension])) && (!predicate || predicate(row));
  });
}

function dashboardHistorySearchDay_(table, day, field, paths) {
  var rows = table && dashboardRows_(table, day);
  if (!rows) return { value: null, observed: null };
  var seen = new Set(), sum = 0, valid = true;
  rows.forEach(function(row) {
    var value = row[field];
    if (!Number.isSafeInteger(value) || value < 0) { valid = false; return; }
    var path = dashboardPagePath_(row.page);
    if (paths.has(path)) { seen.add(path); sum += value; }
  });
  var observed = seen.size && Number.isSafeInteger(sum) ? sum : null;
  return { value: valid && seen.size === paths.size ? observed : null, observed: observed };
}

function dashboardHistoryMetrics_(input, paths) {
  function search(table, field, day) {
    return dashboardHistorySearchDay_(table, day, field, paths);
  }
  var actionStart = DASHBOARD_HIGH_INTENT_.map(function(event) { return DASHBOARD_ACTION_START_[event]; }).filter(Boolean).sort().pop();
  return [
    { label: 'GA4 ページ閲覧', note: '対象パスのPV。日別全PVと照合できた日は対象行がなくてもゼロ。直近値は遡及修正あり。', get: function(day) {
      return input.gaPages && input.ga ? dashboardHistoryPathTotal_(dashboardCoveredGaRows_(input.gaPages, input.ga, day, 'screenPageViews'), 'pagePath', 'screenPageViews', paths) : null;
    } },
    { label: 'GSC 検索表示', note: 'Web検索全体のページ別表示（生成AIを含む）。APIで省略された対象行はゼロとみなさない。', get: function(day) { return search(input.webPages, 'impressions', day); } },
    { label: 'GSC 検索クリック', note: '対象ページの検索クリック。訪問や相談とは別。対象行の欠測は不明。', get: function(day) { return search(input.webPages, 'clicks', day); } },
    { label: 'GSC 生成AI表示', note: 'Web検索全体の内数。計測開始（2026-05-18）より前および対象行の欠測は不明。引用・推薦数ではない。', get: function(day) {
      return day < '2026-05-18' ? null : search(input.aiPages, 'impressions', day);
    } },
    { label: 'GA4 高意向行動', note: '対象パスの高意向イベント回数。全対象イベントの計測開始（' + actionStart + '）以降かつ明示coverageのある日だけ。旧行動CSVでゼロを補わない。成立した相談・来店・成約数ではない。', get: function(day) {
      var table = input.attributed;
      if (day < actionStart || !table || !table.available || table.invalid[day] || !input.coverage || dashboardDaily_(input.coverage, day, 'complete') !== 1) return null;
      var rows = table.byDate[day] || [];
      if (dashboardSumRows_(rows, 'eventCount') === null) return null;
      return dashboardHistoryPathTotal_(rows, 'pagePath', 'eventCount', paths, function(row) { return DASHBOARD_HIGH_INTENT_.indexOf(row.eventName) >= 0; });
    } }
  ];
}

function dashboardHistoryPeriod_(dates, cutoff, metric) {
  var data = dates.map(function(day) {
    var result = day <= cutoff ? metric.get(day) : null;
    return result !== null && typeof result === 'object' ? result : { value: result, observed: result };
  });
  var complete = dashboardTotal_(data, function(day) { return day.value; });
  var observed = dashboardTotal_(data, function(day) { return day.observed; });
  return { value: complete.value, covered: complete.covered, observed: observed.observed, observedDays: observed.covered };
}

function dashboardHistoryImpact_(record, input, cutoff) {
  var windowDays = DASHBOARD_HISTORY_WINDOW_;
  var preStart = archiveShift_(record.date, -windowDays), preEnd = archiveShift_(record.date, -1);
  var postStart = archiveShift_(record.date, 1), postEnd = archiveShift_(record.date, windowDays);
  var pre = dashboardDates_(preStart, windowDays), post = dashboardDates_(postStart, windowDays);
  var anyCovered = false;
  var rows = dashboardHistoryMetrics_(input, new Set(record.paths)).map(function(metric) {
    var before = dashboardHistoryPeriod_(pre, cutoff, metric), after = dashboardHistoryPeriod_(post, cutoff, metric);
    if (before.observedDays || after.observedDays) anyCovered = true;
    return { label: metric.label, before: before.value, after: after.value, beforeObserved: before.observed, afterObserved: after.observed,
      note: metric.note + ' 全対象確認 実施前' + before.covered + '/' + windowDays + '日・実施後' + after.covered + '/' + windowDays + '日。取得分あり 前' + before.observedDays + '/' + windowDays + '日・後' + after.observedDays + '/' + windowDays + '日。欠測時の観測合計は取得分のみの下限参考値であり、期間合計・増減率の比較には使用できません。' };
  });
  var pending = postEnd > cutoff;
  var status = pending ? 'pending' : rows.every(function(row) { return row.before !== null && row.after !== null; }) ? 'ok' : anyCovered ? 'partial' : 'unavailable';
  return { id: record.id, title: record.title, date: record.date, paths: record.paths.slice(), windowDays: windowDays,
    preStart: preStart, preEnd: preEnd, postStart: postStart, postEnd: postEnd, status: status, rows: rows,
    note: '実施日を除く前後各28日、対象パスの合計。確定対象目安は' + cutoff + '。' + (pending ? '実施後の集計期間はまだ未確定です。' : '') + ' 全日が確認できない側は不明。ページ別GSCは取得できた行のみであり、季節性・他施策・計測差・API制限等の影響を分離できないため、因果関係は示しません。' };
}

// Dashboard load/build hooks: historyStore: dashboardHistoryInput_(exports, today),
// then merge dashboardHistory_(input) into the report (period-independent).
function dashboardHistory_(input) {
  var store = input.historyStore;
  var records = !store || store.error ? [] : store.rows;
  var sorted = records.slice().reverse().sort(function(a, b) { return dashboardCompare_(b.date, a.date); });
  var cutoff = archiveShift_(input.today, -3);
  var impacts = sorted.filter(function(record) {
    // A review date is not a release date, even if it describes completed work.
    return record.kind === 'decision' && record.status === 'implemented' && dashboardDate_(record.date) === record.date && record.date <= input.today &&
      Array.isArray(record.paths) && record.paths.length > 0 && record.paths.every(function(path) { return dashboardPagePath_(path) === path; });
  }).slice(0, 20).map(function(record) { return dashboardHistoryImpact_(record, input, cutoff); });
  return { history: sorted.slice(0, 60), impacts: impacts,
    historyStatus: { name: 'マーケティング判断・評価履歴', status: !store ? 'unavailable' : store.error ? 'partial' : 'manual',
      note: !store || store.error ? '保存済み履歴を確認できません。' : '手動記録・取込済み履歴 ' + records.length + '件。最新60件・実施前後比較20件まで表示。全履歴は非公開のDriveに保持し、修正・評価も追記します。' } };
}
