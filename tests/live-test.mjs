// Live bidder tests for the silent auction.
// Acts ONLY as ordinary bidders through the public pages (and the public API with the
// publishable key). Never signs in as admin, never opens the Supabase dashboard.
// Refuses to run unless the auction is in TEST MODE and bidding is open (between the open and close times).
//
//   npm run test:live                      (tests https://aahan-foundation.github.io/silent-auction/)
//   SITE_URL=https://…/ npm run test:live  (another address)
//
// It creates 2 fake bidders (…@example.com), a few bids and one Buy Now purchase.
// Afterwards, erase them in the admin panel: Settings & Links → Erase all bids and bidders.

import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const SITE = (process.env.SITE_URL || 'https://aahan-foundation.github.io/silent-auction/').replace(/\/?$/, '/');
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const OUT = path.join(path.dirname(new URL(import.meta.url).pathname), 'results', stamp);
fs.mkdirSync(OUT, { recursive: true });

const results = [];
const openPages = [];   // [label, page] pairs, screenshotted when a step fails
let failed = 0;
async function step(name, fn) {
  const t0 = Date.now();
  try {
    const note = await fn();
    results.push({ name, ok: true, note: note || '', ms: Date.now() - t0 });
    console.log(`  ✅ ${name}${note ? ' — ' + note : ''}`);
  } catch (e) {
    failed++;
    for (const [who, pg] of openPages) {
      try { if (!pg.isClosed()) await pg.screenshot({ path: path.join(OUT, `FAIL-${String(failed).padStart(2, '0')}-${who.replace(/\W+/g, '-')}.png`) }); } catch (_) {}
    }
    results.push({ name, ok: false, note: String(e.message || e).split('\n')[0], ms: Date.now() - t0 });
    console.log(`  ❌ ${name} — ${String(e.message || e).split('\n')[0]}`);
  }
}
const skip = (name, why) => { results.push({ name, ok: null, note: why }); console.log(`  ⏭  ${name} — ${why}`); };
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };

function writeReport(extra) {
  const lines = [
    `# Live bidder test report`, ``, `Site: ${SITE}`, `Run: ${new Date().toString()}`, ``,
    extra || '',
    `| Result | Test | Notes |`, `|---|---|---|`,
    ...results.map((r) => `| ${r.ok === true ? '✅ PASS' : r.ok === false ? '❌ FAIL' : '⏭ SKIP'} | ${r.name} | ${String(r.note).replace(/\|/g, '/')} |`),
    ``, `Screenshots are in this folder.`, ``,
    `**Next:** erase the test data in the admin panel (Settings & Links → Erase all bids and bidders).`,
  ];
  fs.writeFileSync(path.join(OUT, 'report.md'), lines.join('\n'));
}

// ---------- read the site's public config ----------
const cfgText = await (await fetch(SITE + 'config.js', { cache: 'no-store' })).text();
const SUPA = (cfgText.match(/supabaseUrl:\s*'([^']+)'/) || [])[1];
const KEY = (cfgText.match(/supabaseAnonKey:\s*'([^']+)'/) || [])[1];
if (!SUPA || !KEY || /YOUR-/.test(SUPA + KEY)) { console.log('⛔ The site has no database settings yet (docs/config.js). Stopping.'); process.exit(2); }
const api = async (p, body, method) => {
  const r = await fetch(SUPA + p, { method: method || (body ? 'POST' : 'GET'), headers: { apikey: KEY, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await r.json(); } catch (e) {}
  return { status: r.status, data };
};

// ---------- safety gate: test mode only ----------
const poll0 = await api('/rest/v1/rpc/poll', { p_since: 0 });
if (poll0.status !== 200) { console.log(`⛔ Can't reach the auction database (status ${poll0.status}). Stopping.`); process.exit(2); }
if (!poll0.data.settings.test_mode) {
  console.log('⛔ TEST MODE IS OFF. The auction may have real bidders, so these tests will not run.');
  console.log('   Turn test mode on in the admin panel first (Settings & Links → Turn test mode on).');
  process.exit(2);
}
{
  const now = Date.parse(poll0.data.now), st = poll0.data.settings;
  if (!(now >= Date.parse(st.open_at) && now < Date.parse(st.close_at))) {
    console.log('⛔ BIDDING IS NOT OPEN right now, so bids would be refused.');
    console.log(`   Opens ${st.open_at}, closes ${st.close_at}. In the admin panel: Settings & Links → Bidding → Open bidding now (or Reopen bidding).`);
    process.exit(2);
  }
}
const itemsRes = await api('/rest/v1/items?select=*&active=eq.true&order=item_no.asc');
const items = itemsRes.data || [];
const bidsAll = poll0.data.bids;
const soldIds = new Set(bidsAll.filter((b) => b.is_buy_now).map((b) => b.item_id));
const topOf = (id) => bidsAll.filter((b) => b.item_id === id).sort((a, b) => b.amount - a.amount)[0];
const bidItem = items.find((i) => !soldIds.has(i.id));
const buyItem = items.find((i) => i !== bidItem && i.buy_now && !soldIds.has(i.id) && (!topOf(i.id) || topOf(i.id).amount < i.buy_now));

console.log(`\nLive bidder tests → ${SITE}\nTest mode is ON and bidding is open. ${items.length} visible item(s).\n`);
if (!bidItem) { console.log('⛔ Add at least 2 items in the admin panel (one with a Buy Now price), then run again.'); process.exit(2); }

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const consoleErrors = [];
const watch = (page, who) => {
  page.on('pageerror', (e) => consoleErrors.push(`${who}: ${e.message}`));
  // refused bids/joins come back as HTTP 400 on purpose, so failed requests aren't script errors
  page.on('console', (m) => { if (m.type() === 'error' && !/websocket|realtime|favicon|Failed to load resource/i.test(m.text())) consoleErrors.push(`${who}: ${m.text()}`); });
  openPages.push([who, page]);
};
const uid = Date.now().toString().slice(-6);
const A = { name: 'Test Bidder A', email: `auction-test-${uid}-a@example.com`, phone: `630555${uid.slice(-4)}` };
const B = { name: 'Test Bidder B', email: `auction-test-${uid}-b@example.com`, phone: `312555${String((+uid.slice(-4) + 1) % 10000).padStart(4, '0')}` };
const shot = (page, name, full) => page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: !!full });

const pa = await (await browser.newContext(phone)).newPage(); watch(pa, 'Bidder A');
const pb = await (await browser.newContext(phone)).newPage(); watch(pb, 'Bidder B');
let noA, noB;

async function join(page, who) {
  if (await page.locator('#joinBig').count()) await page.click('#joinBig'); else await page.click('#joinTop');
  await page.fill('#jf input[name=name]', who.name);
  await page.fill('#jf input[name=email]', who.email);
  await page.fill('#jf input[name=phone]', who.phone);
  await page.click('#jf button[type=submit]');
  await page.waitForSelector('.bigno', { timeout: 15000 });
  const no = (await page.innerText('.bigno')).trim();
  await page.click('.sheet #ok');
  return no;
}

await step('Bidder page loads and lists items', async () => {
  await pa.goto(SITE, { waitUntil: 'networkidle' });
  await pa.waitForSelector('.row', { timeout: 20000 });
  await shot(pa, '01-home');
  return `${await pa.locator('.row').count()} items shown`;
});

await step('Logged-out visitors cannot read bidder details', async () => {
  const r = await api('/rest/v1/bidders?select=*');
  expect(r.status >= 400 || (Array.isArray(r.data) && r.data.length === 0), `bidder table answered with ${JSON.stringify(r.data).slice(0, 80)}`);
  return `blocked (status ${r.status})`;
});

await step('Bids cannot be written directly, only through the bidding rules', async () => {
  const r = await api('/rest/v1/bids', { item_id: bidItem.id, bidder_no: 999, amount: 1 });
  expect(r.status >= 400, `direct insert answered ${r.status}`);
  const r2 = await api('/rest/v1/rpc/admin_reset', { p_include_bidders: true });
  expect(r2.status >= 400, `admin_reset answered ${r2.status}`);
  return `refused (${r.status}, ${r2.status})`;
});

await step('Bidder A joins and gets a 3-digit number', async () => {
  noA = await join(pa, A);
  expect(/^\d{3}$/.test(noA), `got "${noA}"`);
  await shot(pa, '02-joined');
  return `#${noA}`;
});

await step('Bidder B joins from an item page', async () => {
  await pb.goto(SITE + '#/item/' + bidItem.id, { waitUntil: 'networkidle' });
  await pb.waitForSelector('#placeBid, .bidbox', { timeout: 20000 });
  noB = await join(pb, B);
  expect(/^\d{3}$/.test(noB) && noB !== noA, `got "${noB}"`);
  return `#${noB}`;
});

await step('Bidder A places the minimum bid', async () => {
  await pa.goto(SITE + '#/item/' + bidItem.id); await pa.waitForSelector('#placeBid', { timeout: 15000 });
  await pa.click('#placeBid'); await pa.click('.sheet #go');
  await pa.waitForSelector('#toast.ok', { timeout: 15000 });
  await pa.waitForFunction(() => /highest bidder/i.test(document.querySelector('#dyn')?.innerText || ''), null, { timeout: 15000 });
  await shot(pa, '03-a-winning', true);
});

await step('Bidder B outbids A, and A sees "outbid" within 10 seconds', async () => {
  await pb.goto(SITE + '#/item/' + bidItem.id);
  // B's phone must first show A's bid (live update, within a few seconds)
  await pb.waitForFunction((n) => (document.querySelector('#dyn')?.innerText || '').includes('leader #' + n), noA, { timeout: 12000 });
  await pb.waitForSelector('#placeBid', { timeout: 5000 });
  await pb.click('#placeBid'); await pb.click('.sheet #go'); await pb.waitForSelector('#toast.ok', { timeout: 15000 });
  const t0 = Date.now();
  await pa.waitForSelector('#toast.err.show, .alert-red', { timeout: 10000 });
  await shot(pa, '04-a-outbid', true);
  return `alert after ${((Date.now() - t0) / 1000).toFixed(1)}s`;
});

await step('A bid below the minimum is refused', async () => {
  const tok = await pa.evaluate(() => JSON.parse(localStorage.getItem('aahan-bidder')).token);
  const target = items.find((i) => i !== bidItem && i !== buyItem && !soldIds.has(i.id)) || buyItem || bidItem;
  const r = await api('/rest/v1/rpc/place_bid', { p_token: tok, p_item_id: target.id, p_amount: 1 });
  expect(r.status >= 400 && /lowest bid/i.test(JSON.stringify(r.data)), `answered ${r.status}: ${JSON.stringify(r.data).slice(0, 100)}`);
  return 'refused with the right message';
});

await step('A bid between the steps is refused (phone and server)', async () => {
  const inc = Number(bidItem.min_increment);
  if (!(inc > 1)) return 'skipped: this item goes up by $1';
  await pa.goto(SITE + '#/item/' + bidItem.id); await pa.waitForSelector('#amt', { timeout: 15000 });
  const min = Number(await pa.getAttribute('#amt', 'min'));
  const off = min + inc + 1;
  await pa.waitForSelector('#toast.show', { state: 'hidden', timeout: 10000 }).catch(() => {});
  await pa.fill('#amt', String(off)); await pa.click('#placeBid');
  await pa.waitForSelector('#toast.err.show', { timeout: 8000 });
  const msg = await pa.innerText('#toast');
  expect(/steps/i.test(msg), `phone said: ${msg}`);
  expect(!(await pa.locator('.sheet #go').count()), 'the confirm sheet opened for an off-step amount');
  const tok = await pa.evaluate(() => JSON.parse(localStorage.getItem('aahan-bidder')).token);
  const r = await api('/rest/v1/rpc/place_bid', { p_token: tok, p_item_id: bidItem.id, p_amount: off });
  expect(r.status >= 400 && /steps/i.test(JSON.stringify(r.data)), `server answered ${r.status}: ${JSON.stringify(r.data).slice(0, 120)}`);
  return `$${off} refused: "${msg.trim()}"`;
});

await step('The leader can raise their own bid (with an "already winning" confirm)', async () => {
  await pb.goto(SITE + '#/item/' + bidItem.id);
  await pb.waitForFunction(() => /highest bidder/i.test(document.querySelector('#dyn')?.innerText || ''), null, { timeout: 15000 });
  await pb.waitForSelector('#placeBid', { timeout: 5000 });
  expect(/raise my bid/i.test(await pb.innerText('#placeBid')), 'the leader sees no "Raise my bid" button');
  const hasBuy = await pb.locator('#buyNow').count();
  const before = Number((await pb.innerText('#dyn .big')).replace(/[^0-9]/g, ''));
  await pb.click('#placeBid');
  await pb.waitForSelector('.sheet #go', { timeout: 5000 });
  const sheetTxt = await pb.innerText('.sheet');
  expect(/raise your own bid/i.test(sheetTxt) && /already winning/i.test(sheetTxt), `confirm said: ${sheetTxt.slice(0, 120)}`);
  await pb.click('.sheet #go'); await pb.waitForSelector('#toast.ok', { timeout: 15000 });
  await pb.waitForFunction((b) => Number((document.querySelector('#dyn .big')?.innerText || '').replace(/[^0-9]/g, '')) > b, before, { timeout: 15000 });
  const after = Number((await pb.innerText('#dyn .big')).replace(/[^0-9]/g, ''));
  expect(/leader #/i.test(await pb.innerText('#dyn')) && (await pb.innerText('#dyn')).includes('leader #' + noB), 'B is no longer the leader');
  return `$${before} → $${after}${hasBuy ? ', Buy Now also offered' : ''}`;
});

await step('Same email + different phone is refused; email + last 4 digits gets the same number back', async () => {
  const pc = await (await browser.newContext(phone)).newPage(); watch(pc, 'New phone');
  await pc.goto(SITE, { waitUntil: 'networkidle' });
  await pc.click('#joinBig');
  await pc.fill('#jf input[name=name]', A.name); await pc.fill('#jf input[name=email]', A.email.toUpperCase());
  await pc.fill('#jf input[name=phone]', '7735550000'); await pc.click('#jf button[type=submit]');
  await pc.waitForSelector('#jerr:not(.hidden)', { timeout: 10000 });
  await pc.click('#toRecover');
  await pc.fill('#rf input[name=email]', A.email); await pc.fill('#rf input[name=last4]', A.phone.slice(-4));
  await pc.click('#rf button[type=submit]');
  await pc.waitForSelector('.bigno', { timeout: 10000 });
  const again = (await pc.innerText('.bigno')).trim();
  expect(again === noA, `got #${again}, expected #${noA}`);
  await shot(pc, '05-recovered');
  await pc.context().close();
  return `#${again} again`;
});

if (buyItem) {
  await step('A bid at or above Buy Now offers Buy Now instead (cancelled, nothing placed)', async () => {
    await pb.goto(SITE + '#/item/' + buyItem.id); await pb.waitForSelector('#amt', { timeout: 15000 });
    const st = Number(buyItem.starting_bid), inc = Number(buyItem.min_increment) || 1, bn = Number(buyItem.buy_now);
    const min = Number(await pb.getAttribute('#amt', 'min'));
    let amt = st + Math.ceil(Math.max(0, bn - st) / inc) * inc; if (amt < min) amt = min;
    const bidsBefore = await pb.evaluate(() => window.Auction.state.bids.size);
    await pb.fill('#amt', String(amt)); await pb.click('#placeBid');
    await pb.waitForSelector('.sheet #buy', { timeout: 8000 });
    const txt = await pb.innerText('.sheet');
    expect(/buy now price/i.test(txt) && /anyway/i.test(txt), `sheet said: ${txt.slice(0, 140)}`);
    await shot(pb, '05b-over-buy-now', false);
    await pb.click('.sheet #cancel'); await pb.waitForTimeout(1500);
    expect(await pb.evaluate(() => window.Auction.state.bids.size) === bidsBefore, 'a bid was placed even though it was cancelled');
    return `typed $${amt} (Buy Now $${bn}): offered "Buy now" or "Bid anyway"`;
  });

  await step('Buy Now sells the item and everyone sees SOLD', async () => {
    await pb.goto(SITE + '#/item/' + buyItem.id); await pb.waitForSelector('#buyNow', { timeout: 15000 });
    await pb.click('#buyNow'); await pb.click('.sheet #go'); await pb.waitForSelector('#toast.ok', { timeout: 15000 });
    await pa.goto(SITE + '#/item/' + buyItem.id);
    await pa.waitForFunction(() => /sold with Buy Now/i.test(document.querySelector('#dyn')?.innerText || ''), null, { timeout: 12000 });
    expect(await pa.locator('#placeBid').count() === 0, 'bid button still showing on a sold item');
    await shot(pa, '06-sold', true);
    // a sold item leaves the bidding list on phones
    await pa.goto(SITE + '#/'); await pa.waitForSelector('#itemsList', { timeout: 10000 });
    await pa.waitForFunction((t) => ![...document.querySelectorAll('.row-title')].some((e) => e.textContent.trim() === t), buyItem.title, { timeout: 8000 });
    return `${buyItem.item_code || "item"}, and it left the bidding list`;
  });
} else { skip('A bid at or above Buy Now offers Buy Now instead (cancelled, nothing placed)', 'no unsold item with a Buy Now price'); skip('Buy Now sells the item and everyone sees SOLD', 'no unsold item with a Buy Now price; add one and run again'); }

await step('My Bids page shows A\'s items', async () => {
  await pa.goto(SITE + '#/mine'); await pa.waitForSelector('.summary', { timeout: 10000 });
  expect(await pa.locator('.row').count() >= 1, 'no items listed');
  await shot(pa, '07-my-bids', true);
});

await step('Winners page loads', async () => {
  await pa.goto(SITE + '#/winners'); await pa.waitForSelector('#view .list, #view .alert', { timeout: 10000 });
  if (buyItem) expect((await pa.innerText('#view')).includes(buyItem.title), 'sold item missing from Winners');
  await shot(pa, '08-winners', true);
});

await step('Stage screen (monitor): logo, countdown, 3 cards per row', async () => {
  const ps = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage(); watch(ps, 'Stage');
  await ps.goto(SITE + 'stage.html', { waitUntil: 'networkidle' });
  await ps.waitForSelector('.tile', { timeout: 20000 });
  await ps.waitForTimeout(1500);
  const tiles = await ps.locator('.tile').count();
  const cols = await ps.evaluate(() => getComputedStyle(document.querySelector('#grid')).gridTemplateColumns.split(' ').length);
  expect(cols === 3, `${cols} cards per row, expected 3`);
  expect(await ps.evaluate(() => { const i = document.querySelector('.hdr .logo'); return !!i && i.complete && i.naturalWidth > 0; }), 'logo did not load');
  expect(/closes in|opens in|closed/i.test(await ps.innerText('#clock')), 'no countdown');
  expect(/^\$[\d,]+$/.test((await ps.innerText('#totalVal')).trim()), 'no Total Raised amount');
  if (buyItem && tiles >= items.indexOf(buyItem) + 1) expect(await ps.locator('.tile.sold .stamp').count() >= 1, 'sold item has no SOLD stamp');
  const totalTxt = (await ps.innerText('#totalVal')).trim();
  await shot(ps, '09-stage');
  await ps.context().close();
  return `${tiles} cards on this page, Total Raised ${totalTxt}`;
});

await step('Live board tab on a phone stays inside the app, with the bottom menu', async () => {
  await pa.goto(SITE + '#/'); await pa.waitForSelector('.row', { timeout: 15000 });
  await pa.click('.tabs a[data-tab=board]');
  await pa.waitForSelector('.total-card', { timeout: 20000 });
  expect(/#\/board$/.test(pa.url()), `went to ${pa.url()}`);
  expect(await pa.locator('.tabs a[data-tab=board]').isVisible(), 'bottom menu missing on the live board');
  expect(/^\$[\d,]+$/.test((await pa.innerText('.total-card b')).trim()), 'no Total Raised on the phone board');
  const over = await pa.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over <= 1, `live board is ${over}px too wide for the phone`);
  expect(await pa.locator('.bcard').count() === items.length, 'not every item is listed on the phone board');
  await shot(pa, '09b-live-board-phone', true);
  await pa.click('.tabs a[data-tab=items]');
  await pa.waitForSelector('.row', { timeout: 15000 });
  return 'board, then back to Items with the menu';
});

await step('Item IDs exist for the admin, but phones and the stage show the custom line instead', async () => {
  const codes = items.map((i) => i.item_code);
  const bad = codes.filter((c) => !/^[A-Z]{2}-\d{3}$/.test(c || ''));
  expect(!bad.length, `bad Item IDs: ${bad.join(', ') || '(missing)'}`);
  expect(new Set(codes).size === codes.length, 'two items share an Item ID');
  const re = new RegExp('\\b(' + codes.join('|') + ')\\b');
  await pa.goto(SITE + '#/'); await pa.waitForSelector('.row', { timeout: 15000 });
  const phoneTxt = await pa.innerText('body');
  expect(!re.test(phoneTxt), `an Item ID shows on the phone: ${(phoneTxt.match(re) || [])[0]}`);
  const ps = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  await ps.goto(SITE + 'stage.html'); await ps.waitForSelector('.tile', { timeout: 20000 }); await ps.waitForTimeout(1500);
  const stageTxt = await ps.innerText('body');
  expect(!re.test(stageTxt), `an Item ID shows on the stage: ${(stageTxt.match(re) || [])[0]}`);
  const withLine = items.filter((i) => (i.custom_line_1 || '').trim());
  for (const i of withLine.slice(0, 3)) expect(stageTxt.includes(i.custom_line_1.trim()) || phoneTxt.includes(i.custom_line_1.trim()), `custom line "${i.custom_line_1}" not shown`);
  await ps.context().close();
  return `${codes.length} IDs kept for admin; none on phone or stage; ${withLine.length} item(s) with a custom line`;
});

for (const [label, vp] of [['iPhone SE 375×667', { width: 375, height: 667 }], ['iPhone 15 Pro Max 430×932', { width: 430, height: 932 }], ['Android 412×915', { width: 412, height: 915 }]]) {
  await step(`Fits the screen without sideways scrolling: ${label}`, async () => {
    const p = await (await browser.newContext({ ...phone, viewport: vp })).newPage(); watch(p, label);
    await p.goto(SITE, { waitUntil: 'networkidle' }); await p.waitForSelector('.row', { timeout: 20000 });
    const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await shot(p, '10-' + label.replace(/[^a-z0-9]+/gi, '-'));
    await p.goto(SITE + '#/item/' + bidItem.id); await p.waitForTimeout(800);
    const over2 = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await p.context().close();
    expect(over <= 1 && over2 <= 1, `page is ${Math.max(over, over2)}px too wide`);
  });
}

await step('No script errors in any page', async () => {
  expect(consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
});

await browser.close();
writeReport(`Fake bidders created: #${noA || '?'} (${A.email}), #${noB || '?'} (${B.email})\n`);
console.log(`\n${failed ? '❌ ' + failed + ' test(s) failed' : '✅ All tests passed'}. Report: ${path.join(OUT, 'report.md')}`);
console.log('Next: erase the test data in the admin panel (Settings & Links → Erase all bids and bidders).');
process.exit(failed ? 1 : 0);
