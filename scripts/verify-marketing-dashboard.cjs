const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');

const html = fs.readFileSync(path.join(__dirname, 'marketing-archive', 'Dashboard.html'), 'utf8');
const fixture = days => ({ generatedAt: '2026-12-22T00:00:00Z',
  range: {start:'2026-12-01',end:'2026-12-07',previousStart:'2026-11-24',previousEnd:'2026-11-30',days},
  kpis: [{id:'sessions',label:'セッション',value:42,previous:35,unit:'回',note:'検証用'},
    {id:'googleAiImpressions',label:'Google生成AI表示',value:null,previous:0,observed:12,unit:'回',note:'部分取得'},
    {id:'negativeSmall',label:'小幅減少',value:975,previous:1000,unit:'回'},
    {id:'positiveSmall',label:'小幅増加',value:1028,previous:1000,unit:'回'},
    {id:'negativeLarge',label:'大幅減少',value:801,previous:1000,unit:'回'},
    {id:'positiveLarge',label:'大幅増加',value:1204,previous:1000,unit:'回'},
    {id:'points',label:'率の差',value:5.66,previous:3,unit:'%'},
    {id:'negativePoints',label:'率の大幅減少',value:18.2,previous:30,unit:'%'}],
  series: [{date:'2026-12-01',sessions:4,searchImpressions:8,searchClicks:1,googleAiImpressions:2,googleAiClicks:0},
    {date:'2026-12-03',sessions:3,searchImpressions:4,searchClicks:0,googleAiImpressions:null,googleAiClicks:null}],
  findings: [{title:'検証用の所見',detail:'欠測とゼロを区別する',severity:'attention'}],
  aiSources: [{source:'ChatGPT',sessions:5,previousSessions:2,views:9,actions:1}],
  actionGroups:[{label:'電話発信リンク',count:1,previous:0,note:'通話成立ではない'},
    {label:'中古車・相談の流れ',count:null,previous:null,partialCount:3,partialPrevious:null,note:'分離後のみ'},
    {label:'中古車・電話相談ボタン',count:2,previous:null,note:'PCでの番号表示を含む'},
    {label:'中古車・発信操作',count:1,previous:null,note:'全体の内数'},
    {label:'中古車・旧合算（内訳不明）',count:2,previous:0,note:'旧計測'}],
  pages:[{path:'/used-cars/',views:8,searchImpressions:35,aiImpressions:10,clicks:1}],
  sourceStatus:[{name:'GA4',status:'ok',note:'取得済み'}],
  queries:[{query:`中古車 ${days}日`,impressions:120,clicks:3,previousImpressions:100,previousClicks:0,ctr:.025,position:8.3,intent:'中古車購入'},
    {query:'未取得キーワード',impressions:null,clicks:0,previousImpressions:20,previousClicks:null,ctr:null,position:null,intent:'不明'}],
  intentGroups:[{label:'中古車購入',impressions:120,clicks:3,previousImpressions:100,previousClicks:0,queryCount:1,note:'部分集計'}],
  queryPages:[{query:`中古車 ${days}日`,path:'/used-cars/',impressions:120,clicks:3}],
  searchNote:`検索語の取得状況：${days}日間`,
  analysisBrief:`${days}日間の分析ブリーフ\n実測の要約 <img src="https://example.invalid/unsafe">`,
  crawlers:[{agent:'oai-searchbot',purpose:'search',observations:5,previous:2}]
});
const sharedFixture = () => ({
  bingSnapshots:[{start:'2026-12-01',end:'2026-12-07',citations:2,avgDailyCitedPages:1,note:'検証用'}],
  observations:[{date:'2026-12-05',platform:'Gemini',prompt:'福山市で車を探すには？',recommended:true,cited:false,url:'',note:'検証用',intent:'中古車購入',competitors:['競合A'],context:'条件固定'},
    {date:'2026-12-04',platform:'ChatGPT',prompt:'旧記録',recommended:null,cited:null,url:'',note:''}],
  clarity:[{channel:'Organic Search',sessions:7,botSessions:1,end:'2026-12-22T00:00:00Z'}],
  clarityDetails:[{path:'/clarity-page/',sessions:7,botSessions:1,deadClicks:0,rageClicks:2,quickBacks:1,scriptErrors:null,scrollDepth:52.5,activeTime:33}],
  clarityDevices:[{device:'Mobile',sessions:5,botSessions:0}], clarityNote:'最新24時間の検証記録',
  competitive:[{platform:'Gemini',intent:'中古車購入',observations:2,recommended:1,cited:0,competitorsChecked:1,note:'手動サンプル'}],
  competitorNames:[{name:'競合A',count:1,note:'順位ではない'}],
  changes:[{date:'2026-12-01',commit:'abcdef123',message:'ページ実装',url:'https://example.invalid/commit/abcdef123',note:'実装日未確認'}],
  history:[
    {id:'00000000-0000-0000-0000-000000000001',date:'2026-12-01',kind:'decision',status:'implemented',service:'GSC',title:'中古車ページ見直し',evidence:'表示120回',action:'タイトル変更',hypothesis:'検索意図に近づく',paths:['/used-cars/'],reviewDate:'2026-12-22',relatedId:'',outcome:'未判定',commit:'abcdef123',recordedAt:'2026-12-01T00:00:00Z'},
    {id:'00000000-0000-0000-0000-000000000002',date:'2026-12-02',kind:'decision',status:'monitoring',service:'GA4',title:'連絡導線の経過観察',evidence:'観測中',action:'変更なし',hypothesis:'',paths:['/contact/'],reviewDate:'2026-12-21',relatedId:'',outcome:'',commit:'',recordedAt:'2026-12-02T00:00:00Z'},
    {id:'00000000-0000-0000-0000-000000000003',date:'2026-12-21',kind:'review',status:'reviewed',service:'GA4',title:'連絡導線を確認',evidence:'確認資料',action:'順次確認',hypothesis:'',paths:['/contact/'],reviewDate:'2026-12-25',relatedId:'00000000-0000-0000-0000-000000000002',outcome:'結果は保留',commit:'',recordedAt:'2026-12-21T00:00:00Z'}
  ],
  impacts:[{id:'00000000-0000-0000-0000-000000000001',title:'中古車ページ見直し',date:'2026-12-01',paths:['/used-cars/'],windowDays:28,preStart:'2026-11-03',preEnd:'2026-11-30',postStart:'2026-12-02',postEnd:'2026-12-29',status:'pending',rows:[
    {label:'表示回数',before:20,after:null,afterObserved:12,note:'後期間の部分取得'},
    {label:'相談クリック',before:null,beforeObserved:0,after:0,afterObserved:0,note:'欠測とゼロ'},
    {label:'AI表示回数',before:null,after:null,note:'未取得'}],note:'比較期間未確定'}]
});
const fixtureBundle = () => ({ shared: sharedFixture(), periods: { 7: fixture(7), 28: fixture(28), 90: fixture(90) } });
const fixtureScript = `<script>
const fixture = ${fixture.toString()};
const sharedFixture = ${sharedFixture.toString()};
const fixtureBundle = ${fixtureBundle.toString()};
const stored = fixtureBundle();
window.dashboardRequestCount=0;
window.savedCalls=[];
window.failNextSave=false;
window.google = {script:{run:{withSuccessHandler(fn){this.ok=fn;return this},withFailureHandler(fn){this.fail=fn;return this},
  getDashboardBundle(){window.dashboardRequestCount++;this.ok(structuredClone(stored))},
  save(method, payload, append) { window.savedCalls.push({method,payload}); if(window.failNextSave){window.failNextSave=false;this.fail();return} append();this.ok({ok:true}) },
  saveAiObservation(payload){this.save('saveAiObservation',payload,()=>stored.shared.observations.push(payload))},
  saveBingAiSnapshot(payload){this.save('saveBingAiSnapshot',payload,()=>stored.shared.bingSnapshots.push(payload))},
  saveMarketingDecision(payload){this.save('saveMarketingDecision',payload,()=>stored.shared.history.push({...payload,id:'saved-'+window.savedCalls.length,recordedAt:new Date().toISOString()}))}
}}};
</script>`;

const initialJson = bundle => JSON.stringify(bundle).replace(/[<>&\u2028\u2029]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
const testHtml = bundle => html.replace('<?!= initialData ?>', initialJson(bundle)).replace('<script>', fixtureScript + '<script>');
const assertText = async (page, selector, value) => assert.match(await page.locator(selector).innerText(), value);
const open = async (page, selector) => page.locator(selector).evaluate(node => { node.closest('details').open = true; });

(async () => {
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  try {
    for (const width of [390, 768, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 920 } });
      const errors = [], requests = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => requests.push(request.url()));
      await page.route('**/*', route => route.abort());
      await page.clock.setFixedTime(new Date('2026-12-23T00:00:00Z'));
      await page.setContent(testHtml(fixtureBundle()));
      await page.locator('#report').waitFor({ state: 'visible' });
      assert.equal(await page.evaluate(() => window.dashboardRequestCount), 0, 'First render must not require a secondary Apps Script request');
      await assertText(page, '#kpis', /42/);
      await assertText(page, '#action-table', /3（分離後）/);
      await assertText(page, '#action-table', /旧合算（内訳不明）/);
      await assertText(page, '#kpis', /取得分/);
      assert.deepEqual(await page.locator('#kpis .delta').allTextContents(), ['+20%', '比較不可', '-2.5%', '+2.8%', '-20%', '+20%', '+2.7 pt', '-12 pt']);
      for (const [selector, expected] of [['#crawler-table', /oai-searchbot/], ['#clarity-table', /Organic Search/], ['#intent-table', /中古車購入/], ['#clarity-detail-table', /52\.5%/], ['#competitive-table', /Gemini/], ['#observation-table', /条件固定/], ['#history-table', /中古車ページ見直し/], ['#review-reminders', /期限超過/], ['#reminder-summary', /期限到来 1件 .*7日以内 1件/]]) await assertText(page, selector, expected);
      assert.deepEqual(await page.locator('#clarity-detail-table tbody td').allTextContents(), ['7', '1', '0', '2', '1', '—', '52.5%', '33']);
      assert.equal(await page.locator('#review-reminders tbody tr').count(), 2, 'Linked review resolves the original reminder but can schedule a new one');
      for (const selector of ['#brief-text', '#query-table', '#query-page-table', '#clarity-device-table', '#competitor-table', '#change-table']) await open(page, selector);
      await page.locator('#impact-list summary').click();
      await assertText(page, '#clarity-device-table', /Mobile/);
      await assertText(page, '#competitor-table', /競合A/);
      await assertText(page, '#change-table', /abcdef123/);
      await assertText(page, '#impact-list', /期間未確定/);
      await assertText(page, '#impact-list', /2026-11-03 ～ 2026-11-30/);
      assert.deepEqual(await page.locator('#impact-list tbody tr').nth(0).locator('td').allTextContents(), ['20', '12（取得分）', '後期間の部分取得']);
      assert.deepEqual(await page.locator('#impact-list tbody tr').nth(1).locator('td').allTextContents(), ['0（取得分）', '0', '欠測とゼロ']);
      assert.deepEqual(await page.locator('#impact-list tbody tr').nth(2).locator('td').allTextContents(), ['—', '—', '未取得']);
      await assertText(page, '#history', /因果関係を示すものではありません/);
      const recordDetail = page.locator('#history-table tbody tr').filter({ hasText: '中古車ページ見直し' }).locator('details');
      await recordDetail.locator('summary').click();
      for (const value of ['表示120回', 'タイトル変更', '検索意図に近づく', '/used-cars/', '未判定', 'abcdef123']) assert.ok((await recordDetail.innerText()).includes(value));
      for (const days of [28, 7, 90, 28, 7]) {
        await page.locator(`[data-days="${days}"]`).click();
        await assertText(page, '#range-title', new RegExp(`${days}日間`));
        await assertText(page, '#query-table', new RegExp(`中古車 ${days}日`));
        await assertText(page, '#query-page-table', new RegExp(`中古車 ${days}日`));
        await assertText(page, '#search-note', new RegExp(`${days}日間`));
        assert.equal(await page.locator('#brief-text').textContent(), fixture(days).analysisBrief);
        assert.equal(await page.locator('#brief-text img').count(), 0, 'Brief must render as text only');
        assert.equal(await page.locator('#query-table tbody tr').first().locator('td').nth(7).innerText(), '2.5%');
        assert.equal(await recordDetail.getAttribute('open'), '', 'Shared history disclosure stays open across periods');
        assert.equal(await page.locator('#history-related option').count(), 4);
      }
      assert.equal(await page.evaluate(() => window.dashboardRequestCount), 0, 'All periods render without another server request');
      for (const id of ['analysis-brief', 'search', 'competitive', 'clarity', 'history']) {
        await page.locator(`nav [href="#${id}"]`).click();
        assert.equal(await page.evaluate(() => location.hash), '#' + id);
      }
      await page.locator('#history-status-filter').selectOption('reviewed');
      assert.equal(await page.locator('#history-table tbody tr').count(), 1);
      await page.locator('#history-status-filter').selectOption('');
      await page.locator('#history-search').fill('/used-cars/');
      assert.equal(await page.locator('#history-table tbody tr').count(), 1);
      await page.locator('#history-search').fill('');
      await page.locator('#refresh').click();
      assert.equal(await page.evaluate(() => window.dashboardRequestCount), 1, 'Explicit refresh bypasses the page cache');

      await page.locator('#new-decision').click();
      for (const [field, value] of Object.entries({ service:'GSC', 'title-input':'新しい施策', evidence:'表示の観測', action:'導線確認', hypothesis:'意図が一致する', paths:'/used-cars/\n /contact/ \n/used-cars/', review:'2026-12-30', commit:'abcdef123', outcome:'未確認' })) await page.locator(`#history-${field}`).fill(value);
      await page.locator('#history-status').selectOption('monitoring');
      await page.locator('#history-form button[type=submit]').click();
      let calls = await page.evaluate(() => window.savedCalls);
      assert.deepEqual(calls[0], { method:'saveMarketingDecision', payload:{kind:'decision',date:'2026-12-23',status:'monitoring',service:'GSC',title:'新しい施策',evidence:'表示の観測',action:'導線確認',hypothesis:'意図が一致する',paths:['/used-cars/','/contact/'],reviewDate:'2026-12-30',relatedId:'',outcome:'未確認',commit:'abcdef123'} });
      await assertText(page, '#history-form-status', /保存しました/);
      await assertText(page, '#history-table', /新しい施策/);
      assert.equal(await page.locator('#history-related option').count(), 5);
      await page.locator('#review-reminders [data-review-id="00000000-0000-0000-0000-000000000001"]').click();
      assert.equal(await page.locator('#history-kind').inputValue(), 'review');
      assert.equal(await page.locator('#history-status').inputValue(), 'reviewed');
      assert.equal(await page.locator('#history-related').inputValue(), '00000000-0000-0000-0000-000000000001');
      await page.locator('#history-outcome').fill('観測結果を確認。因果は不明。');
      await page.evaluate(() => { window.failNextSave = true; });
      await page.locator('#history-form button[type=submit]').click();
      await assertText(page, '#history-form-status', /保存結果を確認できません/);
      assert.equal(await page.locator('#history-outcome').inputValue(), '観測結果を確認。因果は不明。');
      assert.equal(await page.evaluate(() => window.dashboardRequestCount), 2);
      await page.locator('#history-form button[type=submit]').click();
      calls = await page.evaluate(() => window.savedCalls);
      assert.deepEqual(calls[1], calls[2], 'Retry must retain the new record payload');
      assert.equal(calls[2].payload.kind, 'review');
      assert.equal(calls[2].payload.relatedId, '00000000-0000-0000-0000-000000000001');
      assert.equal('id' in calls[2].payload, false, 'Reviews append; they cannot overwrite an ID');
      assert.equal(await page.locator('#review-reminders [data-review-id="00000000-0000-0000-0000-000000000001"]').count(), 0);
      assert.equal(await page.locator('#history-table [data-review-id="00000000-0000-0000-0000-000000000001"]').count(), 1);

      await open(page, '#observation-form');
      for (const [field, value] of Object.entries({platform:'ChatGPT',prompt:'中古車の相談先',intent:'中古車購入',competitors:'競合B\n \n競合C\n競合B',context:'地域・モデル固定',note:'実際に確認',url:'https://example.invalid/'})) await page.locator(`#obs-${field}`).fill(value);
      await page.locator('#obs-recommended').selectOption('false');
      await page.locator('#obs-cited').selectOption('');
      await page.locator('#observation-form button[type=submit]').click();
      calls = await page.evaluate(() => window.savedCalls);
      assert.deepEqual(calls[3], {method:'saveAiObservation',payload:{date:'2026-12-23',platform:'ChatGPT',prompt:'中古車の相談先',recommended:false,cited:null,url:'https://example.invalid/',note:'実際に確認',intent:'中古車購入',competitors:['競合B','競合C'],context:'地域・モデル固定'}});
      await assertText(page, '#observation-table', /競合C/);
      await page.locator('#observation-form button[type=submit]').click();
      calls = await page.evaluate(() => window.savedCalls);
      assert.equal(calls[4].payload.competitors, null, 'Blank competitor names must stay unknown');
      assert.equal(calls[4].payload.context, '');
      await open(page, '#bing-form');
      await page.locator('#bing-start').fill('2026-12-01');
      await page.locator('#bing-end').fill('2026-12-07');
      await page.locator('#bing-citations').fill('0');
      await page.locator('#bing-form button[type=submit]').click();
      calls = await page.evaluate(() => window.savedCalls);
      assert.deepEqual(calls[5], {method:'saveBingAiSnapshot',payload:{start:'2026-12-01',end:'2026-12-07',citations:0,note:''}});
      assert.equal(await page.evaluate(() => window.dashboardRequestCount), 6, 'Only explicit refresh and successful saves fetch the bundle');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false, `overflow at ${width}px`);
      assert.deepEqual(errors, [], `page errors at ${width}px`);
      assert.deepEqual(requests, [], `external requests at ${width}px`);
      await page.close();
    }
    const legacy = fixtureBundle();
    for (const key of ['clarityDetails','clarityDevices','clarityNote','competitive','competitorNames','changes','history','impacts']) delete legacy.shared[key];
    for (const period of Object.values(legacy.periods)) for (const key of ['queries','intentGroups','queryPages','searchNote','analysisBrief']) delete period[key];
    const page = await browser.newPage();
    await page.setContent(testHtml(legacy));
    await page.locator('#report').waitFor({ state: 'visible' });
    for (const [selector, expected] of [['#brief-text', /未取得/], ['#intent-table', /未取得/], ['#clarity-detail-table', /未取得/], ['#competitive-table', /まだありません/], ['#history-table', /まだありません/], ['#impact-list', /まだありません/]]) assert.match(await page.locator(selector).textContent(), expected);
    assert.equal(await page.evaluate(() => window.dashboardRequestCount), 0);
    await page.close();
  } finally { await browser.close(); }
  console.log('Dashboard UI passed: 390/768/1440px, all cached periods, legacy bundle, navigation, brief, search/Clarity/AI/history, reminders, partial impacts, KPI rounding, all save payloads and retry, zero external requests.');
})().catch(error => { console.error(error); process.exitCode = 1; });
