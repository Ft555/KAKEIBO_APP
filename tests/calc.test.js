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

/* ---------- カード ---------- */
test('カードの締め日期間', () => {
  assert.deepEqual(C.cardPeriod(0, '2026-12'), { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(C.cardPeriod(15, '2026-12'), { from: '2026-11-16', to: '2026-12-15' });
  assert.deepEqual(C.cardPeriod(31, '2026-02'), { from: '2026-02-01', to: '2026-02-28' });
  // 30日締めで前月が2月（28日まで）なら 3/1 から
  assert.deepEqual(C.cardPeriod(30, '2026-03'), { from: '2026-03-01', to: '2026-03-30' });
  assert.deepEqual(C.cardPeriod(30, '2026-02'), { from: '2026-01-31', to: '2026-02-28' });
});

test('カード ID は pay が card のときだけ有効。古い記録は null', () => {
  assert.equal(C.normTx(tx({ amount: 1, pay: 'card', card: 5 })).card, 5);
  assert.equal(C.normTx(tx({ amount: 1, pay: 'cash', card: 5 })).card, null);
  assert.equal(C.normTx(tx({ amount: 1, pay: 'card' })).card, null);
  assert.equal(C.normFixed({ amount: 1 }).card, null);
  assert.deepEqual(C.normCard({ id: 1, name: '楽天', brand: 'XYZ', closeDay: 40 }), { id: 1, name: '楽天', brand: 'その他', closeDay: 0 });
});

test('カードごとの請求：締め日期間で集計し、未指定は利用月で別枠', () => {
  const cards = [{ id: 1, name: 'A', brand: 'VISA', closeDay: 15 }, { id: 2, name: 'B', brand: 'JCB', closeDay: 0 }];
  const kb = [
    tx({ amount: 1000, pay: 'card', card: 1, date: '2026-11-20' }),
    tx({ amount: 2000, point: 500, pay: 'card', card: 1, date: '2026-12-15' }),
    tx({ amount: 4000, pay: 'card', card: 1, date: '2026-12-16' }), // 次の請求
    tx({ amount: 3000, pay: 'card', card: 2, date: '2026-12-01' }),
    tx({ amount: 700, pay: 'card', date: '2026-12-10' }), // カード未指定
    tx({ amount: 900, pay: 'card', card: 99, date: '2026-12-11' }), // 削除済みカード
    tx({ amount: 5000, pay: 'cash', date: '2026-12-11' }),
  ];
  const kbf = [{ id: 10, name: 'Y', amount: 12000, category: '自己投資費', cycle: 'yearly', billingMonth: 12, pay: 'card', card: 2 },
    { id: 11, name: 'M', amount: 300, category: '通信費' }];
  const st = C.cardStatements(kb, kbf, cards, '2026-12');
  assert.deepEqual(st.map(s => [s.card && s.card.id, s.from, s.to, s.total]), [
    [1, '2026-11-16', '2026-12-15', 1000 + 1500],
    [2, '2026-12-01', '2026-12-31', 3000 + 12000],
    [null, '2026-12-01', '2026-12-31', 700 + 900 + 300],
  ]);
});

test('カード未登録なら未指定の1枠だけ（従来どおり利用月）', () => {
  const st = C.cardStatements([tx({ amount: 100, pay: 'card' })], [], [], '2026-12');
  assert.equal(st.length, 1); assert.equal(st[0].total, 100);
});

test('支払い方法がポイントなら全額ポイント扱い', () => {
  const t = C.normTx(tx({ amount: 3150, point: 0, pay: 'point' }));
  assert.equal(t.point, 3150);
  assert.equal(C.cashOut(tx({ amount: 3150, pay: 'point' })), 0);
  const v = C.cfView([tx({ amount: 3150, pay: 'point', date: '2026-12-01' }), tx({ amount: 1000, point: 200, pay: 'cash', date: '2026-12-02' })], [], '2026-12');
  assert.equal(v.byPay.point, 0);
  assert.equal(v.points, 3350);
  assert.equal(v.total, 800);
  assert.equal(v.gross, 4150);
});

test('今月の引き落とし = 先月締めのカード請求 + カード以外の今月利用', () => {
  const cards = [{ id: 1, name: 'A', closeDay: 15 }];
  const kb = [
    tx({ amount: 1000, pay: 'card', card: 1, date: '2026-11-10' }), // 11月締め → 12月引き落とし
    tx({ amount: 2000, pay: 'card', card: 1, date: '2026-11-20' }), // 12月締め
    tx({ amount: 500, pay: 'cash', date: '2026-12-03' }),
    tx({ amount: 700, pay: 'card', card: 1, date: '2026-12-05' }), // 12月締め
  ];
  const kbf = [{ id: 9, name: 'ネット', amount: 300, pay: 'card', card: 1 }, { id: 8, name: '家賃', amount: 5000, pay: 'deduction' }];
  const o = C.monthOutflow(kb, kbf, cards, '2026-12');
  assert.equal(o.closeYM, '2026-11');
  assert.equal(o.card, 1300);
  assert.equal(o.nonCard, 5500);
  assert.equal(o.total, 6800);
});

test('固定費のポイント利用：CF・カード請求・引き落としから除き、予算ペースは総額のまま', () => {
  const kbf = [
    { id: 1, name: '携帯', amount: 3000, category: '通信費', pay: 'card', point: 500 },
    { id: 2, name: 'サブスク', amount: 1000, category: '娯楽', pay: 'point' },
    { id: 3, name: '保険', amount: 12000, category: '保険', cycle: 'yearly', billingMonth: 12, pay: 'card', point: 2000 },
  ];
  assert.equal(C.normFixed(kbf[0]).point, 500);
  assert.equal(C.normFixed(kbf[1]).point, 1000); // 支払い方法がポイントなら全額
  assert.equal(C.normFixed({ amount: 100, point: 999 }).point, 100); // 金額を超えない
  assert.equal(C.fixedCF(kbf[0], 12), 2500);
  assert.equal(C.fixedCF(kbf[2], 12), 10000);
  assert.equal(C.fixedCF(kbf[2], 11), 0);
  assert.equal(C.fixedPoint(kbf[2], 11), 0);

  const v = C.cfView([tx({ amount: 1000, point: 300, pay: 'cash' })], kbf, '2026-12');
  assert.equal(v.fixedOut, 2500 + 10000);
  assert.equal(v.points, 300 + 500 + 1000 + 2000);
  assert.equal(v.gross, 1000 + 3000 + 1000 + 12000); // ポイント込みの総額
  assert.equal(v.byPay.card, 12500);
  assert.deepEqual(v.fixed.map(f => f.id), [1, 3]); // 全額ポイントの固定費はお金の支払いなし

  const st = C.cardStatements([], kbf, [], '2026-12');
  assert.equal(st[0].total, 12500);
  assert.equal(C.monthOutflow([], kbf, [], '2027-01').card, 12500);

  const b = C.budgetView([], kbf, {}, '2026-12');
  assert.equal(b.fixedTotal, 3000 + 1000 + 1000);
  assert.equal(b.points, 500 + 1000 + 2000);
});

test('按分中のまとめ払いだけを月ごとに拾い、何ヶ月目かを付ける', () => {
  const kb = [
    tx({ id: 1, amount: 12800, spread: 12, date: '2026-12-08' }),
    tx({ id: 2, amount: 3000, date: '2026-12-10' }),
    tx({ id: 3, amount: 6000, spread: 3, date: '2026-08-01' }),
  ];
  const a = C.activeSpreads(kb, '2027-01');
  assert.deepEqual(a.map(t => [t.id, t.k, t.share]), [[1, 2, 1066]]);
  assert.deepEqual(C.activeSpreads(kb, '2026-12').map(t => t.share), [1074]);
  assert.equal(C.activeSpreads(kb, '2027-12').length, 0);
});
