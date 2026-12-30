/* PERSONAL SYSTEM V0.11.0 — js/domain/finance.js — 財務純函式
   V0.6.20 新增檔案：把散落在首頁靜態數字與 04 驗收清單財務例中的計算規則，
   抽成可測試的純函式。V0.9.0 擴充：帳戶、交易（含轉帳）、歷史與統計。
   V0.10.0 擴充：預留（生活／儲蓄／自訂）CRUD 與使用量計算、交易連結預留
   （reserveId，選填）、統計期間（periodRange）與資金分配試算（computeAllocation）。
   規格來源：02「記帳 V0.9.0」／「固定支出與預留 V0.10.0」、04 財務例。未定義任何新財務政策：所有規則皆為
   02 規格書的可逆測試預設與 04 財務例。
   純函式：不碰 DOM、不碰 localStorage、不改輸入物件，一律回傳新物件／新陣列。
   金額為整數 TWD；交易金額禁止 NaN／Infinity 與負值、非整數；帳戶餘額可負。
   轉帳為單筆交易紀錄（type 'transfer'，account＝轉出帳戶、toAccount＝轉入帳戶），
   同筆原子提交，不計收入支出。期初餘額不算收入。
   預留不是交易：預留使用量只由明示連結的交易計算（reserveId），絕不按分類自動猜測；
   只計支出交易（收入／轉帳連結預留時不計入使用量）；預留超支不變成負預留（剩餘下限 0）。
   規則與 js/storage.js 的 validateTxItem／validateAccountItem／validateReserveItem 一致，兩處須同步維護。 */

/* V0.11.0：跨模組連動需呼叫 preorder／fixed／maintenance 領域函式。
   瀏覽器下各檔以傳統 <script> 依序載入（finance.js 先於三者載入，但連動函式
   只在「呼叫時」才解析全域函式，故順序無影響）；Node 測試時各檔為獨立模組，
   故另以 require 備援。 */
var preorderDomain = null;
var fixedDomain = null;
var maintenanceDomain = null;
if (typeof module !== 'undefined' && module.exports) {
  try { preorderDomain = require('./preorder.js'); } catch (e) { preorderDomain = null; }
  try { fixedDomain = require('./fixed.js'); } catch (e) { fixedDomain = null; }
  try { maintenanceDomain = require('./maintenance.js'); } catch (e) { maintenanceDomain = null; }
}
function domainFn(name, domain) {
  if (typeof globalThis !== 'undefined' && typeof globalThis[name] === 'function') return globalThis[name];
  if (typeof self !== 'undefined' && typeof self[name] === 'function') return self[name];
  try { const g = Function('return this')(); if (g && typeof g[name] === 'function') return g[name]; } catch (e) {}
  if (domain && typeof domain[name] === 'function') return domain[name];
  return null;
}
function isFiniteNum(v) { return typeof v === 'number' && Number.isFinite(v); }
function num(v, fallback) { return isFiniteNum(v) ? v : (fallback || 0); }
/* 整數 TWD：非整數輸入一律拒絕（回傳 null），不默默四捨五入。 */
function isIntTWD(v) { return isFiniteNum(v) && Number.isInteger(v); }
function isNonEmptyString(v) { return typeof v === 'string' && v.length > 0; }
function isValidDateStrLocal(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const y = Number(v.slice(0, 4)), m = Number(v.slice(5, 7)), d = Number(v.slice(8, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}
/* 來源連結：空字串或「—」視為無連結；含 <／> 拒絕；含 scheme 時只接受 http/https；其餘純文字視為安全文字。與預購連結規則一致。 */
function isValidTxSource(v) {
  if (typeof v !== 'string') return false;
  if (v === '' || v === '—') return true;
  if (v.indexOf('<') !== -1 || v.indexOf('>') !== -1) return false;
  var m = v.match(/^[A-Za-z][A-Za-z0-9+.-]*:/);
  if (m) return v.indexOf('http://') === 0 || v.indexOf('https://') === 0;
  return true;
}

const TX_TYPES = ['income', 'expense', 'transfer'];
const EXP_CATEGORIES = ['餐飲', '交通', '生活', '購物', '娛樂', '其他'];
const INC_CATEGORIES = ['薪資', '兼職', '其他收入'];

/* ---- 帳戶 ---- */
/* 帳戶紀錄：id、name、openingBalance（整數 TWD，可負、可為零）、effectiveDate（YYYY-MM-DD 真實日期）、active（布林，預設 true）。 */
function validateAccountRecord(a) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) return '帳戶不是物件';
  if (!isNonEmptyString(a.id)) return '帳戶缺少 ID';
  if (!isNonEmptyString(a.name)) return '帳戶缺少名稱';
  if (!isIntTWD(a.openingBalance)) return '期初餘額必須是整數 TWD';
  if (!isValidDateStrLocal(a.effectiveDate)) return '期初生效日格式錯誤';
  if (a.active !== undefined && typeof a.active !== 'boolean') return '帳戶啟用狀態必須是布林值';
  return null;
}
function buildAccountRecord(input, id) {
  if (!input || typeof input !== 'object') return { ok: false, error: '帳戶資料格式錯誤', record: null };
  const record = {
    id: id,
    name: typeof input.name === 'string' ? input.name.trim() : '',
    openingBalance: input.openingBalance,
    effectiveDate: typeof input.effectiveDate === 'string' ? input.effectiveDate : '',
    active: input.active === undefined ? true : input.active,
  };
  const err = validateAccountRecord(record);
  if (err) return { ok: false, error: err, record: null };
  return { ok: true, error: null, record: record };
}
function findAccount(accounts, id) {
  if (!Array.isArray(accounts)) return null;
  for (const a of accounts) if (a && a.id === id) return a;
  return null;
}
function addAccount(accounts, record) {
  const list = Array.isArray(accounts) ? accounts.slice() : [];
  const err = validateAccountRecord(record);
  if (err) return { ok: false, error: err, list: accounts };
  if (findAccount(list, record.id)) return { ok: false, error: '帳戶 ID 重複：' + record.id, list: accounts };
  list.unshift(record);
  return { ok: true, error: null, list: list };
}
/* 編輯帳戶：ID 不可更改；期初生效日若改晚於該帳戶既有交易日期，拒絕（須先調整交易或期初日，不默默重算）。
   txs 為選填（不傳時不檢查既有交易日期）。 */
function updateAccount(accounts, id, patch, txs) {
  const list = Array.isArray(accounts) ? accounts.slice() : [];
  const idx = list.findIndex(a => a && a.id === id);
  if (idx === -1) return { ok: false, error: '找不到帳戶：' + id, list: accounts };
  const next = Object.assign({}, list[idx]);
  if (patch && typeof patch === 'object') {
    if (patch.name !== undefined) next.name = typeof patch.name === 'string' ? patch.name.trim() : patch.name;
    if (patch.openingBalance !== undefined) next.openingBalance = patch.openingBalance;
    if (patch.effectiveDate !== undefined) next.effectiveDate = patch.effectiveDate;
    if (patch.active !== undefined) next.active = patch.active;
  }
  const err = validateAccountRecord(next);
  if (err) return { ok: false, error: err, list: accounts };
  if (Array.isArray(txs) && patch && patch.effectiveDate !== undefined) {
    for (const t of txs) {
      if (t && (t.account === id || t.toAccount === id) && typeof t.date === 'string' && t.date < next.effectiveDate)
        return { ok: false, error: '期初生效日不可晚於既有交易日期（' + t.date + '），請先調整交易日期或期初日', list: accounts };
    }
  }
  list[idx] = next;
  return { ok: true, error: null, list: list };
}
/* 帳戶是否被任何交易引用（轉出 account 或轉入 toAccount 皆算引用）。 */
function isAccountReferenced(txs, accountId) {
  if (!Array.isArray(txs)) return false;
  return txs.some(t => t && (t.account === accountId || t.toAccount === accountId));
}
function findAccountRefs(txs, accountId) {
  if (!Array.isArray(txs)) return [];
  return txs.filter(t => t && (t.account === accountId || t.toAccount === accountId));
}
/* 刪除帳戶：仍被交易引用時拒絕（請改用停用）；無引用時刪除。 */
function deleteAccount(accounts, id, txs) {
  const list = Array.isArray(accounts) ? accounts.slice() : [];
  const idx = list.findIndex(a => a && a.id === id);
  if (idx === -1) return { ok: false, error: '找不到帳戶：' + id, list: accounts };
  if (isAccountReferenced(txs, id))
    return { ok: false, error: '帳戶仍被交易引用，不可刪除，請改用停用', list: accounts };
  list.splice(idx, 1);
  return { ok: true, error: null, list: list };
}
/* 停用／啟用帳戶（刪除的替代方案）：停用後仍計入餘額與統計，但不可再新增交易。 */
function setAccountActive(accounts, id, active) {
  const list = Array.isArray(accounts) ? accounts.slice() : [];
  const idx = list.findIndex(a => a && a.id === id);
  if (idx === -1) return { ok: false, error: '找不到帳戶：' + id, list: accounts };
  if (typeof active !== 'boolean') return { ok: false, error: '啟用狀態必須是布林值', list: accounts };
  const next = Object.assign({}, list[idx], { active: active });
  list[idx] = next;
  return { ok: true, error: null, list: list };
}

/* ---- 交易 ---- */
/* 交易紀錄：id、date、account（帳戶 ID，空字串＝未指定帳戶）、type、amount（正整數 TWD）、
   category、note、source（來源連結，安全文字或 http/https，可空）、toAccount（僅轉帳用，轉入帳戶 ID）、
   reserveId（選填，連結的預留 ID；空字串＝不連結預留。預留使用量只由此明示連結計算，
   絕不按分類自動猜測；使用量只計支出交易）。
   account／source／toAccount／reserveId 缺失時視為空字串（向下相容 V0.8.0／V0.9.0 舊交易）。
   reserves 為選填（傳入時檢查 reserveId 存在性；不傳時不檢查）。 */
function validateTransactionRecord(t, accounts, reserves) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return '交易不是物件';
  if (!isNonEmptyString(t.id)) return '交易缺少 ID';
  if (TX_TYPES.indexOf(t.type) === -1) return '交易 type 必須是 income、expense 或 transfer';
  if (!isIntTWD(t.amount) || t.amount <= 0) return '交易金額必須是正整數 TWD';
  if (!isValidDateStrLocal(t.date)) return '交易日期格式錯誤';
  if (!isNonEmptyString(t.category)) return '交易缺少分類';
  if (typeof t.note !== 'string') return '交易備註必須是字串';
  const account = t.account === undefined || t.account === null ? '' : t.account;
  const toAccount = t.toAccount === undefined || t.toAccount === null ? '' : t.toAccount;
  const source = t.source === undefined || t.source === null ? '' : t.source;
  const reserveId = t.reserveId === undefined || t.reserveId === null ? '' : t.reserveId;
  if (typeof account !== 'string') return '交易帳戶必須是字串';
  if (typeof toAccount !== 'string') return '轉入帳戶必須是字串';
  if (typeof source !== 'string' || !isValidTxSource(source)) return '交易來源連結必須是安全文字或 http/https 連結';
  if (typeof reserveId !== 'string') return '交易連結預留 ID 必須是字串';
  if (t.type === 'transfer') {
    if (!account) return '轉帳須指定轉出帳戶';
    if (!toAccount) return '轉帳須指定轉入帳戶';
    if (account === toAccount) return '轉帳的轉出與轉入帳戶必須不同';
  }
  if (Array.isArray(accounts)) {
    const checkDate = (accId) => {
      if (!accId) return null;
      const a = findAccount(accounts, accId);
      if (!a) return '交易帳戶不存在：' + accId;
      if (a.active === false) return '帳戶已停用，不可新增交易：' + a.name;
      if (typeof a.effectiveDate === 'string' && t.date < a.effectiveDate)
        return '交易日期（' + t.date + '）早於帳戶「' + a.name + '」的期初生效日（' + a.effectiveDate + '），請調整交易日期或期初日';
      return null;
    };
    const e1 = checkDate(account);
    if (e1) return e1;
    if (t.type === 'transfer') { const e2 = checkDate(toAccount); if (e2) return e2; }
  }
  if (Array.isArray(reserves) && reserveId) {
    if (!reserves.some(r => r && r.id === reserveId)) return '交易連結的預留不存在：' + reserveId;
  }
  return null;
}
function buildTransactionRecord(input, id, accounts, reserves) {
  if (!input || typeof input !== 'object') return { ok: false, error: '交易資料格式錯誤', record: null };
  const record = {
    id: id,
    type: input.type,
    amount: input.amount,
    date: typeof input.date === 'string' ? input.date : '',
    account: typeof input.account === 'string' ? input.account : '',
    toAccount: typeof input.toAccount === 'string' ? input.toAccount : '',
    category: typeof input.category === 'string' ? input.category.trim() : '',
    note: typeof input.note === 'string' ? input.note.trim() : '',
    source: typeof input.source === 'string' ? input.source.trim() : '',
    reserveId: typeof input.reserveId === 'string' ? input.reserveId : '',
  };
  if (record.type === 'transfer' && !record.category) record.category = '轉帳';
  const err = validateTransactionRecord(record, accounts, reserves);
  if (err) return { ok: false, error: err, record: null };
  return { ok: true, error: null, record: record };
}
/* 轉帳專用建構：單筆原子紀錄（type 'transfer'），不計收入支出。 */
function buildTransferRecord(input, id, accounts) {
  return buildTransactionRecord(Object.assign({}, input, { type: 'transfer', category: '轉帳' }), id, accounts);
}
function addTransaction(txs, record, accounts, reserves) {
  const list = Array.isArray(txs) ? txs.slice() : [];
  const err = validateTransactionRecord(record, accounts, reserves);
  if (err) return { ok: false, error: err, list: txs };
  if (list.some(t => t && t.id === record.id)) return { ok: false, error: '交易 ID 重複：' + record.id, list: txs };
  list.unshift(record);
  return { ok: true, error: null, list: list };
}
function updateTransaction(txs, id, patch, accounts, reserves) {
  const list = Array.isArray(txs) ? txs.slice() : [];
  const idx = list.findIndex(t => t && t.id === id);
  if (idx === -1) return { ok: false, error: '找不到交易：' + id, list: txs };
  const next = Object.assign({}, list[idx]);
  if (patch && typeof patch === 'object') {
    for (const k of ['type', 'amount', 'date', 'account', 'toAccount', 'category', 'note', 'source', 'reserveId']) {
      if (patch[k] !== undefined) next[k] = patch[k];
    }
    if (typeof next.category === 'string') next.category = next.category.trim();
    if (typeof next.note === 'string') next.note = next.note.trim();
    if (typeof next.source === 'string') next.source = next.source.trim();
  }
  const err = validateTransactionRecord(next, accounts, reserves);
  if (err) return { ok: false, error: err, list: txs };
  list[idx] = next;
  return { ok: true, error: null, list: list };
}
function deleteTransaction(txs, id) {
  const list = Array.isArray(txs) ? txs.slice() : [];
  const idx = list.findIndex(t => t && t.id === id);
  if (idx === -1) return { ok: false, error: '找不到交易：' + id, list: txs };
  list.splice(idx, 1);
  return { ok: true, error: null, list: list };
}

/* ---- 餘額 ---- */
/* 單一帳戶餘額＝期初餘額＋收入−支出−轉出＋轉入；未指定帳戶的交易不計入任何帳戶；餘額可負。 */
function accountBalance(account, txs) {
  if (!account || typeof account !== 'object') return 0;
  let bal = num(account.openingBalance);
  if (!Array.isArray(txs)) return bal;
  for (const t of txs) {
    if (!t || !isIntTWD(t.amount)) continue;
    if (t.type === 'income' && t.account === account.id) bal += t.amount;
    else if (t.type === 'expense' && t.account === account.id) bal -= t.amount;
    else if (t.type === 'transfer') {
      if (t.account === account.id) bal -= t.amount;
      if (t.toAccount === account.id) bal += t.amount;
    }
  }
  return bal;
}
function accountBalances(accounts, txs) {
  const list = Array.isArray(accounts) ? accounts : [];
  return list.map(a => ({ id: a.id, name: a.name, openingBalance: a.openingBalance, effectiveDate: a.effectiveDate, active: a.active !== false, balance: accountBalance(a, txs) }));
}
function totalAccountBalance(accounts, txs) {
  return accountBalances(accounts, txs).reduce((s, a) => s + a.balance, 0);
}
/* 未指定帳戶的交易合計（收入／支出），供統計時與帳戶餘額對照：此類交易不影響任何帳戶餘額。 */
function unassignedTotals(txs) {
  let income = 0, expense = 0, count = 0;
  if (Array.isArray(txs)) for (const t of txs) {
    if (!t || !t.account) {
      if (t.type === 'income' && isIntTWD(t.amount)) income += t.amount;
      else if (t.type === 'expense' && isIntTWD(t.amount)) expense += t.amount;
      if (t.type === 'income' || t.type === 'expense') count++;
    }
  }
  return { income: income, expense: expense, count: count };
}

/* ---- 統計（依本地日期字串比較；轉帳不計收入支出） ---- */
function txStats(txs, range) {
  /* 非法日期邊界視為無該邊界（與預購日期篩選一致），不默默排除全部資料。 */
  const from = range && isValidDateStrLocal(range.from) ? range.from : null;
  const to = range && isValidDateStrLocal(range.to) ? range.to : null;
  let income = 0, expense = 0, transferTotal = 0, incomeCount = 0, expenseCount = 0, transferCount = 0;
  const byCategory = {};
  const addCat = (cat, amount) => { byCategory[cat] = (byCategory[cat] || 0) + amount; };
  if (Array.isArray(txs)) for (const t of txs) {
    if (!t || typeof t.date !== 'string' || !isIntTWD(t.amount)) continue;
    if (from && t.date < from) continue;
    if (to && t.date > to) continue;
    if (t.type === 'income') { income += t.amount; incomeCount++; addCat(t.category || '未分類', t.amount); }
    else if (t.type === 'expense') { expense += t.amount; expenseCount++; addCat(t.category || '未分類', t.amount); }
    else if (t.type === 'transfer') { transferTotal += t.amount; transferCount++; }
  }
  return {
    income: income, expense: expense, transferTotal: transferTotal, net: income - expense,
    incomeCount: incomeCount, expenseCount: expenseCount, transferCount: transferCount,
    count: incomeCount + expenseCount + transferCount, byCategory: byCategory,
  };
}
function monthlyTxStats(txs, year, month) {
  const m = String(month).padStart(2, '0');
  const from = year + '-' + m + '-01';
  const lastDay = new Date(year, Number(month), 0).getDate();
  const to = year + '-' + m + '-' + String(lastDay).padStart(2, '0');
  return txStats(txs, { from: from, to: to });
}
function yearlyTxStats(txs, year) {
  return txStats(txs, { from: year + '-01-01', to: year + '-12-31' });
}

/* ---- 搜尋／篩選／排序 ---- */
function searchTransactions(txs, q, accounts) {
  if (!Array.isArray(txs)) return [];
  const query = typeof q === 'string' ? q.trim() : '';
  if (!query) return txs.slice();
  const lower = query.toLowerCase();
  const accName = (id) => {
    const a = findAccount(accounts || [], id);
    return a ? a.name : '';
  };
  return txs.filter(t => {
    if (!t) return false;
    const hay = [t.note || '', t.category || '', t.id || '', t.source || '', accName(t.account), accName(t.toAccount || '')].join(' ');
    return hay.toLowerCase().indexOf(lower) !== -1;
  });
}
function filterTransactions(txs, criteria) {
  if (!Array.isArray(txs)) return [];
  const c = criteria || {};
  return txs.filter(t => {
    if (!t) return false;
    if (c.type && c.type !== 'all' && t.type !== c.type) return false;
    if (c.category && c.category !== 'all' && t.category !== c.category) return false;
    if (c.account && c.account !== 'all' && t.account !== c.account && t.toAccount !== c.account) return false;
    if (isValidDateStrLocal(c.from) && typeof t.date === 'string' && t.date < c.from) return false;
    if (isValidDateStrLocal(c.to) && typeof t.date === 'string' && t.date > c.to) return false;
    return true;
  });
}
/* 排序：date（YYYY-MM-DD 字串直接比較）、amount、category；dir 'asc'／'desc'，預設 desc。 */
function sortTransactions(txs, key, dir) {
  const list = Array.isArray(txs) ? txs.slice() : [];
  const d = dir === 'asc' ? 1 : -1;
  if (key === 'amount') { list.sort((a, b) => (a.amount - b.amount) * d); return list; }
  if (key === 'category') { list.sort((a, b) => String(a.category || '').localeCompare(String(b.category || ''), 'zh-Hant') * d); return list; }
  list.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) * d);
  return list;
}

/* ---- 預留（V0.10.0） ----
   預留項目：id、kind（living 生活／savings 儲蓄／custom 自訂）、name、amount
   （整數 TWD，非負）、period（YYYY-MM 期間鍵）、enabled（布林，預設 true）。
   預留不是交易：不產生交易、不扣款；使用量只由明示連結的交易（reserveId）計算。
   使用量只計支出交易（收入／轉帳即使連結預留也不計入）；預留超支不變成負預留
   （剩餘＝max(0, amount − used)）。刪除預留不刪除已連結的交易（連結欄位保留，
   使用量改計為 0；刪除前 UI 應提示尚有連結交易筆數，見 reserveLinkedTxCount）。 */
const RESERVE_KINDS = ['living', 'savings', 'custom'];
const RESERVE_KIND_LABELS = { living: '生活預留', savings: '儲蓄預留', custom: '自訂預留' };
function isValidPeriodKeyLocal(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}$/.test(v)) return false;
  const m = Number(v.slice(5, 7));
  return m >= 1 && m <= 12;
}
function validateReserveRecord(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return '預留不是物件';
  if (!isNonEmptyString(r.id)) return '預留缺少 ID';
  if (RESERVE_KINDS.indexOf(r.kind) === -1) return '預留種類必須是 living、savings 或 custom';
  if (!isNonEmptyString(r.name)) return '預留缺少名稱';
  if (!isIntTWD(r.amount) || r.amount < 0) return '預留金額必須是非負整數 TWD';
  if (!isValidPeriodKeyLocal(r.period)) return '預留期間格式錯誤（須為 YYYY-MM）';
  if (r.enabled !== undefined && typeof r.enabled !== 'boolean') return '預留啟用狀態必須是布林值';
  return null;
}
function buildReserveRecord(input, id) {
  if (!input || typeof input !== 'object') return { ok: false, error: '預留資料格式錯誤', record: null };
  const kind = input.kind || 'custom';
  const record = {
    id: id,
    kind: kind,
    name: typeof input.name === 'string' && input.name.trim() ? input.name.trim()
      : (RESERVE_KIND_LABELS[kind] || '自訂預留'),
    amount: input.amount,
    period: typeof input.period === 'string' ? input.period : '',
    enabled: input.enabled === undefined ? true : input.enabled,
  };
  const err = validateReserveRecord(record);
  if (err) return { ok: false, error: err, record: null };
  return { ok: true, error: null, record: record };
}
function findReserve(reserves, id) {
  if (!Array.isArray(reserves)) return null;
  for (const r of reserves) if (r && r.id === id) return r;
  return null;
}
function addReserve(reserves, record) {
  const list = Array.isArray(reserves) ? reserves.slice() : [];
  const err = validateReserveRecord(record);
  if (err) return { ok: false, error: err, list: reserves };
  if (findReserve(list, record.id)) return { ok: false, error: '預留 ID 重複：' + record.id, list: reserves };
  list.unshift(record);
  return { ok: true, error: null, list: list };
}
function updateReserve(reserves, id, patch) {
  const list = Array.isArray(reserves) ? reserves.slice() : [];
  const idx = list.findIndex(r => r && r.id === id);
  if (idx === -1) return { ok: false, error: '找不到預留：' + id, list: reserves };
  const next = Object.assign({}, list[idx]);
  if (patch && typeof patch === 'object') {
    for (const k of ['kind', 'name', 'amount', 'period', 'enabled']) {
      if (patch[k] !== undefined) next[k] = patch[k];
    }
    if (typeof next.name === 'string') next.name = next.name.trim();
    if (!next.name) next.name = RESERVE_KIND_LABELS[next.kind] || '自訂預留';
  }
  const err = validateReserveRecord(next);
  if (err) return { ok: false, error: err, list: reserves };
  list[idx] = next;
  return { ok: true, error: null, list: list };
}
function deleteReserve(reserves, id) {
  const list = Array.isArray(reserves) ? reserves.slice() : [];
  const idx = list.findIndex(r => r && r.id === id);
  if (idx === -1) return { ok: false, error: '找不到預留：' + id, list: reserves };
  list.splice(idx, 1);
  return { ok: true, error: null, list: list };
}
function setReserveEnabled(reserves, id, enabled) {
  const list = Array.isArray(reserves) ? reserves.slice() : [];
  const idx = list.findIndex(r => r && r.id === id);
  if (idx === -1) return { ok: false, error: '找不到預留：' + id, list: reserves };
  if (typeof enabled !== 'boolean') return { ok: false, error: '啟用狀態必須是布林值', list: reserves };
  const next = Object.assign({}, list[idx], { enabled: enabled });
  list[idx] = next;
  return { ok: true, error: null, list: list };
}
/* 預留使用量：只加總明示連結（reserveId＝該預留 ID）的「支出」交易；
   收入／轉帳連結不計入；分類絕不參與判定（不自動猜測）。
   日期不參與判定：連結本身即為明示授權（見 CHANGELOG 保守決策）。 */
function reserveUsed(reserveId, txs) {
  if (!reserveId || !Array.isArray(txs)) return 0;
  let sum = 0;
  for (const t of txs) {
    if (t && t.type === 'expense' && t.reserveId === reserveId && isIntTWD(t.amount)) sum += t.amount;
  }
  return sum;
}
/* 預留剩餘：amount − used，下限 0（超支不變成負預留；超支部分的支出仍已反映於帳戶餘額）。 */
function reserveRemaining(reserve, txs) {
  if (!reserve || typeof reserve !== 'object') return 0;
  return Math.max(0, num(reserve.amount) - reserveUsed(reserve.id, txs));
}
/* 預留摘要：每筆預留的金額／已用／剩餘／啟用狀態；停用的預留仍列出但不計入
   reserveRemainingTotal（停用＝本期不預留；已用交易仍如實列示）。 */
function reserveSummary(reserves, txs) {
  const list = Array.isArray(reserves) ? reserves : [];
  const items = list.map(r => ({
    id: r.id, kind: r.kind, name: r.name, period: r.period, enabled: r.enabled !== false,
    amount: num(r.amount), used: reserveUsed(r.id, txs), remaining: reserveRemaining(r, txs),
    linkedTxCount: reserveLinkedTxCount(r.id, txs),
  }));
  const enabledTotal = items.filter(i => i.enabled).reduce((s, i) => s + i.remaining, 0);
  const total = items.reduce((s, i) => s + i.remaining, 0);
  return { items: items, reserveRemainingTotal: enabledTotal, reserveRemainingTotalAll: total };
}
function reserveLinkedTxCount(reserveId, txs) {
  if (!reserveId || !Array.isArray(txs)) return 0;
  return txs.filter(t => t && t.reserveId === reserveId).length;
}
/* 統計期間（V0.10.0 測試預設）：
   - 'month'：refDate 所在月（預設）；from＝月初、to＝月底。
   - 'year'：refDate 所在年；from＝1/1、to＝12/31。
   - 'all'：全部期間；from／to 為 null（不設邊界）。
   回傳 {period, from, to, label}，label 標示範圍（首頁／財務頁顯示用）。 */
function periodRange(period, refDate) {
  const d = refDate instanceof Date && !Number.isNaN(refDate.getTime()) ? refDate : new Date();
  const y = d.getFullYear(), m = d.getMonth() + 1;
  const mm = String(m).padStart(2, '0');
  if (period === 'year') {
    return { period: 'year', from: y + '-01-01', to: y + '-12-31', label: '今年（' + y + '-01-01 ～ ' + y + '-12-31）' };
  }
  if (period === 'all') {
    return { period: 'all', from: null, to: null, label: '全部期間' };
  }
  const lastDay = new Date(y, m, 0).getDate();
  return {
    period: 'month', from: y + '-' + mm + '-01', to: y + '-' + mm + '-' + String(lastDay).padStart(2, '0'),
    label: '本月（' + y + '-' + mm + '-01 ～ ' + y + '-' + mm + '-' + String(lastDay).padStart(2, '0') + '）',
  };
}
/* 期間鍵是否落在統計期間內（from／to 為 YYYY-MM-DD 或 null＝無邊界）。 */
function periodKeyInRange(periodKey, range) {
  if (!isValidPeriodKeyLocal(periodKey)) return false;
  if (!range) return true;
  const firstDay = periodKey + '-01';
  const y = Number(periodKey.slice(0, 4)), m = Number(periodKey.slice(5, 7));
  const lastDay = periodKey + '-' + String(new Date(y, m, 0).getDate()).padStart(2, '0');
  if (range.from && lastDay < range.from) return false;
  if (range.to && firstDay > range.to) return false;
  return true;
}
/* 資金分配試算（由真實資料層組合後的數字計算；UI 層先以領域函式算出各分項再傳入）：
   自由＝實際餘額 − 未付固定 − 未付預購 − 尚未使用預留（啟用預留的剩餘合計）。
   actualBalance 為 null 時表示未設定（不得假設為零餘額）：回傳 freeAmount null、
   showProportion false、isSet false。餘額 ≤ 0 時不顯示比例（showProportion false）。 */
function computeAllocation(input) {
  const actual = input && input.actualBalance !== undefined && input.actualBalance !== null
    ? num(input.actualBalance) : null;
  const fixedUnpaid = num(input && input.fixedUnpaid);
  const preorderPending = num(input && input.preorderPending);
  const reserveRemainingTotal = num(input && input.reserveRemainingTotal);
  if (actual === null) {
    return {
      isSet: false, actualBalance: null, fixedUnpaid: fixedUnpaid,
      preorderPending: preorderPending, reserveRemainingTotal: reserveRemainingTotal,
      freeAmount: null, showProportion: false,
    };
  }
  return {
    isSet: true, actualBalance: actual, fixedUnpaid: fixedUnpaid,
    preorderPending: preorderPending, reserveRemainingTotal: reserveRemainingTotal,
    freeAmount: actual - fixedUnpaid - preorderPending - reserveRemainingTotal,
    showProportion: actual > 0,
  };
}

/* 自由運用額度（02 V0.10.0 測試預設公式）：
   自由 = 實際餘額 − 未付固定 − 未付預購 − 尚未使用預留（生活＋儲蓄＋自訂）。
   歷史支出 historicalSpent 已反映於實際餘額，本函式絕不重扣：傳入的 historicalSpent
   僅作記錄／驗證用，不參與計算。 */
function computeFreeAmount(input) {
  const actual = num(input && input.actualBalance);
  const fixedUnpaid = num(input && input.fixedUnpaid);
  const preorderPending = num(input && input.preorderPending);
  const reserves = input && input.reserves ? input.reserves : {};
  const living = num(reserves.living);
  const savings = num(reserves.savings);
  const custom = num(reserves.custom);
  return actual - fixedUnpaid - preorderPending - living - savings - custom;
}
/* 完整情境試算：回傳各分項與自由額度；historicalSpent 只回顯，不扣除。 */
function financeScenario(input) {
  const actual = num(input && input.actualBalance);
  const fixedUnpaid = num(input && input.fixedUnpaid);
  const preorderPending = num(input && input.preorderPending);
  const living = num(input && input.reserves && input.reserves.living);
  const savings = num(input && input.reserves && input.reserves.savings);
  const custom = num(input && input.reserves && input.reserves.custom);
  const historicalSpent = num(input && input.historicalSpent);
  const free = actual - fixedUnpaid - preorderPending - living - savings - custom;
  return {
    actualBalance: actual, fixedUnpaid: fixedUnpaid, preorderPending: preorderPending,
    livingReserve: living, savingsReserve: savings, customReserve: custom,
    historicalSpent: historicalSpent, freeAmount: free,
    committedTotal: fixedUnpaid + preorderPending,
    reserveTotal: living + savings + custom,
    /* 比例只在餘額 > 0 時顯示（02 V0.10.0）；餘額 <= 0 時不顯示比例。 */
    showProportion: actual > 0,
  };
}
/* 固定支出付款並連結交易（04 財務例）：
   實際餘額 −amount、固定未付 −amount；自由額度不變（兩者同減相抵）。
   金額須為正整數且不超過未付固定；否則回傳 {ok:false, error, scenario} 且情境不變。 */
function payFixed(scenario, amount) {
  const s = financeScenario(scenario);
  if (!isIntTWD(amount) || amount <= 0) return { ok: false, error: '付款金額必須是正整數 TWD', scenario: s };
  if (amount > s.fixedUnpaid) return { ok: false, error: '付款金額不可超過未付固定支出', scenario: s };
  const next = Object.assign({}, s, {
    actualBalance: s.actualBalance - amount,
    fixedUnpaid: s.fixedUnpaid - amount,
  });
  next.committedTotal = next.fixedUnpaid + next.preorderPending;
  next.freeAmount = computeFreeAmount({
    actualBalance: next.actualBalance, fixedUnpaid: next.fixedUnpaid,
    preorderPending: next.preorderPending,
    reserves: { living: next.livingReserve, savings: next.savingsReserve, custom: next.customReserve },
  });
  next.showProportion = next.actualBalance > 0;
  return { ok: true, error: null, scenario: next };
}
/* 預留支出並明示關聯（04 財務例：生活預留支出 1000）：
   實際餘額 −amount、該預留剩餘 −amount；自由額度不變。
   預留超支不變成負預留：金額不可超過該預留剩餘。 */
function spendReserve(scenario, reserveKey, amount) {
  const s = financeScenario(scenario);
  if (reserveKey !== 'living' && reserveKey !== 'savings' && reserveKey !== 'custom')
    return { ok: false, error: '預留項目必須是 living、savings 或 custom', scenario: s };
  if (!isIntTWD(amount) || amount <= 0) return { ok: false, error: '支出金額必須是正整數 TWD', scenario: s };
  const key = reserveKey === 'living' ? 'livingReserve' : reserveKey === 'savings' ? 'savingsReserve' : 'customReserve';
  if (amount > s[key]) return { ok: false, error: '支出金額不可超過該預留剩餘（預留超支不變成負預留）', scenario: s };
  const next = Object.assign({}, s, { actualBalance: s.actualBalance - amount });
  next[key] = s[key] - amount;
  next.reserveTotal = next.livingReserve + next.savingsReserve + next.customReserve;
  next.freeAmount = computeFreeAmount({
    actualBalance: next.actualBalance, fixedUnpaid: next.fixedUnpaid,
    preorderPending: next.preorderPending,
    reserves: { living: next.livingReserve, savings: next.savingsReserve, custom: next.customReserve },
  });
  next.showProportion = next.actualBalance > 0;
  return { ok: true, error: null, scenario: next };
}
/* 轉帳（04 財務例）：兩帳戶間移動，不計收入支出，總額不變。 */
function transferBetweenAccounts(scenario, amount) {
  const s = financeScenario(scenario);
  if (!isIntTWD(amount) || amount <= 0) return { ok: false, error: '轉帳金額必須是正整數 TWD', scenario: s };
  return { ok: true, error: null, scenario: s };
}
/* 取消預購（04 財務例）：未付義務移除，自由額度隨之上升；已付金額不自動退款，
   故實際餘額不變。amount 為該筆取消的待付金額。 */
function cancelPreorder(scenario, pendingAmount) {
  const s = financeScenario(scenario);
  if (!isIntTWD(pendingAmount) || pendingAmount < 0) return { ok: false, error: '取消待付金額必須是非負整數 TWD', scenario: s };
  if (pendingAmount > s.preorderPending) return { ok: false, error: '取消金額不可超過未付預購總額', scenario: s };
  const next = Object.assign({}, s, { preorderPending: s.preorderPending - pendingAmount });
  next.committedTotal = next.fixedUnpaid + next.preorderPending;
  next.freeAmount = computeFreeAmount({
    actualBalance: next.actualBalance, fixedUnpaid: next.fixedUnpaid,
    preorderPending: next.preorderPending,
    reserves: { living: next.livingReserve, savings: next.savingsReserve, custom: next.customReserve },
  });
  return { ok: true, error: null, scenario: next };
}
/* 本月支出合計（純函式）：只加總 refDate 本地年月內的支出交易；歷史月份不計入。 */
function monthSpentTotal(txs, refDate) {
  if (!Array.isArray(txs)) return 0;
  const key = refDate.getFullYear() + '-' + String(refDate.getMonth() + 1).padStart(2, '0');
  let sum = 0;
  for (const t of txs) {
    if (t && t.type === 'expense' && typeof t.date === 'string' && t.date.slice(0, 7) === key && isFiniteNum(t.amount)) sum += t.amount;
  }
  return sum;
}

/* ---- 跨模組連動（V0.11.0） ----
   規則（02「預測與連動 V0.11.0」測試預設）：
   - 跨模組記帳須由使用者選擇帳戶並確認（UI 以 confirm 對話框執行確認；本層只接受
     已選定帳戶的紀錄，並驗證帳戶存在）；來源 ID 唯一；重複提交冪等（同一付款
     事件 ID、或同一日期＋金額＋帳戶的付款已存在時，不重複建立交易）。
   - 付款／保養／固定支出與交易同一提交：以下函式一次回傳新舊兩邊清單，UI 以一次
     tryCommit 同時寫入；任一驗證失敗皆回傳原清單，不寫入。
   - 刪除或修改需明確同步策略（strategy 參數必填）：'sync'＝同步更新／同步刪除連結
     交易（整筆取消），'block'＝有連結時拒絕；絕不靜默解除連結（不把 linkedTxId
     清空了事）。保養紀錄刪除另有 'keep-tx'：交易為獨立既有紀錄，刪除保養時明示
     保留交易（僅移除連結參照），須經 UI 確認對話框明示，非靜默行為。
   - 孤兒引用禁止：任何 linkedTxId 皆須指向交易清單內確實存在的交易；
     findOrphanRefs／validateNoOrphanRefs 供資料層與測試檢查。
   - 預購付款帳戶對齊（V0.9.0／V0.10.0 遺留項）：付款事件新增選填 accountId
     （真實帳戶 ID）；有 accountId 時 account 顯示名稱以該帳戶名稱為準（權威值），
     accountId 必須存在於帳戶清單；未選帳戶時 accountId 為空，account 保留使用者
     輸入的自由文字（向下相容舊事件）。 */
const LINK_SYNC_STRATEGIES = ['sync', 'block'];
function resolvePaymentAccount(accounts, accountId, accountText) {
  const id = typeof accountId === 'string' ? accountId : '';
  const text = typeof accountText === 'string' ? accountText.trim() : '';
  if (!id) return { ok: true, error: null, accountId: '', account: text };
  const a = findAccount(Array.isArray(accounts) ? accounts : [], id);
  if (!a) return { ok: false, error: '付款帳戶不存在：' + id, accountId: '', account: text };
  return { ok: true, error: null, accountId: id, account: a.name };
}
/* 全部跨模組連結參照：預購層級 linkedTxId、預購付款事件、固定期數快照、保養紀錄。 */
function findAllLinkedTxRefs(snapshot) {
  const s = snapshot || {};
  const out = [];
  if (Array.isArray(s.preorders)) {
    for (const p of s.preorders) {
      if (!p) continue;
      if (p.linkedTxId) out.push({ sourceKind: 'preorder', sourceId: p.id, sourceLabel: '預購「' + (p.name || p.id) + '」', eventId: null, txId: p.linkedTxId });
      if (Array.isArray(p.payments)) {
        for (const ev of p.payments) {
          if (ev && ev.linkedTxId) out.push({ sourceKind: 'preorder-payment', sourceId: p.id, sourceLabel: '預購「' + (p.name || p.id) + '」付款（' + ev.date + ' NT$ ' + ev.amount + '）', eventId: ev.id, txId: ev.linkedTxId });
        }
      }
    }
  }
  const normalizeFixed = domainFn('normalizeFixedItem', fixedDomain);
  if (Array.isArray(s.fixed)) {
    for (const f of s.fixed) {
      if (!f) continue;
      const n = normalizeFixed ? normalizeFixed(f) : f;
      if (!n) continue;
      const snaps = Array.isArray(n.occurrences) ? n.occurrences : [];
      for (const o of snaps) {
        if (o && o.linkedTxId) out.push({ sourceKind: 'fixed-occurrence', sourceId: f.id, sourceLabel: '固定支出「' + (f.name || f.id) + '」' + (o.period || '') + '期', eventId: o.id, txId: o.linkedTxId });
      }
    }
  }
  if (Array.isArray(s.maintenance)) {
    for (const m of s.maintenance) {
      if (m && m.linkedTxId) out.push({ sourceKind: 'maintenance', sourceId: m.id, sourceLabel: '保養「' + (m.item || m.id) + '」（' + (m.date || '') + '）', eventId: null, txId: m.linkedTxId });
    }
  }
  return out;
}
/* 孤兒引用：linkedTxId 指向交易清單內不存在的交易。 */
function findOrphanRefs(snapshot) {
  const s = snapshot || {};
  const txIds = new Set((Array.isArray(s.transactions) ? s.transactions : []).filter(t => t && typeof t.id === 'string').map(t => t.id));
  return findAllLinkedTxRefs(s).filter(r => !txIds.has(r.txId));
}
function validateNoOrphanRefs(snapshot) {
  const orphans = findOrphanRefs(snapshot);
  if (orphans.length > 0) {
    return { ok: false, orphans: orphans, error: '存在孤兒連結參照（' + orphans.length + ' 筆）：' + orphans.map(o => o.sourceLabel + ' → ' + o.txId).join('；') };
  }
  return { ok: true, orphans: [], error: null };
}
/* 某筆交易是否被任何模組連結；刪除交易前檢查（有連結時阻止刪除）。 */
function findLinkedTxRefs(snapshot, txId) {
  if (typeof txId !== 'string' || !txId) return [];
  return findAllLinkedTxRefs(snapshot).filter(r => r.txId === txId);
}
function canDeleteLinkedTxAll(snapshot, txId) {
  const refs = findLinkedTxRefs(snapshot, txId);
  if (refs.length > 0) return { ok: false, refs: refs, error: '該筆記帳已被跨模組連結，刪除前請先同步處理連結來源' };
  return { ok: true, refs: [], error: null };
}
/* 預購付款並連結一筆新交易（同一回傳，UI 以一次 tryCommit 寫入）。
   paymentEvent：{id, date, amount, account, accountId, linkedTxId（應為空，由本函式填入）}；
   txRecord：已由 buildTransactionRecord 建構的支出交易（金額須等於付款金額）。
   冪等：同一付款事件 ID 已存在、或同一日期＋金額＋帳戶的付款已存在時，回傳
   {ok:true, idempotent:true} 且不重複建立交易。 */
function payPreorderWithTx(preorders, txs, preorderId, paymentEvent, txRecord, accounts) {
  const poList = Array.isArray(preorders) ? preorders.slice() : [];
  const txList = Array.isArray(txs) ? txs.slice() : [];
  const accs = Array.isArray(accounts) ? accounts : [];
  if (!paymentEvent || typeof paymentEvent !== 'object' || !paymentEvent.id) return { ok: false, error: '付款事件無效', preorders: preorders, txs: txs };
  if (!txRecord || typeof txRecord !== 'object' || !txRecord.id) return { ok: false, error: '付款交易紀錄無效', preorders: preorders, txs: txs };
  const idx = poList.findIndex(p => p && p.id === preorderId);
  if (idx === -1) return { ok: false, error: '找不到預購紀錄：' + preorderId, preorders: preorders, txs: txs };
  const rec = poList[idx];
  const payments = Array.isArray(rec.payments) ? rec.payments : [];
  const existing = payments.find(e => e && e.id === paymentEvent.id);
  const sameValue = payments.find(e => e && e.date === paymentEvent.date && e.amount === paymentEvent.amount
    && (e.accountId || '') === (paymentEvent.accountId || '') && (e.account || '') === (paymentEvent.account || ''));
  if (existing || sameValue) {
    const hit = existing || sameValue;
    return { ok: true, idempotent: true, error: null, preorders: preorders, txs: txs, paymentId: hit.id, txId: hit.linkedTxId || '' };
  }
  if (txList.some(t => t && t.id === txRecord.id)) return { ok: false, error: '交易 ID 重複：' + txRecord.id, preorders: preorders, txs: txs };
  const validatePay = domainFn('validatePaymentEvent', preorderDomain);
  if (validatePay) { const e = validatePay(paymentEvent, accs); if (e) return { ok: false, error: e, preorders: preorders, txs: txs }; }
  if (txRecord.type !== 'expense') return { ok: false, error: '預購付款連結的交易必須是支出', preorders: preorders, txs: txs };
  if (txRecord.amount !== paymentEvent.amount) return { ok: false, error: '連結交易金額（' + txRecord.amount + '）須等於付款金額（' + paymentEvent.amount + '）', preorders: preorders, txs: txs };
  if (paymentEvent.accountId && txRecord.account && txRecord.account !== paymentEvent.accountId)
    return { ok: false, error: '連結交易帳戶須與付款帳戶一致', preorders: preorders, txs: txs };
  const effectiveTx = (paymentEvent.accountId && !txRecord.account)
    ? Object.assign({}, txRecord, { account: paymentEvent.accountId }) : txRecord;
  const txErr = validateTransactionRecord(effectiveTx, accs);
  if (txErr) return { ok: false, error: txErr, preorders: preorders, txs: txs };
  const addPay = domainFn('addPaymentEvent', preorderDomain);
  if (!addPay) return { ok: false, error: '預購領域函式 unavailable', preorders: preorders, txs: txs };
  const event = Object.assign({}, paymentEvent, { linkedTxId: effectiveTx.id });
  const added = addPay(poList, preorderId, event);
  if (!added.ok) return { ok: false, error: added.error, preorders: preorders, txs: txs };
  const addedTx = addTransaction(txList, effectiveTx, accs);
  if (!addedTx.ok) return { ok: false, error: addedTx.error, preorders: preorders, txs: txs };
  return { ok: true, idempotent: false, error: null, preorders: added.list, txs: addedTx.list, paymentId: event.id, txId: effectiveTx.id };
}
/* 修改已連結的預購付款（strategy 必填，目前僅 'sync'）：
   同步更新付款事件與其連結交易（金額／日期／帳戶三者一致）；更換連結交易本身
   須先刪除付款再重新新增（拒絕靜默更換）。無連結者直接修改付款事件。 */
function updateLinkedPreorderPayment(preorders, txs, preorderId, eventId, patch, accounts, strategy) {
  const poList = Array.isArray(preorders) ? preorders.slice() : [];
  const txList = Array.isArray(txs) ? txs.slice() : [];
  const accs = Array.isArray(accounts) ? accounts : [];
  if (strategy !== 'sync') return { ok: false, error: '修改已連結付款須明確指定同步策略（sync：同步更新連結交易）', preorders: preorders, txs: txs };
  const idx = poList.findIndex(p => p && p.id === preorderId);
  if (idx === -1) return { ok: false, error: '找不到預購紀錄：' + preorderId, preorders: preorders, txs: txs };
  const rec = poList[idx];
  const ev = (Array.isArray(rec.payments) ? rec.payments : []).find(e => e && e.id === eventId);
  if (!ev) return { ok: false, error: '找不到付款事件：' + eventId, preorders: preorders, txs: txs };
  const p = patch || {};
  if (p.linkedTxId !== undefined && p.linkedTxId !== ev.linkedTxId)
    return { ok: false, error: '更換連結交易須先刪除付款事件再重新新增，不可直接更換連結', preorders: preorders, txs: txs };
  if (!ev.linkedTxId) {
    const updatePay = domainFn('updatePaymentEvent', preorderDomain);
    if (!updatePay) return { ok: false, error: '預購領域函式 unavailable', preorders: preorders, txs: txs };
    const res = updatePay(poList, preorderId, eventId, p);
    if (!res.ok) return { ok: false, error: res.error, preorders: preorders, txs: txs };
    return { ok: true, error: null, preorders: res.list, txs: txs };
  }
  const newAmount = p.amount !== undefined ? p.amount : ev.amount;
  const newDate = p.date !== undefined ? p.date : ev.date;
  const newAccountId = p.accountId !== undefined ? p.accountId : (ev.accountId || '');
  const newAccount = p.account !== undefined ? p.account : ev.account;
  if (newAccountId) {
    const resolved = resolvePaymentAccount(accs, newAccountId, newAccount);
    if (!resolved.ok) return { ok: false, error: resolved.error, preorders: preorders, txs: txs };
  }
  const updatePay = domainFn('updatePaymentEvent', preorderDomain);
  const res = updatePay(poList, preorderId, eventId, { date: newDate, amount: newAmount, account: newAccountId ? (findAccount(accs, newAccountId) || {}).name || newAccount : newAccount, accountId: newAccountId });
  if (!res.ok) return { ok: false, error: res.error, preorders: preorders, txs: txs };
  const txPatch = { amount: newAmount, date: newDate };
  if (newAccountId) txPatch.account = newAccountId;
  const txRes = updateTransaction(txList, ev.linkedTxId, txPatch, accs);
  if (!txRes.ok) return { ok: false, error: '同步更新連結交易失敗：' + txRes.error, preorders: preorders, txs: txs };
  return { ok: true, error: null, preorders: res.list, txs: txRes.list };
}
/* 刪除預購付款事件（strategy 必填）：
   'sync'＝整筆取消：付款事件與其連結交易一併刪除；無連結者只刪付款事件。
   'block'＝有連結時拒絕刪除。其他值一律拒絕（絕不靜默解除連結）。 */
function deleteLinkedPreorderPayment(preorders, txs, preorderId, eventId, strategy) {
  const poList = Array.isArray(preorders) ? preorders.slice() : [];
  const txList = Array.isArray(txs) ? txs.slice() : [];
  if (LINK_SYNC_STRATEGIES.indexOf(strategy) === -1)
    return { ok: false, error: '刪除已連結付款須明確指定同步策略（sync：整筆取消並同步刪除連結交易；block：有連結時拒絕刪除）', preorders: preorders, txs: txs };
  const idx = poList.findIndex(p => p && p.id === preorderId);
  if (idx === -1) return { ok: false, error: '找不到預購紀錄：' + preorderId, preorders: preorders, txs: txs };
  const ev = (Array.isArray(poList[idx].payments) ? poList[idx].payments : []).find(e => e && e.id === eventId);
  if (!ev) return { ok: false, error: '找不到付款事件：' + eventId, preorders: preorders, txs: txs };
  if (ev.linkedTxId && strategy === 'block')
    return { ok: false, error: '該筆付款已連結記帳，依同步策略拒絕刪除', preorders: preorders, txs: txs };
  const deletePay = domainFn('deletePaymentEvent', preorderDomain);
  const res = deletePay(poList, preorderId, eventId);
  if (!res.ok) return { ok: false, error: res.error, preorders: preorders, txs: txs };
  if (!ev.linkedTxId) return { ok: true, error: null, preorders: res.list, txs: txs };
  const txRes = deleteTransaction(txList, ev.linkedTxId);
  if (!txRes.ok) return { ok: false, error: '同步刪除連結交易失敗：' + txRes.error, preorders: preorders, txs: txs };
  return { ok: true, error: null, preorders: res.list, txs: txRes.list };
}
/* 保養紀錄連結一筆新支出交易（同一回傳，UI 以一次 tryCommit 寫入）。
   保養本身不扣款：交易由使用者確認建立，金額須等於保養總費用（cost）。
   冪等：該筆保養已連結同一交易 ID 時回傳 idempotent，不重複建立。 */
function linkMaintenanceTx(maintenance, txs, recordId, txRecord, accounts) {
  const mtList = Array.isArray(maintenance) ? maintenance.slice() : [];
  const txList = Array.isArray(txs) ? txs.slice() : [];
  const accs = Array.isArray(accounts) ? accounts : [];
  const idx = mtList.findIndex(m => m && m.id === recordId);
  if (idx === -1) return { ok: false, error: '找不到保養紀錄：' + recordId, maintenance: maintenance, txs: txs };
  if (!txRecord || typeof txRecord !== 'object' || !txRecord.id) return { ok: false, error: '連結交易紀錄無效', maintenance: maintenance, txs: txs };
  const rec = mtList[idx];
  if (rec.linkedTxId === txRecord.id && txList.some(t => t && t.id === txRecord.id))
    return { ok: true, idempotent: true, error: null, maintenance: maintenance, txs: txs, txId: txRecord.id };
  if (rec.linkedTxId) return { ok: false, error: '該筆保養已連結另一筆記帳，請先解除連結再重新連結', maintenance: maintenance, txs: txs };
  if (txList.some(t => t && t.id === txRecord.id)) return { ok: false, error: '交易 ID 重複：' + txRecord.id, maintenance: maintenance, txs: txs };
  if (txRecord.type !== 'expense') return { ok: false, error: '保養連結的交易必須是支出', maintenance: maintenance, txs: txs };
  if (txRecord.amount !== rec.cost) return { ok: false, error: '連結交易金額（' + txRecord.amount + '）須等於保養總費用（' + rec.cost + '）', maintenance: maintenance, txs: txs };
  const txErr = validateTransactionRecord(txRecord, accs);
  if (txErr) return { ok: false, error: txErr, maintenance: maintenance, txs: txs };
  const linkFn = domainFn('linkMaintenanceToTx', maintenanceDomain);
  if (!linkFn) return { ok: false, error: '保養領域函式 unavailable', maintenance: maintenance, txs: txs };
  const linked = linkFn(rec, txRecord.id);
  if (!linked.ok) return { ok: false, error: linked.error, maintenance: maintenance, txs: txs };
  const addedTx = addTransaction(txList, txRecord, accs);
  if (!addedTx.ok) return { ok: false, error: addedTx.error, maintenance: maintenance, txs: txs };
  const next = mtList.slice();
  next[idx] = linked.record;
  return { ok: true, idempotent: false, error: null, maintenance: next, txs: addedTx.list, txId: txRecord.id };
}
/* 刪除保養紀錄（strategy 必填）：'sync'＝同步刪除連結交易；'keep-tx'＝明示保留交易
   （交易為獨立既有紀錄，僅移除連結參照；UI 確認對話框須明示此策略）；
   'block'＝有連結時拒絕刪除。 */
function deleteLinkedMaintenance(maintenance, txs, recordId, strategy) {
  const mtList = Array.isArray(maintenance) ? maintenance.slice() : [];
  const txList = Array.isArray(txs) ? txs.slice() : [];
  if (['sync', 'keep-tx', 'block'].indexOf(strategy) === -1)
    return { ok: false, error: '刪除保養紀錄須明確指定同步策略（sync：同步刪除連結交易；keep-tx：明示保留交易；block：有連結時拒絕刪除）', maintenance: maintenance, txs: txs };
  const idx = mtList.findIndex(m => m && m.id === recordId);
  if (idx === -1) return { ok: false, error: '找不到保養紀錄：' + recordId, maintenance: maintenance, txs: txs };
  const rec = mtList[idx];
  if (rec.linkedTxId && strategy === 'block')
    return { ok: false, error: '該筆保養已連結記帳，依同步策略拒絕刪除', maintenance: maintenance, txs: txs };
  const deleteFn = domainFn('deleteMaintenance', maintenanceDomain);
  if (!deleteFn) return { ok: false, error: '保養領域函式 unavailable', maintenance: maintenance, txs: txs };
  const res = deleteFn(mtList, recordId);
  if (!res.ok) return { ok: false, error: res.error, maintenance: maintenance, txs: txs };
  if (!rec.linkedTxId || strategy === 'keep-tx') return { ok: true, error: null, maintenance: res.list, txs: txs };
  const txRes = deleteTransaction(txList, rec.linkedTxId);
  if (!txRes.ok) return { ok: false, error: '同步刪除連結交易失敗：' + txRes.error, maintenance: maintenance, txs: txs };
  return { ok: true, error: null, maintenance: res.list, txs: txRes.list };
}
/* 修改已連結的固定支出付款（strategy 必填，僅 'sync'）：
   期數金額為快照凍結值，不可修改金額；僅同步更新連結交易的日期／帳戶。
   該期數未付款或無連結時拒絕（無連結交易可同步）。 */
function updateLinkedFixedPayment(fixed, txs, fixedId, periodKey, patch, accounts, strategy) {
  const txList = Array.isArray(txs) ? txs.slice() : [];
  const accs = Array.isArray(accounts) ? accounts : [];
  if (strategy !== 'sync') return { ok: false, error: '修改已連結固定付款須明確指定同步策略（sync：同步更新連結交易）', fixed: fixed, txs: txs };
  const p = patch || {};
  if (p.amount !== undefined) return { ok: false, error: '期數金額為快照凍結值，不可修改金額；如需改金額請先恢復為未付再重新付款', fixed: fixed, txs: txs };
  const occFn = domainFn('occurrenceFor', fixedDomain);
  if (!occFn) return { ok: false, error: '固定支出領域函式 unavailable', fixed: fixed, txs: txs };
  const occ = occFn(fixed, fixedId, periodKey);
  if (!occ) return { ok: false, error: '該期間無此固定支出期數：' + periodKey, fixed: fixed, txs: txs };
  if (occ.status !== 'paid' || !occ.linkedTxId) return { ok: false, error: '該期數尚未付款或無連結交易可同步', fixed: fixed, txs: txs };
  const txPatch = {};
  if (p.date !== undefined) txPatch.date = p.date;
  if (p.account !== undefined) txPatch.account = p.account;
  if (Object.keys(txPatch).length === 0) return { ok: false, error: '未指定可同步更新的欄位（日期或帳戶）', fixed: fixed, txs: txs };
  const txRes = updateTransaction(txList, occ.linkedTxId, txPatch, accs);
  if (!txRes.ok) return { ok: false, error: '同步更新連結交易失敗：' + txRes.error, fixed: fixed, txs: txs };
  return { ok: true, error: null, fixed: fixed, txs: txRes.list };
}
/* 刪除已連結的固定支出付款（strategy 必填）：'sync'＝整筆取消（期數恢復未付＋
   同步刪除連結交易）；'block'＝有連結時拒絕。無連結的已付期數只恢復為未付。 */
function deleteLinkedFixedPayment(fixed, txs, fixedId, periodKey, strategy) {
  const txList = Array.isArray(txs) ? txs.slice() : [];
  if (LINK_SYNC_STRATEGIES.indexOf(strategy) === -1)
    return { ok: false, error: '刪除已連結固定付款須明確指定同步策略（sync：整筆取消並同步刪除連結交易；block：有連結時拒絕刪除）', fixed: fixed, txs: txs };
  const occFn = domainFn('occurrenceFor', fixedDomain);
  const unpayFn = domainFn('markOccurrenceUnpaid', fixedDomain);
  if (!occFn || !unpayFn) return { ok: false, error: '固定支出領域函式 unavailable', fixed: fixed, txs: txs };
  const occ = occFn(fixed, fixedId, periodKey);
  if (!occ) return { ok: false, error: '該期間無此固定支出期數：' + periodKey, fixed: fixed, txs: txs };
  if (occ.status !== 'paid') return { ok: false, error: '該期數尚未付款，無付款可刪除', fixed: fixed, txs: txs };
  if (occ.linkedTxId && strategy === 'block')
    return { ok: false, error: '該期固定支出已連結記帳，依同步策略拒絕刪除', fixed: fixed, txs: txs };
  const res = unpayFn(fixed, fixedId, periodKey);
  if (!res.ok) return { ok: false, error: res.error, fixed: fixed, txs: txs };
  if (!occ.linkedTxId) return { ok: true, error: null, fixed: res.list, txs: txs };
  const txRes = deleteTransaction(txList, occ.linkedTxId);
  if (!txRes.ok) return { ok: false, error: '同步刪除連結交易失敗：' + txRes.error, fixed: fixed, txs: txs };
  return { ok: true, error: null, fixed: res.list, txs: txRes.list };
}

/* 金額顯示：隱藏時回傳遮罩（視覺隱私，非加密），不透露金額；其餘回傳 NT$ 格式。 */
function formatAmount(n) { return 'NT$ ' + new Intl.NumberFormat('zh-Hant-TW').format(n); }
function maskedAmount(n, hide) { return hide ? '••••' : formatAmount(n); }

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    isIntTWD: isIntTWD,
    isValidTxSource: isValidTxSource,
    TX_TYPES: TX_TYPES, EXP_CATEGORIES: EXP_CATEGORIES, INC_CATEGORIES: INC_CATEGORIES,
    validateAccountRecord: validateAccountRecord, buildAccountRecord: buildAccountRecord,
    findAccount: findAccount, addAccount: addAccount, updateAccount: updateAccount,
    deleteAccount: deleteAccount, setAccountActive: setAccountActive,
    isAccountReferenced: isAccountReferenced, findAccountRefs: findAccountRefs,
    validateTransactionRecord: validateTransactionRecord, buildTransactionRecord: buildTransactionRecord,
    buildTransferRecord: buildTransferRecord,
    addTransaction: addTransaction, updateTransaction: updateTransaction, deleteTransaction: deleteTransaction,
    accountBalance: accountBalance, accountBalances: accountBalances, totalAccountBalance: totalAccountBalance,
    unassignedTotals: unassignedTotals,
    txStats: txStats, monthlyTxStats: monthlyTxStats, yearlyTxStats: yearlyTxStats,
    searchTransactions: searchTransactions, filterTransactions: filterTransactions, sortTransactions: sortTransactions,
    RESERVE_KINDS: RESERVE_KINDS, RESERVE_KIND_LABELS: RESERVE_KIND_LABELS,
    validateReserveRecord: validateReserveRecord, buildReserveRecord: buildReserveRecord,
    findReserve: findReserve, addReserve: addReserve, updateReserve: updateReserve,
    deleteReserve: deleteReserve, setReserveEnabled: setReserveEnabled,
    reserveUsed: reserveUsed, reserveRemaining: reserveRemaining, reserveSummary: reserveSummary,
    reserveLinkedTxCount: reserveLinkedTxCount,
    periodRange: periodRange, periodKeyInRange: periodKeyInRange, computeAllocation: computeAllocation,
    LINK_SYNC_STRATEGIES: LINK_SYNC_STRATEGIES,
    resolvePaymentAccount: resolvePaymentAccount,
    findAllLinkedTxRefs: findAllLinkedTxRefs, findOrphanRefs: findOrphanRefs,
    validateNoOrphanRefs: validateNoOrphanRefs, findLinkedTxRefs: findLinkedTxRefs,
    canDeleteLinkedTxAll: canDeleteLinkedTxAll,
    payPreorderWithTx: payPreorderWithTx,
    updateLinkedPreorderPayment: updateLinkedPreorderPayment,
    deleteLinkedPreorderPayment: deleteLinkedPreorderPayment,
    linkMaintenanceTx: linkMaintenanceTx, deleteLinkedMaintenance: deleteLinkedMaintenance,
    updateLinkedFixedPayment: updateLinkedFixedPayment,
    deleteLinkedFixedPayment: deleteLinkedFixedPayment,
    computeFreeAmount: computeFreeAmount, financeScenario: financeScenario,
    payFixed: payFixed, spendReserve: spendReserve,
    transferBetweenAccounts: transferBetweenAccounts, cancelPreorder: cancelPreorder,
    monthSpentTotal: monthSpentTotal,
    formatAmount: formatAmount, maskedAmount: maskedAmount,
  };
}
