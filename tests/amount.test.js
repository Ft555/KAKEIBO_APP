// 金額欄の計算式のテスト（npm test で実行）
const test = require('node:test');
const assert = require('node:assert/strict');
const { evalAmount, isFormula } = require('../calc.js');

test('数字だけはそのまま', () => {
  assert.equal(evalAmount('1200'), 1200);
  assert.equal(evalAmount(' 1,200 '), 1200);
  assert.equal(evalAmount('¥3,000円'), 3000);
  assert.equal(evalAmount(1500), 1500);
});

test('四則演算と優先順位・かっこ', () => {
  assert.equal(evalAmount('1200+340'), 1540);
  assert.equal(evalAmount('3000/3'), 1000);
  assert.equal(evalAmount('500-120'), 380);
  assert.equal(evalAmount('100+200*3'), 700);
  assert.equal(evalAmount('(980+120)*2'), 2200);
  assert.equal(evalAmount('-100+300'), 200);
});

test('全角・×÷も使える', () => {
  assert.equal(evalAmount('１２００＋３４０'), 1540);
  assert.equal(evalAmount('1000×3'), 3000);
  assert.equal(evalAmount('1000÷4'), 250);
  assert.equal(evalAmount('1000ー200'), 800);
});

test('割り切れないときは円単位に四捨五入', () => {
  assert.equal(evalAmount('1000/3'), 333);
  assert.equal(evalAmount('2000/3'), 667);
  assert.equal(evalAmount('19.8*10'), 198);
});

test('空欄・不正な式・0で割るのは null', () => {
  for (const s of ['', '   ', null, undefined, 'abc', '1200+', '1+*2', '(1+2', '1/0', '1..2', '1)']) {
    assert.equal(evalAmount(s), null, String(s));
  }
});

test('計算式かどうかの判定', () => {
  assert.equal(isFormula('1200'), false);
  assert.equal(isFormula('-1200'), false);
  assert.equal(isFormula('1,200'), false);
  assert.equal(isFormula('1200+340'), true);
  assert.equal(isFormula('3000÷3'), true);
});
