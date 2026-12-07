// 集計ロジック（CF／予算ペース・按分・ポイント）のテスト（npm test で実行）
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../calc.js');

const tx = (o) => Object.assign({ id: Math.random(), type: 'expense', category: '食費', memo: '', date: '2026-12-05' }, o);

test('v1 の明細・固定費・予算はデフォルト値で補われる', () => {
  const t = C.normTx({ id: 1, type: 'expense', amount: 500, category: '食費', memo: '', date: '2026-12-01' });
  assert.equal(t.point, 0); assert.equal(t.spread, 1); assert.equal(t.pay, 'other');
  const f = C.normFixed({ id: 2, name: '家賃', amount: 50000, category: '住居・返済' });
  assert.equal(f.cycle, 'monthly'); assert.equal(f.billingMonth, null); assert.equal(f.pay, 'card');
  assert.deepEqual(C.normBudget({}), { monthly: {}, annualSpecial: 0, monthlySavingsTarget: 0 });
  assert.deepEqual(C.normBudget({ 食費: 42000, 娯楽: 3000 }).monthly, { 食費: 42000, 娯楽: 3000 });
  assert.equal(C.hasBudget({}), false);
});

test('v2 の予算はそのまま読める', () => {
  const b = C.normBudget({ monthly: { 食費: 42000 }, annualSpecial: 200000, monthlySavingsTarget: 150000 });
  assert.deepEqual(b, { monthly: { 食費: 42000 }, annualSpecial: 200000, monthlySavingsTarget: 150000 });
});

test('ポイントは 0〜amount に収まる', () => {
  assert.equal(C.normTx(tx({ amount: 1000, point: 5000 })).point, 1000);
  assert.equal(C.normTx(tx({ amount: 1000, point: -5 })).point, 0);
  assert.equal(C.cashOut(tx({ amount: 16000, point: 4000 })), 12000);
});

test('按分は floor で割り、端数は初月に足して合計が一致する', () => {
  const t = tx({ amount: 10000, spread: 3, date: '2026-11-20' });
  const shares = ['2026-10', '2026-11', '2026-12', '2027-01', '2027-02'].map(ym => C.spreadShare(t, ym));
  assert.deepEqual(shares, [0, 3334, 3333, 3333, 0]);
  assert.equal(shares.reduce((a, b) => a + b, 0), 10000);
});

test('年をまたぐ月の加算', () => {
  assert.equal(C.addYM('2026-12', 1), '2027-01');
  assert.equal(C.addYM('2026-01', -1), '2025-12');
  assert.equal(C.diffYM('2026-11', '2027-02'), 3);
});

test('年払い固定費：CF は請求月だけ全額、予算ペースは毎月 1/12', () => {
  const f = { id: 1, name: 'GoogleAIpro', amount: 14500, category: '自己投資費', cycle: 'yearly', billingMonth: 11 };
  assert.equal(C.fixedCF(f, 11), 14500);
  assert.equal(C.fixedCF(f, 12), 0);
  assert.equal(C.fixedLeveled(f), 1208);
  assert.equal(C.fixedCF({ amount: 3300, category: '自己投資費' }, 5), 3300);
});

const KB = [
  tx({ id: 1, amount: 16000, point: 4000, category: '特別費', memo: 'GooglePlayカード', spread: 4, pay: 'card' }),
  tx({ id: 2, amount: 1200, point: 1200, pay: 'point' }),
  tx({ id: 3, amount: 3000, pay: 'card', category: '娯楽' }),
  tx({ id: 4, amount: 800, pay: 'cash', date: '2026-11-30' }),
  tx({ id: 5, type: 'income', amount: 250000, category: '給与', date: '2026-12-25' }),
];
const KBF = [
  { id: 10, name: 'GoogleAIpro', amount: 14500, category: '自己投資費', cycle: 'yearly', billingMonth: 11, pay: 'card' },
  { id: 11, name: 'J-Quants', amount: 3300, category: '自己投資費' }, // v1 形式 → monthly / card
];
const KBB = { monthly: { 食費: 42000, 娯楽: 3000 }, annualSpecial: 200000, monthlySavingsTarget: 150000 };

test('CF ビュー：ポイント分を除いた実支払と、決済手段ごとの小計', () => {
  const dec = C.cfView(KB, KBF, '2026-12');
  assert.equal(dec.txOut, 12000 + 0 + 3000);
  assert.equal(dec.fixedOut, 3300);
  assert.equal(dec.total, 18300);
  assert.equal(dec.card, 12000 + 3000 + 3300);
  assert.equal(dec.byPay.point, 0);
  assert.equal(dec.points, 5200);
  assert.equal(dec.income, 250000);
  const nov = C.cfView(KB, KBF, '2026-11');
  assert.equal(nov.fixedOut, 14500 + 3300);
  assert.equal(nov.byPay.cash, 800);
});

test('予算ペース：通常予算は特別費を除き、特別費は年間プールから引く', () => {
  const v = C.budgetView(KB, KBF, KBB, '2026-12');
  assert.deepEqual(v.byCat, { 食費: 1200, 娯楽: 3000 }); // ポイント払いも amount で消化
  assert.equal(v.normalUsed, 4200);
  assert.equal(v.normalBudget, 45000);
  assert.equal(v.special.used, 16000);
  assert.equal(v.special.remain, 184000);
});

test('予算ペース：平準化コストは按分額＋固定費の月割', () => {
  const v = C.budgetView(KB, KBF, KBB, '2026-12');
  assert.equal(v.spreadTotal, 4000 + 1200 + 3000);
  assert.equal(v.fixedTotal, 1208 + 3300);
  assert.equal(v.leveledTotal, 8200 + 4508);
  assert.equal(v.surplus, 250000 - 12708);
  assert.equal(v.savingsGap, 250000 - 12708 - 150000);
  assert.equal(v.points, 5200);
  const mar = C.budgetView(KB, KBF, KBB, '2027-03');
  assert.equal(mar.spreadTotal, 4000); // 4ヶ月按分の最終月
  assert.equal(C.budgetView(KB, KBF, KBB, '2027-04').spreadTotal, 0);
});

test('特別費プールは暦年ごと', () => {
  const v = C.budgetView(KB, KBF, KBB, '2027-01');
  assert.equal(v.special.used, 0);
  assert.equal(v.special.remain, 200000);
});

test('予算が空 {} でもエラーにならない', () => {
  const v = C.budgetView(KB, KBF, {}, '2026-12');
  assert.equal(v.normalBudget, 0);
  assert.equal(v.savingsGap, null);
});
