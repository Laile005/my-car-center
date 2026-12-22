const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');

const html = fs.readFileSync(path.join(__dirname, 'marketing-archive', 'Dashboard.html'), 'utf8');
const fixture = days => ({ generatedAt: '2026-12-22T00:00:00Z',
  range: {start:'2026-12-01',end:'2026-12-07',previousStart:'2026-11-24',previousEnd:'2026-11-30',days},
  kpis: [{id:'sessions',label:'セッション',value:42,previous:35,unit:'回',note:'検証用'},
    {id:'googleAiImpressions',label:'Google生成AI表示',value:null,previous:0,observed:12,unit:'回',note:'部分取得'}],
  series: [{date:'2026-12-01',sessions:4,searchImpressions:8,searchClicks:1,googleAiImpressions:2,googleAiClicks:0},
    {date:'2026-12-03',sessions:3,searchImpressions:4,searchClicks:0,googleAiImpressions:null,googleAiClicks:null}],
  findings: [{title:'検証用の所見',detail:'欠測とゼロを区別する',severity:'attention'}],
  aiSources: [{source:'ChatGPT',sessions:5,previousSessions:2,views:9,actions:1}],
  actionGroups:[{label:'電話発信リンク',count:1,previous:0,note:'通話成立ではない'}],
  pages:[{path:'/used-cars/',views:8,searchImpressions:35,aiImpressions:10,clicks:1}],
  sourceStatus:[{name:'GA4',status:'ok',note:'取得済み'}],
  bingSnapshots:[{start:'2026-12-01',end:'2026-12-07',citations:2,avgDailyCitedPages:1,note:'検証用'}],
  observations:[{date:'2026-12-05',platform:'Gemini',prompt:'福山市で車を探すには？',recommended:true,cited:false,url:'',note:'検証用'}],
  clarity:[{channel:'Organic Search',sessions:7,botSessions:1,end:'2026-12-22T00:00:00Z'}],
  crawlers:[{agent:'oai-searchbot',purpose:'search',observations:5,previous:2}]
});
const fixtureBundle = () => ({ shared: {}, periods: { 7: fixture(7), 28: fixture(28), 90: fixture(90) } });
const fixtureScript = `<script>
const fixture = ${fixture.toString()};
const fixtureBundle = ${fixtureBundle.toString()};
window.dashboardRequestCount=0;
window.google = {script:{run:{withSuccessHandler(fn){this.ok=fn;return this},withFailureHandler(fn){return this},getDashboardBundle(){window.dashboardRequestCount++;this.ok(fixtureBundle())},saveAiObservation(){this.ok({ok:true})},saveBingAiSnapshot(){this.ok({ok:true})}}}};
</script>`;

(async () => {
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  try {
    for (const width of [390, 768, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 920 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const testHtml = html.replace('<?!= initialData ?>', JSON.stringify(fixtureBundle())).replace('<script>', fixtureScript + '<script>');
      await page.setContent(testHtml);
      await page.locator('#report').waitFor({ state: 'visible' });
      assert.equal(await page.evaluate(() => window.dashboardRequestCount), 0, 'First render must not require a secondary Apps Script request');
      assert.match(await page.locator('#kpis').innerText(), /42/);
      assert.match(await page.locator('#kpis').innerText(), /取得分/);
      assert.match(await page.locator('#crawler-table').innerText(), /oai-searchbot/);
      assert.match(await page.locator('#clarity-table').innerText(), /Organic Search/);
      await page.locator('[data-days="7"]').click();
      assert.match(await page.locator('#range-title').innerText(), /7日間/);
      await page.locator('[data-days="90"]').click();
      assert.match(await page.locator('#range-title').innerText(), /90日間/);
      await page.locator('[data-days="7"]').click();
      assert.equal(await page.evaluate(() => window.dashboardRequestCount), 0, 'All periods render without another server request');
      await page.locator('#refresh').click();
      assert.equal(await page.evaluate(() => window.dashboardRequestCount), 1, 'Explicit refresh bypasses the page cache');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false, `overflow at ${width}px`);
      assert.deepEqual(errors, [], `page errors at ${width}px`);
      await page.close();
    }
  } finally { await browser.close(); }
  console.log('Dashboard UI passed: desktop/tablet/mobile, period controls, partial metrics, Clarity and crawler rows.');
})().catch(error => { console.error(error); process.exitCode = 1; });
