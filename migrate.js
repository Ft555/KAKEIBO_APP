/* 1回だけ: 「その他」に入っていた明細を新カテゴリへ移す（名前・メモで判定）
 * ブラウザでは index.html から <script src="migrate.js"> で読み込み、window.KakeiboMigration として使う。
 * Node のテストからは require('./migrate.js') で読み込む。
 */
(function (root) {
  const FLAG = 'kb_mig1';
  const RULES = [
    [/寮費|家賃|奨学金|返済|住居/, '住居・返済'],
    [/claude|google\s*ai|chatgpt|gpt|gemini|copilot|cursor|書籍|参考書|講座|学習|udemy/i, '自己投資費'],
    [/テニス|飲み会|プレゼント|ご祝儀|交際/, '交際費'],
  ];

  // 支出の「その他」のうち、ルールに当たるものだけカテゴリを書き換える。書き換えた件数を返す
  function moveList(list, txt) {
    let n = 0;
    list.forEach(x => {
      if (x.category === 'その他' && (x.type === undefined || x.type === 'expense')) {
        const r = RULES.find(([re]) => re.test(txt(x)));
        if (r) { x.category = r[1]; n++; }
      }
    });
    return n;
  }

  // kb(明細)・kb_f(固定費)・kb_q(クイック入力)をその場で書き換え、件数を返す
  function migrateLists(lists) {
    return moveList(lists.kb, x => x.memo || '')
      + moveList(lists.kb_f, x => x.name || '')
      + moveList(lists.kb_q, x => x.label || x.memo || '');
  }

  // storage: getItem/setItem を持つもの(localStorage)。ld/sv: index.html の読み書き関数
  function runOnce(storage, ld, sv) {
    if (storage.getItem(FLAG)) return 0;
    const lists = { kb: ld('kb', []), kb_f: ld('kb_f', []), kb_q: ld('kb_q', []) };
    const n = migrateLists(lists);
    if (n) { sv('kb', lists.kb); sv('kb_f', lists.kb_f); sv('kb_q', lists.kb_q); }
    storage.setItem(FLAG, '1');
    return n;
  }

  const api = { FLAG, RULES, migrateLists, runOnce };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KakeiboMigration = api;
})(this);
