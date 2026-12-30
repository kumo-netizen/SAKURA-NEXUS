/* PERSONAL SYSTEM V0.16.2 — js/storage.js — 版本化資料層
   V0.6.20 app.js 純邏輯層中與資料有關的部分，逐字搬移；唯一改動為版本字串與
   normalizeLegacy 自瀏覽器層移入。V0.7.0 新增 vehicles 集合與保養新欄位
   （vehicleId／nextDate／nextKm／linkedTxId），皆為選填：V0.6.20 舊快照／備份
   缺少 vehicles 時仍可驗證通過（向下相容，不可因改版使既有資料變成損壞）。
   V0.8.0 新增預購付款／退款事件（payments／refunds，皆為選填陣列）與幣別
   currency（測試版僅 TWD）；舊預購紀錄缺少事件陣列時仍有效，paid 視為舊已付
   金額（UI 啟動時經領域函式 migratePreorderListLegacyPaid 轉為明示歷史付款事件）。
   V0.9.0 新增 accounts 集合（帳戶，選填）與交易 transfer 型別／account／
   toAccount／source 欄位（皆為選填，向下相容）；交易金額改為整數 TWD 驗證。
   V0.10.0 新增 reserves 集合（預留，選填）與交易 reserveId 欄位（選填，向下相容）；
   固定支出改為期數模型（cycle／dueDay／dueMonth／dueDate／startDate／endDate／
   enabled／occurrences），舊版項目（due 自由文字＋paid 布林）仍驗證通過，
   由 js/domain/fixed.js 的 normalizeFixedItem 升級（UI 啟動時經 tryCommit 寫回）。
   V0.12.0 新增 categories 集合（交易分類，選填）與預設分類種子；V0.11.0
   舊快照／備份缺少 categories 時仍驗證通過（向下相容），UI 啟動時補齊預設分類。
   V0.13.0 新增備份還原單一路徑 restoreFromBackup／undoRestore（先驗證、再保存
   還原前快照、再經 tryCommit 提交；任一步失敗皆保留原資料）、備份嚴格驗證
   （migratedIds 型別檢查；未知頂層鍵由 js/domain/backup.js 警告並於
   snapshotFromBackup 捨棄，不進入快照）、snapshotFromBackup 深層複製
   （還原後快照與備份物件不再共享參照）。
   UI 絕不直接寫 localStorage：所有寫入皆經
   tryCommit（先驗證再寫入，失敗保留舊快照）。資料鍵維持 sakura-nexus.*，
   schemaVersion 維持 1；可見版本／備份檔名／快取名稱為 V0.16.2。
   載入方式：傳統 <script> 依序載入（見 index.html 與 README），不使用 ES 模組，
   以便 file:// 與 Service Worker 離線使用；Node 測試時經 module.exports 匯出。 */

const SCHEMA_VERSION = 1;
const APP_VERSION = 'V0.16.2';
const MODE_KEY = 'sakura-nexus.mode';
const SNAPSHOT_KEY_PREFIX = 'sakura-nexus.'; // sakura-nexus.demo / sakura-nexus.live
const LEGACY_KEYS = ['ps_tx_v02', 'ps_fixed_v02', 'ps_po_v0611', 'ps_mt_v0611', 'ps_po_v02', 'ps_mt_v02'];
const BACKUP_KEY_PREFIX = 'sakura-nexus.backup_';
const PRERESTORE_KEY_PREFIX = 'sakura-nexus.prerestore_';
/* V0.13.0：備份檔已知頂層鍵。未知鍵不進入快照（snapshotFromBackup 只取已知
   欄位重建；js/domain/backup.js 的 inspectBackup 會對未知鍵發出警告）。 */
const BACKUP_TOP_LEVEL_KEYS = ['schemaVersion', 'appVersion', 'mode', 'exportedAt', 'transactions', 'accounts', 'fixed', 'reserves', 'preorders', 'maintenance', 'vehicles', 'categories', 'settings', 'migratedIds'];

function snapshotKey(mode) { return SNAPSHOT_KEY_PREFIX + mode; }
function backupKey(oldKey) { return BACKUP_KEY_PREFIX + oldKey; }
function prerestoreKey(mode) { return PRERESTORE_KEY_PREFIX + mode; }

// One atomic local record covers both ledgers. Never checkpoint an already updated ledger.
const UPGRADE_KEY='sakura-nexus.version-snapshot.v1';
function protectUpgrade(store){
  const previous=JSON.parse(store.getItem(UPGRADE_KEY)||'null');
  if(previous?.version===APP_VERSION){const raw=store.getItem(snapshotKey('live'));if(raw!==null&&!validateSnapshot(JSON.parse(raw)).ok)throw Error('帳本損壞');return;}
  if(previous && (!/^V\d+\.\d+\.\d+$/.test(previous.version) ||
      previous.version.localeCompare(APP_VERSION,'en',{numeric:true})>0))
    throw Error('版本不符，請關閉舊視窗並重新載入。');
  const record={version:APP_VERSION,from:previous?.version||'首次保護',saved:new Date().toISOString(),books:{}};
  for(const mode of ['live']){
    const raw=store.getItem(snapshotKey(mode));
    if(raw===null)continue;
    const book=JSON.parse(raw);
    if(book.mode!==mode||!validateSnapshot(book).ok)throw Error('帳本驗證未通過，原始資料已保留。');
    const backup=buildExport(book,mode);
    backup.appVersion=previous?.version||'unknown';
    if(!validateBackup(backup).ok)throw Error('更新快照驗證失敗。');
    record.books[mode]=backup;
  }
  const next=JSON.stringify(record);
  store.setItem(UPGRADE_KEY,next);
  if(store.getItem(UPGRADE_KEY)!==next)throw Error('更新快照無法確認。');
}
function getUpgradeBook(store,mode){
  const record=JSON.parse(store.getItem(UPGRADE_KEY));
  if(record?.version!==APP_VERSION)throw Error('請重新載入最新版。');
  const b=record.books[mode];
  if(!b)return null;
  if(b.mode!==mode||!validateBackup(b).ok)throw Error('快照驗證失敗，未變更帳本。');
  return b;
}

function genId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function blankSnapshot(mode) {
  return {
    schemaVersion: SCHEMA_VERSION,
    mode: mode,
    transactions: [],
    accounts: [],
    fixed: [],
    reserves: [],
    preorders: [],
    maintenance: [],
    vehicles: [],
    /* V0.12.0：分類為設定層面的稅目（taxonomy），非財務示範資料；空白快照
       （含正式模式）亦以預設分類種子建立，使用者可於設定頁新增／改名／停用。 */
    categories: defaultCategorySeed(),
    settings: { theme: 'dark', hide: false },
    migratedIds: [],
  };
}

/* V0.12.0：預設分類種子（與 js/domain/categories.js 的 DEFAULT_CATEGORIES
   為同一份清單的副本，兩處須同步維護，一致性由 tests/test-l.js 驗證）。
   資料層先於領域層載入，故此處以字面常數保存，不引用領域模組。 */
const DEFAULT_CATEGORIES_SEED = [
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
function defaultCategorySeed() {
  return DEFAULT_CATEGORIES_SEED.map(c => ({ id: c.id, name: c.name, kind: c.kind, enabled: c.enabled }));
}

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function isFiniteNum(v) { return typeof v === 'number' && Number.isFinite(v); }
function isNonEmptyString(v) { return typeof v === 'string' && v.length > 0; }
function isValidDateStr(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  // 以本地年月日分量驗證，絕不用 toISOString（UTC 換算在台灣時區會把本地午夜算成前一天）。
  const y = Number(v.slice(0, 4)), m = Number(v.slice(5, 7)), d = Number(v.slice(8, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}
function isValidDateOrEmpty(v) { return v === '' || v === undefined || isValidDateStr(v); }


function validateTxItem(t) {
  if (!isPlainObject(t)) return '交易項目不是物件';
  if (t.savingsDeposit !== undefined && (t.savingsDeposit!==true || t.type!=='expense' || t.category!=='儲蓄' || !isNonEmptyString(t.account) || !Number.isSafeInteger(t.amount))) return '儲蓄存入紀錄不正確';
  if (!isNonEmptyString(t.id)) return '交易缺少 ID';
  if (t.type !== 'expense' && t.type !== 'income' && t.type !== 'transfer') return '交易 type 必須是 expense、income 或 transfer';
  /* V0.9.0：交易金額為整數 TWD（NaN／Infinity／負值／非整數皆拒絕）。 */
  if (!isFiniteNum(t.amount) || !Number.isInteger(t.amount) || t.amount <= 0) return '交易金額必須是正整數 TWD';
  if (!isValidDateStr(t.date)) return '交易日期格式錯誤';
  if (!isNonEmptyString(t.category)) return '交易缺少分類';
  if (typeof t.note !== 'string') return '交易備註必須是字串';
  /* V0.9.0：account／toAccount／source 皆為選填（舊交易缺少時仍有效，視為空字串）；
     有值時檢查型別與來源連結安全規則（與 js/domain/finance.js 的
     validateTransactionRecord／isValidTxSource 一致，兩處須同步維護）。
     V0.10.0：reserveId 亦為選填（舊交易缺少時仍有效，視為空字串）；有值時須為字串，
     存在性由 validateCollections 對照 reserves 集合檢查。 */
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
    if (!toAccount) return '轉入帳戶不可為空';
    if (account === toAccount) return '轉帳的轉出與轉入帳戶必須不同';
  }
  return null;
}
/* V0.9.0：交易來源連結驗證（與 js/domain/finance.js 的 isValidTxSource 規則一致）。 */
function isValidTxSource(v) {
  if (typeof v !== 'string') return false;
  if (v === '' || v === '—') return true;
  if (v.indexOf('<') !== -1 || v.indexOf('>') !== -1) return false;
  var m = v.match(/^[A-Za-z][A-Za-z0-9+.-]*:/);
  if (m) return v.indexOf('http://') === 0 || v.indexOf('https://') === 0;
  return true;
}
/* V0.9.0：帳戶項目驗證（規則與 js/domain/finance.js 的 validateAccountRecord 一致，兩處須同步維護）。 */
function validateAccountItem(a) {
  if (!isPlainObject(a)) return '帳戶項目不是物件';
  if (!isNonEmptyString(a.id)) return '帳戶缺少 ID';
  if (!isNonEmptyString(a.name)) return '帳戶缺少名稱';
  if (!isFiniteNum(a.openingBalance) || !Number.isInteger(a.openingBalance)) return '期初餘額必須是整數 TWD';
  if (!isValidDateStr(a.effectiveDate)) return '期初生效日格式錯誤';
  if (a.active !== undefined && typeof a.active !== 'boolean') return '帳戶啟用狀態必須是布林值';
  return null;
}
/* V0.10.0：固定支出期數快照驗證（與 js/domain/fixed.js 的
   validateFixedOccurrence 規則一致，兩處須同步維護）。 */
function validateFixedOccurrence(o) {
  if (!isPlainObject(o)) return '期數不是物件';
  if (!isNonEmptyString(o.id)) return '期數缺少 ID';
  if (typeof o.period !== 'string' || !/^\d{4}-\d{2}$/.test(o.period) || Number(o.period.slice(5, 7)) < 1 || Number(o.period.slice(5, 7)) > 12) return '期數期間格式錯誤（須為 YYYY-MM）';
  if (!isValidDateStr(o.dueDate)) return '期數到期日格式錯誤';
  if (!isFiniteNum(o.amount) || !Number.isInteger(o.amount) || o.amount < 0) return '期數金額必須是非負整數 TWD';
  if (o.status !== 'unpaid' && o.status !== 'paid' && o.status !== 'skipped') return '期數狀態必須是 unpaid、paid 或 skipped';
  if (o.linkedTxId !== undefined && o.linkedTxId !== null && typeof o.linkedTxId !== 'string') return '期數連結記帳 ID 必須是字串或空值';
  return null;
}
/* V0.10.0：固定支出項目驗證（與 js/domain/fixed.js 的 validateFixedRecord
   規則一致，兩處須同步維護）。新版項目（cycle 存在）嚴格驗證；舊版項目
   （無 cycle、due 自由文字＋paid 布林）仍視為合法舊資料，由領域層升級。 */
function validateFixedItem(f) {
  if (!isPlainObject(f)) return '固定支出項目不是物件';
  if (!isNonEmptyString(f.id)) return '固定支出缺少 ID';
  if (!isNonEmptyString(f.name)) return '固定支出缺少名稱';
  if (!isFiniteNum(f.amount) || !Number.isInteger(f.amount) || f.amount < 0) return '固定支出金額必須是非負整數 TWD';
  if (f.cycle === undefined) {
    if (typeof f.due !== 'string') return '固定支出 due 必須是字串';
    if (typeof f.paid !== 'boolean') return '固定支出 paid 必須是布林值';
    return null;
  }
  if (f.cycle !== 'monthly' && f.cycle !== 'yearly' && f.cycle !== 'once') return '固定支出週期必須是 monthly、yearly 或 once';
  if (f.cycle === 'monthly' || f.cycle === 'yearly') {
    if (!Number.isInteger(f.dueDay) || f.dueDay < 1 || f.dueDay > 31) return '固定支出到期日（dueDay）必須是 1–31 的整數';
  }
  if (f.cycle === 'yearly') {
    if (!Number.isInteger(f.dueMonth) || f.dueMonth < 1 || f.dueMonth > 12) return '固定支出到期月份（dueMonth）必須是 1–12 的整數';
  }
  if (f.cycle === 'once') {
    if (!isValidDateStr(f.dueDate)) return '單次固定支出須有有效的到期日（dueDate）';
  }
  if (f.startDate !== undefined && f.startDate !== '' && !isValidDateStr(f.startDate)) return '固定支出開始日格式錯誤';
  if (f.endDate !== undefined && f.endDate !== '' && !isValidDateStr(f.endDate)) return '固定支出結束日格式錯誤';
  if (typeof f.startDate === 'string' && typeof f.endDate === 'string' && f.startDate !== '' && f.endDate !== '' && f.startDate > f.endDate) return '固定支出開始日不可晚於結束日';
  if (f.enabled !== undefined && typeof f.enabled !== 'boolean') return '固定支出啟用狀態必須是布林值';
  if (f.occurrences !== undefined) {
    if (!Array.isArray(f.occurrences)) return '固定支出期數快照必須是陣列';
    const seen = {};
    for (let i = 0; i < f.occurrences.length; i++) {
      const e = validateFixedOccurrence(f.occurrences[i]);
      if (e) return '期數[' + i + ']：' + e;
      if (seen[f.occurrences[i].id]) return '期數 ID 重複：' + f.occurrences[i].id;
      seen[f.occurrences[i].id] = true;
      if (f.occurrences[i].status === 'unpaid') return '期數快照不可為未付（未付期數由項目欄位衍生，不儲存）';
    }
  }
  return null;
}
/* V0.10.0：預留項目驗證（規則與 js/domain/finance.js 的 validateReserveRecord
   一致，兩處須同步維護）。 */
function validateReserveItem(r) {
  if (!isPlainObject(r)) return '預留項目不是物件';
  if (!isNonEmptyString(r.id)) return '預留缺少 ID';
  if (r.kind !== 'living' && r.kind !== 'savings' && r.kind !== 'custom') return '預留種類必須是 living、savings 或 custom';
  if (!isNonEmptyString(r.name)) return '預留缺少名稱';
  if (!isFiniteNum(r.amount) || !Number.isInteger(r.amount) || r.amount < 0) return '預留金額必須是非負整數 TWD';
  if (typeof r.period !== 'string' || !/^\d{4}-\d{2}$/.test(r.period) || Number(r.period.slice(5, 7)) < 1 || Number(r.period.slice(5, 7)) > 12) return '預留期間格式錯誤（須為 YYYY-MM）';
  if (r.enabled !== undefined && typeof r.enabled !== 'boolean') return '預留啟用狀態必須是布林值';
  return null;
}
/* V0.8.0：預購付款／退款事件驗證（與 js/domain/preorder.js 的
   validatePaymentEvent／validateRefundEvent 規則一致，兩處須同步維護）。 */
function validatePoPaymentEvent(ev) {
  if (!isPlainObject(ev)) return '付款事件不是物件';
  if (!isNonEmptyString(ev.id)) return '付款事件缺少 ID';
  if (!isValidDateStr(ev.date)) return '付款事件日期格式錯誤';
  if (!isFiniteNum(ev.amount) || ev.amount <= 0) return '付款事件金額必須是有限正數';
  if (ev.account !== undefined && typeof ev.account !== 'string') return '付款事件帳戶必須是字串';
  if (ev.accountId !== undefined && ev.accountId !== null && typeof ev.accountId !== 'string') return '付款事件帳戶 ID 必須是字串或空值';
  if (ev.linkedTxId !== undefined && ev.linkedTxId !== null && typeof ev.linkedTxId !== 'string') return '付款事件連結記帳 ID 必須是字串或空值';
  return null;
}
function validatePoRefundEvent(ev) {
  if (!isPlainObject(ev)) return '退款事件不是物件';
  if (!isNonEmptyString(ev.id)) return '退款事件缺少 ID';
  if (!isValidDateStr(ev.date)) return '退款事件日期格式錯誤';
  if (!isFiniteNum(ev.amount) || ev.amount <= 0) return '退款事件金額必須是有限正數';
  if (ev.account !== undefined && typeof ev.account !== 'string') return '退款事件帳戶必須是字串';
  return null;
}
function isValidPoLink(v) {
  if (typeof v !== 'string') return false;
  if (v === '' || v === '—') return true;
  if (v.indexOf('<') !== -1 || v.indexOf('>') !== -1) return false;
  var m = v.match(/^[A-Za-z][A-Za-z0-9+.-]*:/);
  if (m) return v.indexOf('http://') === 0 || v.indexOf('https://') === 0;
  return true;
}
function validatePoItem(p) {
  if (!isPlainObject(p)) return '預購項目不是物件';
  if (!isNonEmptyString(p.id)) return '預購缺少 ID';
  if (!isNonEmptyString(p.name)) return '預購缺少商品名稱';
  if (typeof p.code !== 'string') return '預購 code 必須是字串';
  if (!isFiniteNum(p.total) || p.total <= 0) return '預購總金額必須是有限正數';
  if (!isFiniteNum(p.paid) || p.paid < 0) return '預購已付金額必須是非負有限數字';
  if (p.paid > p.total) return '預購已付金額不可超過總金額';
  if (!isFiniteNum(p.qty) || p.qty < 1 || !Number.isInteger(p.qty)) return '預購數量必須是正整數';
  if (!isFiniteNum(p.unit) || p.unit < 0) return '預購單價必須是非負有限數字';
  if (!isFiniteNum(p.shipFee) || p.shipFee < 0) return '預購運費必須是非負有限數字';
  for (const k of ['eta', 'ship', 'pay', 'seller', 'note', 'link']) if (typeof p[k] !== 'string') return '預購欄位 ' + k + ' 必須是字串';
  if (!isValidDateOrEmpty(p.orderDate)) return '預購訂單日期格式錯誤';
  if (!isValidDateOrEmpty(p.due)) return '預購尾款期限格式錯誤';
  if (!isValidPoLink(p.link)) return '預購連結必須是安全文字或 http/https 連結';
  /* V0.8.0：幣別測試版僅 TWD（舊紀錄缺少時仍有效）；物流狀態為列舉值，
     舊別名「尚未出貨」視為「未出貨」。規則與 js/domain/preorder.js 的
     validatePreorderRecord 一致，兩處須同步維護。 */
  if (p.currency !== undefined && p.currency !== 'TWD') return '預購幣別測試版僅支援 TWD';
  var shipNorm = p.ship === '尚未出貨' ? '未出貨' : p.ship;
  if (typeof p.ship === 'string' && p.ship !== '' && ['未出貨', '已出貨', '已收貨', '已取消'].indexOf(shipNorm) === -1) return '預購物流狀態不在允許的列舉值內';
  if (p.linkedTxId !== undefined && p.linkedTxId !== null && typeof p.linkedTxId !== 'string') return '預購連結記帳 ID 必須是字串或空值';
  /* V0.8.0：付款／退款事件陣列皆為選填（舊紀錄缺少時仍有效）；有值時逐筆驗證，
     並檢查 paid 與事件加總一致、付款合計不超付、退款合計不超過已付。 */
  var paySum = 0, refSum = 0;
  if (p.payments !== undefined) {
    if (!Array.isArray(p.payments)) return '預購付款事件必須是陣列';
    const seenPay = {};
    for (let i = 0; i < p.payments.length; i++) {
      const pe = validatePoPaymentEvent(p.payments[i]);
      if (pe) return '付款事件[' + i + ']：' + pe;
      if (seenPay[p.payments[i].id]) return '付款事件 ID 重複：' + p.payments[i].id;
      seenPay[p.payments[i].id] = true;
      paySum += p.payments[i].amount;
    }
    if (paySum > p.total) return '付款事件合計不可超過總金額';
  }
  if (p.refunds !== undefined) {
    if (!Array.isArray(p.refunds)) return '預購退款事件必須是陣列';
    const seenRef = {};
    for (let j = 0; j < p.refunds.length; j++) {
      const re = validatePoRefundEvent(p.refunds[j]);
      if (re) return '退款事件[' + j + ']：' + re;
      if (seenRef[p.refunds[j].id]) return '退款事件 ID 重複：' + p.refunds[j].id;
      seenRef[p.refunds[j].id] = true;
      refSum += p.refunds[j].amount;
    }
    if (refSum > paySum) return '退款事件合計不可超過已付總額';
  }
  if (Array.isArray(p.payments)) {
    if (Math.max(0, paySum - refSum) !== p.paid) return '預購已付金額與付款事件加總不一致';
  }
  return null;
}
/* V0.12.0：分類項目驗證（規則與 js/domain/categories.js 的
   validateCategoryRecord 一致，兩處須同步維護）。 */
function validateCategoryItem(c) {
  if (!isPlainObject(c)) return '分類項目不是物件';
  if (!isNonEmptyString(c.id)) return '分類缺少 ID';
  if (typeof c.name !== 'string' || c.name.trim() === '') return '分類缺少名稱';
  if (c.name.trim().length > 20) return '分類名稱不可超過 20 個字元';
  if (c.kind !== 'expense' && c.kind !== 'income' && c.kind !== 'both') return '分類種類必須是 expense、income 或 both';
  if (c.enabled !== undefined && typeof c.enabled !== 'boolean') return '分類啟用狀態必須是布林值';
  if (c.name.trim().toLowerCase() === '轉帳') return '「轉帳」為系統保留分類，不可使用';
  return null;
}
function validateMtItem(m) {
  if (!isPlainObject(m)) return '維修項目不是物件';
  if (!isNonEmptyString(m.id)) return '維修缺少 ID';
  if (!isValidDateStr(m.date)) return '維修日期格式錯誤';
  if (!isNonEmptyString(m.item)) return '維修缺少項目名稱';
  if (!isFiniteNum(m.km) || m.km < 0) return '維修里程必須是非負有限數字';
  if (!isFiniteNum(m.cost) || m.cost < 0) return '維修費用必須是非負有限數字';
  for (const k of ['cat', 'next', 'status', 'shop', 'part', 'note']) if (typeof m[k] !== 'string') return '維修欄位 ' + k + ' 必須是字串';
  if (['定期保養', '維修', '檢查', '其他'].indexOf(m.cat) === -1) return '維修類別不在允許的列舉值內';
  /* V0.7.0 新欄位皆為選填（舊紀錄缺少時仍有效）；有值時才檢查型別。
     規則與 js/domain/maintenance.js 的 validateMaintenanceRecord 一致，兩處須同步維護。 */
  if (m.vehicleId !== undefined && typeof m.vehicleId !== 'string') return '維修 vehicleId 必須是字串';
  if (m.nextDate !== undefined && m.nextDate !== '' && !isValidDateStr(m.nextDate)) return '維修下次日期格式錯誤';
  if (m.nextKm !== undefined && m.nextKm !== null && (!isFiniteNum(m.nextKm) || m.nextKm < 0)) return '維修下次里程必須是非負有限數字或空值';
  if (m.linkedTxId !== undefined && m.linkedTxId !== null && typeof m.linkedTxId !== 'string') return '維修連結記帳 ID 必須是字串或空值';
  return null;
}
/* V0.7.0：車輛項目驗證（名稱、目前里程、更新日期）。 */
function validateVehicleItem(v) {
  if (!isPlainObject(v)) return '車輛項目不是物件';
  if (!isNonEmptyString(v.id)) return '車輛缺少 ID';
  if (!isNonEmptyString(v.name)) return '車輛缺少名稱';
  if (!isFiniteNum(v.currentKm) || v.currentKm < 0) return '車輛目前里程必須是非負有限數字';
  if (v.updatedDate !== undefined && v.updatedDate !== '' && !isValidDateStr(v.updatedDate)) return '車輛里程更新日期格式錯誤';
  return null;
}

function checkUniqueIds(arr, label, errors) {
  const seen = new Set();
  for (const it of arr) {
    if (isPlainObject(it) && typeof it.id === 'string') {
      if (seen.has(it.id)) errors.push(label + ' ID 重複：' + it.id);
      seen.add(it.id);
    }
  }
}

function validateCollections(d, errors) {
  if (!Array.isArray(d.transactions)) errors.push('缺少 transactions 陣列');
  else { d.transactions.forEach((t, i) => { const e = validateTxItem(t); if (e) errors.push('transactions[' + i + ']：' + e); }); checkUniqueIds(d.transactions, 'transactions', errors); }
  /* V0.9.0：accounts 為選填集合。V0.8.0 舊快照／備份缺少此欄位時仍視為有效
     （以空陣列看待），避免既有使用者資料因改版被判為損壞；新寫入一律含此欄位。
     有帳戶時，交易引用的帳戶 ID 必須存在（空字串＝未指定帳戶者除外）。 */
  if (d.accounts !== undefined) {
    if (!Array.isArray(d.accounts)) errors.push('accounts 必須是陣列');
    else {
      d.accounts.forEach((a, i) => { const e = validateAccountItem(a); if (e) errors.push('accounts[' + i + ']：' + e); });
      checkUniqueIds(d.accounts, 'accounts', errors);
      if (Array.isArray(d.transactions)) {
        const ids = new Set(d.accounts.filter(a => isPlainObject(a)).map(a => a.id));
        d.transactions.forEach((t, i) => {
          if (isPlainObject(t)) {
            if (typeof t.account === 'string' && t.account !== '' && !ids.has(t.account)) errors.push('transactions[' + i + ']：交易帳戶不存在：' + t.account);
            if (typeof t.toAccount === 'string' && t.toAccount !== '' && !ids.has(t.toAccount)) errors.push('transactions[' + i + ']：轉入帳戶不存在：' + t.toAccount);
          }
        });
      }
    }
  }
  if (!Array.isArray(d.fixed)) errors.push('缺少 fixed 陣列');
  else { d.fixed.forEach((f, i) => { const e = validateFixedItem(f); if (e) errors.push('fixed[' + i + ']：' + e); }); checkUniqueIds(d.fixed, 'fixed', errors); }
  /* V0.10.0：reserves 為選填集合。V0.9.0 舊快照／備份缺少此欄位時仍視為有效
     （以空陣列看待），避免既有使用者資料因改版被判為損壞；新寫入一律含此欄位。
     有預留時，交易連結的 reserveId 必須存在（空字串＝未連結者除外）。 */
  if (d.reserves !== undefined) {
    if (!Array.isArray(d.reserves)) errors.push('reserves 必須是陣列');
    else {
      d.reserves.forEach((r, i) => { const e = validateReserveItem(r); if (e) errors.push('reserves[' + i + ']：' + e); });
      checkUniqueIds(d.reserves, 'reserves', errors);
      if (Array.isArray(d.transactions)) {
        const ids = new Set(d.reserves.filter(r => isPlainObject(r)).map(r => r.id));
        d.transactions.forEach((t, i) => {
          if (isPlainObject(t) && typeof t.reserveId === 'string' && t.reserveId !== '' && !ids.has(t.reserveId))
            errors.push('transactions[' + i + ']：交易連結的預留不存在：' + t.reserveId);
        });
      }
    }
  }
  if (!Array.isArray(d.preorders)) errors.push('缺少 preorders 陣列');
  else { d.preorders.forEach((p, i) => { const e = validatePoItem(p); if (e) errors.push('preorders[' + i + ']：' + e); }); checkUniqueIds(d.preorders, 'preorders', errors); }
  /* V0.12.0：categories 為選填集合。V0.11.0 舊快照／備份缺少此欄位時仍視為有效
     （以預設分類看待），避免既有使用者資料因改版被判為損壞；新寫入一律含此欄位。
     名稱以去空白後、不分大小寫比對，不可重複；「轉帳」為系統保留名稱。 */
  if (d.categories !== undefined) {
    if (!Array.isArray(d.categories)) errors.push('categories 必須是陣列');
    else {
      d.categories.forEach((c, i) => { const e = validateCategoryItem(c); if (e) errors.push('categories[' + i + ']：' + e); });
      checkUniqueIds(d.categories, 'categories', errors);
      const seenNames = new Set();
      d.categories.forEach((c, i) => {
        if (isPlainObject(c) && typeof c.name === 'string') {
          const n = c.name.trim().toLowerCase();
          if (seenNames.has(n)) errors.push('categories[' + i + ']：分類名稱重複：' + c.name.trim());
          seenNames.add(n);
        }
      });
    }
  }
  if (!Array.isArray(d.maintenance)) errors.push('缺少 maintenance 陣列');
  else { d.maintenance.forEach((m, i) => { const e = validateMtItem(m); if (e) errors.push('maintenance[' + i + ']：' + e); }); checkUniqueIds(d.maintenance, 'maintenance', errors); }
  /* V0.7.0：vehicles 為選填集合。V0.6.20 舊快照／備份缺少此欄位時仍視為有效
     （以空陣列看待），避免既有使用者資料因改版被判為損壞；新寫入一律含此欄位。 */
  if (d.vehicles !== undefined) {
    if (!Array.isArray(d.vehicles)) errors.push('vehicles 必須是陣列');
    else { d.vehicles.forEach((v, i) => { const e = validateVehicleItem(v); if (e) errors.push('vehicles[' + i + ']：' + e); }); checkUniqueIds(d.vehicles, 'vehicles', errors); }
  }
  /* V0.11.0：孤兒引用檢查——全部 linkedTxId 皆須指向交易清單內確實存在的交易
     （預購層級、預購付款事件、固定期數快照、保養紀錄）；指向不存在交易者拒絕，
     以防靜默解除連結後留下孤兒參照。付款事件 accountId 有值時必須存在於帳戶清單。 */
  if (Array.isArray(d.transactions)) {
    const txIds = new Set(d.transactions.filter(t => isPlainObject(t) && typeof t.id === 'string').map(t => t.id));
    const accIds = new Set(Array.isArray(d.accounts) ? d.accounts.filter(a => isPlainObject(a)).map(a => a.id) : []);
    const checkRef = (label, ref) => {
      if (typeof ref === 'string' && ref !== '' && !txIds.has(ref)) errors.push(label + '：連結的交易不存在（孤兒引用）：' + ref);
    };
    if (Array.isArray(d.preorders)) {
      d.preorders.forEach((p, i) => {
        if (!isPlainObject(p)) return;
        checkRef('preorders[' + i + '] 連結記帳', p.linkedTxId);
        if (Array.isArray(p.payments)) p.payments.forEach((ev, j) => {
          if (!isPlainObject(ev)) return;
          checkRef('preorders[' + i + '] 付款事件[' + j + '] 連結記帳', ev.linkedTxId);
          if (typeof ev.accountId === 'string' && ev.accountId !== '' && !accIds.has(ev.accountId))
            errors.push('preorders[' + i + '] 付款事件[' + j + ']：付款帳戶不存在：' + ev.accountId);
        });
      });
    }
    if (Array.isArray(d.fixed)) {
      d.fixed.forEach((f, i) => {
        if (!isPlainObject(f) || !Array.isArray(f.occurrences)) return;
        f.occurrences.forEach((o, j) => {
          if (isPlainObject(o)) checkRef('fixed[' + i + '] 期數[' + j + '] 連結記帳', o.linkedTxId);
        });
      });
    }
    if (Array.isArray(d.maintenance)) {
      d.maintenance.forEach((m, i) => {
        if (isPlainObject(m)) checkRef('maintenance[' + i + '] 連結記帳', m.linkedTxId);
      });
    }
  }
  return errors;
}

function validateSettings(s, errors) {
  if (!isPlainObject(s)) { errors.push('缺少 settings 物件'); return errors; }
  if (s.theme !== 'dark' && s.theme !== 'light') errors.push('settings.theme 必須是 dark 或 light');
  if (s.savings !== undefined && (!Number.isSafeInteger(s.savings) || s.savings < 0)) errors.push('儲蓄餘額必須是非負安全整數');
  if (s.splitAccounts !== undefined && typeof s.splitAccounts !== 'boolean') errors.push('分帳設定錯誤');
  if (typeof s.hide !== 'boolean') errors.push('settings.hide 必須是布林值');
  return errors;
}

/* 驗證完整快照（寫入前）。回傳 {ok, errors}。缺欄位不可默默混入，一律拒絕。 */
function validateSnapshot(d) {
  const errors = [];
  if (!isPlainObject(d)) return { ok: false, errors: ['根物件不是物件'] };
  if (d.schemaVersion !== SCHEMA_VERSION) errors.push('不支援的 schemaVersion：' + String(d.schemaVersion));
  if (d.mode !== 'live') errors.push('僅接受正式帳本');
  validateCollections(d, errors);
  validateSettings(d.settings, errors);
  if (d.migratedIds !== undefined && (!Array.isArray(d.migratedIds) || d.migratedIds.some(x => typeof x !== 'string'))) errors.push('migratedIds 必須是字串陣列');
  return { ok: errors.length === 0, errors: errors };
}

/* 驗證備份檔。回傳 {ok, errors}。未知 schemaVersion 直接拒絕。 */
function validateBackup(d) {
  const errors = [];
  if (!isPlainObject(d)) return { ok: false, errors: ['備份根物件不是物件'] };
  if (d.schemaVersion === undefined) errors.push('缺少 schemaVersion');
  else if (d.schemaVersion !== SCHEMA_VERSION) errors.push('不支援的 schemaVersion：' + String(d.schemaVersion));
  if (!isNonEmptyString(d.appVersion)) errors.push('缺少 appVersion');
  if (typeof d.exportedAt !== 'string' || Number.isNaN(Date.parse(d.exportedAt))) errors.push('exportedAt 不是有效日期字串');
  if (d.mode !== 'live') errors.push('備份 僅接受正式帳本');
  validateCollections(d, errors);
  validateSettings(d.settings, errors);
  /* V0.13.0：備份的 migratedIds 若存在須為字串陣列（與 validateSnapshot 一致；
     型別錯誤的備份直接拒絕，避免遷移標記被污染）。 */
  if (d.migratedIds !== undefined && (!Array.isArray(d.migratedIds) || d.migratedIds.some(x => typeof x !== 'string'))) errors.push('migratedIds 必須是字串陣列');
  return { ok: errors.length === 0, errors: errors };
}

/* 由快照建立匯出物件。 */
function buildExport(snapshot, mode) {
  return {
    schemaVersion: SCHEMA_VERSION,
    appVersion: APP_VERSION,
    mode: mode,
    exportedAt: new Date().toISOString(),
    transactions: snapshot.transactions,
    accounts: snapshot.accounts || [],
    fixed: snapshot.fixed,
    reserves: snapshot.reserves || [],
    preorders: snapshot.preorders,
    maintenance: snapshot.maintenance,
    vehicles: snapshot.vehicles || [],
    categories: snapshot.categories || [],
    settings: snapshot.settings,
    migratedIds: snapshot.migratedIds || [],
  };
}

/* 由備份物件建立要寫入目前模式的快照（mode 固定為目前模式，避免跨模式覆蓋）。
   V0.13.0：深層複製——還原後快照與傳入的備份物件不再共享參照，備份物件事後
   被修改也不會影響已寫入的快照；未知頂層鍵不取用，絕不進入快照。 */
function snapshotFromBackup(backup, targetMode) {
  const snap = {
    schemaVersion: SCHEMA_VERSION,
    mode: targetMode,
    transactions: backup.transactions,
    accounts: Array.isArray(backup.accounts) ? backup.accounts.slice() : [],
    fixed: backup.fixed,
    reserves: Array.isArray(backup.reserves) ? backup.reserves.slice() : [],
    preorders: backup.preorders,
    maintenance: backup.maintenance,
    vehicles: Array.isArray(backup.vehicles) ? backup.vehicles.slice() : [],
    categories: Array.isArray(backup.categories) ? backup.categories.slice() : defaultCategorySeed(),
    settings: backup.settings,
    migratedIds: Array.isArray(backup.migratedIds) ? backup.migratedIds.slice() : [],
  };
  return JSON.parse(JSON.stringify(snap));
}

/* 單一提交：先驗證再寫入。寫入成功才回傳新快照；失敗回傳舊快照，呼叫端絕不可顯示成功。
   storage 為 {getItem,setItem} 介面（瀏覽器傳 localStorage，測試可傳假儲存）。 */
function tryCommit(storage, key, draft, oldSnapshot) {
  const v = validateSnapshot(draft);
  if (!v.ok) return { ok: false, snapshot: oldSnapshot, error: '驗證失敗：' + v.errors.join('；') };
  let text;
  try { text = JSON.stringify(draft); } catch (e) { return { ok: false, snapshot: oldSnapshot, error: '序列化失敗' }; }
  try {
    const stamp=storage.getItem(UPGRADE_KEY);
    if(stamp&&JSON.parse(stamp).version!==APP_VERSION)return {ok:false,snapshot:oldSnapshot,error:'版本已更新，請重新載入'};
    storage.setItem(key, text);
  } catch (e) {
    return { ok: false, snapshot: oldSnapshot, error: '寫入 localStorage 失敗' };
  }
  return { ok: true, snapshot: draft, error: null };
}

/* 遷移合併（純函式，冪等）。
   rawItems：舊鍵解析出的原始陣列；normalize(raw, index) 回傳 {item, ref}，
   item 為轉換後的目標項目（無效時為 null），ref 為穩定來源識別（舊鍵名:原始ID或索引）。
   已遷移（ref 在 migratedIds 內）或目標 ID 已存在者跳過，不重複加入。 */
function migrateInto(snapshot, rawItems, normalize) {
  const next = JSON.parse(JSON.stringify(snapshot));
  next.migratedIds = next.migratedIds || [];
  const migrated = new Set(next.migratedIds);
  const targetOf = { tx: next.transactions, fixed: next.fixed, po: next.preorders, mt: next.maintenance };
  let added = 0, skippedExisting = 0, skippedInvalid = 0;
  rawItems.forEach((raw, i) => {
    const r = normalize(raw, i);
    if (!r || !r.item || !r.ref) { skippedInvalid++; return; }
    if (migrated.has(r.ref)) { skippedExisting++; return; }
    const coll = targetOf[r.collection];
    if (!coll) { skippedInvalid++; return; }
    if (coll.some(x => x.id === r.item.id)) { migrated.add(r.ref); skippedExisting++; return; }
    coll.push(r.item);
    migrated.add(r.ref);
    added++;
  });
  next.migratedIds = Array.from(migrated);
  return { snapshot: next, added: added, skippedExisting: skippedExisting, skippedInvalid: skippedInvalid };
}

/* 舊鍵正規化（純函式；原位於 app.js 瀏覽器層內，V0.6.20 移入資料層，
   函式體逐字不變，僅縮排由 2 空格改為頂層）。回傳 {item, ref, collection}，
   item 為 null 表示格式不符、應跳過。 */
function normalizeLegacy(key, raw, i, todayKey) {
  const ref = key + ':' + (isPlainObject(raw) && typeof raw.id === 'string' && raw.id ? raw.id : 'idx' + i);
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  if (key === 'ps_tx_v02') {
    if (!isPlainObject(raw)) return { item: null, ref: ref, collection: 'tx' };
    const item = { id: (typeof raw.id === 'string' && raw.id) ? raw.id : genId(), type: raw.type === 'income' ? 'income' : 'expense', amount: Math.round(num(raw.amount)), date: typeof raw.date === 'string' ? raw.date : '', category: typeof raw.category === 'string' ? raw.category : '', note: typeof raw.note === 'string' ? raw.note : '', account: '', toAccount: '', source: '', reserveId: '' };
    return { item: validateTxItem(item) ? null : item, ref: ref, collection: 'tx' };
  }
  if (key === 'ps_fixed_v02') {
    if (!isPlainObject(raw)) return { item: null, ref: ref, collection: 'fixed' };
    /* V0.10.0：舊固定支出升級為期數模型（月週期；due「每月 N 日」解析為 dueDay）。
       舊 paid＝true 時，為 todayKey（預設本地今月）建立一筆已付快照——舊 paid
       無期間資訊，保守以遷移當月為該筆已付期數；paid＝false 時不建立快照。 */
    let dueDay = 1;
    const dm = typeof raw.due === 'string' ? raw.due.match(/(\d{1,2})/) : null;
    if (dm) { const n = Number(dm[1]); if (n >= 1 && n <= 31) dueDay = n; }
    const key2 = todayKey && typeof todayKey === 'string' && /^\d{4}-\d{2}$/.test(todayKey) && Number(todayKey.slice(5, 7)) >= 1 && Number(todayKey.slice(5, 7)) <= 12
      ? todayKey
      : (function () { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); })();
    const id = (typeof raw.id === 'string' && raw.id) ? raw.id : genId();
    const amount = Math.round(num(raw.amount));
    const item = { id: id, name: typeof raw.name === 'string' ? raw.name : '', amount: amount, cycle: 'monthly', dueDay: dueDay, dueMonth: null, dueDate: '', startDate: '', endDate: '', enabled: true, occurrences: [] };
    if (raw.paid === true) {
      const y = Number(key2.slice(0, 4)), mo = Number(key2.slice(5, 7));
      const lastDay = new Date(y, mo, 0).getDate();
      const dueDate = key2 + '-' + String(Math.min(dueDay, lastDay)).padStart(2, '0');
      item.occurrences.push({ id: id + '@' + key2, period: key2, dueDate: dueDate, amount: amount, status: 'paid', linkedTxId: '' });
    }
    return { item: validateFixedItem(item) ? null : item, ref: ref, collection: 'fixed' };
  }
  if (key === 'ps_po_v0611') {
    if (!isPlainObject(raw)) return { item: null, ref: ref, collection: 'po' };
    /* V0.8.0：舊已付金額遷移為明示歷史付款事件（不自動新增交易／支出）；
       舊 pay 顯示字串映射為現行狀態字（未付／部分／付清）；舊 ship 別名「尚未出貨」映射為「未出貨」。 */
    const payLabel = raw.pay === '已付清' ? '付清' : raw.pay === '部分付款' ? '部分' : raw.pay === '未付款' ? '未付' : (typeof raw.pay === 'string' ? raw.pay : '');
    const paidAmt = num(raw.paid);
    const item = { id: (typeof raw.id === 'string' && raw.id) ? raw.id : genId(), code: typeof raw.code === 'string' ? raw.code : '', name: typeof raw.name === 'string' ? raw.name : '', total: num(raw.total), paid: paidAmt, currency: 'TWD', eta: typeof raw.eta === 'string' ? raw.eta : '', ship: typeof raw.ship === 'string' && raw.ship === '尚未出貨' ? '未出貨' : (typeof raw.ship === 'string' ? raw.ship : ''), pay: payLabel, qty: Number.isInteger(raw.qty) && raw.qty >= 1 ? raw.qty : 1, unit: num(raw.unit), shipFee: num(raw.shipFee), seller: typeof raw.seller === 'string' ? raw.seller : '', orderDate: typeof raw.orderDate === 'string' ? raw.orderDate : '', due: typeof raw.due === 'string' ? raw.due : '', link: typeof raw.link === 'string' ? raw.link : '', note: typeof raw.note === 'string' ? raw.note : '', linkedTxId: '' };
    /* 舊已付金額有有效訂單日期時才轉為明示歷史付款事件；無有效日期時不附加
       事件陣列（paid 保留為舊已付金額，驗證層視為舊資料相容），避免整筆被拒。 */
    if (paidAmt > 0 && isValidDateStr(item.orderDate)) {
      item.payments = [{ id: 'PO-L' + (i + 1) + '-pay-legacy', date: item.orderDate, amount: paidAmt, account: '', linkedTxId: '' }];
      item.refunds = [];
    }
    return { item: validatePoItem(item) ? null : item, ref: ref, collection: 'po' };
  }
  if (key === 'ps_mt_v0611') {
    if (!isPlainObject(raw)) return { item: null, ref: ref, collection: 'mt' };
    const item = { id: (typeof raw.id === 'string' && raw.id) ? raw.id : genId(), date: typeof raw.date === 'string' ? raw.date : '', item: typeof raw.item === 'string' ? raw.item : '', km: num(raw.km), cat: typeof raw.cat === 'string' ? raw.cat : '其他', cost: num(raw.cost), next: typeof raw.next === 'string' ? raw.next : '', status: typeof raw.status === 'string' ? raw.status : '已完成', shop: typeof raw.shop === 'string' ? raw.shop : '', part: typeof raw.part === 'string' ? raw.part : '', note: typeof raw.note === 'string' ? raw.note : '', vehicleId: '', nextDate: '', nextKm: null, linkedTxId: '' };
    return { item: validateMtItem(item) ? null : item, ref: ref, collection: 'mt' };
  }
  if (key === 'ps_po_v02') {
    if (!isPlainObject(raw)) return { item: null, ref: ref, collection: 'po' };
    const total = Math.round(num(raw.total) || num(raw.price));
    const paidAmt = num(raw.paidAmount);
    const orderDate = typeof raw.orderDate === 'string' ? raw.orderDate : '';
    const item = { id: 'PO-L' + (i + 1) + '-' + genId().slice(0, 8), code: 'PREORDER / L' + String(i + 1).padStart(3, '0'), name: typeof raw.name === 'string' ? raw.name : '', total: total, paid: paidAmt, currency: 'TWD', eta: typeof raw.due === 'string' ? raw.due : '待通知', ship: typeof raw.ship === 'string' && raw.ship === '尚未出貨' ? '未出貨' : (typeof raw.ship === 'string' ? raw.ship : '未出貨'), pay: paidAmt <= 0 ? '未付' : (paidAmt >= total ? '付清' : '部分'), qty: Number.isInteger(raw.qty) && raw.qty >= 1 ? raw.qty : 1, unit: Math.round(num(raw.price)), shipFee: num(raw.shipFee), seller: typeof raw.seller === 'string' ? raw.seller : '未填寫', orderDate: orderDate, due: typeof raw.due === 'string' ? raw.due : '', link: typeof raw.link === 'string' ? raw.link : '—', note: typeof raw.note === 'string' ? raw.note : '', linkedTxId: '' };
    /* V0.8.0：舊已付金額有有效訂單日期時轉為明示歷史付款事件；無有效日期時
       不附加事件陣列（paid 保留為舊已付金額），避免整筆被拒。 */
    if (paidAmt > 0 && isValidDateStr(orderDate)) {
      item.payments = [{ id: item.id + '-pay-legacy', date: orderDate, amount: paidAmt, account: '', linkedTxId: '' }];
      item.refunds = [];
    }
    return { item: validatePoItem(item) ? null : item, ref: ref, collection: 'po' };
  }
  if (key === 'ps_mt_v02') {
    if (!isPlainObject(raw)) return { item: null, ref: ref, collection: 'mt' };
    const item = { id: 'MT-L' + (i + 1) + '-' + genId().slice(0, 8), date: typeof raw.date === 'string' ? raw.date : '', item: typeof raw.item === 'string' ? raw.item : '', km: num(raw.km), cat: typeof raw.cat === 'string' ? raw.cat : '定期保養', cost: num(raw.cost), next: typeof raw.next === 'string' ? raw.next : '待確認', status: '已完成', shop: typeof raw.shop === 'string' ? raw.shop : '未填寫', part: typeof raw.part === 'string' ? raw.part : '—', note: typeof raw.note === 'string' ? raw.note : '', vehicleId: '', nextDate: '', nextKm: null, linkedTxId: '' };
    return { item: validateMtItem(item) ? null : item, ref: ref, collection: 'mt' };
  }
  return { item: null, ref: ref, collection: null };
}

/* ---- 瀏覽器儲存小工具（V0.6.20 自 ui/app.js 移入；storage 為
   {getItem,setItem} 介面，瀏覽器傳 localStorage，測試可傳假儲存） ---- */
function storageGet(storage, key) {
  try { return storage.getItem(key); } catch (e) { return null; }
}
function storageSet(storage, key, value) {
  try { storage.setItem(key, value); return true; } catch (e) { return false; }
}

/* 第一次使用：把舊鍵原始字串原樣備份到 sakura-nexus.backup_<舊鍵名>，不改寫、不刪除原始鍵。 */
function backupLegacyKeysRaw(storage) {
  for (const k of LEGACY_KEYS) {
    try {
      const raw = storage.getItem(k);
      if (raw !== null && storage.getItem(backupKey(k)) === null) {
        storage.setItem(backupKey(k), raw);
      }
    } catch (e) { /* 備份失敗不中斷啟動；遷移預覽會顯示無法讀取 */ }
  }
}

function seedSnapshotFor(storage, mode) {
  return blankSnapshot('live');
}

/* 模式偏好寫入（僅接受 demo／live，其他值拒絕且不寫入）。 */
function saveMode(storage, mode) {
  if (mode !== 'demo' && mode !== 'live') return false;
  return storageSet(storage, MODE_KEY, mode);
}
/* 還原前快照保存：把目前快照原樣存為 sakura-nexus.prerestore_<mode>，供復原使用。 */
function savePrerestore(storage, mode, snapshot) {
  try { storage.setItem(prerestoreKey(mode), JSON.stringify(snapshot)); return true; }
  catch (e) { return false; }
}

/* V0.13.0：備份還原單一路徑（UI 唯一還原入口）。
   順序：(1) validateBackup 嚴格驗證 → 失敗：原資料完全不動，回傳
   {ok:false, snapshot:currentSnapshot, prerestoreSaved:false}；
   (2) savePrerestore 保存還原前快照 → 失敗：中止還原，原資料不動；
   (3) tryCommit(snapshotFromBackup) → 失敗：儲存內容仍為舊快照（tryCommit
   保證），還原前快照已保存，可經 undoRestore 回復，回傳 prerestoreSaved:true。
   成功回傳 {ok:true, snapshot:新快照, prerestoreSaved:true}。
   呼叫端絕不可在 ok:false 時顯示成功。 */
function restoreFromBackup(storage, mode, backup, currentSnapshot) {
  const v = validateBackup(backup);
  if (!v.ok) return { ok: false, snapshot: currentSnapshot, error: '備份驗證失敗：' + v.errors.join('；'), prerestoreSaved: false };
  if (!savePrerestore(storage, mode, currentSnapshot)) return { ok: false, snapshot: currentSnapshot, error: '無法保存還原前備份，資料未變更', prerestoreSaved: false };
  const draft = snapshotFromBackup(backup, mode);
  const res = tryCommit(storage, snapshotKey(mode), draft, currentSnapshot);
  if (!res.ok) return { ok: false, snapshot: currentSnapshot, error: res.error, prerestoreSaved: true };
  return { ok: true, snapshot: res.snapshot, error: null, prerestoreSaved: true };
}

/* V0.13.0：復原到還原前狀態（UI 唯一復原入口；確認對話框由 UI 層先行處理）。
   讀取 sakura-nexus.prerestore_<mode>，解析＋驗證通過後經 tryCommit 寫回。
   無備份／損壞／驗證失敗／寫入失敗時皆回傳 ok:false 與原快照，原資料不動。
   reason：'none'（無可復原備份）／'corrupt'（解析失敗）／'invalid'（驗證失敗）／
   'commit-failed'（寫入失敗）／'ok'（成功）。 */
function undoRestore(storage, mode, currentSnapshot) {
  let raw;
  try { raw = storage.getItem(prerestoreKey(mode)); } catch (e) { raw = null; }
  if (raw === null) return { ok: false, snapshot: currentSnapshot, error: '沒有可復原的還原前備份', reason: 'none' };
  let parsed;
  try { parsed = JSON.parse(raw); } catch (e) { return { ok: false, snapshot: currentSnapshot, error: '還原前備份損壞，無法復原', reason: 'corrupt' }; }
  const v = validateSnapshot(parsed);
  if (!v.ok) return { ok: false, snapshot: currentSnapshot, error: '還原前備份驗證失敗：' + v.errors.join('；'), reason: 'invalid' };
  const res = tryCommit(storage, snapshotKey(mode), parsed, currentSnapshot);
  if (!res.ok) return { ok: false, snapshot: currentSnapshot, error: res.error, reason: 'commit-failed' };
  return { ok: true, snapshot: res.snapshot, error: null, reason: 'ok' };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
SCHEMA_VERSION: SCHEMA_VERSION,
    APP_VERSION: APP_VERSION,
    MODE_KEY: MODE_KEY,
    LEGACY_KEYS: LEGACY_KEYS,
    snapshotKey: snapshotKey,
    backupKey: backupKey,
    prerestoreKey: prerestoreKey,
    genId: genId,
    blankSnapshot: blankSnapshot,

    defaultCategorySeed: defaultCategorySeed,
    isPlainObject: isPlainObject,
    isFiniteNum: isFiniteNum,
    isNonEmptyString: isNonEmptyString,
    isValidDateStr: isValidDateStr,
    isValidDateOrEmpty: isValidDateOrEmpty,
    validateSnapshot: validateSnapshot,
    validateBackup: validateBackup,
    buildExport: buildExport,
    snapshotFromBackup: snapshotFromBackup,
    tryCommit: tryCommit,
    migrateInto: migrateInto,
    normalizeLegacy: normalizeLegacy,
    storageGet: storageGet, storageSet: storageSet,
    backupLegacyKeysRaw: backupLegacyKeysRaw, seedSnapshotFor: seedSnapshotFor,
    saveMode: saveMode, savePrerestore: savePrerestore,
    restoreFromBackup: restoreFromBackup, undoRestore: undoRestore,
    BACKUP_TOP_LEVEL_KEYS: BACKUP_TOP_LEVEL_KEYS,
    validateTxItem: validateTxItem,
    isValidTxSource: isValidTxSource,
    validateAccountItem: validateAccountItem,
    validateFixedItem: validateFixedItem,
    validateFixedOccurrence: validateFixedOccurrence,
    validateReserveItem: validateReserveItem,
    validatePoItem: validatePoItem,
    validatePoPaymentEvent: validatePoPaymentEvent,
    validatePoRefundEvent: validatePoRefundEvent,
    validateMtItem: validateMtItem,
    validateVehicleItem: validateVehicleItem,
    validateCategoryItem: validateCategoryItem
  };
}
