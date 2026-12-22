// Read-only analysis of the private archive. No provider requests are made here.
var DASHBOARD_INSIGHT_LIMIT_ = 30;
var DASHBOARD_INTENT_MAP_ = [ // Matches scripts/search-intent-summary.ps1; groups overlap.
  ['指名', /山本マイカー|やまもとマイカー|yamamoto.?mycar/i],
  ['新車', /新車|新古車|納期|未使用車/i],
  ['中古車・仕入れ', /中古車|オークション|車.{0,6}探して|車.{0,6}仕入|注文販売/i],
  ['板金・塗装', /板金|鈑金|塗装|へこみ|凹み|キズ|傷|バンパー/i],
  ['修理・整備', /修理|整備|故障|異音|警告灯|ブレーキ|エンジン.{0,5}かから/i],
  ['車検・点検', /車検|法定点検|12か月点検|定期点検/i],
  ['事故・保険修理', /事故|保険修理|車両保険|保険.{0,8}修理|共済.{0,8}修理/i],
  ['保険・共済連絡先', /共済|任意保険|自動車保険|事故受付|保険.{0,6}窓口/i],
  ['レッカー・救援', /レッカー|ロードサービス|バッテリー上がり|パンク|搬送/i],
  ['廃車・売却', /廃車|買取|下取|手放|処分|スクラップ/i],
  ['消耗品・用品', /オイル|タイヤ|バッテリー|ドラレコ|ドライブレコーダー|ナビ取付|ETC/i],
  ['法人・業者', /法人|業者|社用車|営業車|販売前|納車前/i],
  ['採用・転職', /求人|採用|転職|整備士|板金工|塗装工|未経験|職場見学/i],
  ['地域・来店', /福山|駅家|府中|尾道|三原|笠岡|井原|岡山|広島|近く|営業時間/i]
];

function dashboardInsightInputs_(exports, today) {
  var insight = {
    queries: dashboardInsightQueryCsv_(exports, 'gsc_queries.csv', false),
    queryPages: dashboardInsightQueryCsv_(exports, 'gsc_query_pages.csv', true),
    clarityUrl: dashboardRaw_('CLARITY', '_clarity_url_1d.json', today),
    clarityDevice: dashboardRaw_('CLARITY', '_clarity_device_1d.json', today),
    commits: dashboardInsightCommitCsv_(exports, today)
  };
  if (!insight.commits.available || !insight.commits.rows.length) {
    var fallback = dashboardInsightRawCommits_(dashboardRaw_('CHANGES', '_site_commits.json', today), today);
    if (insight.commits.issues) fallback.issues = true;
    insight.commits = fallback;
  }
  return insight;
}

function dashboardInsightDecimal_(value, min, max) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value.trim()))) return null;
  var n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

function dashboardInsightText_(value, limit) {
  try {
    var clean = dashboardText_(value, limit, true);
    return /[\r\n\t]/.test(clean) || dashboardSensitive_(clean.normalize('NFKC')) ? null : clean;
  } catch (error) { return null; }
}

function dashboardInsightQuery_(value) {
  if (typeof value !== 'string') return null;
  var query = dashboardInsightText_(value.replace(/^'(?=[=+@-])/, ''), 200);
  if (!query) return null;
  var normalized = query.normalize('NFKC');
  try { normalized = decodeURIComponent(normalized).normalize('NFKC'); } catch (error) { /* Literal percent characters are allowed. */ }
  // Also exclude postal addresses, account handles and site-operator diagnostics.
  return dashboardSensitive_(normalized) || /site\s*:|(?:https?:\/\/)|@|〒|\b\d{3}-\d{4}\b|\d+丁目|\d+番地|\d+番\d+号/i.test(normalized) ? null : query;
}

function dashboardInsightCsvRows_(folder, name, required) {
  var file = dashboardFile_(folder, name);
  if (!file) return null;
  var data = Utilities.parseCsv(file.getBlob().getDataAsString('UTF-8').replace(/^\uFEFF/, ''));
  var headers = data.shift() || [];
  if (new Set(headers).size !== headers.length || !required.every(function(field) { return headers.indexOf(field) >= 0; })) throw new Error('Invalid insight CSV header');
  return data.filter(function(cells) { return !cells.every(function(cell) { return cell === ''; }); }).map(function(cells) {
    var row = Object.create(null);
    headers.forEach(function(field, i) { row[field] = cells[i]; });
    return { row: row, valid: cells.length === headers.length };
  });
}

function dashboardInsightQueryCsv_(folder, name, pages) {
  var table = { available: false, issues: false, byDate: Object.create(null), invalid: Object.create(null) };
  try {
    var data = dashboardInsightCsvRows_(folder, name, ['date', 'query', 'clicks', 'impressions'].concat(pages ? ['page'] : []));
    if (!data) return table;
    var seen = Object.create(null);
    data.forEach(function(entry) {
      var raw = entry.row, day = dashboardDate_(raw.date);
      var clicks = dashboardNumber_(raw.clicks), impressions = dashboardNumber_(raw.impressions);
      if (!entry.valid || !day || clicks === null || impressions === null || clicks > impressions) {
        table.issues = true;
        if (day) table.invalid[day] = true;
        return;
      }
      var query = dashboardInsightQuery_(raw.query), path = pages ? dashboardPagePath_(raw.page) : null;
      if (!query || pages && !path) return;
      var position = dashboardInsightDecimal_(raw.position, 1, Number.MAX_SAFE_INTEGER);
      if (raw.position != null && raw.position !== '' && position === null) table.issues = true;
      var key = JSON.stringify([day, raw.query, pages ? raw.page : null]);
      var row = { query: query, path: path, impressions: impressions, clicks: clicks, position: position };
      if (seen[key]) {
        if (seen[key].clicks !== clicks || seen[key].impressions !== impressions) { table.invalid[day] = true; table.issues = true; }
        if (seen[key].position !== position) { seen[key].position = null; table.issues = true; }
        return;
      }
      seen[key] = row;
      (table.byDate[day] || (table.byDate[day] = [])).push(row);
    });
    table.available = true;
  } catch (error) { table.issues = true; }
  return table;
}

function dashboardInsightSearchIndex_(table, dates, pages) {
  var rows = Object.create(null), covered = 0;
  if (table && table.available) dates.forEach(function(day) {
    var daily = dashboardRows_(table, day);
    if (!daily || !daily.length) return;
    covered++;
    daily.forEach(function(row) {
      var key = JSON.stringify(pages ? [row.query, row.path] : [row.query]);
      var sum = rows[key] || (rows[key] = { query: row.query, path: row.path, impressions: 0, clicks: 0, weighted: 0, positionKnown: true });
      sum.impressions += row.impressions;
      sum.clicks += row.clicks;
      if (row.impressions > 0 && row.position === null) sum.positionKnown = false;
      else sum.weighted += row.impressions * (row.position || 0);
    });
  });
  return { rows: rows, covered: covered };
}

function dashboardInsightCount_(row, field) {
  return row && Number.isSafeInteger(row[field]) && row[field] >= 0 ? row[field] : null;
}

function dashboardInsightIntents_(query) {
  var normalized = query.normalize('NFKC');
  var labels = DASHBOARD_INTENT_MAP_.filter(function(group) { return group[1].test(normalized); }).map(function(group) { return group[0]; });
  if (labels.indexOf('指名') < 0) labels.unshift('非指名');
  return labels;
}

function dashboardInsightSearch_(insight, current, previous, result) {
  var a = dashboardInsightSearchIndex_(insight.queries, current, false);
  var b = dashboardInsightSearchIndex_(insight.queries, previous, false);
  var keys = Array.from(new Set(Object.keys(a.rows).concat(Object.keys(b.rows))));
  var groups = Object.create(null);
  var queries = keys.map(function(key) {
    var now = a.rows[key], before = b.rows[key], query = (now || before).query;
    var labels = dashboardInsightIntents_(query);
    var row = { query: query, impressions: dashboardInsightCount_(now, 'impressions'), clicks: dashboardInsightCount_(now, 'clicks'),
      previousImpressions: dashboardInsightCount_(before, 'impressions'), previousClicks: dashboardInsightCount_(before, 'clicks'),
      ctr: null, position: null, intent: labels.join(' / ') };
    if (row.impressions > 0 && row.clicks !== null) {
      row.ctr = row.clicks / row.impressions;
      if (now.positionKnown && Number.isFinite(now.weighted)) row.position = now.weighted / row.impressions;
    }
    labels.forEach(function(label) {
      var group = groups[label] || (groups[label] = { label: label, impressions: null, clicks: null, previousImpressions: null, previousClicks: null, queryCount: 0,
        note: '取得された検索語の部分集計。意図は重複するため合算不可。検索語数は今期の異なる取得語数。' });
      ['impressions', 'clicks', 'previousImpressions', 'previousClicks'].forEach(function(field) {
        if (row[field] !== null) group[field] = (group[field] === null ? 0 : group[field]) + row[field];
      });
      if (now) group.queryCount++;
    });
    return row;
  }).sort(function(x, y) { return dashboardRank_(y.impressions) - dashboardRank_(x.impressions) || dashboardRank_(y.previousImpressions) - dashboardRank_(x.previousImpressions) || dashboardCompare_(x.query, y.query); });
  result.queries = queries.slice(0, DASHBOARD_INSIGHT_LIMIT_);
  result.intentGroups = ['指名', '非指名'].concat(DASHBOARD_INTENT_MAP_.slice(1).map(function(group) { return group[0]; })).filter(function(label) { return !!groups[label]; }).map(function(label) {
    var group = groups[label];
    ['impressions', 'clicks', 'previousImpressions', 'previousClicks'].forEach(function(field) { group[field] = dashboardInsightCount_(group, field); });
    return group;
  });
  var p = dashboardInsightSearchIndex_(insight.queryPages, current, true);
  result.queryPages = Object.keys(p.rows).map(function(key) {
    var row = p.rows[key];
    return { query: row.query, path: row.path, impressions: dashboardInsightCount_(row, 'impressions'), clicks: dashboardInsightCount_(row, 'clicks') };
  }).sort(function(x, y) { return dashboardRank_(y.impressions) - dashboardRank_(x.impressions) || dashboardCompare_(x.query, y.query) || dashboardCompare_(x.path, y.path); }).slice(0, DASHBOARD_INSIGHT_LIMIT_);
  var coverage = dashboardCoverageNote_(a.covered, b.covered, current.length);
  result.searchNote = (keys.length || result.queryPages.length ? '' : '対象期間の検索語データは未取得・表示可能な行なし。') + 'GSC Web検索の取得済み行のみの合計（全期間・全検索の合計ではない）。匿名化・上位行制限・欠測・個人情報の疑いがある語・site:検索を除く。未返却は不明でゼロではない。' + coverage +
    ' 意図は既存キーワードの一致で分類し、非指名は指名パターンに一致しない取得語。意図別集計は重複し、検索語×ページも別軸のため合算不可。CTRはクリック/表示の比率、順位は有効順位の表示加重平均。各明細は上位' + DASHBOARD_INSIGHT_LIMIT_ + '件。';
  function status(name, table, observed, complete, note) {
    result.insightStatus.push({ name: name, status: !observed ? 'unavailable' : !complete || table.issues ? 'partial' : 'ok', note: note + (table && table.issues ? ' 不正・重複・読取エラーあり。' : '') });
  }
  status('GSC 検索語', insight.queries, keys.length, a.covered === current.length && b.covered === previous.length, coverage + ' 取得行のみ。');
  status('GSC 検索語×ページ', insight.queryPages, result.queryPages.length, p.covered === current.length, '今期の取得済み日 ' + p.covered + '/' + current.length + '日。検索語単体とは別集計。');
  var opportunity = queries.filter(function(row) { return row.impressions >= 100 && row.ctr !== null && row.ctr < 0.01 && dashboardInsightIntents_(row.query).indexOf('非指名') >= 0; })[0];
  if (opportunity) result.insightFindings.push({ title: '非指名検索の受け皿を確認', detail: '「' + opportunity.query + '」は今期取得行で表示' + opportunity.impressions + '回、クリック' + opportunity.clicks + '回。検索語×ページと内容・導線を確認する候補。需要全体や改善効果は未確認。', severity: 'attention' });
}

function dashboardInsightClarity_(raw, device) {
  var out = { rows: [], end: '', partial: false };
  if (!raw || !raw.data || !Array.isArray(raw.data.metrics)) return out;
  var range = raw.requestedRange || {};
  if (range.rollingHours != null && range.rollingHours !== 24) return out;
  if (typeof range.endApproximate === 'string' && isFinite(Date.parse(range.endApproximate))) out.end = new Date(range.endApproximate).toISOString();
  if (!out.end || range.rollingHours !== 24) out.partial = true;
  var fields = { Traffic: [['sessions', 'totalSessionCount'], ['botSessions', 'totalBotSessionCount']] };
  if (!device) Object.assign(fields, { DeadClickCount: [['deadClicks', 'subTotal']], RageClickCount: [['rageClicks', 'subTotal']],
    QuickbackClick: [['quickBacks', 'subTotal']], ScriptErrorCount: [['scriptErrors', 'subTotal']], ScrollDepth: [['scrollDepth', 'averageScrollDepth']], EngagementTime: [['activeTime', 'activeTime']] });
  var names = Object.keys(fields).reduce(function(all, key) { return all.concat(fields[key].map(function(field) { return field[0]; })); }, []);
  var records = Object.create(null), seen = Object.create(null);
  raw.data.metrics.forEach(function(metric) {
    if (!metric || !Object.prototype.hasOwnProperty.call(fields, metric.metricName) || !Array.isArray(metric.information)) return;
    metric.information.forEach(function(row) {
      if (!row || typeof row !== 'object') return;
      var source = device ? row.Device : row.Url || row.URL;
      var key = device ? dashboardInsightText_(source, 80) : dashboardPagePath_(source);
      if (!key) return;
      var record = records[key];
      if (!record) {
        record = records[key] = device ? { device: key } : { path: key };
        names.forEach(function(field) { record[field] = null; });
      }
      fields[metric.metricName].forEach(function(pair) {
        var field = pair[0], value = dashboardInsightDecimal_(row[pair[1]], 0, field === 'scrollDepth' ? 100 : Number.MAX_SAFE_INTEGER);
        if (field !== 'scrollDepth' && field !== 'activeTime' && !Number.isSafeInteger(value)) value = null;
        var identity = JSON.stringify([key, field]);
        if (seen[identity] && (seen[identity].source !== source || seen[identity].value !== value)) {
          // URL aliases and conflicting duplicates cannot safely be added or averaged.
          record[field] = null;
          out.partial = true;
        } else if (!seen[identity]) {
          seen[identity] = { source: source, value: value };
          record[field] = value;
        }
      });
    });
  });
  out.rows = Object.keys(records).map(function(key) { return records[key]; }).filter(function(row) {
    if (names.some(function(field) { return row[field] === null; })) out.partial = true;
    return names.some(function(field) { return row[field] !== null; });
  }).sort(function(a, b) { return dashboardRank_(b.sessions) - dashboardRank_(a.sessions) || dashboardCompare_(a.path || a.device, b.path || b.device); }).slice(0, DASHBOARD_INSIGHT_LIMIT_);
  return out;
}

function dashboardInsightCompetitive_(store, result) {
  var groups = Object.create(null), names = Object.create(null), samples = 0, incomplete = false;
  (store && Array.isArray(store.rows) ? store.rows : []).forEach(function(row) {
    if (!row) return;
    var platform = dashboardInsightText_(row.platform, 80);
    if (!platform) return;
    var intent = dashboardInsightText_(row.intent, 80);
    if (!intent) {
      var prompt = dashboardInsightText_(row.prompt, 1000);
      // Prefer specific service intents to incidental region or general repair terms.
      var priority = [12, 9, 8, 6, 7, 2, 3, 1, 5, 10, 11, 4, 0, 13];
      var matched = prompt && priority.find(function(index) { return DASHBOARD_INTENT_MAP_[index][1].test(prompt.normalize('NFKC')); });
      intent = typeof matched === 'number' ? DASHBOARD_INTENT_MAP_[matched][0] + '（質問から分類）' : '意図未記録';
    }
    var key = JSON.stringify([platform, intent]);
    var group = groups[key] || (groups[key] = { platform: platform, intent: intent, observations: 0, recommended: null, cited: null, competitorsChecked: null, recommendationKnown: 0, citationKnown: 0 });
    samples++;
    group.observations++;
    [['recommended', 'recommendationKnown'], ['cited', 'citationKnown']].forEach(function(pair) {
      if (typeof row[pair[0]] !== 'boolean') { incomplete = true; return; }
      group[pair[1]]++;
      group[pair[0]] = (group[pair[0]] || 0) + (row[pair[0]] ? 1 : 0);
    });
    if (!Array.isArray(row.competitors)) { incomplete = true; return; }
    var competitors = row.competitors.map(function(name) { return dashboardInsightText_(name, 150); });
    if (competitors.some(function(name) { return !name; })) { incomplete = true; return; }
    group.competitorsChecked = (group.competitorsChecked || 0) + 1;
    var seen = Object.create(null);
    competitors.forEach(function(name) {
      var normalized = name.normalize('NFKC').toLowerCase();
      if (seen[normalized]) return;
      seen[normalized] = true;
      var count = names[normalized] || (names[normalized] = { name: name, count: 0, note: '競合名が明示された手動観測の件数（同一観測では1回）。順位・市場全体ではない。' });
      count.count++;
    });
  });
  result.competitive = Object.keys(groups).map(function(key) {
    var g = groups[key];
    return { platform: g.platform, intent: g.intent, observations: g.observations, recommended: g.recommended, cited: g.cited, competitorsChecked: g.competitorsChecked,
      note: '保存済みの手動質問（選択期間と独立）。「質問から分類」は質問文のキーワードによる代表意図の推定。推薦判定 ' + g.recommendationKnown + '/' + g.observations + '件、引用判定 ' + g.citationKnown + '/' + g.observations + '件。競合記録ありの観測のみ確認済み（空配列は確認済み・名前なし）。未記録・条件は推定しない。率・順位・全体の傾向ではない。' };
  }).sort(function(a, b) { return b.observations - a.observations || dashboardCompare_(a.platform, b.platform) || dashboardCompare_(a.intent, b.intent); }).slice(0, DASHBOARD_INSIGHT_LIMIT_);
  result.competitorNames = Object.keys(names).map(function(key) { return names[key]; }).sort(function(a, b) { return b.count - a.count || dashboardCompare_(a.name, b.name); }).slice(0, DASHBOARD_INSIGHT_LIMIT_);
  if (result.competitorNames.length) {
    var named = result.competitorNames[0];
    result.insightFindings.push({ title: 'AI回答での競合名を再確認', detail: '保存済み手動観測のうち「' + named.name + '」が明示された質問は' + named.count + '件。同条件の質問を独立して再確認する候補であり、競合順位や市場全体の頻度ではない。', severity: 'info' });
  }
  result.insightStatus.push({ name: 'AI競合・推薦の手動観測', status: !samples ? 'unavailable' : incomplete || store.error ? 'partial' : 'manual',
    note: samples ? '保存済みの手動観測 ' + samples + '件。未記録・未判定はゼロとしない。' : '利用可能な手動観測なし。競合・推薦の実績ゼロを意味しない。' });
}

function dashboardInsightCommit_(raw, today, csv) {
  if (!raw || typeof raw.sha !== 'string' || !/^[a-f0-9]{40}$/i.test(raw.sha)) return null;
  var committedAt = csv ? raw.committedAt : raw.date;
  if (typeof committedAt !== 'string' || !isFinite(Date.parse(committedAt))) return null;
  var day = new Date(Date.parse(committedAt) + 9 * 3600000).toISOString().slice(0, 10);
  if (!dashboardDate_(day) || day > today || csv && dashboardDate_(raw.date) !== day) return null;
  var sha = raw.sha.toLowerCase();
  if (typeof raw.url !== 'string' || raw.url.toLowerCase() !== 'https://github.com/laile005/my-car-center/commit/' + sha) return null;
  var message = typeof raw.message === 'string' ? dashboardInsightText_(raw.message.split(/\r?\n/)[0].replace(/^'(?=[=+@-])/, ''), 1000) : null;
  return { date: day, commit: sha, message: message ? message.slice(0, 250) : '', url: raw.url, note: '公開mainのコミット記録（日本時間）。本番への反映日時・変更効果の証明ではない。', committedAt: new Date(committedAt).toISOString() };
}

function dashboardInsightCommitTable_(rows, today, csv) {
  var map = Object.create(null), issues = false;
  rows.forEach(function(raw) {
    var commit = dashboardInsightCommit_(raw, today, csv);
    if (!commit) { issues = true; return; }
    if (map[commit.commit]) {
      if (map[commit.commit].committedAt !== commit.committedAt || map[commit.commit].message !== commit.message) issues = true;
      return;
    }
    map[commit.commit] = commit;
  });
  return { available: true, issues: issues, rows: Object.keys(map).map(function(key) { return map[key]; }), source: csv ? 'site_commits.csv' : '最新の保存済みコミットraw（最大100件）' };
}

function dashboardInsightCommitCsv_(folder, today) {
  try {
    var data = dashboardInsightCsvRows_(folder, 'site_commits.csv', ['date', 'sha', 'message', 'url', 'committedAt']);
    if (data === null) return { available: false };
    var table = dashboardInsightCommitTable_(data.filter(function(entry) { return entry.valid; }).map(function(entry) { return entry.row; }), today, true);
    if (data.some(function(entry) { return !entry.valid; })) table.issues = true;
    return table;
  } catch (error) { return { available: false, issues: true }; }
}

function dashboardInsightRawCommits_(raw, today) {
  return raw && Array.isArray(raw.data) ? dashboardInsightCommitTable_(raw.data, today, false) : { available: false, rows: [] };
}

function dashboardInsights_(input, currentDates, previousDates) {
  var insight = input.insight || {};
  var result = { queries: [], intentGroups: [], queryPages: [], searchNote: '', clarityDetails: [], clarityDevices: [], clarityNote: '', competitive: [], competitorNames: [], changes: [], insightFindings: [], insightStatus: [] };
  dashboardInsightSearch_(insight, currentDates, previousDates, result);
  var url = dashboardInsightClarity_(insight.clarityUrl, false), device = dashboardInsightClarity_(insight.clarityDevice, true);
  result.clarityDetails = url.rows;
  result.clarityDevices = device.rows;
  result.clarityNote = '最新の保存済み24時間スナップショット（選択期間とは独立）。URL終了: ' + (url.end || '不明') + '、デバイス終了: ' + (device.end || '不明') + '。重複する窓・URL・指標・デバイス別集計は合算しない。操作・エラーは指標の発生件数（subTotal）で、影響セッション割合（sessionsWithMetricPercentage）・ページビュー・セッション数とは別。平均スクロール深度は%、activeTimeは秒（Clarityの集計値）。未返却は不明。ボット分類はAI確認ではなく、操作指標は不具合の証明ではない。';
  if (!url.rows.length && !device.rows.length) result.clarityNote += ' 利用可能なデータなし。';
  [[url, 'Clarity URL'], [device, 'Clarity デバイス']].forEach(function(pair) {
    var snapshot = pair[0], stale = !snapshot.end || input.today && new Date(Date.parse(snapshot.end) + 9 * 3600000).toISOString().slice(0, 10) < archiveShift_(input.today, -1);
    result.insightStatus.push({ name: pair[1], status: !snapshot.rows.length ? 'unavailable' : snapshot.partial || stale ? 'partial' : 'ok', note: '最新24時間終了: ' + (snapshot.end || '不明') + '。欠測・省略はゼロでない。' });
  });
  var friction = url.rows.filter(function(row) { return row.deadClicks > 0 || row.rageClicks > 0 || row.quickBacks > 0 || row.scriptErrors > 0; })[0];
  if (friction) {
    var signals = [['deadClicks', 'デッドクリック'], ['rageClicks', '連打'], ['quickBacks', 'すぐ戻る'], ['scriptErrors', 'スクリプトエラー']].filter(function(metric) { return friction[metric[0]] > 0; }).map(function(metric) { return metric[1] + friction[metric[0]] + '件'; });
    result.insightFindings.push({ title: 'Clarityの操作指標を確認', detail: friction.path + ' の最新24時間の指標発生件数: ' + signals.join('、') + '。実際の発生条件や再現性を確認する候補であり、不具合や離脱原因の確定ではない。', severity: 'info' });
  }
  dashboardInsightCompetitive_(input.observationStore, result);
  var commits = insight.commits || {};
  result.changes = (commits.rows || []).slice().sort(function(a, b) { return dashboardCompare_(b.committedAt, a.committedAt) || dashboardCompare_(a.commit, b.commit); }).slice(0, DASHBOARD_INSIGHT_LIMIT_).map(function(row) {
    return { date: row.date, commit: row.commit, message: row.message, url: row.url, note: row.note };
  });
  result.insightStatus.push({ name: 'サイト変更履歴', status: !result.changes.length ? 'unavailable' : commits.issues ? 'partial' : 'ok', note: result.changes.length ? commits.source + ' の最近の記録（選択期間と独立）。本番反映や効果は未確認。' : '利用可能な公開コミット記録なし。変更がなかったという意味ではない。' });
  if (result.changes.length) result.insightFindings.push({ title: 'サイト変更と計測の照合', detail: '最新の保存済みコミット日は' + result.changes[0].date + '。公開反映・検索再取得を別途確認してから前後比較する。コミットだけでは因果を判断できない。', severity: 'info' });
  return result;
}
