const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const origin = 'https://yamamoto-mycar.com/';
const businessId = origin + '#business';
const profiles = [
  'https://www.jaric.jp/map/find2factory.php?f_id=1228',
  'https://www.goo-net.com/usedcar_shop/1010169/detail.html',
  'https://www.google.com/maps?cid=15481136873365404493'
];
const pages = ['', 'company-guide/', 'bankin-toso/', 'insurance-repair/', 'used-cars/', 'new-cars/', 'repair-maintenance/', 'business/', 'road-service/'];

function read(route) {
  const html = fs.readFileSync(path.join(root, route, 'index.html'), 'utf8');
  const schemas = Array.from(html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g), match => JSON.parse(match[1]));
  return { html, schemas };
}

function nodes(value) {
  if (!value || typeof value !== 'object') return [];
  return [value, ...Object.values(value).flatMap(nodes)];
}

for (const route of pages) {
  const { schemas } = read(route);
  const companies = schemas.flatMap(nodes).filter(node => [node['@type']].flat().some(type => type === 'AutoDealer' || type === 'AutoRepair'));
  assert.equal(companies.length, 1, route);
  const company = companies[0];
  assert.equal(company['@id'], businessId, route);
  assert.equal(company.url, origin, route);
  assert.equal(company.telephone, '084-976-1000', route);
  assert.equal(company.address.addressLocality, '福山市', route);
  assert.equal(company.address.streetAddress, '駅家町坊寺174-2', route);
  assert.equal(company.address.addressCountry, 'JP', route);
  if (route === '' || route === 'company-guide/') {
    assert.deepEqual(company.sameAs, profiles, route);
    assert.equal(company.hasMap, profiles[2], route);
  }
}

const companyGuide = read('company-guide/').html;
for (const url of profiles) assert(companyGuide.includes('href="' + url + '"'));
assert(companyGuide.includes('href="../column/old-car-disposal-cost/"'));

const insurance = read('insurance-repair/').html;
assert(insurance.includes('href="' + profiles[0] + '"'));
const ja = read('column/insurance-repair-ja-kyosai/');
assert(ja.html.includes('href="' + profiles[0] + '"'));
assert.equal(ja.schemas[0].publisher['@id'], businessId);
assert.equal(ja.schemas[0].author['@id'], businessId);

console.log(`Business identity verified on ${pages.length} service and company pages, with visible external references and article identity.`);
