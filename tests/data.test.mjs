// index.html の中のスクリプトを読み込み、保存データ・日付・連続日数を確かめる。実行: node --test tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]*)<\/script>/)[1];

function boot(saved, now = '2026-12-22T00:30:00+09:00') {
  const store = new Map(saved === undefined ? [] : [['studyboard_data', saved]]);
  const el = () => ({ value: '', innerHTML: '', textContent: '', style: {}, dataset: { page: 'dashboard' }, classList: { add() {}, remove() {}, toggle() {} }, appendChild() {} });
  const Real = Date;
  class Fixed extends Real { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return new Real(now).getTime(); } }
  const ctx = {
    Date: Fixed, setTimeout: () => 0, clearTimeout() {}, confirm: () => true,
    document: { getElementById: el, querySelector: el, querySelectorAll: () => [], createElement: el, addEventListener() {} },
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
  };
  vm.createContext(ctx);
  vm.runInContext(script, ctx);
  return { ctx, store, run: code => vm.runInContext(code, ctx) };
}

process.env.TZ = 'Asia/Tokyo';

test('初回は記録が空で、今日は端末の日付(日本時間の深夜も当日)', () => {
  const { run, store } = boot();
  assert.equal(run('DATA.logs.length'), 0);
  assert.equal(run('today()'), '2026-12-22');
  assert.equal(store.has('studyboard_data'), false);
});

test('以前の形のデータは件数も内容もそのまま読める', () => {
  const old = { subjects: [{ id: 's1', name: '英語', color: '#2563eb', archived: false }], logs: [{ id: 3, date: '2026-05-01', subjectId: 's1', minutes: 45, memo: '単語' }], goals: { weekly: { s1: 3 }, milestones: { s1: [{ text: 'a', done: true }] }, restDay: '0' } };
  const { run, store } = boot(JSON.stringify(old));
  assert.deepEqual(JSON.parse(run('JSON.stringify(DATA)')), old);
  assert.equal(store.has('studyboard_data_broken'), false);
});

test('壊れたデータは消さずに退避する', () => {
  const { store } = boot('{"subjects":');
  assert.equal(store.get('studyboard_data_broken'), '{"subjects":');
});

test('サンプル記録は見分けて消せて、自分の記録は残る', () => {
  const data = { subjects: [], goals: {}, logs: [
    { id: 1, date: '2026-04-01', subjectId: 's1', minutes: 30, memo: 'ICD-10コーディング演習' },
    { id: 2, date: '2026-04-01', subjectId: 's1', minutes: 30, memo: '自分のメモ' },
  ] };
  const { run } = boot(JSON.stringify(data));
  run('removeSamples()');
  assert.deepEqual(JSON.parse(run('JSON.stringify(DATA.logs.map(l => l.id))')), [2]);
});

test('連続日数は今日が未記録でも保ち、休みの曜日は飛ばす', () => {
  const { run } = boot();
  const n = (dates, rest) => run(`calcStreak(${JSON.stringify(dates.map(date => ({ date })))}, '2026-12-22', '${rest}')`);
  assert.equal(n(['2026-12-21', '2026-12-19', '2026-12-18'], '0'), 3);
  assert.equal(n(['2026-12-21', '2026-12-19'], ''), 1);
  assert.equal(n(['2026-12-22', '2026-12-21'], ''), 2);
  assert.equal(n(['2026-12-19'], ''), 0);
});

test('形の違うJSONは取り込まず、文字列はエスケープする', () => {
  const { run } = boot();
  assert.equal(run('normalize({ a: 1 })'), null);
  assert.equal(run("esc('<img onerror=x>\"')"), '&lt;img onerror=x&gt;&quot;');
  assert.equal(run("normalize({ subjects: [{ id: \"a'\", name: 'x' }], logs: [] }).dropped"), true);
});
