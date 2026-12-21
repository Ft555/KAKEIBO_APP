/* 集計ロジック（v2: 年払い・まとめ払い・ポイント対応）
 * ブラウザでは index.html から <script src="calc.js"> で読み込み、window.KakeiboCalc として使う。
 * Node のテストからは require('./calc.js') で読み込む。
 *
 * 2つのビュー
 *  - CF（請求・実払い）: 実際にお金が出た額。ポイント充当分は除き、年払い固定費は請求月にだけ全額
 *  - 予算ペース: 普段の生活費と年間特別費プール、按分・月割した平準化コスト
 */
(function (root) {
  const SPECIAL = '特別費';
  const PAYS = ['card', 'cash', 'qr', 'deduction', 'point', 'other'];
  const PAY_LABEL = { card: 'カード', cash: '現金', qr: 'QR', deduction: '天引き', point: 'ポイント', other: 'その他' };

  const int = v => { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : 0; };

  /* ---------- v1 → v2 の読み込み時補完 ---------- */
  function normTx(t) {
    const amount = Math.max(0, int(t.amount));
    const isExp = t.type !== 'income';
    const pay = PAYS.includes(t.pay) ? t.pay : 'other';
    // 支払い方法が「ポイント」なら全額ポイント扱い（実支払いには含めない）
    const point = !isExp ? 0 : pay === 'point' ? amount : Math.min(Math.max(0, int(t.point)), amount);
    const spread = isExp ? Math.max(1, int(t.spread) || 1) : 1;
    const card = pay === 'card' && Number(t.card) ? Number(t.card) : null;
    return Object.assign({}, t, { amount, point, spread, pay, card });
  }
  function normFixed(f) {
    const cycle = f.cycle === 'yearly' ? 'yearly' : 'monthly';
    const bm = int(f.billingMonth);
    const billingMonth = bm >= 1 && bm <= 12 ? bm : null;
    const pay = PAYS.includes(f.pay) ? f.pay : 'card';
    const card = pay === 'card' && Number(f.card) ? Number(f.card) : null;
    const amount = Math.max(0, int(f.amount));
    // ポイント充当（請求ごと）。支払い方法が「ポイント」なら全額ポイント扱い（記録と同じ）
    const point = pay === 'point' ? amount : Math.min(Math.max(0, int(f.point)), amount);
    return Object.assign({}, f, { amount, cycle, billingMonth, pay, card, point });
  }
  /* ---------- カード（kb_cards） ---------- */
  const BRANDS = ['VISA', 'Mastercard', 'JCB', 'AMEX', 'Diners', 'その他'];
  // closeDay: 締め日（1〜31）。0 は月末締め
  function normCard(c) {
    const d = int(c && c.closeDay);
    return {
      id: Number(c && c.id) || 0,
      name: String((c && c.name) || '').slice(0, 30),
      brand: BRANDS.includes(c && c.brand) ? c.brand : 'その他',
      closeDay: d >= 1 && d <= 31 ? d : 0,
    };
  }
  // v1 は { 食費: 42000, ... } のフラット、v2 は { monthly: {...}, annualSpecial, monthlySavingsTarget }
  function normBudget(b) {
    const out = { monthly: {}, annualSpecial: 0, monthlySavingsTarget: 0 };
    if (!b || typeof b !== 'object' || Array.isArray(b)) return out;
    const isV2 = b.monthly && typeof b.monthly === 'object';
    const src = isV2 ? b.monthly : b;
    Object.entries(src).forEach(([k, v]) => {
      if (isV2 || (k !== 'annualSpecial' && k !== 'monthlySavingsTarget' && k !== 'monthly')) {
        const n = int(v); if (n > 0) out.monthly[k] = n;
      }
    });
    out.annualSpecial = Math.max(0, int(b.annualSpecial));
    out.monthlySavingsTarget = Math.max(0, int(b.monthlySavingsTarget));
    return out;
  }
  function hasBudget(b) {
    const n = normBudget(b);
    return Object.keys(n.monthly).length > 0 || n.annualSpecial > 0 || n.monthlySavingsTarget > 0;
  }

  /* ---------- 月の計算 ---------- */
  const ymOf = date => String(date).slice(0, 7);
  function addYM(ym, n) {
    const [y, m] = ym.split('-').map(Number);
    const i = y * 12 + (m - 1) + n;
    return Math.floor(i / 12) + '-' + String((i % 12) + 1).padStart(2, '0');
  }
  function diffYM(a, b) { // b - a（月数）
    const [ya, ma] = a.split('-').map(Number), [yb, mb] = b.split('-').map(Number);
    return (yb * 12 + mb) - (ya * 12 + ma);
  }

  const lastDay = ym => { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0).getDate(); };
  const dstr = (ym, d) => ym + '-' + String(Math.min(d, lastDay(ym))).padStart(2, '0');
  // targetYM に締まる請求の利用期間 [from, to]（日付文字列）。月末締めならその月の1日〜末日
  function cardPeriod(closeDay, ym) {
    if (!closeDay || closeDay >= 31) return { from: ym + '-01', to: dstr(ym, 31) };
    const prev = addYM(ym, -1);
    const pc = Math.min(closeDay, lastDay(prev));
    const from = pc >= lastDay(prev) ? ym + '-01' : dstr(prev, pc + 1);
    return { from, to: dstr(ym, closeDay) };
  }

  const cashOut = t => { const n = normTx(t); return n.amount - n.point; };

  // 按分：対象月がまとめ払いの期間内なら月割額。端数は初月に寄せて合計を一致させる
  function spreadShare(t, ym) {
    const n = normTx(t);
    const start = ymOf(n.date);
    const k = diffYM(start, ym);
    if (k < 0 || k >= n.spread) return 0;
    const base = Math.floor(n.amount / n.spread);
    return k === 0 ? base + (n.amount % n.spread) : base;
  }
  // その月に按分期間中のまとめ払い（固定費タブ用）。k は何ヶ月目か（1始まり）
  function activeSpreads(kb, ym) {
    return (kb || []).map(normTx).filter(t => t.type !== 'income' && t.spread > 1)
      .map(t => Object.assign({}, t, { share: spreadShare(t, ym), k: diffYM(ymOf(t.date), ym) + 1 }))
      .filter(t => t.share > 0)
      .sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  }
  // その月に請求があるか（毎月は常に、年払いは請求月だけ）
  const billedIn = (n, month) => n.cycle === 'monthly' || n.billingMonth === month;
  // CF: 年払いは請求月だけ全額。ポイント充当分は除く（お金で払う額）
  function fixedCF(f, month) {
    const n = normFixed(f);
    return billedIn(n, month) ? n.amount - n.point : 0;
  }
  // その月の請求に充てるポイント
  function fixedPoint(f, month) {
    const n = normFixed(f);
    return billedIn(n, month) ? n.point : 0;
  }
  // 予算ペース: 年払いは 1/12 を毎月
  function fixedLeveled(f) {
    const n = normFixed(f);
    return n.cycle === 'yearly' ? Math.round(n.amount / 12) : n.amount;
  }

  const sum = (arr, fn) => arr.reduce((s, x) => s + fn(x), 0);
  const isExp = t => t.type !== 'income';

  /* ---------- ビュー①：請求・キャッシュフロー ---------- */
  function cfView(kb, kbf, ym) {
    const month = Number(ym.slice(5, 7));
    const txs = (kb || []).filter(t => ymOf(t.date) === ym).map(normTx);
    const exp = txs.filter(isExp);
    const income = sum(txs.filter(t => !isExp(t)), t => t.amount);
    const billed = (kbf || []).map(normFixed).map(f => Object.assign({}, f, { cf: fixedCF(f, month), pt: fixedPoint(f, month) }));
    const fixed = billed.filter(f => f.cf > 0);
    const byPay = {};
    PAYS.forEach(p => { byPay[p] = 0; });
    exp.forEach(t => { byPay[t.pay] += t.amount - t.point; });
    fixed.forEach(f => { byPay[f.pay] += f.cf; });
    const txOut = sum(exp, t => t.amount - t.point);
    const fixedOut = sum(fixed, f => f.cf);
    const points = sum(exp, t => t.point) + sum(billed, f => f.pt); // 固定費のポイント充当分も含む
    return {
      income, txOut, fixedOut, total: txOut + fixedOut,
      gross: txOut + fixedOut + points, // ポイント込みの総額
      points,
      byPay, card: byPay.card,
      txs: exp, fixed,
    };
  }

  /* ---------- ビュー②：予算・月次実力値 ---------- */
  function budgetView(kb, kbf, kbb, ym) {
    const b = normBudget(kbb);
    const year = ym.slice(0, 4);
    const all = (kb || []).map(normTx);
    const monthTx = all.filter(t => ymOf(t.date) === ym);
    const exp = monthTx.filter(isExp);
    const income = sum(monthTx.filter(t => !isExp(t)), t => t.amount);

    // 通常費（特別費以外）のカテゴリ別消化。ポイント充当分も含めて amount ベース
    const byCat = {};
    exp.filter(t => t.category !== SPECIAL).forEach(t => { byCat[t.category] = (byCat[t.category] || 0) + t.amount; });
    const normalUsed = sum(Object.values(byCat), v => v);
    const normalBudget = sum(Object.values(b.monthly), v => v);

    // 年間特別費プール（暦年）
    const specialTx = all.filter(t => isExp(t) && t.category === SPECIAL && t.date.slice(0, 4) === year);
    const specialUsed = sum(specialTx, t => t.amount);

    // 平準化コスト
    const spreadItems = all.filter(isExp).map(t => Object.assign({}, t, { share: spreadShare(t, ym) })).filter(t => t.share > 0);
    const spreadTotal = sum(spreadItems, t => t.share);
    const fixed = (kbf || []).map(normFixed).map(f => Object.assign({}, f, { leveled: fixedLeveled(f) }));
    const fixedTotal = sum(fixed, f => f.leveled);
    const leveledTotal = spreadTotal + fixedTotal;
    const surplus = income - leveledTotal;

    return {
      budget: b, income,
      byCat, normalUsed, normalBudget,
      special: { used: specialUsed, pool: b.annualSpecial, remain: b.annualSpecial - specialUsed, items: specialTx },
      spreadItems, spreadTotal, fixed, fixedTotal, leveledTotal,
      surplus, savingsTarget: b.monthlySavingsTarget,
      savingsGap: b.monthlySavingsTarget ? surplus - b.monthlySavingsTarget : null,
      points: sum(exp, t => t.point) + sum(fixed, f => fixedPoint(f, Number(ym.slice(5, 7)))),
    };
  }

  /* ---------- カードごとの請求（締め日期間） ----------
   * 登録カードごとに、targetYM に締まる期間の利用（ポイント分を除く）と、その月の固定費を集計。
   * カード未指定・削除済みカードの分は「未指定」として利用月で集計する */
  function cardStatements(kb, kbf, cards, ym) {
    const month = Number(ym.slice(5, 7));
    const list = (cards || []).map(normCard).filter(c => c.id);
    const ids = new Set(list.map(c => c.id));
    const exp = (kb || []).filter(isExp).map(normTx).filter(t => t.pay === 'card');
    const fixed = (kbf || []).map(normFixed).filter(f => f.pay === 'card').map(f => Object.assign({}, f, { cf: fixedCF(f, month) })).filter(f => f.cf > 0);
    const build = (card, period, txPick, fxPick) => {
      const txs = exp.filter(txPick).filter(t => t.date >= period.from && t.date <= period.to).map(t => Object.assign({}, t, { out: t.amount - t.point }));
      const fx = fixed.filter(fxPick);
      return { card, from: period.from, to: period.to, txs, fixed: fx, total: sum(txs, t => t.out) + sum(fx, f => f.cf) };
    };
    const out = list.map(c => build(c, cardPeriod(c.closeDay, ym), t => t.card === c.id, f => f.card === c.id));
    const un = build(null, cardPeriod(0, ym), t => !ids.has(t.card), f => !ids.has(f.card));
    if (un.total > 0 || !list.length) out.push(un);
    return out;
  }

  /* ---------- 金額欄の計算式（例: 1200+340、3000/3、(980+120)*2） ----------
   * 全角数字・記号、× ÷ ＊ ／、桁区切りのカンマ、¥/円 を受け付ける。eval は使わない。
   * 空欄・式が不正・0で割る場合は null。結果は円単位に四捨五入する。 */
  function normExpr(str) {
    return String(str == null ? '' : str).normalize('NFKC')
      .replace(/[×xX＊]/g, '*').replace(/[÷／]/g, '/').replace(/[−ー―‐–—]/g, '-')
      .replace(/[¥\\円\s,，、]/g, '');
  }
  function evalAmount(str) {
    const s = normExpr(str);
    if (!s) return null;
    let i = 0;
    const num = () => {
      const m = /^\d+(?:\.\d*)?|^\.\d+/.exec(s.slice(i));
      if (!m) throw 0;
      i += m[0].length;
      return Number(m[0]);
    };
    const factor = () => {
      if (s[i] === '-') { i++; return -factor(); }
      if (s[i] === '+') { i++; return factor(); }
      if (s[i] === '(') { i++; const v = expr(); if (s[i] !== ')') throw 0; i++; return v; }
      return num();
    };
    const term = () => {
      let v = factor();
      while (s[i] === '*' || s[i] === '/') {
        const op = s[i++]; const r = factor();
        if (op === '/' && r === 0) throw 0;
        v = op === '*' ? v * r : v / r;
      }
      return v;
    };
    const expr = () => {
      let v = term();
      while (s[i] === '+' || s[i] === '-') { const op = s[i++]; const r = term(); v = op === '+' ? v + r : v - r; }
      return v;
    };
    try {
      const v = expr();
      if (i !== s.length || !Number.isFinite(v)) return null;
      return Math.round(v);
    } catch (e) { return null; }
  }
  // 数字だけの入力ではなく、計算式になっているか（結果のプレビュー表示に使う）
  const isFormula = str => /\d\s*[-+*/()]|[()]|[-+*/]\s*\d/.test(normExpr(str).replace(/^[-+]/, ''));

  /* ---------- 今月の引き落とし（お金が口座から出る額） ----------
   * カード: 前月に締まった請求（翌月払いとみなす）。カード以外: 今月の利用分（ポイント分を除く） */
  function monthOutflow(kb, kbf, cards, ym) {
    const closeYM = addYM(ym, -1);
    const statements = cardStatements(kb, kbf, cards, closeYM);
    const card = sum(statements, s => s.total);
    const v = cfView(kb, kbf, ym);
    const nonCard = v.total - v.byPay.card;
    return { closeYM, statements, card, nonCard, total: card + nonCard };
  }

  const api = {
    SPECIAL, PAYS, PAY_LABEL,
    normTx, normFixed, normBudget, hasBudget, BRANDS, normCard, cardPeriod, cardStatements,
    ymOf, addYM, diffYM, cashOut, spreadShare, activeSpreads, fixedCF, fixedPoint, fixedLeveled,
    cfView, budgetView, evalAmount, isFormula, monthOutflow,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KakeiboCalc = api;
})(this);
