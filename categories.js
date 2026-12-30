/* PERSONAL SYSTEM V0.12.0 — js/domain/categories.js — 交易分類管理（純函式）
   02「工具與設定 V0.12.0」：分類新增／改名／停用／啟用；被交易引用者不得硬刪。
   分類以名稱被交易引用（交易 category 為自由文字名稱，見 js/domain/finance.js）；
   改名時同一回傳內同步更新所有引用該名稱的交易（與 V0.11.0 連動語意一致：
   絕不靜默解除連結，改名即同步更新，不留孤兒名稱）。停用只影響表單下拉選項，
   既有交易與歷史篩選仍保留原分類名稱。保養類別為固定列舉（定期保養／維修／
   檢查／其他，見 js/domain/maintenance.js），不屬於本模組管理範圍。
   「轉帳」為系統保留分類（轉帳交易固定使用），不可新增或改名為該名稱。
   本檔為純函式：不碰 DOM／localStorage；所有寫入由呼叫端經 tryCommit 提交。 */

const CATEGORY_KINDS = ['expense', 'income', 'both'];
const CATEGORY_NAME_MAX = 20;
const CATEGORY_RESERVED_NAMES = ['轉帳'];

/* 預設分類（與 V0.9.0 既有表單選項 EXP_CAT／INC_CAT 逐字一致；js/storage.js
   的 DEFAULT_CATEGORIES_SEED 為同一份清單的副本，兩處須同步維護，
   一致性由 tests/test-l.js L60 驗證）。id 為固定字串，非使用者資料。 */
const DEFAULT_CATEGORIES = [
  { id: 'cat-exp-001', name: '餐飲', kind: 'expense', enabled: true },
  { id: 'cat-exp-002', name: '交通', kind: 'expense', enabled: true },
  { id: 'cat-exp-003', name: '生活', kind: 'expense', enabled: true },
  { id: 'cat-exp-004', name: '購物', kind: 'expense', enabled: true },
  { id: 'cat-exp-005', name: '娛樂', kind: 'expense', enabled: true },
  { id: 'cat-exp-006', name: '其他', kind: 'expense', enabled: true },
  { id: 'cat-inc-001', name: '薪資', kind: 'income', enabled: true },
  { id: 'cat-inc-002', name: '兼職', kind: 'income', enabled: true },
  { id: 'cat-inc-003', name: '其他收入', kind: 'income', enabled: true },
];

function defaultCategories() {
  return DEFAULT_CATEGORIES.map(c => ({ id: c.id, name: c.name, kind: c.kind, enabled: c.enabled }));
}
function isNonEmptyString(v) { return typeof v === 'string' && v.length > 0; }
function normName(v) { return typeof v === 'string' ? v.trim() : ''; }
function sameName(a, b) { return normName(a).toLowerCase() === normName(b).toLowerCase(); }

/* 分類紀錄驗證（規則與 js/storage.js 的 validateCategoryItem 一致，兩處須同步維護）。
   回傳 null（有效）或錯誤訊息字串。 */
function validateCategoryRecord(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return '分類不是物件';
  if (!isNonEmptyString(c.id)) return '分類缺少 ID';
  const name = normName(c.name);
  if (!name) return '分類缺少名稱';
  if (name.length > CATEGORY_NAME_MAX) return '分類名稱不可超過 ' + CATEGORY_NAME_MAX + ' 個字元';
  if (CATEGORY_KINDS.indexOf(c.kind) === -1) return '分類種類必須是 expense、income 或 both';
  if (c.enabled !== undefined && typeof c.enabled !== 'boolean') return '分類啟用狀態必須是布林值';
  if (CATEGORY_RESERVED_NAMES.some(r => sameName(name, r))) return '「轉帳」為系統保留分類，不可使用';
  return null;
}

/* 建構分類紀錄（id 由呼叫端傳入，如 genId()）。 */
function buildCategoryRecord(input, id) {
  if (!input || typeof input !== 'object') return { ok: false, error: '分類資料格式錯誤', record: null };
  const record = {
    id: id,
    name: normName(input.name),
    kind: input.kind,
    enabled: input.enabled === undefined ? true : input.enabled,
  };
  const err = validateCategoryRecord(record);
  if (err) return { ok: false, error: err, record: null };
  return { ok: true, error: null, record: record };
}

/* 新增分類：名稱重複（不分大小寫、去空白後比較）或 ID 重複時拒絕。 */
function addCategory(list, record) {
  const arr = Array.isArray(list) ? list.slice() : [];
  const err = validateCategoryRecord(record);
  if (err) return { ok: false, error: err, list: list };
  if (arr.some(c => c && c.id === record.id)) return { ok: false, error: '分類 ID 重複：' + record.id, list: list };
  if (arr.some(c => c && sameName(c.name, record.name))) return { ok: false, error: '分類名稱已存在：' + record.name, list: list };
  arr.push({ id: record.id, name: normName(record.name), kind: record.kind, enabled: record.enabled !== false });
  return { ok: true, error: null, list: arr };
}

/* 引用查詢：回傳引用該分類名稱的交易 ID 陣列（名稱以去空白後精確比對；
   交易 category 為自由文字，見 js/domain/finance.js）。 */
function findCategoryReferences(txs, name) {
  const target = normName(name);
  if (!target || !Array.isArray(txs)) return [];
  return txs.filter(t => t && typeof t.category === 'string' && normName(t.category) === target)
    .map(t => t.id);
}
function categoryUsageCount(txs, name) { return findCategoryReferences(txs, name).length; }

/* 改名：新名稱須有效、不可與其他分類重複、不可為保留名稱；成功時同一回傳
   內同步更新所有引用舊名稱的交易（txs 回傳為新陣列；原陣列不動）。 */
function renameCategory(list, txs, id, newName) {
  const arr = Array.isArray(list) ? list.slice() : [];
  const txArr = Array.isArray(txs) ? txs.slice() : [];
  const idx = arr.findIndex(c => c && c.id === id);
  if (idx === -1) return { ok: false, error: '找不到分類：' + id, list: list, txs: txs };
  const name = normName(newName);
  const probe = { id: id, name: name, kind: arr[idx].kind, enabled: arr[idx].enabled };
  const err = validateCategoryRecord(probe);
  if (err) return { ok: false, error: err, list: list, txs: txs };
  if (arr.some((c, i) => i !== idx && c && sameName(c.name, name)))
    return { ok: false, error: '分類名稱已存在：' + name, list: list, txs: txs };
  const oldName = arr[idx].name;
  const next = arr.slice();
  next[idx] = { id: arr[idx].id, name: name, kind: arr[idx].kind, enabled: arr[idx].enabled };
  if (name === oldName) return { ok: true, error: null, list: next, txs: txs };
  const nextTxs = txArr.map(t => {
    if (t && typeof t.category === 'string' && normName(t.category) === oldName)
      return Object.assign({}, t, { category: name });
    return t;
  });
  return { ok: true, error: null, list: next, txs: nextTxs };
}

/* 停用／啟用：只改 enabled 旗標，不動交易。 */
function setCategoryEnabled(list, id, enabled) {
  const arr = Array.isArray(list) ? list.slice() : [];
  const idx = arr.findIndex(c => c && c.id === id);
  if (idx === -1) return { ok: false, error: '找不到分類：' + id, list: list };
  const next = arr.slice();
  next[idx] = Object.assign({}, arr[idx], { enabled: enabled === true });
  return { ok: true, error: null, list: next };
}

/* 刪除：被任何交易引用時拒絕（須先停用或改名／刪除相關交易後再刪）；
   未被引用者直接移除。 */
function deleteCategory(list, txs, id) {
  const arr = Array.isArray(list) ? list.slice() : [];
  const idx = arr.findIndex(c => c && c.id === id);
  if (idx === -1) return { ok: false, error: '找不到分類：' + id, list: list };
  const refs = findCategoryReferences(txs, arr[idx].name);
  if (refs.length > 0)
    return { ok: false, error: '分類「' + arr[idx].name + '」已被 ' + refs.length + ' 筆交易引用，不可刪除，請先停用', list: list };
  const next = arr.slice();
  next.splice(idx, 1);
  return { ok: true, error: null, list: next };
}

/* 啟用的分類（表單下拉用）：kind 為 'expense'／'income' 時，取該 kind 與 'both'；
   kind 為 'all' 時取全部啟用分類；回傳名稱陣列（依原順序）。 */
function enabledCategoryNames(list, kind) {
  if (!Array.isArray(list)) return [];
  return list
    .filter(c => c && c.enabled !== false && (kind === 'all' || c.kind === kind || c.kind === 'both'))
    .map(c => c.name);
}
/* 全部類別名稱（歷史篩選用，含已停用；不含系統保留的「轉帳」，轉帳由呼叫端另行加入）。 */
function allCategoryNames(list) {
  if (!Array.isArray(list)) return [];
  return list.map(c => c.name);
}
function findCategory(list, id) {
  if (!Array.isArray(list)) return null;
  for (const c of list) if (c && c.id === id) return c;
  return null;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    CATEGORY_KINDS: CATEGORY_KINDS,
    CATEGORY_NAME_MAX: CATEGORY_NAME_MAX,
    CATEGORY_RESERVED_NAMES: CATEGORY_RESERVED_NAMES,
    DEFAULT_CATEGORIES: DEFAULT_CATEGORIES,
    defaultCategories: defaultCategories,
    validateCategoryRecord: validateCategoryRecord,
    buildCategoryRecord: buildCategoryRecord,
    addCategory: addCategory,
    findCategoryReferences: findCategoryReferences,
    categoryUsageCount: categoryUsageCount,
    renameCategory: renameCategory,
    setCategoryEnabled: setCategoryEnabled,
    deleteCategory: deleteCategory,
    enabledCategoryNames: enabledCategoryNames,
    allCategoryNames: allCategoryNames,
    findCategory: findCategory
  };
}
