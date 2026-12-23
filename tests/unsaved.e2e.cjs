// 保存できなかった操作を「失敗 → 回復 → 別の記録 → やり直し / 取りやめ / 書き出し」で総当たりする。
// 実行: node tests/unsaved.e2e.cjs (HTML=別の版の index.html を指定できる)
const chromium = require('playwright')[process.env.BROWSER || 'chromium'];
const { readFileSync } = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const html = readFileSync(process.env.HTML || path.join(__dirname, '..', 'index.html'), 'utf8');
const URL_ = 'http://studyboard.test/';
const TODAY = '2026-12-22';
const SEED = {
  subjects: [{ id: 's1', name: '診療情報管理士', color: '#2563eb', archived: false }, { id: 's2', name: '英語', color: '#7c3aed', archived: false }, { id: 's3', name: '投資', color: '#f59e0b', archived: false }],
  logs: [{ id: 1, date: TODAY, subjectId: 's1', minutes: 10, memo: 'A' }],
  goals: { weekly: { s1: 5 }, milestones: { s1: [{ text: 'M', done: false }] }, restDay: '0' },
};
const IMPORTED = { subjects: SEED.subjects, logs: [{ id: 9, date: TODAY, subjectId: 's1', minutes: 5, memo: 'FILE' }], goals: {} };

const sub = (d, id) => d.subjects.find(s => s.id === id);
const hasMemo = (d, m) => d.logs.some(l => l.memo === m);
const ms = (d, t) => (d.goals.milestones.s1 || []).find(m => m.text === t);
const has = (d, minutes) => d.logs.some(l => l.minutes === minutes);
const hasSample = d => hasMemo(d, 'ICD-10コーディング演習');
const go_ = (p, n) => p.evaluate(x => go(x), n);
const quick = async (p, sid, min) => { await go_(p, 'dashboard'); await p.click(`#quick-subjects [data-sid="${sid}"]`); await p.click(`#quick-durations [data-min="${min}"]`); };
const settingsRow = (p, i) => p.locator('.subject-mgmt-item').nth(i);

// queued: やり直しに残る操作。removes: 消す操作(書き出しには当てない)
const OPS = [
  { name: '2タップの記録', queued: true, act: p => quick(p, 's1', 30), effect: d => has(d, 30) },
  { name: '記録フォーム', queued: true, act: async p => { await go_(p, 'log'); await p.click('#log-subjects [data-sid="s1"]'); await p.click('#log-durations [data-min="120"]'); await p.fill('#log-memo', 'FORM'); await p.click('.save-btn'); }, effect: d => hasMemo(d, 'FORM') },
  { name: '取り消し', queued: true, removes: true, prep: p => quick(p, 's1', 60), act: p => p.click('#toast button'), effect: d => !has(d, 60) },
  { name: '記録の削除', queued: true, removes: true, act: async p => { await go_(p, 'log'); await p.click('#log-today button[aria-label="この記録を削除"]'); }, effect: d => !hasMemo(d, 'A') },
  { name: '記録の直し', queued: true, act: async p => { await go_(p, 'log'); await p.click('#log-today >> text=直す'); await p.fill('.log-edit [name="minutes"]', '25'); await p.click('.log-edit >> text=直して保存'); }, effect: d => d.logs.some(l => l.memo === 'A' && l.minutes === 25) },
  { name: '進んだところのメモ', queued: true, prep: p => quick(p, 's1', 60), act: async p => { await p.fill('#quick-memo', 'P5'); await p.press('#quick-memo', 'Enter'); }, effect: d => d.logs.some(l => l.minutes === 60 && l.memo === 'P5') },
  { name: '科目を最初の画面で足す', queued: true, act: async p => { await go_(p, 'dashboard'); await p.click('text=ほかの科目を足す'); await p.fill('#quick-new', '足した科目'); await p.press('#quick-new', 'Enter'); }, effect: d => d.subjects.some(s => s.name === '足した科目') },
  { name: '日付の変更', queued: true, act: async p => { await go_(p, 'detail'); await p.fill('.log-date-edit >> nth=0', '2026-12-01'); }, effect: d => d.logs.some(l => l.memo === 'A' && l.date === '2026-12-01') },
  { name: '週間目標', queued: true, act: async p => { await go_(p, 'goals'); await p.fill('.goal-input-row input[type="number"] >> nth=0', '8'); await p.press('.goal-input-row input[type="number"] >> nth=0', 'Tab'); }, effect: d => d.goals.weekly.s1 === 8 },
  { name: 'マイルストーン追加', queued: true, act: async p => { await go_(p, 'goals'); await p.fill('#ms-input-s1', 'NEW'); await p.click('.add-milestone button >> nth=0'); }, effect: d => !!ms(d, 'NEW') },
  { name: 'マイルストーン完了', queued: true, act: async p => { await go_(p, 'goals'); await p.click('.milestone-item input >> nth=0'); }, effect: d => !!ms(d, 'M') && ms(d, 'M').done },
  { name: 'マイルストーン削除', queued: true, removes: true, act: async p => { await go_(p, 'goals'); await p.click('.milestone-item button >> nth=0'); }, effect: d => !ms(d, 'M') },
  { name: '休みの曜日', queued: true, act: async p => { await go_(p, 'goals'); await p.selectOption('#goals-rest-day', '6'); }, effect: d => d.goals.restDay === '6' },
  { name: '科目名', queued: true, act: async p => { await go_(p, 'settings'); await settingsRow(p, 0).locator('input[type="text"]').fill('改名'); await settingsRow(p, 0).locator('input[type="text"]').press('Tab'); }, effect: d => sub(d, 's1').name === '改名' },
  { name: '色', queued: true, act: async p => { await go_(p, 'settings'); await settingsRow(p, 0).locator('input[type="color"]').fill('#112233'); }, effect: d => sub(d, 's1').color === '#112233' },
  { name: 'アーカイブ', queued: true, act: async p => { await go_(p, 'settings'); await settingsRow(p, 2).locator('button:has-text("アーカイブ")').click(); }, effect: d => sub(d, 's3').archived },
  { name: '科目の削除', queued: true, removes: true, act: async p => { await go_(p, 'settings'); await settingsRow(p, 2).locator('button:has-text("削除")').click(); }, effect: d => !sub(d, 's3') },
  { name: '科目の追加', queued: true, act: async p => { await go_(p, 'settings'); await p.click('text=+ 科目を追加'); }, effect: d => d.subjects.some(s => s.name === '新しい科目') },
  { name: '読み込み', queued: false, act: async p => { await go_(p, 'settings'); await p.setInputFiles('input[type="file"]', { name: 'old.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(IMPORTED)) }); await p.waitForTimeout(200); }, effect: d => hasMemo(d, 'FILE') },
  { name: 'サンプル削除', queued: false, samples: true, act: async p => { await go_(p, 'dashboard'); await p.click('text=サンプルを消す'); }, effect: d => !hasSample(d) },
  { name: 'サンプルを元に戻す', queued: false, samples: true, prep: async p => { await go_(p, 'dashboard'); await p.click('text=サンプルを消す'); }, act: p => p.click('#dash-notes >> text=元に戻す'), effect: hasSample },
  { name: '全データリセット(消せない)', queued: false, act: async p => { await p.evaluate(() => { window.__rm = Storage.prototype.removeItem; Storage.prototype.removeItem = () => { throw new DOMException('no', 'SecurityError'); }; }); await go_(p, 'settings'); await p.click('text=全データリセット'); await p.click('text=リセットする'); await p.evaluate(() => { Storage.prototype.removeItem = window.__rm; }); }, effect: d => d.logs.length === 0 },
];

let browser;
async function open(ctx) {
  ctx = ctx || await browser.newContext({ timezoneId: 'Asia/Tokyo', viewport: { width: 390, height: 844 }, acceptDownloads: true });
  if (!ctx.__ready) { ctx.__ready = true; await ctx.clock.install({ time: new Date(TODAY + 'T12:00:00+09:00') }); await ctx.route('**/*', r => r.request().url() === URL_ ? r.fulfill({ body: html, contentType: 'text/html; charset=utf-8' }) : r.abort()); }
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  page.on('dialog', d => d.accept());
  await page.goto(URL_);
  return { page, ctx };
}
async function seed(page, samples) {
  await page.evaluate(([d, s]) => {
    // サンプルは作られたときの番号のままでないと見分けられないので、こちらの記録の番号をずらす
    if (s) { d.logs[0].id = 9000; d.logs = d.logs.concat(sampleLogs()); }
    localStorage.setItem('studyboard_data', JSON.stringify(d));
  }, [SEED, !!samples]);
  await page.reload();
}
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('studyboard_data')));
const BREAK = () => { window.__set = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }; };
const FIX = () => { Storage.prototype.setItem = window.__set; };
async function exported(page) {
  await go_(page, 'settings');
  const inBar = await page.locator('#unsaved >> text=書き出して残す').count();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click(inBar ? '#unsaved >> text=書き出して残す' : 'text=控えを書き出す(JSON)')]);
  return JSON.parse(readFileSync(await dl.path(), 'utf8'));
}

async function scenario(op, variant) {
  const { page } = await open();
  await seed(page, op.samples);
  if (op.prep) await op.prep(page);
  await page.evaluate(BREAK);
  await op.act(page);
  await page.evaluate(FIX);
  assert.equal(op.effect(await stored(page)), false, '失敗した時点で保存は変わらない');
  await page.clock.runFor(1000);
  await quick(page, 's2', 45);
  assert.ok(has(await stored(page), 45), '別の記録が保存される');
  const before = await stored(page);
  let data;
  if (variant === 'やり直し') {
    if (op.queued) await page.click('#unsaved >> text=もう一度保存する');
    data = await stored(page);
    assert.equal(op.effect(data), op.queued, 'やり直しの結果');
    assert.equal(await page.locator('#unsaved').isVisible(), false, '知らせが消える');
  } else if (variant === '取りやめ') {
    if (op.queued) await page.click('#unsaved .btn-row >> text=取りやめる');
    data = await stored(page);
    assert.deepEqual(data, before, '取りやめは保存を変えない');
  } else {
    data = await exported(page);
    assert.equal(op.effect(data), op.queued && !op.removes, '書き出しの未保存分');
    assert.deepEqual(await stored(page), before, '書き出しは保存を変えない');
  }
  assert.ok(has(data, 45), '別の記録が残る');
  if (!(variant === 'やり直し' && op.name === '記録の削除')) assert.ok(hasMemo(data, 'A'), '元の記録が残る');
}

const EXTRA = {
  '読み込みに失敗 → 回復 → 記録を足しても、記録は全部残り、書き出しにも入る(第三者の再現)': async () => {
    const { page } = await open();
    await seed(page);
    await quick(page, 's1', 30);
    await page.evaluate(BREAK);
    await go_(page, 'settings');
    await page.setInputFiles('input[type="file"]', { name: 'old.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(IMPORTED)) });
    await page.waitForTimeout(200);
    await page.evaluate(FIX);
    await quick(page, 's1', 45);
    await page.clock.runFor(1000);
    await quick(page, 's1', 60);
    assert.equal(await page.locator('#unsaved').isVisible(), false);
    const out = await exported(page);
    for (const d of [await stored(page), out]) assert.deepEqual(d.logs.map(l => l.minutes).sort((a, b) => a - b), [10, 30, 45, 60]);
  },
  'フォームで失敗 → 書き直して保存しても、窓を出さず、捨てるのは帯のボタンだけ': async () => {
    const { page } = await open();
    await seed(page);
    await go_(page, 'log');
    await page.click('#log-subjects [data-sid="s1"]');
    await page.click('#log-durations [data-min="30"]');
    await page.fill('#log-memo', '直す前');
    await page.evaluate(BREAK);
    await page.click('.save-btn');
    await page.evaluate(FIX);
    await page.clock.runFor(1000);
    await page.fill('#log-memo', '直した後');
    const messages = [];
    page.on('dialog', d => messages.push(d.message()));
    await page.click('.save-btn');
    assert.deepEqual(messages, []);
    assert.match(await page.textContent('#unsaved'), /直す前/);
    await page.click('#unsaved >> text=この分は取りやめる');
    assert.equal(await page.locator('#unsaved').isVisible(), false);
    assert.deepEqual((await stored(page)).logs.filter(l => l.minutes === 30).map(l => l.memo), ['直した後']);
  },
  '同じ時間の別の学習は、保留が残り、やり直すと2件になる': async () => {
    const { page } = await open();
    await seed(page);
    await go_(page, 'log');
    await page.click('#log-subjects [data-sid="s1"]');
    await page.click('#log-durations [data-min="30"]');
    await page.fill('#log-memo', '朝の分');
    await page.evaluate(BREAK);
    await page.click('.save-btn');
    await page.evaluate(FIX);
    await page.clock.runFor(1000);
    await page.fill('#log-memo', '夜の分');
    await page.click('.save-btn');
    await page.click('#unsaved >> text=もう一度保存する');
    const d = await stored(page);
    assert.ok(hasMemo(d, '朝の分') && hasMemo(d, '夜の分'));
  },
  '日付の変更と削除の両方が失敗しても、やり直すと削除され、知らせは残らない': async () => {
    const { page } = await open();
    await seed(page);
    await page.evaluate(BREAK);
    await go_(page, 'detail');
    await page.fill('.log-date-edit >> nth=0', '2026-12-01');
    await page.click('#detail-content button[aria-label="この記録を削除"]');
    await page.evaluate(FIX);
    const messages = [];
    page.on('dialog', d => messages.push(d.message()));
    await page.click('#unsaved >> text=もう一度保存する');
    assert.equal((await stored(page)).logs.length, 0);
    assert.equal(await page.locator('#unsaved').isVisible(), false);
    assert.deepEqual(messages, []);
  },
  '失敗のあと別のタブで直した値は、やり直しで上書きしない': async () => {
    const a = await open();
    await seed(a.page);
    await go_(a.page, 'settings');
    await a.page.evaluate(BREAK);
    const name = settingsRow(a.page, 0).locator('input[type="text"]');
    await name.fill('古い案'); await name.press('Tab');
    await a.page.evaluate(FIX);
    const b = await open(a.ctx);
    await go_(b.page, 'settings');
    const other = settingsRow(b.page, 0).locator('input[type="text"]');
    await other.fill('新しい名前'); await other.press('Tab');
    await a.page.click('#unsaved >> text=もう一度保存する');
    assert.equal(sub(await stored(a.page), 's1').name, '新しい名前');
  },
  '保留の記録の科目が消えていたら、科目を戻して保存する': async () => {
    const { page } = await open();
    await seed(page);
    await page.evaluate(BREAK);
    await quick(page, 's3', 90);
    await page.evaluate(FIX);
    await go_(page, 'settings');
    await settingsRow(page, 2).locator('button:has-text("削除")').click();
    await page.click('#unsaved >> text=もう一度保存する');
    const d = await stored(page);
    assert.ok(sub(d, 's3') && has(d, 90));
  },
};

(async () => {
  browser = await chromium.launch();
  const cases = {};
  for (const op of OPS) for (const v of ['やり直し', '取りやめ', '書き出し']) cases[`${op.name} × ${v}`] = () => scenario(op, v);
  Object.assign(cases, EXTRA);
  let failed = 0;
  for (const [name, run] of Object.entries(cases)) {
    try { await run(); }
    catch (e) { failed++; console.log('NG   ' + name + ': ' + e.message.split('\n')[0]); }
    for (const c of browser.contexts()) await c.close();
  }
  await browser.close();
  console.log(`${Object.keys(cases).length - failed}/${Object.keys(cases).length}`);
  process.exitCode = failed ? 1 : 0;
})();
