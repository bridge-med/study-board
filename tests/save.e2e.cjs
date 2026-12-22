// 保存の失敗・別タブ・壊れたデータを、実際の画面操作で確かめる。実行: node tests/save.e2e.cjs
// HTML=別の版の index.html を指定すると、その版で同じ確認をする
const chromium = require('playwright')[process.env.BROWSER || 'chromium'];
const { readFileSync } = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const html = readFileSync(process.env.HTML || path.join(__dirname, '..', 'index.html'), 'utf8');
const URL_ = 'http://studyboard.test/';
const BREAK_WRITE = () => { window.__real = window.__real || Storage.prototype.setItem; Storage.prototype.setItem = function () { throw new DOMException('full', 'QuotaExceededError'); }; };
const FIX_WRITE = () => { Storage.prototype.setItem = window.__real; };

let browser;
async function open(ctx, init) {
  if (!ctx) {
    ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Tokyo', acceptDownloads: true });
    await ctx.clock.install({ time: new Date('2026-12-22T12:00:00+09:00') }); // 実行する日で結果が変わらないようにする
  }
  const page = await ctx.newPage();
  page.on('dialog', d => d.accept());
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await ctx.route('**/*', r => r.request().url() === URL_ ? r.fulfill({ body: html, contentType: 'text/html; charset=utf-8' }) : r.abort());
  if (init) await page.addInitScript(init);
  await page.goto(URL_);
  // 画面に一度でも出た知らせを残す(あとで上書きされても見逃さない)
  await page.evaluate(() => { window.__toasts = []; const t = document.getElementById('toast'); new MutationObserver(() => window.__toasts.push(t.textContent)).observe(t, { childList: true }); });
  return { page, ctx, errors };
}
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('studyboard_data') || 'null'));
const count = async page => ((await stored(page)) || { logs: [] }).logs.length;
const memory = page => page.evaluate(() => DATA.logs.length);
const toasts = page => page.evaluate(() => window.__toasts.join(' / '));
const banner = page => page.evaluate(() => { const el = document.getElementById('unsaved'); return el && !el.hidden ? el.textContent : ''; });
const nav = (page, name) => page.evaluate(n => go(n), name);
const quick = async (page, min) => { await page.click('#quick-subjects button >> nth=0'); await page.click(`#quick-durations [data-min="${min}"]`); };

const cases = {
  '最初の保存から失敗: 成功と言わず、画面・メモリ・保存が食い違わず、やり直せる': async () => {
    const { page } = await open();
    await page.evaluate(BREAK_WRITE);
    await quick(page, 30);
    assert.doesNotMatch(await toasts(page), /記録しました/);
    assert.equal(await memory(page), 0);
    assert.equal(await count(page), 0);
    assert.match(await banner(page), /保存できていません.*診療情報管理士 30分/s);
    assert.match(await page.textContent('#dash-stats'), /今日の学習時間0分/);
    await page.waitForTimeout(700);
    await page.click('#quick-durations [data-min="30"]'); // 押し直しは、同じ1件のやり直し
    await page.evaluate(FIX_WRITE);
    await page.click('#unsaved >> text=もう一度保存する');
    assert.equal(await count(page), 1);
    assert.equal(await banner(page), '');
  },
  '途中から失敗: 保存済みの記録は残り、削除・取り消し・読み込みも成功と言わない': async () => {
    const { page } = await open();
    await quick(page, 30);
    assert.equal(await count(page), 1);
    await page.evaluate(BREAK_WRITE);
    await page.click('#toast button'); // 取り消し
    assert.equal(await count(page), 1);
    assert.equal(await memory(page), 1);
    await nav(page, 'log');
    await page.click('#log-today button[aria-label="この記録を削除"]');
    assert.equal(await memory(page), 1);
    assert.equal(await page.locator('#log-today .log-item').count(), 1);
    await nav(page, 'settings');
    await page.setInputFiles('input[type="file"]', { name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{"subjects":[],"logs":[],"goals":{}}') });
    await page.waitForTimeout(200);
    assert.equal(await memory(page), 1);
    assert.equal(await count(page), 1);
    assert.doesNotMatch(await toasts(page), /削除しました|取り消しました|読み込みました|インポートしました/);
    assert.match(await banner(page), /保存できていません/);
  },
  '記録フォーム: 失敗したら入力を残し、書き出しに未保存の分も入る': async () => {
    const { page } = await open();
    await nav(page, 'log');
    await page.click('#log-subjects button >> nth=1');
    await page.click('#log-durations [data-min="45"]');
    await page.fill('#log-memo', '長い\n改行と😀 <img src=x onerror=alert(1)>');
    await page.evaluate(BREAK_WRITE);
    await page.click('.save-btn');
    assert.equal(await page.inputValue('#log-memo'), '長い\n改行と😀 <img src=x onerror=alert(1)>');
    assert.doesNotMatch(await toasts(page), /記録しました/);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#unsaved >> text=書き出して残す')]);
    assert.equal(JSON.parse(readFileSync(await dl.path(), 'utf8')).logs.length, 1);
    await page.evaluate(FIX_WRITE);
    await page.waitForTimeout(700);
    await page.click('.save-btn');
    assert.equal(await count(page), 1);
    assert.equal(await page.inputValue('#log-memo'), '');
    assert.equal(await banner(page), '');
    assert.equal(await page.locator('#log-today img').count(), 0);
  },
  '目標・科目の変更が失敗したら、画面は保存されている内容のまま': async () => {
    const { page } = await open();
    await quick(page, 30);
    await page.evaluate(BREAK_WRITE);
    await nav(page, 'goals');
    await page.fill('#ms-input-s1', '模試80点');
    await page.click('.add-milestone button >> nth=0');
    assert.equal(await page.locator('.milestone-item').count(), 0);
    assert.equal(await page.inputValue('#ms-input-s1'), '模試80点');
    await nav(page, 'settings');
    await page.click('text=+ 科目を追加');
    assert.equal(await page.locator('.subject-mgmt-item').count(), 4);
    await page.locator('.subject-mgmt-item button:has-text("アーカイブ")').first().click();
    assert.equal(await page.locator('.subject-mgmt-item button:has-text("復元")').count(), 0);
    assert.doesNotMatch(await toasts(page), /アーカイブしました/);
  },
  '全データリセット: 保存に触れない端末では「リセットしました」と言わない': async () => {
    const { page, errors } = await open();
    await quick(page, 30);
    await page.evaluate(() => { Storage.prototype.removeItem = function () { throw new DOMException('no', 'SecurityError'); }; });
    await nav(page, 'settings');
    await page.click('text=全データリセット');
    await page.click('text=リセットする');
    assert.doesNotMatch(await toasts(page), /リセットしました/);
    assert.equal(await count(page), 1);
    assert.deepEqual(errors, []);
  },
  'localStorage に触れるだけで例外: 画面は開き、残らないことを先に知らせる': async () => {
    const { page, errors } = await open(null, () => { Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); } }); });
    assert.deepEqual(errors, []);
    assert.match(await banner(page), /保存できません/);
    await quick(page, 30);
    assert.doesNotMatch(await toasts(page), /記録しました/);
    assert.equal(await memory(page), 0);
  },
  '2つのタブ: 片方の記録が消えず、もう片方の画面にも出る': async () => {
    const a = await open();
    const b = await open(a.ctx);
    await quick(a.page, 30);
    await quick(b.page, 60);
    await a.page.waitForTimeout(700);
    await quick(a.page, 15);
    assert.equal(await count(a.page), 3);
    await b.page.waitForTimeout(100);
    assert.match(await b.page.textContent('#dash-stats'), /今日の学習時間1時間45分/);
    assert.equal(new Set((await stored(a.page)).logs.map(l => l.id)).size, 3);
  },
  '連打は1件、間をあけた2回は2件': async () => {
    const { page } = await open();
    await page.click('#quick-subjects button >> nth=0');
    await page.dblclick('#quick-durations [data-min="30"]');
    assert.equal(await count(page), 1);
    await page.waitForTimeout(700);
    await page.click('#quick-durations [data-min="30"]');
    assert.equal(await count(page), 2);
  },
  '壊れた保存データを残せないときは上書きしない': async () => {
    const { page } = await open(null, () => {
      const set = Storage.prototype.setItem;
      if (!sessionStorage.getItem('seeded')) { set.call(localStorage, 'studyboard_data', '{"subjects":'); sessionStorage.setItem('seeded', '1'); }
      Storage.prototype.setItem = function (k, v) { if (k.includes('_broken')) throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v); };
    });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#unsaved >> text=元のデータを書き出す')]);
    assert.equal(readFileSync(await dl.path(), 'utf8'), '{"subjects":');
    await quick(page, 30);
    assert.equal(await page.evaluate(() => localStorage.getItem('studyboard_data')), '{"subjects":');
    assert.doesNotMatch(await toasts(page), /記録しました/);
    assert.match(await banner(page), /上書きしない/);
  },
  '番号が重なったファイルでも、削除は1件だけ': async () => {
    const data = { subjects: [{ id: 's1', name: '英語', color: '#2563eb' }], logs: [1, 1, null].map((id, i) => ({ id, date: '2026-12-22', subjectId: 's1', minutes: 10 + i, memo: '' })), goals: {} };
    const { page } = await open();
    await page.evaluate(d => localStorage.setItem('studyboard_data', d), JSON.stringify(data));
    await page.reload();
    await nav(page, 'log');
    await page.click('#log-today button[aria-label="この記録を削除"] >> nth=1');
    assert.equal(await count(page), 2);
  },
  '開いたまま日付が変わったら、記録は新しい日に入る': async () => {
    const ctx = await browser.newContext({ timezoneId: 'Asia/Tokyo' });
    await ctx.clock.install({ time: new Date('2026-12-31T23:59:30+09:00') });
    const { page } = await open(ctx);
    await nav(page, 'log');
    await page.click('#log-subjects button >> nth=0');
    await page.click('#log-durations [data-min="30"]');
    await ctx.clock.fastForward('00:40');
    await page.click('.save-btn');
    assert.equal((await stored(page)).logs[0].date, '2027-01-01');
  },
};

(async () => {
  browser = await chromium.launch();
  let failed = 0;
  for (const [name, run] of Object.entries(cases)) {
    try { await run(); console.log('ok   ' + name); }
    catch (e) { failed++; console.log('NG   ' + name + '\n     ' + e.message.split('\n')[0]); }
    for (const c of browser.contexts()) await c.close();
  }
  await browser.close();
  console.log(`${Object.keys(cases).length - failed}/${Object.keys(cases).length}`);
  process.exitCode = failed ? 1 : 0;
})();
