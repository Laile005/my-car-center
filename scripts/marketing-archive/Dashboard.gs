/* Deploy this web app only as the owner, access MYSELF. Never enable public/domain access. */
var DASHBOARD_OBSERVATIONS_ = 'ai_observations.json';
var DASHBOARD_BING_ = 'bing_ai_snapshots.csv';
var DASHBOARD_BING_HEADERS_ = ['start', 'end', 'citations', 'avgDailyCitedPages', 'note'];
var DASHBOARD_PERIODS_ = [7, 28, 90];
var DASHBOARD_SNAPSHOT_KEY_ = 'DASHBOARD_SNAPSHOT_MANIFEST_V3';
var DASHBOARD_PACKED_PREFIX_ = 'DASHBOARD_PACKED_V3_';
var DASHBOARD_PACKED_CHUNK_ = 8000;
var DASHBOARD_PACKED_LIMIT_ = 120000;
var DASHBOARD_SAMPLE_LIMIT_ = 1000;
// Compare both periods on the same definition. Used-car calls are already counted by phone_dial.
var DASHBOARD_HIGH_INTENT_ = ['phone_dial', 'directions_click', 'goo_net_click', 'new_car_consultation_click', 'indeed_apply_click', 'recruit_form_submit_success'];
var DASHBOARD_USED_CAR_SPLIT_ = '2026-12-26';
var DASHBOARD_ACTION_START_ = { directions_click: '2026-11-09', used_car_consultation_click: '2026-10-04', new_car_consultation_click: '2026-10-04' };
var DASHBOARD_GROUPS_ = [
  ['電話発信リンク', ['phone_dial'], '発信リンクのクリック。通話成立ではない。'],
  ['電話番号案内', ['phone_prompt_open'], '番号案内を開いた回数。発信と別。'],
  ['地図リンク', ['directions_click'], '地図へのクリック。実来店ではない。'],
  ['中古車・相談の流れ', ['used_car_flow_click'], 'ページ内の案内や記事からの移動。電話ではありません。', DASHBOARD_USED_CAR_SPLIT_],
  ['中古車・電話相談ボタン', ['used_car_phone_click'], '電話相談ボタンのクリック。PCでの番号表示を含みます。', DASHBOARD_USED_CAR_SPLIT_],
  ['中古車・発信操作', ['used_car_phone_dial'], '中古車相談から発信リンクを押した回数。全体の電話発信リンクの内数。通話成立は不明です。', DASHBOARD_USED_CAR_SPLIT_],
  ['中古車・旧合算（内訳不明）', ['used_car_consultation_click'], '旧計測の案内と電話の合算。過去分は振り分けず、問い合わせには数えません。'],
  ['新車・相談リンク', ['new_car_consultation_click'], '新車相談リンクのクリック。'],
  ['グーネット遷移', ['goo_net_click'], '外部の在庫・販売情報へのクリック。'],
  ['Indeed応募リンク', ['indeed_apply_click'], '外部求人へのクリック。応募完了ではない。'],
  ['採用フォーム送信成功', ['recruit_form_submit_success'], '送信成功イベント。採用人数ではない。']
];

function doGet() {
  // The existing project has other privileged public functions; MYSELF is mandatory.
  var started = Date.now(), timing = {};
  var template = HtmlService.createTemplateFromFile('Dashboard');
  var initialData = dashboardInlineJson_(dashboardReadBundle_(timing));
  template.initialData = initialData;
  var page = template.evaluate().setTitle('山本マイカー | 集客ダッシュボード');
  console.log(JSON.stringify({ operation: 'dashboard-view', source: timing.source || 'missing', readMs: timing.readMs || 0, totalMs: Date.now() - started, jsonChars: initialData.length }));
  return page;
}

function getDashboardData(days, periodEnd) {
  if (typeof days === 'string' && /^(7|28|90)$/.test(days)) days = Number(days);
  if (DASHBOARD_PERIODS_.indexOf(days) < 0 && !(periodEnd && [29, 30, 31].indexOf(days) >= 0)) throw new Error('期間は7・28・90日から選択してください。');
  if (!periodEnd) {
    var bundle = getDashboardBundle();
    return Object.assign({}, bundle.shared, bundle.periods[days]);
  }
  return dashboardBuildData_(days, periodEnd, dashboardLoadInputs_());
}

function getDashboardBundle() {
  var saved = dashboardReadBundle_();
  if (saved) return saved;
  // A missing snapshot is repaired once, not recomputed at every page view.
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) throw new Error('集計中です。少し待ってから再読み込みしてください。');
  try {
    saved = dashboardReadBundle_();
    if (saved) return saved;
    return dashboardRefreshSnapshots_(dashboardRoot_(), dashboardLoadInputs_(), true).bundle;
  } finally { lock.releaseLock(); }
}

function getDashboardBrief(days) {
  var data = getDashboardData(days || 28);
  return data.analysisBrief || dashboardAnalysisBrief_(data);
}

function dashboardInlineJson_(data) {
  return JSON.stringify(data || null).replace(/[<>&\u2028\u2029]/g, function(ch) {
    return '\\u' + ('0000' + ch.charCodeAt(0).toString(16)).slice(-4);
  });
}

function dashboardCacheKey_(generation) { return 'dashboard-v3:' + generation; }

function dashboardPackContent_(content) {
  try {
    if (typeof Utilities.gzip === 'function') return 'gz:' + Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(content, 'application/json')).getBytes());
  } catch (error) { /* Retain the uncompressed Drive copy. */ }
  return content;
}

function dashboardUnpackContent_(packed) {
  try {
    if (packed && packed.indexOf('gz:') === 0) return Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(packed.slice(3)), 'application/gzip')).getDataAsString('UTF-8');
    return packed;
  } catch (error) { return null; }
}

function dashboardCachePut_(key, content, packed) {
  try {
    CacheService.getScriptCache().put(key, packed || dashboardPackContent_(content), 21600);
  }
  catch (error) { /* The persistent snapshot remains available on a cache miss or size limit. */ }
}

function dashboardCacheGet_(key) {
  try {
    return dashboardUnpackContent_(CacheService.getScriptCache().get(key));
  } catch (error) { return null; }
}

function dashboardPackedKey_(generation, index) { return DASHBOARD_PACKED_PREFIX_ + generation + '_' + index; }

function dashboardPackedRead_(properties, manifest) {
  var count = manifest.propertyChunks;
  if (!Number.isInteger(count) || count < 1 || count > Math.ceil(DASHBOARD_PACKED_LIMIT_ / DASHBOARD_PACKED_CHUNK_)) return null;
  var chunks = [];
  for (var i = 0; i < count; i++) {
    var chunk = properties[dashboardPackedKey_(manifest.generation, i)];
    if (typeof chunk !== 'string' || !chunk || chunk.length > DASHBOARD_PACKED_CHUNK_) return null;
    chunks.push(chunk);
  }
  return dashboardUnpackContent_(chunks.join(''));
}

function dashboardPackedWrite_(props, manifest, packed) {
  // The property store is shared with credentials. Cap size and retain Drive as the durable fallback.
  if (packed.indexOf('gz:') !== 0 || packed.length > DASHBOARD_PACKED_LIMIT_) return 0;
  try {
    var existing = props.getProperties(), values = {}, count = Math.ceil(packed.length / DASHBOARD_PACKED_CHUNK_);
    if (Utilities.newBlob(JSON.stringify(existing)).getBytes().length + packed.length + count * 150 > 400000) return 0;
    for (var i = 0; i < count; i++) values[dashboardPackedKey_(manifest.generation, i)] = packed.slice(i * DASHBOARD_PACKED_CHUNK_, (i + 1) * DASHBOARD_PACKED_CHUNK_);
    props.setProperties(values, false);
    return count;
  } catch (error) { return 0; }
}

function dashboardPackedPrune_(props, manifest) {
  try {
    var keep = manifest.propertyChunks ? DASHBOARD_PACKED_PREFIX_ + manifest.generation + '_' : '';
    Object.keys(props.getProperties()).forEach(function(key) {
      if (key.indexOf(DASHBOARD_PACKED_PREFIX_) === 0 && (!keep || key.indexOf(keep) !== 0)) props.deleteProperty(key);
    });
  } catch (error) { /* Old copies are bounded by the next successful refresh and size guard. */ }
}

function dashboardParseBundle_(content, manifest) {
  try {
    if (!content) return null;
    var snapshot = JSON.parse(content);
    var bundle = snapshot.bundle;
    if (snapshot.generation !== manifest.generation || !bundle || !bundle.shared || !bundle.periods || !DASHBOARD_PERIODS_.every(function(days) {
      var data = bundle.periods[days];
      return data && data.range && data.range.days === days && isFinite(Date.parse(data.generatedAt));
    })) return null;
    return bundle;
  } catch (error) { return null; }
}

function dashboardReadBundle_(timing) {
  var started = Date.now();
  try {
    var props = PropertiesService.getScriptProperties().getProperties();
    var manifest = JSON.parse(props[DASHBOARD_SNAPSHOT_KEY_] || 'null');
    if (!manifest || !manifest.generation || !manifest.file) return null;
    var cacheKey = dashboardCacheKey_(manifest.generation), source = 'properties';
    var bundle = dashboardParseBundle_(dashboardPackedRead_(props, manifest), manifest);
    if (!bundle) {
      source = 'cache';
      bundle = dashboardParseBundle_(dashboardCacheGet_(cacheKey), manifest);
    }
    if (!bundle) {
      source = 'drive';
      var content = archiveDriveFile_({ id: manifest.file }).getBlob().getDataAsString('UTF-8');
      bundle = dashboardParseBundle_(content, manifest);
      if (bundle) dashboardCachePut_(cacheKey, content);
    }
    if (!bundle) return null;
    if (timing) timing.source = source;
    DASHBOARD_PERIODS_.forEach(function(days) {
      var data = bundle.periods[days];
      if (Date.now() - Date.parse(data.generatedAt) > 36 * 3600000) {
        data.findings.unshift({ title: 'レポート更新の遅延', detail: '前回生成済みのレポートを表示しています。最新データの取得状況は未確認です。', severity: 'attention' });
        data.sourceStatus.forEach(function(source) { if (source.status === 'ok') source.status = 'partial'; });
        data.analysisBrief = '注意: 前回の生成から36時間以上経過。最新の取得状況は未確認です。\n' + (data.analysisBrief || '');
      }
    });
    return bundle;
  } catch (error) { return null; }
  finally { if (timing) timing.readMs = Date.now() - started; }
}

function dashboardPackBundle_(input) {
  var bundle = { shared: {}, periods: {} };
  var sharedKeys = ['observations', 'bingSnapshots', 'clarity', 'clarityDetails', 'clarityDevices', 'clarityNote', 'competitive', 'competitorNames', 'changes', 'history', 'impacts'];
  DASHBOARD_PERIODS_.forEach(function(days) {
    var data = dashboardBuildData_(days, null, input);
    sharedKeys.forEach(function(key) {
      if (!Object.prototype.hasOwnProperty.call(bundle.shared, key)) bundle.shared[key] = data[key];
      delete data[key];
    });
    bundle.periods[days] = data;
  });
  return bundle;
}

function dashboardRefreshSnapshots_(root, input, includeBundle) {
  // Read the underlying datasets once and publish all three completed periods together.
  if (!input.archiveAvailable || (!input.ga.available && !input.web.available)) throw new Error('Dashboard archive is not available');
  var start = Date.now();
  var folder = archiveFolder_(root, 'dashboard-latest');
  var generation = Utilities.getUuid();
  var bundle = dashboardPackBundle_(input);
  var content = JSON.stringify({ generation: generation, bundle: bundle });
  var file = archiveReplace_(folder, 'rolling-bundle.json', content);
  var manifest = { generation: generation, generatedAt: input.now.toISOString(), file: file.getId() };
  var props = PropertiesService.getScriptProperties(), packed = dashboardPackContent_(content);
  manifest.propertyChunks = dashboardPackedWrite_(props, manifest, packed);
  dashboardCachePut_(dashboardCacheKey_(generation), content, packed);
  props.setProperty(DASHBOARD_SNAPSHOT_KEY_, JSON.stringify(manifest));
  dashboardPackedPrune_(props, manifest);
  var result = { periods: DASHBOARD_PERIODS_.slice(), elapsedMs: Date.now() - start, packedChars: packed.length, fastSnapshot: manifest.propertyChunks > 0 };
  if (includeBundle) result.bundle = bundle;
  return result;
}

function refreshDashboardSnapshots() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) throw new Error('Another archive is running');
  try {
    var started = Date.now();
    var root = dashboardRoot_();
    if (!root) throw new Error('Archive folder is unavailable');
    var result = dashboardRefreshSnapshots_(root, dashboardLoadInputs_());
    result.totalElapsedMs = Date.now() - started;
    console.log(JSON.stringify(result));
    return result;
  } finally { lock.releaseLock(); }
}

function dashboardLoadInputs_() {
  var now = new Date();
  var today = archiveDate_(now, ARCHIVE_ZONE);
  var exports = null;
  try { exports = dashboardExports_(); } catch (error) { /* Missing or inaccessible archive. */ }
  var input = {
    now: now, today: today, archiveAvailable: !!exports,
    ga: dashboardCsv_(exports, 'ga4_daily.csv', ['date'], ['sessions', 'screenPageViews']),
    web: dashboardCsv_(exports, 'gsc_daily.csv', ['date'], ['clicks', 'impressions']),
    ai: dashboardCsv_(exports, 'gsc_ai_daily.csv', ['date'], ['clicks', 'impressions']),
    acquisition: dashboardCsv_(exports, 'ga4_acquisition.csv', ['date', 'sessionSourceMedium', 'landingPage'], ['sessions', 'screenPageViews']),
    actions: dashboardCsv_(exports, 'ga4_actions.csv', ['date', 'eventName', 'pagePath'], ['eventCount']),
    attributed: dashboardCsv_(exports, 'ga4_action_sources.csv', ['date', 'eventName', 'sessionSourceMedium', 'pagePath'], ['eventCount']),
    coverage: dashboardCsv_(exports, 'ga4_action_sources_coverage.csv', ['date'], ['complete']),
    gaPages: dashboardCsv_(exports, 'ga4_pages.csv', ['date', 'pagePath'], ['screenPageViews']),
    webPages: dashboardCsv_(exports, 'gsc_pages.csv', ['date', 'page'], ['clicks', 'impressions']),
    aiPages: dashboardCsv_(exports, 'gsc_ai_pages.csv', ['date', 'page'], ['clicks', 'impressions']),
    observationStore: dashboardManualRead_(exports, DASHBOARD_OBSERVATIONS_, dashboardObservation_, today, false),
    bingStore: dashboardManualRead_(exports, DASHBOARD_BING_, dashboardBingSnapshot_, today, true),
    clarityRaw: dashboardRaw_('CLARITY', '_clarity_channel_1d.json', today),
    crawlerRaw: dashboardRaw_('CRAWLERS', '_crawlers_observations.json', today),
    insight: typeof dashboardInsightInputs_ === 'function' ? dashboardInsightInputs_(exports, today) : null,
    historyStore: typeof dashboardHistoryInput_ === 'function' ? dashboardHistoryInput_(exports, today) : null
  };
  if (typeof dashboardHistory_ === 'function') input.historyComputed = dashboardHistory_(input);
  return input;
}

function dashboardBuildData_(days, periodEnd, input) {
  var now = input.now, today = input.today;
  var cutoff = archiveShift_(today, -3);
  var fixed = periodEnd != null && periodEnd !== '';
  var end = fixed ? dashboardDate_(periodEnd) : null;
  if (fixed && (!end || end > cutoff)) throw new Error('終了日は3日前以前の有効な日付を指定してください。');
  var ga = input.ga, web = input.web, ai = input.ai, acquisition = input.acquisition;
  var actions = input.actions, attributed = input.attributed, coverage = input.coverage;
  var gaPages = input.gaPages, webPages = input.webPages, aiPages = input.aiPages;
  var observationStore = input.observationStore, bingStore = input.bingStore;

  var gaDay = function(day) { return dashboardDaily_(ga, day, 'sessions'); };
  var webDay = function(day) { return dashboardDaily_(web, day, 'impressions'); };
  var latestGa = dashboardLatest_(ga, cutoff, function(day) { return gaDay(day) !== null; });
  var latestWeb = dashboardLatest_(web, cutoff, function(day) { return webDay(day) !== null && dashboardDaily_(web, day, 'clicks') !== null; });
  var common = dashboardLatest_(ga, cutoff, function(day) {
    return gaDay(day) !== null && webDay(day) !== null && dashboardDaily_(web, day, 'clicks') !== null;
  });
  if (!fixed) end = common || [latestGa, latestWeb, dashboardLatest_(ai, cutoff)].filter(Boolean).sort().pop() || cutoff;
  var start = archiveShift_(end, 1 - days);
  var previousEnd = archiveShift_(start, -1);
  var previousStart = archiveShift_(previousEnd, 1 - days);
  var current = dashboardDates_(start, days);
  var previous = dashboardDates_(previousStart, days);
  var all = previous.concat(current);
  var kpis = [];
  var status = [];
  var findings = [];

  function finding(title, detail, severity) { findings.push({ title: title, detail: detail, severity: severity }); }
  function metric(id, label, unit, note, get) {
    var a = dashboardTotal_(current, get), b = dashboardTotal_(previous, get);
    var result = { id: id, label: label, value: a.value, previous: b.value, observed: a.observed, previousObserved: b.observed, unit: unit,
      note: note + ' ' + dashboardCoverageNote_(a.covered, b.covered, days) + (a.value === null && a.observed !== null ? ' 今期の取得済み日合計: ' + a.observed + '（全期間の合計ではありません）。' : '') };
    kpis.push(result);
    return result;
  }

  function sourceStatus(name, table, key, valid, note, latestTable) {
    var latest = dashboardLatest_(latestTable || table, cutoff, valid);
    var a = current.filter(valid).length, b = previous.filter(valid).length;
    var last = dashboardLastSuccess_(key, today);
    var stale = !latest || latest < cutoff || !last || last < archiveShift_(today, -1);
    status.push({ name: name, status: !table.available || !latest ? 'unavailable' : stale || a !== days || b !== days || table.issues ? 'partial' : 'ok',
      note: note + ' ' + dashboardCoverageNote_(a, b, days) + ' 最新の対象日: ' + (latest || '不明') + '。最終取得: ' + (last || '不明') + '。' +
        (stale ? ' 最新データまたは取得状況に遅れ・未確認あり。' : '') + (table.issues ? ' 不正・重複行または読取エラーあり。' : '') });
  }

  var sessions = metric('sessions', 'セッション', '回', 'GA4の訪問セッション。実人数ではない。', gaDay);
  metric('views', 'ページ閲覧', '回', 'GA4ページビュー。', function(day) { return dashboardDaily_(ga, day, 'screenPageViews'); });
  metric('searchImpressions', 'Google検索表示', '回', 'Web検索全体（生成AIを含む）。', webDay);
  metric('searchClicks', 'Google検索クリック', '回', 'Web検索全体。訪問セッションと別。', function(day) { return dashboardDaily_(web, day, 'clicks'); });
  var aiImpressions = metric('googleAiImpressions', 'Google生成AI表示', '回', 'Web検索全体の内数。Geminiアプリ等の全表示ではない。', function(day) { return dashboardDaily_(ai, day, 'impressions'); });
  var aiClicks = metric('googleAiClicks', 'Google生成AIクリック', '回', 'Web検索全体の内数。引用回数・セッションと別。', function(day) { return dashboardDaily_(ai, day, 'clicks'); });

  function acquisitionDay(day, field, source) {
    var rows = dashboardCoveredGaRows_(acquisition, ga, day, field);
    return rows === null ? null : dashboardSumRows_(rows, field, function(row) {
      var provider = dashboardAiSource_(row.sessionSourceMedium);
      return provider !== null && (!source || provider === source);
    });
  }
  function attributedRows(day) {
    // An explicit complete date is required even if there are no action rows.
    if (!attributed.available || dashboardDaily_(coverage, day, 'complete') !== 1 || attributed.invalid[day]) return null;
    var rows = attributed.byDate[day] || [];
    return dashboardSumRows_(rows, 'eventCount') === null ? null : rows;
  }
  function attributedDay(day, source) {
    if (day < DASHBOARD_ACTION_START_.directions_click) return null;
    var rows = attributedRows(day);
    return rows === null ? null : dashboardSumRows_(rows, 'eventCount', function(row) {
      var provider = dashboardAiSource_(row.sessionSourceMedium);
      return provider !== null && (!source || provider === source) && DASHBOARD_HIGH_INTENT_.indexOf(row.eventName) >= 0;
    });
  }
  var aiSessions = metric('aiSessions', '識別可能なAI流入', 'セッション', '既知のAI参照元・明示AIメディアのみ。GA4全セッションと照合。', function(day) { return acquisitionDay(day, 'sessions', null); });
  var aiActions = metric('aiActions', 'AI流入の高意向行動', 'イベント', '電話発信・地図・新車相談・グーネット・求人リンク・採用フォーム成功。中古車は全体の電話発信に含め、案内・旧合算は除外。相談の成立件数ではありません。', function(day) { return attributedDay(day, null); });

  var sources = Object.create(null);
  all.forEach(function(day) {
    (acquisition.byDate[day] || []).concat(attributed.byDate[day] || []).forEach(function(row) {
      var source = dashboardAiSource_(row.sessionSourceMedium);
      if (source) sources[source] = true;
    });
  });
  var aiSources = Object.keys(sources).sort().map(function(source) {
    return { source: source,
      sessions: dashboardTotal_(current, function(day) { return acquisitionDay(day, 'sessions', source); }).value,
      previousSessions: dashboardTotal_(previous, function(day) { return acquisitionDay(day, 'sessions', source); }).value,
      views: dashboardTotal_(current, function(day) { return acquisitionDay(day, 'screenPageViews', source); }).value,
      actions: dashboardTotal_(current, function(day) { return attributedDay(day, source); }).value };
  }).sort(function(a, b) { return dashboardRank_(b.sessions) - dashboardRank_(a.sessions) || dashboardRank_(b.previousSessions) - dashboardRank_(a.previousSessions) || dashboardCompare_(a.source, b.source); });

  function groupCount(dates, events) {
    var explicit = 0;
    var total = dashboardTotal_(dates, function(day) {
      if (events.some(function(event) { return DASHBOARD_ACTION_START_[event] && day < DASHBOARD_ACTION_START_[event]; })) return null;
      var rows = attributedRows(day);
      if (rows !== null) explicit++;
      else rows = dashboardRows_(actions, day);
      if (rows === null || dashboardSumRows_(rows, 'eventCount') === null) return null;
      return dashboardSumRows_(rows, 'eventCount', function(row) { return events.indexOf(row.eventName) >= 0; });
    });
    // The old actions export has no proof of an entirely empty report/day.
    if (total.value === 0 && explicit !== dates.length) total.value = null;
    return total;
  }
  var actionGroups = DASHBOARD_GROUPS_.map(function(group) {
    var start = group[3];
    function measured(dates) {
      var eligible = start ? dates.filter(function(day) { return day >= start; }) : dates;
      var total = eligible.length ? groupCount(eligible, group[1]) : { value: null, covered: 0 };
      return { value: eligible.length === dates.length ? total.value : null, covered: total.covered,
        partial: eligible.length < dates.length ? total.value : null };
    }
    var a = measured(current), b = measured(previous);
    var note = start ? ' ' + start + 'から分離。切替日は途中開始。期間の一部のみの場合は分離後の実測分で、前期比較はしません。' : ' イベント回数（重複可）。計測開始前・旧CSVの欠測・未確認のゼロは不明。';
    return { label: group[0], count: a.value, previous: b.value, partialCount: a.partial, partialPrevious: b.partial, note: group[2] + note + dashboardCoverageNote_(a.covered, b.covered, days) };
  });

  var pathSet = Object.create(null);
  var pageIndex = [dashboardPageIndex_(gaPages, current, 'pagePath', ['screenPageViews'], function(day) { return dashboardCoveredGaRows_(gaPages, ga, day, 'screenPageViews'); }),
    dashboardPageIndex_(webPages, current, 'page', ['impressions', 'clicks']),
    dashboardPageIndex_(aiPages, current, 'page', ['impressions'])];
  pageIndex.forEach(function(index) { Object.keys(index.paths).forEach(function(path) { pathSet[path] = true; }); });
  var pages = Object.keys(pathSet).map(function(path) {
    return { path: path, views: dashboardPageValue_(pageIndex[0], path, 'screenPageViews'), searchImpressions: dashboardPageValue_(pageIndex[1], path, 'impressions'),
      aiImpressions: dashboardPageValue_(pageIndex[2], path, 'impressions'), clicks: dashboardPageValue_(pageIndex[1], path, 'clicks') };
  }).sort(function(a, b) { return dashboardRank_(b.aiImpressions) - dashboardRank_(a.aiImpressions) || dashboardRank_(b.searchImpressions) - dashboardRank_(a.searchImpressions) || dashboardRank_(b.views) - dashboardRank_(a.views) || dashboardCompare_(a.path, b.path); }).slice(0, 30);

  sourceStatus('GA4', ga, 'GA4', function(day) { return gaDay(day) !== null && dashboardDaily_(ga, day, 'screenPageViews') !== null; }, '日別集計。直近値は遡及修正されることがある。');
  sourceStatus('GSC', web, 'GSC', function(day) { return webDay(day) !== null && dashboardDaily_(web, day, 'clicks') !== null; }, 'Web検索の確定値（米国太平洋時間）。');
  sourceStatus('GSC_AI', ai, 'GSC_AI', function(day) { return dashboardDaily_(ai, day, 'impressions') !== null && dashboardDaily_(ai, day, 'clicks') !== null; }, 'Web検索の生成AI内数。空の日はゼロではない。');
  sourceStatus('GA4 acquisition', acquisition, 'GA4', function(day) { return acquisitionDay(day, 'sessions', null) !== null && acquisitionDay(day, 'screenPageViews', null) !== null; }, '日別合計と一致した参照元別のセッション・PVのみ。');
  sourceStatus('GA4_ACTION_SOURCES', attributed, 'GA4_ACTION_SOURCES', function(day) { return attributedRows(day) !== null; }, '独立したcoverage CSVで全日を確認。旧履歴の参照元は推定しない。', coverage);
  sourceStatus('GA4 actions', actions, 'GA4', function(day) { var rows = dashboardRows_(actions, day); return attributedRows(day) !== null || rows !== null && dashboardSumRows_(rows, 'eventCount') !== null; }, '旧CSVは観測された行の集計で完全性は未確認。明示coverageがある日は参照元別のイベントを使用。', coverage.available ? coverage : actions);
  sourceStatus('GA4 pages', gaPages, 'GA4', function(day) { return dashboardCoveredGaRows_(gaPages, ga, day, 'screenPageViews') !== null; }, 'PVの日別合計を照合。公開サイトのパスのみ。');
  sourceStatus('GSC pages', webPages, 'GSC', function(day) { return dashboardPageDay_(webPages, day, ['impressions', 'clicks']) !== null; }, '取得されたページ行のみ。サイト全体と集計方法が異なり、APIの省略あり。');
  sourceStatus('GSC_AI pages', aiPages, 'GSC_AI', function(day) { return dashboardPageDay_(aiPages, day, ['impressions', 'clicks']) !== null; }, '取得された生成AIページ行のみ。欠測をゼロにしない。');
  status.push({ name: 'AI推薦・引用の手動観測', status: observationStore.error ? 'partial' : 'manual', note: observationStore.error ? '保存済み観測を読み取れません。' : '人工的な質問の個別観測。分析期間と独立した最新100件。推薦率・利用者数ではない。' });
  status.push({ name: 'Bing AI Performance', status: bingStore.error ? 'partial' : bingStore.rows.length ? 'manual' : 'unavailable', note: bingStore.error ? '保存済み実測を読み取れません。' : 'API未接続。管理画面の実測スナップショットを最大12期間表示。期間の重複や範囲の違いがあるため合算しない。' });
  status.push({ name: 'その他AI・Googleビジネスプロフィール', status: 'unavailable', note: 'サービス全体の引用・推薦・来店集計は未取得。GA4の識別可能流入とは別。' });
  var auxiliary = dashboardAuxiliary_(current, previous, today, input.clarityRaw, input.crawlerRaw);
  status = status.concat(auxiliary.status);

  if (!common || end > common || end < cutoff && !fixed) finding('優先: データの確定・欠測を確認', 'GA4とGSCの共通対象日: ' + (common || '未確認') + '。最新の確定対象目安は' + cutoff + '。欠測・遅延はゼロとして扱いません。', 'attention');
  if ([sessions, aiImpressions, aiClicks, aiSessions, aiActions].some(function(kpi) { return kpi.value === null || kpi.previous === null; })) finding('優先: 比較可能な期間を確保', '日別データまたは参照元別行動のcoverageが不足しています。取得状況と履歴補完を確認し、揃うまで増減を判断しないでください。', 'attention');
  if (aiImpressions.value !== null && aiClicks.value !== null) {
    var aiDetail = 'Google生成AIの表示' + aiImpressions.value + '回、クリック' + aiClicks.value + '回。通常検索の内数で、訪問・引用・成約と異なります。';
    if (aiImpressions.previous !== null && aiClicks.previous !== null) aiDetail += ' 前期は表示' + aiImpressions.previous + '回、クリック' + aiClicks.previous + '回。';
    finding('Google生成AIでの発見', aiDetail + ' 少数のクリックや短期変動で改善効果を断定しないでください。', aiClicks.value > 0 ? 'positive' : 'info');
  }
  if (aiSessions.value !== null) finding('AI流入から相談への動き', '識別できたAI流入は' + aiSessions.value + 'セッション' + (aiSessions.previous === null ? '' : '（前期' + aiSessions.previous + '）') + '。' + (aiActions.value === null ? '参照元別行動は未確認。' : '高意向イベントは' + aiActions.value + '回。') + ' 同じ訪問で複数行動が起こり得るため、成約率には換算しません。少数なら個別経路を確認してください。', 'info');
  var opportunity = pages.filter(function(page) { return page.searchImpressions !== null && page.searchImpressions >= 100 && page.clicks !== null && page.clicks / page.searchImpressions < 0.01; }).sort(function(a, b) { return b.searchImpressions - a.searchImpressions || dashboardCompare_(a.path, b.path); })[0];
  if (opportunity) finding('優先: 検索から相談への導線を確認', opportunity.path + ' は取得済みページ行で表示' + opportunity.searchImpressions + '回、クリック' + opportunity.clicks + '回。検索意図に合うタイトル、実際の相談範囲、連絡先を確認してください。順位や因果関係は断定できません。', 'attention');
  var observations = observationStore.rows.slice().reverse().sort(function(a, b) { return dashboardCompare_(b.date, a.date); }).slice(0, 100);
  var bingSnapshots = bingStore.rows.slice().reverse().sort(function(a, b) { return dashboardCompare_(b.end, a.end) || dashboardCompare_(b.start, a.start); }).slice(0, 12);
  if (observations.length) finding('AI回答の手動確認', '表示中の' + observations.length + '問の観測で、推薦あり' + observations.filter(function(row) { return row.recommended === true; }).length + '件、引用あり' + observations.filter(function(row) { return row.cited === true; }).length + '件。未判定も含む少数の人工的な質問で、推薦率や実利用者の統計ではありません。', 'info');
  else finding('優先: AI回答を定点観測', '同じ地域・相談内容の質問を独立した会話で再確認し、推薦・公式サイト引用を別々に記録してください。少数の手動サンプルです。', 'info');
  if (bingSnapshots.length) {
    var latestBing = bingSnapshots[0];
    finding('Bing AI Performanceの実測', latestBing.start + '〜' + latestBing.end + 'の管理画面で引用' + latestBing.citations + '回。対象範囲の実測で、全AIサービスの引用回数ではありません。他期間とは合算しません。', 'info');
  }

  var extra = typeof dashboardInsights_ === 'function' ? dashboardInsights_(input, current, previous) : {};
  var history = input.historyComputed || {};
  findings = findings.concat(extra.insightFindings || []);
  status = status.concat(extra.insightStatus || []);
  if (history.historyStatus) status.push(history.historyStatus);
  var result = { generatedAt: now.toISOString(), range: { start: start, end: end, previousStart: previousStart, previousEnd: previousEnd, days: days }, kpis: kpis,
    series: current.map(function(day) { return { date: day, sessions: gaDay(day), searchImpressions: webDay(day), searchClicks: dashboardDaily_(web, day, 'clicks'), googleAiImpressions: dashboardDaily_(ai, day, 'impressions'), googleAiClicks: dashboardDaily_(ai, day, 'clicks') }; }),
    aiSources: aiSources, actionGroups: actionGroups, pages: pages, findings: findings, sourceStatus: status, observations: observations, bingSnapshots: bingSnapshots, clarity: auxiliary.clarity, crawlers: auxiliary.crawlers,
    queries: extra.queries || [], intentGroups: extra.intentGroups || [], queryPages: extra.queryPages || [], searchNote: extra.searchNote || '', clarityDetails: extra.clarityDetails || [], clarityDevices: extra.clarityDevices || [], clarityNote: extra.clarityNote || '', competitive: extra.competitive || [], competitorNames: extra.competitorNames || [], changes: extra.changes || [], history: history.history || [], impacts: history.impacts || [] };
  result.analysisBrief = dashboardAnalysisBrief_(result);
  return result;
}

function dashboardAnalysisBrief_(data) {
  var range = data.range;
  var lines = ['山本マイカー 集客分析・判断用要約', '対象 ' + range.start + '〜' + range.end + ' / 前期 ' + range.previousStart + '〜' + range.previousEnd, '生成 ' + data.generatedAt];
  var num = function(value) { return typeof value === 'number' && isFinite(value) ? String(value) : '不明'; };
  var short = function(value, max) { return String(value || '').replace(/\s+/g, ' ').slice(0, max || 100); };
  var ordered = function(rows, key) { return (rows || []).slice().sort(function(a, b) { return (Number(b[key]) || 0) - (Number(a[key]) || 0); }); };
  lines.push('【主要実績】');
  (data.kpis || []).forEach(function(row) {
    lines.push(row.label + ': ' + (row.value === null && row.observed !== null ? num(row.observed) + '（取得分）' : num(row.value)) + ' / 前期 ' + num(row.previous));
  });
  var actions = (data.actionGroups || []).filter(function(row) { return row.count > 0 || row.previous > 0 || row.partialCount > 0 || row.partialPrevious > 0; });
  function actionValue(value, partial) { return typeof partial === 'number' ? num(partial) + '（分離後のみ）' : num(value); }
  lines.push('サイト内行動: ' + (actions.length ? actions.map(function(row) { return row.label + ' ' + actionValue(row.count, row.partialCount) + '/' + actionValue(row.previous, row.partialPrevious); }).join('、') : '実測・欠測の区別は詳細参照'));
  lines.push('中古車の流れ・電話ボタン・発信操作・旧合算は別指標。発信操作は全体の電話発信リンクの内数で、通話成立は不明。');
  lines.push('【検索意図】');
  var intents = ordered(data.intentGroups, 'impressions').slice(0, 5);
  lines.push(intents.length ? intents.map(function(row) { return row.label + ' ' + num(row.impressions) + '表示/' + num(row.clicks) + 'クリック（前期表示' + num(row.previousImpressions) + '）'; }).join('、') : '未取得');
  ordered(data.queries, 'impressions').slice(0, 5).forEach(function(row) { lines.push('・' + short(row.query, 80) + ' ' + num(row.impressions) + '表示/' + num(row.clicks) + 'クリック、前期 ' + num(row.previousImpressions)); });
  lines.push('【AI定点観測・競合】');
  (data.competitive || []).slice(0, 8).forEach(function(row) { lines.push(short(row.platform, 40) + ' / ' + short(row.intent, 50) + ': 観測' + num(row.observations) + '、自社推薦' + num(row.recommended) + '、引用' + num(row.cited) + '、競合確認' + num(row.competitorsChecked)); });
  var names = ordered(data.competitorNames, 'count').slice(0, 5);
  lines.push(names.length ? '記録済みの競合: ' + names.map(function(row) { return short(row.name, 50) + ' ' + num(row.count) + '件'; }).join('、') : '競合名の具体記録は未取得。');
  lines.push('【閲覧行動】Clarityの最新24時間（対象期間とは別・重複合算なし）');
  var flagged = (data.clarityDetails || []).filter(function(row) { return row.deadClicks > 0 || row.rageClicks > 0 || row.quickBacks > 0 || row.scriptErrors > 0; }).slice(0, 5);
  lines.push(flagged.length ? flagged.map(function(row) { return short(row.path, 100) + ': dead ' + num(row.deadClicks) + ' / rage ' + num(row.rageClicks) + ' / quickback ' + num(row.quickBacks) + ' / error ' + num(row.scriptErrors); }).join('、') : '集計上の要確認行動の返却なし、または未取得。場所・原因は録画等で要確認。');
  lines.push('【対応・検証履歴】');
  (data.history || []).slice(0, 7).forEach(function(row) {
    lines.push(row.date + ' ' + short(row.title, 90) + ' [' + row.status + '] ' + (row.reviewDate ? '検証予定 ' + row.reviewDate : '') + ' / ' + short(row.outcome || row.action || row.evidence, 110));
  });
  (data.impacts || []).slice(0, 4).forEach(function(row) {
    var side = function(value, observed) { return value === null && typeof observed === 'number' ? num(observed) + '（取得分・増減比較不可）' : num(value); };
    lines.push('比較 ' + short(row.title, 80) + ' (' + row.status + '): ' + (row.rows || []).slice(0, 4).map(function(metric) { return metric.label + ' ' + side(metric.before, metric.beforeObserved) + '→' + side(metric.after, metric.afterObserved); }).join('、'));
  });
  lines.push('【今回の確認事項】');
  (data.findings || []).filter(function(row) { return row.severity === 'attention'; }).slice(0, 4).forEach(function(row) { lines.push(short(row.title, 80) + ': ' + short(row.detail, 130)); });
  var unavailable = (data.sourceStatus || []).filter(function(row) { return row.status !== 'ok'; }).map(function(row) { return row.name + '(' + row.status + ')'; });
  lines.push('取得状態: ' + (unavailable.length ? unavailable.join('、') : '取得済み'));
  lines.push('注意: 検索語・競合は観測サンプル、AI表示はWeb検索の内数、クリック・イベントは通話成立・来店・受注ではない。前後比較に季節・再クロール・他施策の影響があり、効果の因果関係は未確定。');
  return lines.join('\n');
}

function dashboardRaw_(key, suffix, today) {
  try {
    var id = PropertiesService.getScriptProperties().getProperty('ARCHIVE_FOLDER_ID');
    var day = dashboardLastSuccess_(key, today);
    if (!id || !day) return null;
    var root = archiveDriveFolder_(Drive.Files.get(id, { fields: 'id' }));
    var raws = root.getFoldersByName('raw');
    if (!raws.hasNext()) return null;
    var dates = raws.next().getFoldersByName(day);
    if (!dates.hasNext()) return null;
    var folderId = dates.next().getId();
    var result = Drive.Files.list({ q: "'" + folderId + "' in parents and trashed = false and name contains '" + suffix + "'", fields: 'files(id,name),nextPageToken', orderBy: 'createdTime desc', pageSize: 100 });
    var match = (result.files || []).filter(function(file) { return file.name.endsWith(suffix); })[0];
    if (!match) return null;
    return JSON.parse(archiveDriveFile_(match).getBlob().getDataAsString('UTF-8'));
  } catch (error) { return null; }
}

function dashboardAuxiliary_(current, previous, today, c, raw) {
  var clarity = [];
  var crawlers = [];
  var status = [];
  if (c && c.data && Array.isArray(c.data.metrics)) {
    var traffic = c.data.metrics.filter(function(metric) { return metric.metricName === 'Traffic'; })[0];
    var range = c.requestedRange || {};
    clarity = (traffic && traffic.information || []).filter(function(row) { return typeof row.Channel === 'string' && row.Channel.length <= 80 && !dashboardSensitive_(row.Channel); }).map(function(row) {
      return { channel: row.Channel, sessions: dashboardNumber_(String(row.totalSessionCount)), botSessions: dashboardNumber_(String(row.totalBotSessionCount)), end: typeof range.endApproximate === 'string' ? range.endApproximate : '' };
    });
  }
  status.push({ name: 'Microsoft Clarity', status: clarity.length ? (dashboardLastSuccess_('CLARITY', today) < archiveShift_(today, -1) ? 'partial' : 'ok') : 'unavailable', note: '最新24時間のチャネル別スナップショット。GA4とは定義が異なり、重複する窓を合算しない。Clarityのボット分類はAIの確認ではない。' });
  if (raw && raw.data && Array.isArray(raw.data.observations)) {
    var start = dashboardDate_(raw.data.start), end = dashboardDate_(raw.data.end);
    var curCovered = start && end && start <= current[0] && end >= current[current.length - 1];
    var prevCovered = start && end && start <= previous[0] && end >= previous[previous.length - 1];
    var records = Object.create(null), seen = Object.create(null);
    raw.data.observations.forEach(function(row) {
      var date = dashboardDate_(row.date), path = dashboardPagePath_(row.path);
      if (!date || !path || typeof row.agent !== 'string' || !/^[a-z0-9_-]{1,50}$/i.test(row.agent) || typeof row.purpose !== 'string' || !/^[a-z0-9_-]{1,50}$/i.test(row.purpose)) return;
      if (current.indexOf(date) < 0 && previous.indexOf(date) < 0) return;
      var identity = JSON.stringify([date, row.agent, row.purpose, path]);
      if (seen[identity]) return;
      seen[identity] = true;
      var key = JSON.stringify([row.agent, row.purpose]);
      var record = records[key] || (records[key] = { agent: row.agent, purpose: row.purpose, observations: curCovered ? 0 : null, previous: prevCovered ? 0 : null });
      if (curCovered && current.indexOf(date) >= 0) record.observations++;
      if (prevCovered && previous.indexOf(date) >= 0) record.previous++;
    });
    crawlers = Object.keys(records).map(function(key) { return records[key]; }).sort(function(a, b) { return dashboardRank_(b.observations) - dashboardRank_(a.observations); });
    status.push({ name: 'クローラー記録', status: curCovered && prevCovered ? 'ok' : 'partial', note: '保存対象: ' + (start || '不明') + '〜' + (end || '不明') + '。自己申告識別子のページ・日単位の取得記録。人、アクセス総数、引用回数ではない。' });
  } else status.push({ name: 'クローラー記録', status: 'unavailable', note: '最新の保存済み観測を読み取れません。ゼロ件ではありません。' });
  return { clarity: clarity, crawlers: crawlers, status: status };
}

function dashboardRoot_() {
  var id = PropertiesService.getScriptProperties().getProperty('ARCHIVE_FOLDER_ID');
  if (!id) return null;
  var metadata = Drive.Files.get(id, { fields: 'id,mimeType,trashed' });
  if (!metadata || metadata.trashed || metadata.mimeType !== 'application/vnd.google-apps.folder') return null;
  return archiveDriveFolder_(metadata);
}

function dashboardExports_() {
  var root = dashboardRoot_();
  if (!root) return null;
  var folders = root.getFoldersByName('exports');
  if (!folders.hasNext()) return null;
  var folder = folders.next();
  if (folders.hasNext()) throw new Error('Ambiguous exports folder');
  return folder;
}

function dashboardFile_(folder, name) {
  if (!folder) return null;
  var files = folder.getFilesByName(name);
  if (!files.hasNext()) return null;
  var file = files.next();
  if (files.hasNext()) throw new Error('Ambiguous archive file');
  return file;
}

function dashboardDate_(value) {
  if (typeof value !== 'string') return null;
  var day = value.trim();
  if (/^\d{8}$/.test(day)) day = day.slice(0, 4) + '-' + day.slice(4, 6) + '-' + day.slice(6);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < '2000-01-01') return null;
  var parsed = new Date(day + 'T12:00:00Z');
  return isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day ? day : null;
}

function dashboardNumber_(value) {
  if (typeof value !== 'string' || !/^\d+(?:\.0+)?$/.test(value.trim())) return null;
  var n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function dashboardCsv_(folder, name, dimensions, metrics) {
  var table = { available: false, issues: false, byDate: Object.create(null), invalid: Object.create(null) };
  try {
    var file = dashboardFile_(folder, name);
    if (!file) return table;
    var data = Utilities.parseCsv(file.getBlob().getDataAsString('UTF-8').replace(/^\uFEFF/, ''));
    var headers = data.shift() || [];
    var fields = dimensions.concat(metrics);
    if (new Set(headers).size !== headers.length || !fields.every(function(field) { return headers.indexOf(field) >= 0; })) throw new Error('Invalid CSV header');
    var seen = Object.create(null);
    data.forEach(function(cells) {
      if (cells.every(function(cell) { return cell === ''; })) return;
      var date = dashboardDate_(cells[headers.indexOf('date')]);
      if (!date || cells.length !== headers.length) {
        table.issues = true;
        if (date) table.invalid[date] = true;
        return;
      }
      var row = { date: date };
      dimensions.slice(1).forEach(function(field) { row[field] = cells[headers.indexOf(field)]; });
      metrics.forEach(function(field) { row[field] = dashboardNumber_(cells[headers.indexOf(field)]); if (row[field] === null) table.issues = true; });
      var key = JSON.stringify(dimensions.map(function(field) { return row[field]; }));
      if (seen[key]) {
        if (metrics.some(function(field) { return seen[key][field] !== row[field]; })) { table.invalid[date] = true; table.issues = true; }
        return;
      }
      seen[key] = row;
      (table.byDate[date] || (table.byDate[date] = [])).push(row);
    });
    table.available = true;
  } catch (error) { table.issues = true; }
  return table;
}

function dashboardRows_(table, day) { return table.available && !table.invalid[day] && table.byDate[day] || null; }
function dashboardDaily_(table, day, field) { var rows = dashboardRows_(table, day); return rows && rows.length === 1 ? rows[0][field] : null; }
function dashboardDates_(start, days) { return Array.from({ length: days }, function(_, index) { return archiveShift_(start, index); }); }
function dashboardCompare_(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
function dashboardRank_(n) { return n === null ? -1 : n; }
function dashboardLatest_(table, cutoff, valid) {
  if (!table.available) return null;
  return Object.keys(table.byDate).filter(function(day) { return day <= cutoff && !table.invalid[day] && (!valid || valid(day)); }).sort().pop() || null;
}

function dashboardLastSuccess_(key, today) {
  try {
    var value = PropertiesService.getScriptProperties().getProperty('LAST_SUCCESS_' + key);
    var day = dashboardDate_(value && value.slice(0, 10));
    return day && day <= today ? day : null;
  } catch (error) { return null; }
}

function dashboardTotal_(dates, get) {
  var sum = 0, covered = 0;
  dates.forEach(function(day) { var n = get(day); if (Number.isSafeInteger(n) && n >= 0) { covered++; sum += n; } });
  return { value: covered === dates.length && Number.isSafeInteger(sum) ? sum : null, observed: covered > 0 && Number.isSafeInteger(sum) ? sum : null, covered: covered };
}

function dashboardCoverageNote_(a, b, days) { return '対象日データ 今期' + a + '/' + days + '日・前期' + b + '/' + days + '日。'; }
function dashboardSumRows_(rows, field, predicate) {
  var sum = 0;
  for (var i = 0; i < rows.length; i++) {
    if (predicate && !predicate(rows[i])) continue;
    var value = rows[i][field];
    if (!Number.isSafeInteger(value) || value < 0) return null;
    sum += value;
  }
  return Number.isSafeInteger(sum) ? sum : null;
}

function dashboardCoveredGaRows_(table, daily, day, field) {
  if (!table.available || table.invalid[day]) return null;
  var expected = dashboardDaily_(daily, day, field);
  var rows = table.byDate[day] || [];
  return expected !== null && dashboardSumRows_(rows, field) === expected ? rows : null;
}

function dashboardAiSource_(value) {
  if (typeof value !== 'string') return null;
  var parts = value.toLowerCase().trim().split(/\s+\/\s+/);
  if (parts.length !== 2) return null;
  var source = parts[0].trim(), medium = parts[1].trim();
  var providers = [
    ['ChatGPT', ['openai', 'chatgpt'], ['chatgpt.com', 'chat.openai.com']],
    ['Perplexity', ['perplexity'], ['perplexity.ai']],
    ['Claude', ['claude'], ['claude.ai']],
    ['Gemini', ['gemini'], ['gemini.google.com']],
    ['Copilot', ['copilot'], ['copilot.microsoft.com']],
    ['Poe', ['poe'], ['poe.com']],
    ['DeepSeek', ['deepseek'], ['deepseek.com']],
    ['Grok', ['grok'], ['grok.com']],
    ['Mistral', ['mistral'], ['chat.mistral.ai']],
    ['You.com', ['you.com'], ['you.com']]
  ];
  for (var i = 0; i < providers.length; i++) {
    if (providers[i][1].indexOf(source) >= 0 || /^[a-z0-9.-]+$/.test(source) && providers[i][2].some(function(host) { return source === host || source.endsWith('.' + host); })) return providers[i][0];
  }
  return /^(ai|llm|ai[-_ ]assistant|ai[-_ ]referral|llm[-_ ]referral|generative[-_ ]ai)$/.test(medium) ? 'その他の識別AI' : null;
}

function dashboardPagePath_(value) {
  if (typeof value !== 'string') return null;
  var path = value.trim().split(/[?#]/)[0].replace(/^https?:\/\/(?:www\.)?yamamoto-mycar\.com(?=\/|$)/i, '');
  if (path === '' && /^https?:\/\//i.test(value)) path = '/';
  if (!/^\/(?:[a-z0-9][a-z0-9._-]*\/)*[a-z0-9._-]*$/i.test(path) || path.length > 180 || /(?:^|\/)(?:\.{1,2}|api|private|admin|account|\.netlify)(?:\/|$)/i.test(path) || dashboardSensitive_(path)) return null;
  return path.replace(/\/index\.html$/i, '/').replace(/\/+$/, '') || '/';
}

function dashboardPageDay_(table, day, metrics) {
  var rows = dashboardRows_(table, day);
  return rows && metrics.every(function(field) { return dashboardSumRows_(rows, field) !== null; }) ? rows : null;
}

function dashboardPageIndex_(table, dates, dimension, metrics, covered) {
  var index = { complete: true, paths: Object.create(null) };
  dates.forEach(function(day) {
    var rows = covered ? covered(day) : dashboardPageDay_(table, day, metrics);
    if (rows === null) { index.complete = false; rows = dashboardRows_(table, day) || []; }
    rows.forEach(function(row) {
      var path = dashboardPagePath_(row[dimension]);
      if (!path) return;
      var sums = index.paths[path] || (index.paths[path] = Object.create(null));
      metrics.forEach(function(field) {
        var value = row[field], next = (sums[field] || 0) + value;
        sums[field] = value === null || sums[field] === null || !Number.isSafeInteger(next) ? null : next;
      });
    });
  });
  return index;
}

function dashboardPageValue_(index, path, field) { return index.complete && index.paths[path] ? index.paths[path][field] : null; }

// Manual data are owner-entered evidence, not automated provider measurements.
function saveAiObservation(input) { return dashboardManualSave_(input, DASHBOARD_OBSERVATIONS_, dashboardObservation_, false); }
function saveBingAiSnapshot(input) { return dashboardManualSave_(input, DASHBOARD_BING_, dashboardBingSnapshot_, true); }

function dashboardSensitive_(value) {
  var text = String(value).replace(/\b\d{4}-\d{2}-\d{2}\b/g, '');
  return /[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\+?\d[\d() .-]{7,}\d)|(?:-----BEGIN|\bBearer\s+\S+|\b(?:access[_ -]?token|refresh[_ -]?token|private[_ -]?key|client[_ -]?secret|password)\s*[:=])|(?:drive|docs)\.google\.com|script\.google\.com/i.test(text);
}

function dashboardText_(value, limit, required) {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || value.length > limit || /[<>\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value) || /&(?:lt|gt|#0*60|#0*62|#x0*3[ce]);/i.test(value) || dashboardSensitive_(value)) throw new Error('個人情報・認証情報・HTMLを含まない短いテキストを入力してください。');
  var clean = value.trim();
  if (required && !clean) throw new Error('必須項目を入力してください。');
  return clean;
}

function dashboardUrl_(value) {
  var url = dashboardText_(value, 500, false);
  if (!url) return '';
  // No query, fragments, credentials, private hosts, or shared conversation links.
  var match = /^https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)(\/[a-z0-9._~/-]*)?$/i.exec(url);
  if (!match || !/\.[a-z]{2,}$/i.test(match[1]) || /\.(?:local|internal|localhost|test|invalid)$/i.test(match[1]) || /(?:^|\.)(?:chatgpt\.com|chat\.openai\.com|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com|perplexity\.ai)(?:$)/i.test(match[1])) throw new Error('公開ページのHTTPS URLを、クエリ・共有リンクなしで入力してください。');
  return url;
}

function dashboardBoolean_(value) {
  if (value === true || value === false || value === null) return value;
  throw new Error('推薦・引用は はい/いいえ/未確認 から指定してください。');
}

function dashboardObservation_(input, today) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('観測データが不正です。');
  var date = dashboardDate_(input.date);
  if (!date || date > today) throw new Error('観測日を有効な過去または本日の日付で指定してください。');
  var competitors = input.competitors == null ? null : input.competitors;
  if (competitors !== null) {
    if (!Array.isArray(competitors) || competitors.length > 15) throw new Error('競合名は15件以内で入力してください。');
    competitors = competitors.map(function(name) { return dashboardText_(name, 150, true); }).filter(function(name, i, all) { return all.indexOf(name) === i; });
  }
  return { date: date, platform: dashboardText_(input.platform, 80, true), prompt: dashboardText_(input.prompt, 1000, true), recommended: dashboardBoolean_(input.recommended), cited: dashboardBoolean_(input.cited), url: dashboardUrl_(input.url), note: dashboardText_(input.note, 1000, false), intent: dashboardText_(input.intent, 80, false), competitors: competitors, context: dashboardText_(input.context, 600, false) };
}

function dashboardBingSnapshot_(input, today) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Bing実測データが不正です。');
  var start = dashboardDate_(input.start), end = dashboardDate_(input.end);
  var citations = input.citations, avg = input.avgDailyCitedPages == null || input.avgDailyCitedPages === '' ? null : input.avgDailyCitedPages;
  if (!start || !end || start > end || end > today || !Number.isSafeInteger(citations) || citations < 0 || avg !== null && (typeof avg !== 'number' || !Number.isFinite(avg) || avg < 0 || avg > Number.MAX_SAFE_INTEGER)) throw new Error('Bingの対象期間・引用回数・平均日次引用ページ数を確認してください。');
  return { start: start, end: end, citations: citations, avgDailyCitedPages: avg, note: dashboardText_(input.note, 1000, false) };
}

function dashboardManualRead_(folder, name, validate, today, csv) {
  try {
    var file = dashboardFile_(folder, name);
    if (!file) return { rows: [], file: null, error: !folder };
    var content = file.getBlob().getDataAsString('UTF-8');
    if (content.length > DASHBOARD_SAMPLE_LIMIT_ * 4000) throw new Error('Manual file too large');
    var rows;
    if (csv) {
      var parsed = Utilities.parseCsv(content.replace(/^\uFEFF/, ''));
      if (JSON.stringify(parsed.shift()) !== JSON.stringify(DASHBOARD_BING_HEADERS_)) throw new Error('Invalid snapshot header');
      rows = parsed.filter(function(row) { return !row.every(function(cell) { return cell === ''; }); }).map(function(row) {
        if (row.length !== DASHBOARD_BING_HEADERS_.length) throw new Error('Invalid snapshot row');
        return { start: row[0], end: row[1], citations: dashboardNumber_(row[2]), avgDailyCitedPages: row[3] === '' ? null : /^\d+(?:\.\d+)?$/.test(row[3]) ? Number(row[3]) : NaN, note: row[4].replace(/^'(?=[=+@-])/, '') };
      });
    } else rows = JSON.parse(content);
    if (!Array.isArray(rows) || rows.length > DASHBOARD_SAMPLE_LIMIT_) throw new Error('Invalid manual archive');
    return { rows: rows.map(function(row) { return validate(row, today); }), file: file, error: false };
  } catch (error) { return { rows: [], file: null, error: true }; }
}

function dashboardManualSave_(input, name, validate, csv) {
  var today = archiveDate_(new Date(), ARCHIVE_ZONE);
  var record = validate(input, today);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) throw new Error('集計中です。少し待ってから保存してください。');
  try {
    var folder = dashboardExports_();
    if (!folder) throw new Error('Missing exports');
    var store = dashboardManualRead_(folder, name, validate, today, csv);
    if (store.error) throw new Error('Invalid stored records');
    // A refreshed UI snapshot replaces the same range; overlapping ranges stay separate.
    var rows = csv ? store.rows.filter(function(row) { return row.start !== record.start || row.end !== record.end; }) : store.rows;
    if (rows.length >= DASHBOARD_SAMPLE_LIMIT_) throw new Error('Manual archive full');
    rows.push(record);
    var content = csv ? [DASHBOARD_BING_HEADERS_].concat(rows.map(function(row) { return DASHBOARD_BING_HEADERS_.map(function(key) { return row[key]; }); })).map(function(row) { return row.map(archiveCsvCell_).join(','); }).join('\n') + '\n' : JSON.stringify(rows, null, 2);
    if (store.file) store.file.setContent(content);
    else folder.createFile(name, content, MimeType.PLAIN_TEXT);
    // Never serve a cached version that predates a successful manual change.
    PropertiesService.getScriptProperties().deleteProperty(DASHBOARD_SNAPSHOT_KEY_);
    try { dashboardRefreshSnapshots_(dashboardRoot_(), dashboardLoadInputs_()); }
    catch (error) { console.log('Dashboard snapshot refresh deferred; will use live archive.'); }
    return { ok: true };
  } catch (error) { throw new Error('保存できませんでした。既存のアーカイブと保存件数を確認してください。'); }
  finally { lock.releaseLock(); }
}
