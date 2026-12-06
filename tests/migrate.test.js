// 「その他」→新カテゴリの1回限りの移行処理のテスト（npm test で実行）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runOnce, migrateLists, FLAG } = require('../migrate.js');

// localStorage の代わり。ld/sv は index.html と同じ動きにする
function fakeStore(init = {}) {
  const m = new Map(Object.entries(init).map(([k, v]) => [k, JSON.stringify(v)]));
  const storage = { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
  const ld = (k, d = []) => { try { return JSON.parse(storage.getItem(k) || JSON.stringify(d)); } catch { return d; } };
  const writes = [];
  const sv = (k, v) => { writes.push(k); storage.setItem(k, JSON.stringify(v)); };
  return { storage, ld, sv, writes, get: k => ld(k) };
}

const tx = (memo, category = 'その他', type = 'expense') => ({ id: Math.random(), type, amount: 1000, category, memo, date: '2026-11-01' });

test('名前・メモに応じて「その他」の明細が新カテゴリへ移る', () => {
  const s = fakeStore({ kb: [tx('寮費'), tx('奨学金返済'), tx('claude'), tx('GoogleAIpro'), tx('テニスコート代')] });
  const n = runOnce(s.storage, s.ld, s.sv);
  assert.equal(n, 5);
  assert.deepEqual(s.get('kb').map(x => x.category), ['住居・返済', '住居・返済', '自己投資費', '自己投資費', '交際費']);
});

test('大文字小文字やスペースの違いも自己投資費として判定する', () => {
  const lists = { kb: [tx('Claude Pro'), tx('Google AI Pro'), tx('ChatGPT'), tx('Udemy講座')], kb_f: [], kb_q: [] };
  assert.equal(migrateLists(lists), 4);
  assert.ok(lists.kb.every(x => x.category === '自己投資費'));
});

test('固定費(名前)とクイック入力(ラベル)も移る', () => {
  const s = fakeStore({
    kb_f: [{ id: 1, name: '寮費', amount: 30000, category: 'その他' }, { id: 2, name: 'Google AI Pro', amount: 2900, category: 'その他' }],
    kb_q: [{ id: 3, label: 'テニスコート代', amount: 800, category: 'その他', type: 'expense' }, { id: 4, memo: 'claude', amount: 3000, category: 'その他', type: 'expense' }],
  });
  assert.equal(runOnce(s.storage, s.ld, s.sv), 4);
  assert.deepEqual(s.get('kb_f').map(x => x.category), ['住居・返済', '自己投資費']);
  assert.deepEqual(s.get('kb_q').map(x => x.category), ['交際費', '自己投資費']);
});

test('食費や該当しない明細、収入の「その他」は変わらない', () => {
  const before = [
    tx('寮費', '食費'),            // 「その他」以外はメモが当たっても動かさない
    tx('スーパー', '食費'),
    tx('雑費'),                    // 「その他」でもルールに当たらない
    tx(''),                        // メモなし
    tx('奨学金', 'その他', 'income'), // 収入の「その他」は対象外
  ];
  const s = fakeStore({ kb: before, kb_f: [{ id: 9, name: 'NHK', amount: 1100, category: 'その他' }] });
  assert.equal(runOnce(s.storage, s.ld, s.sv), 0);
  assert.deepEqual(s.get('kb'), before);
  assert.deepEqual(s.get('kb_f')[0].category, 'その他');
});

test('1回だけ動く: 2回目以降は「その他」に戻した明細も動かさない', () => {
  const s = fakeStore({ kb: [tx('寮費')] });
  assert.equal(runOnce(s.storage, s.ld, s.sv), 1);
  assert.equal(s.storage.getItem(FLAG), '1');

  // 利用者があとで「その他」に戻したり、新しく追加したりしても再移行しない
  const kb = s.get('kb'); kb[0].category = 'その他'; kb.push(tx('奨学金'));
  s.storage.setItem('kb', JSON.stringify(kb));
  s.writes.length = 0;
  assert.equal(runOnce(s.storage, s.ld, s.sv), 0);
  assert.deepEqual(s.get('kb').map(x => x.category), ['その他', 'その他']);
  assert.deepEqual(s.writes, []);
});

test('移す明細がなくても完了フラグは立ち、データは書き込まない', () => {
  const s = fakeStore({ kb: [tx('スーパー', '食費')] });
  assert.equal(runOnce(s.storage, s.ld, s.sv), 0);
  assert.equal(s.storage.getItem(FLAG), '1');
  assert.deepEqual(s.writes, []);
});

test('データが空(初回起動)でも動く', () => {
  const s = fakeStore();
  assert.equal(runOnce(s.storage, s.ld, s.sv), 0);
  assert.equal(s.storage.getItem(FLAG), '1');
});

test('複数のルールに当たるときは先のルール(住居・返済)を優先する', () => {
  const lists = { kb: [tx('テニス仲間への返済')], kb_f: [], kb_q: [] };
  migrateLists(lists);
  assert.equal(lists.kb[0].category, '住居・返済');
});

test('index.html が migrate.js を読み込み、オフライン用キャッシュにも入っている', () => {
  const root = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.ok(html.indexOf('<script src="migrate.js"></script>') < html.indexOf('KakeiboMigration.runOnce('));
  assert.match(sw, /'\.\/migrate\.js'/);
});
