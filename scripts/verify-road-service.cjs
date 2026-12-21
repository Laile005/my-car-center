const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const { localPage, assertNoOverflow } = require('./verify-purchase-journey.cjs');

const root = path.resolve(__dirname, '..');
const origin = 'https://yamamoto-mycar.com';
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const business = JSON.parse(read('index.html').match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
const closures = business.specialOpeningHoursSpecification;
const isClosed = date => closures.some(period => period.validFrom <= date && period.validThrough >= date && period.opens === '00:00' && period.closes === '00:00');
for (let month = 0; month < 12; month++) {
  const saturdays = [];
  for (let day = 1; day <= 31; day++) {
    const value = new Date(Date.UTC(2027, month, day));
    if (value.getUTCMonth() !== month) break;
    if (value.getUTCDay() === 6) saturdays.push(value.toISOString().slice(0, 10));
  }
  assert(isClosed(saturdays[1]), `Second Saturday ${saturdays[1]} must be closed`);
  assert(isClosed(saturdays[3]), `Fourth Saturday ${saturdays[3]} must be closed`);
}
for (const day of ['2026-12-26', '2026-12-30', '2027-01-03', '2027-01-11', '2027-03-22', '2027-05-04', '2027-11-23', '2027-12-31', '2028-01-03']) assert(isClosed(day), day);
assert(!isClosed('2027-01-16'), 'Ordinary Saturday is open');
assert(read('sitemap.xml').includes(`${origin}/road-service/`));
for (const file of ['index.html', 'company-guide/index.html', 'llms.txt', 'llms-full.txt', 'road-service/index.html', 'script.js']) {
  const body = read(file);
  assert(body.includes('第2・第4土曜'), `${file}: missing Saturday exceptions`);
  assert(body.includes('12/30～1/3'), `${file}: missing year-end hours`);
}

(async () => {
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  try {
    for (const width of [320, 390, 768, 1365]) {
      const { page, errors } = await localPage(browser, width, 0, false, { height: width < 400 ? 667 : 900 });
      await page.goto(`${origin}/road-service/`, { waitUntil: 'networkidle' });
      assert.equal(await page.locator('h1').count(), 1);
      await assertNoOverflow(page, `road service ${width}`);
      assert.equal(await page.locator('.footer a[href="/road-service/"]').count(), 1);
      assert.equal(await page.locator('body.page-road-service').count(), 1);
      assert(await page.locator('.service-detail-hero__summary').isVisible(), 'Emergency response hours must be visible on mobile too');
      assert.match(await page.locator('.service-detail-hero__summary').innerText(), /24時間.*休業日を除く/s);
      if (width === 1365) {
        await page.locator('.service-detail-hero a[href^="tel:"]').click();
        assert(await page.locator('.phone-modal').evaluate(node => node.classList.contains('show')));
        assert.match(await page.locator('.phone-modal__hours').innerText(), /レッカー 24時間.*第2・第4土曜/s);
        assert(await page.evaluate(() => window.testEvents.some(event => event.name === 'phone_prompt_open' && event.params.page_category === 'road_service')));
        await page.locator('.phone-modal__close').click();
      }
      assert.deepEqual(errors, []);
      await page.screenshot({ path: path.join(root, 'reports', `road-service-${width}.png`) });
      await page.close();
    }
    console.log('Road service: four viewport sizes, hours, closure dates, phone prompt and analytics passed.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
