// 記録帳(月の表)・記録の直し・書き出し・表示する数字を、実際の画面操作で確かめる。実行: node tests/book.e2e.cjs
// HTML=別の版の index.html を指定すると、その版で同じ確認をする
const chromium = require('playwright')[process.env.BROWSER || 'chromium'];
const { readFileSync } = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const html = readFileSync(process.env.HTML || path.join(__dirname, '..', 'index.html'), 'utf8');
const URL_ = 'http://studyboard.test/';
const SUBJECTS = [{ id: 's1', name: '診療情報管理士', color: '#2563eb', archived: false }, { id: 's2', name: '英語', color: '#f59e0b', archived: false }];
const seedOf = (logs, weekly = {}) => ({ subjects: SUBJECTS, logs, goals: { weekly, milestones: {}, restDay: '' } });
const BREAK = () => { window.__set = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }; };
const FIX = () => { Storage.prototype.setItem = window.__set; };

let browser;
async function open(seed, width = 390) {
  const ctx = await browser.newContext({ timezoneId: 'Asia/Tokyo', viewport: { width, height: 844 }, acceptDownloads: true });
  await ctx.clock.install({ time: new Date('2026-12-22T12:00:00+09:00') });
  await ctx.route('**/*', r => r.request().url() === URL_ ? r.fulfill({ body: html, contentType: 'text/html; charset=utf-8' }) : r.abort());
  const page = await ctx.newPage();
  page.setDefaultTimeout(4000);
  page.on('dialog', d => d.accept());
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  await page.goto(URL_);
  if (seed) { await page.evaluate(d => localStorage.setItem('studyboard_data', JSON.stringify(d)), seed); await page.reload(); }
  return page;
}
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('studyboard_data')));
const go_ = (p, n) => p.evaluate(x => go(x), n);
// ボタンの文字が、細い画面でも1行に収まる(「残/す」と折れない)
async function oneLine(page, sel) {
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const lines = await page.$eval(sel, e => { const g = document.createRange(); g.selectNodeContents(e); return new Set([...g.getClientRects()].map(r => Math.round(r.top))).size; });
    assert.equal(lines, 1, `${sel}: 幅 ${width}px で ${lines} 行に折れている`);
  }
}

const cases = {
  '初めて開いた人に、本人が決めていない目標も、続いていないことの赤い 0 も見せない': async () => {
    const page = await open();
    const text = await page.innerText('#screen-dashboard');
    assert.doesNotMatch(text, /目標|連続学習日数|手薄/);
    assert.match(text, /この月の記録はまだありません/);
    await go_(page, 'goals');
    assert.equal(await page.inputValue('.goal-input-row input >> nth=0'), '0');
  },
  '最初の画面から、自分の科目を足して、そのまま記録できる': async () => {
    const page = await open();
    await page.click('text=ほかの科目を足す');
    await oneLine(page, '#quick-add .btn');
    await page.fill('#quick-new', '認定看護師の試験');
    await page.press('#quick-new', 'Enter');
    await page.click('#quick-durations [data-min="15"]');
    const d = await stored(page);
    assert.equal(d.subjects.find(s => s.id === d.logs[0].subjectId).name, '認定看護師の試験');
    assert.match(await page.innerText('#weeks-area'), /認定看護師の試験/);
    assert.doesNotMatch(await page.innerText('#weeks-area'), /投資/); // 使っていない科目は並べない
  },
  '記録のあとに、どこまで進んだかを残せて、次に開いたときに出る': async () => {
    const page = await open(seedOf([{ id: 1, date: '2026-12-10', subjectId: 's1', minutes: 45, memo: '第4章まで' }]));
    assert.match(await page.innerText('#quick-last'), /前回 12月10日\(木\).*45分[\s\S]*第4章まで/);
    await page.click('#quick-durations [data-min="30"]');
    await oneLine(page, '#quick-note .btn');
    await page.fill('#quick-memo', '第5章の問8まで');
    await page.press('#quick-memo', 'Enter');
    assert.equal((await stored(page)).logs.find(l => l.minutes === 30).memo, '第5章の問8まで');
    await page.reload();
    assert.match(await page.innerText('#quick-last'), /第5章の問8まで/);
  },
  '1年前の記録まで月の表で戻り、時間とメモを直せる': async () => {
    const page = await open(seedOf([{ id: 1, date: '2025-12-20', subjectId: 's1', minutes: 60, memo: '古い記録' }, ...Array.from({ length: 40 }, (_, i) => ({ id: 10 + i, date: '2026-11-' + String(1 + i % 28).padStart(2, '0'), subjectId: 's1', minutes: 30, memo: '' }))]));
    for (let i = 0; i < 12; i++) await page.click('#cal-prev');
    assert.equal(await page.textContent('#cal-title'), '2025年12月');
    await page.click('#cal [data-day="2025-12-20"]');
    await page.click('#cal-side >> text=直す');
    await page.fill('.log-edit [name="minutes"]', '45');
    await page.fill('.log-edit [name="memo"]', '直した');
    await page.click('.log-edit >> text=直して保存');
    const log = (await stored(page)).logs.find(l => l.id === 1);
    assert.deepEqual([log.minutes, log.memo, log.date], [45, '直した', '2025-12-20']);
    assert.match(await page.innerText('#cal-side'), /合計 45分/);
  },
  '直しの保存に失敗したら、入力を残し、やり直すと当たる': async () => {
    const page = await open(seedOf([{ id: 1, date: '2026-12-22', subjectId: 's1', minutes: 60, memo: 'A' }]));
    await go_(page, 'log');
    await page.click('#log-today >> text=直す');
    await page.fill('.log-edit [name="minutes"]', '45');
    await page.evaluate(BREAK);
    await page.click('.log-edit >> text=直して保存');
    assert.equal(await page.inputValue('.log-edit [name="minutes"]'), '45');
    assert.equal((await stored(page)).logs[0].minutes, 60);
    assert.match(await page.textContent('#unsaved'), /1時間の直し/);
    await page.evaluate(FIX);
    await page.click('#unsaved >> text=もう一度保存する');
    assert.equal((await stored(page)).logs[0].minutes, 45);
    assert.equal(await page.locator('.log-edit').count(), 0);
  },
  '記録のない科目に「日曜日がいちばん」と出さず、同じ長さの科目を手薄と言わない': async () => {
    const page = await open(seedOf([{ id: 1, date: '2026-12-21', subjectId: 's1', minutes: 90, memo: '' }]));
    await go_(page, 'detail');
    await page.selectOption('#detail-subject', 's2');
    assert.doesNotMatch(await page.innerText('.detail-stats'), /日曜日/);
    const many = Array.from({ length: 8 }, (_, i) => ({ id: 'k' + i, name: '科目' + i, color: '#2563eb', archived: false }));
    const even = await open({ subjects: many, logs: many.map((s, i) => ({ id: i + 1, date: '2026-12-21', subjectId: s.id, minutes: 60, memo: '' })), goals: { weekly: {}, milestones: {}, restDay: '' } });
    assert.doesNotMatch(await even.innerText('#screen-dashboard'), /手薄/);
  },
  '科目ごとの棒が、枠の上にはみ出さない': async () => {
    const page = await open(seedOf([{ id: 1, date: '2026-12-21', subjectId: 's1', minutes: 300, memo: '' }]));
    await go_(page, 'detail');
    const over = await page.evaluate(() => { const c = document.querySelector('.trend-chart').closest('.card').getBoundingClientRect().top; return Math.min(...[...document.querySelectorAll('.trend-bar')].map(b => b.getBoundingClientRect().top)) - c; });
    assert.ok(over >= 8, `枠との間 ${over}px`);
  },
  '表計算用の書き出し: 日付の順で、メモの改行や引用符が崩れず、式として動かない': async () => {
    const page = await open(seedOf([{ id: 2, date: '2026-12-22', subjectId: 's1', minutes: 30, memo: '=1+1' }, { id: 1, date: '2026-12-01', subjectId: 's2', minutes: 15, memo: '「"a", b」\n2行目' }]));
    await go_(page, 'settings');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('text=表計算用に書き出す(CSV)')]);
    assert.equal(readFileSync(await dl.path(), 'utf8'), '\uFEFF"日付","曜日","科目","分","メモ"\r\n"2026-12-01","火","英語","15","「""a"", b」\n2行目"\r\n"2026-12-22","火","診療情報管理士","30","\'=1+1"\r\n');
  },
  '明るい色の科目を選んでも、文字が読める濃さになる': async () => {
    const page = await open(seedOf([]));
    await go_(page, 'log');
    await page.click('#log-subjects [data-sid="s2"]');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#log-subjects [data-sid="s2"]')).color), 'rgb(10, 10, 15)');
  },
  '消えることがあると伝え、確認の窓はキーボードで閉じて元の場所へ戻る': async () => {
    const page = await open(seedOf([]));
    await go_(page, 'settings');
    assert.match(await page.innerText('#screen-settings'), /Safari では、7日ほど開かないと消えることがあります/);
    await page.focus('text=全データリセット');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'キャンセル');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), '全データリセット');
  },
  '幅320から1280まで、横にはみ出さず、押せる範囲は 44px 以上': async () => {
    for (const w of [320, 390, 1280]) {
      const page = await open(seedOf(Array.from({ length: 22 }, (_, i) => ({ id: i + 1, date: '2026-12-' + String(i + 1).padStart(2, '0'), subjectId: i % 2 ? 's1' : 's2', minutes: 15 + i * 15, memo: '架空のメモ' })), { s1: 5 }), w);
      for (const n of ['dashboard', 'log', 'detail', 'goals', 'settings']) {
        await go_(page, n);
        const r = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth, small: [...document.querySelectorAll('.screen.active button, .screen.active input:not([type=checkbox]):not([type=file]), .screen.active select, .hamburger')].map(e => [e, e.getBoundingClientRect()]).filter(([, b]) => b.width && (b.height < 43.5 || b.width < 38)).map(([e, b]) => `${e.textContent.trim().slice(0, 12) || e.type} ${Math.round(b.width)}x${Math.round(b.height)}`) }));
        assert.equal(r.over, 0, `${w} ${n} 横のはみ出し`);
        assert.deepEqual(r.small, [], `${w} ${n}`);
      }
      assert.deepEqual(page.errors, []);
    }
  },
};

(async () => {
  browser = await chromium.launch();
  let failed = 0;
  for (const [name, run] of Object.entries(cases)) {
    try { await run(); console.log('ok   ' + name); }
    catch (e) { failed++; console.log('NG   ' + name + ': ' + e.message.split('\n')[0]); }
    for (const c of browser.contexts()) await c.close();
  }
  await browser.close();
  console.log(`${Object.keys(cases).length - failed}/${Object.keys(cases).length}`);
  process.exitCode = failed ? 1 : 0;
})();
