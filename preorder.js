/* PERSONAL SYSTEM V0.8.0 — js/domain/preorder.js — 預購純函式
   V0.8.0 擴充（02 預購 V0.8.0 規格）：完整 CRUD、搜尋／篩選／排序、統計、
   付款事件與退款事件、付款／物流狀態分離、舊已付金額遷移為明示歷史付款事件、
   連結付款參照（僅參照，不自動建立交易或扣款；連結目標刪除時由呼叫端阻止）。
   付款狀態與物流狀態獨立：未付／部分／付清；未出貨／已出貨／已收貨／已取消。
   完成 = 付清且已收貨；取消不自動退款，退款需明示事件且不可超過已付總額。
   總已付由付款事件加總減退款事件加總；paid 欄位為同步快取（領域函式一律
   維持 paid 與事件加總一致），尾款 = 總額 − 已付，不允許負值或超付。
   幣別測試版僅 TWD。連結為安全文字或驗證過的 http/https，渲染時只顯示文字。
   純函式：不碰 DOM、不碰 localStorage、不改輸入陣列／物件。 */
function isFiniteNum(v) { return typeof v === 'number' && Number.isFinite(v); }
function num(v) { return isFiniteNum(v) ? v : 0; }
function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function isNonEmptyString(v) { return typeof v === 'string' && v.length > 0; }
function isValidDateStrLocal(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  var y = Number(v.slice(0, 4)), m = Number(v.slice(5, 7)), d = Number(v.slice(8, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  var dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}
function isValidDateOrEmptyLocal(v) { return v === '' || v === undefined || isValidDateStrLocal(v); }

var PO_PAY_STATUSES = ['未付', '部分', '付清'];
var PO_SHIP_STATUSES = ['未出貨', '已出貨', '已收貨', '已取消'];
/* 舊資料別名：V0.7.0 以前新增預購時 ship 寫入「尚未出貨」，視為「未出貨」。 */
var PO_SHIP_ALIASES = { '尚未出貨': '未出貨' };

/* 取消判定：ship 或 pay 任一為「已取消」即視為取消（V0.6.16 基線資料無取消項目，
   此為 02 V0.8.0 測試預設的向前相容判斷，不影響既有資料）。 */
function isCancelled(p) { return !!p && (p.ship === '已取消' || p.pay === '已取消'); }
/* 物流狀態正規化：舊別名映射為現行列舉值；未知字串原樣回傳（驗證層另行拒絕）。 */
function shipStatusOf(p) {
  if (!p || typeof p.ship !== 'string') return '';
  return PO_SHIP_ALIASES[p.ship] || p.ship;
}
/* 單筆待付 = 總額 − 已付，不允許負值（超付資料以 0 計，驗證層另行拒絕超付快照）。 */
function preorderPending(p) {
  if (!p) return 0;
  return Math.max(0, num(p.total) - num(p.paid));
}
/* 待付合計：取消訂單不計入。 */
function preorderPendingTotal(preorders) {
  if (!Array.isArray(preorders)) return 0;
  return preorders.reduce((s, p) => s + (isCancelled(p) ? 0 : preorderPending(p)), 0);
}
/* 已付合計（取消訂單的已付金額仍計入已付歷史，不自動退款；退款需明示事件，見 02）。 */
function preorderPaidTotal(preorders) {
  if (!Array.isArray(preorders)) return 0;
  return preorders.reduce((s, p) => s + num(p && p.paid), 0);
}
/* 付款狀態：未付／部分／付清（以金額判定，與顯示字串 pay 無關）。 */
function preorderPayStatus(p) {
  if (!p) return '未付';
  if (num(p.paid) <= 0) return '未付';
  if (num(p.paid) >= num(p.total)) return '付清';
  return '部分';
}
/* 完成 = 付清且已收貨（02 V0.8.0）。 */
function isPreorderComplete(p) {
  return !!p && preorderPayStatus(p) === '付清' && shipStatusOf(p) === '已收貨';
}
/* 付款後尾款：total − 已付（含本次付款），不允許負值或超付；超付回傳錯誤。 */
function remainingAfterPayment(p, payAmount) {
  if (!p || !isFiniteNum(payAmount) || payAmount < 0) return { ok: false, error: '付款金額必須是非負有限數字', remaining: preorderPending(p) };
  const remaining = num(p.total) - num(p.paid) - payAmount;
  if (remaining < 0) return { ok: false, error: '付款金額不可超過待付尾款（不允許超付）', remaining: preorderPending(p) };
  return { ok: true, error: null, remaining: remaining };
}

/* ---- V0.8.0：付款／退款事件 ---- */
/* 事件加總：付款事件合計減退款事件合計；無事件陣列時回傳舊 paid 欄位（舊資料相容）。 */
function sumEventAmounts(events) {
  if (!Array.isArray(events)) return 0;
  var s = 0;
  for (var i = 0; i < events.length; i++) s += num(events[i] && events[i].amount);
  return s;
}
function preorderPaidFromEvents(p) {
  if (!p) return 0;
  if (!Array.isArray(p.payments)) return num(p.paid);
  return Math.max(0, sumEventAmounts(p.payments) - sumEventAmounts(p.refunds));
}
/* 連結驗證：空字串或「—」視為無連結；含 < 或 > 一律拒絕；含 scheme（xxx:）時
   只接受 http:// 或 https://；其餘純文字視為安全文字。渲染時一律只顯示文字，永不產生 href。 */
function isValidPreorderLink(v) {
  if (typeof v !== 'string') return false;
  if (v === '' || v === '—') return true;
  if (v.indexOf('<') !== -1 || v.indexOf('>') !== -1) return false;
  var m = v.match(/^[A-Za-z][A-Za-z0-9+.-]*:/);
  if (m) return v.indexOf('http://') === 0 || v.indexOf('https://') === 0;
  return true;
}
/* 單一付款事件驗證：ID、日期（YYYY-MM-DD）、金額（有限正數）；帳戶與連結記帳 ID 選填字串。 */
/* V0.11.0：付款事件新增選填 accountId（真實帳戶 ID，對齊跨模組帳戶參照）。
   規則：accountId 有值時必須是字串；傳入 accounts 時該 ID 必須存在於帳戶清單；
   account 仍為顯示用自由文字（有 accountId 時以帳戶名稱為準，由呼叫端填入；
   未選帳戶時保留使用者輸入的自由文字，向下相容舊事件）。 */
function validatePaymentEvent(ev, accounts) {
  if (!isPlainObject(ev)) return '付款事件不是物件';
  if (!isNonEmptyString(ev.id)) return '付款事件缺少 ID';
  if (!isValidDateStrLocal(ev.date)) return '付款事件日期格式錯誤';
  if (!isFiniteNum(ev.amount) || ev.amount <= 0) return '付款事件金額必須是有限正數';
  if (ev.account !== undefined && typeof ev.account !== 'string') return '付款事件帳戶必須是字串';
  if (ev.accountId !== undefined && ev.accountId !== null && typeof ev.accountId !== 'string') return '付款事件帳戶 ID 必須是字串或空值';
  if (Array.isArray(accounts) && typeof ev.accountId === 'string' && ev.accountId !== '') {
    if (!accounts.some(a => a && a.id === ev.accountId)) return '付款事件帳戶不存在：' + ev.accountId;
  }
  if (ev.linkedTxId !== undefined && ev.linkedTxId !== null && typeof ev.linkedTxId !== 'string') return '付款事件連結記帳 ID 必須是字串或空值';
  return null;
}
/* 付款事件帳戶顯示名稱：有 accountId 且帳戶存在時取帳戶名稱（權威值），否則取自由文字 account。 */
function paymentAccountLabel(ev, accounts) {
  if (!ev) return '';
  if (typeof ev.accountId === 'string' && ev.accountId !== '' && Array.isArray(accounts)) {
    const a = accounts.find(x => x && x.id === ev.accountId);
    if (a) return a.name;
  }
  return typeof ev.account === 'string' ? ev.account : '';
}
/* 單一退款事件驗證：與付款事件相同結構（金額為有限正數）。 */
function validateRefundEvent(ev) {
  if (!isPlainObject(ev)) return '退款事件不是物件';
  if (!isNonEmptyString(ev.id)) return '退款事件缺少 ID';
  if (!isValidDateStrLocal(ev.date)) return '退款事件日期格式錯誤';
  if (!isFiniteNum(ev.amount) || ev.amount <= 0) return '退款事件金額必須是有限正數';
  if (ev.account !== undefined && typeof ev.account !== 'string') return '退款事件帳戶必須是字串';
  return null;
}

/* ---- V0.8.0：預購紀錄驗證（與 js/storage.js 的 validatePoItem 規則一致；
   storage.js 先載入、不可引用本檔，故兩處皆需同步維護） ---- */
function validatePreorderRecord(p) {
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
  var strKeys = ['eta', 'ship', 'pay', 'seller', 'note', 'link'];
  for (var k = 0; k < strKeys.length; k++) {
    if (typeof p[strKeys[k]] !== 'string') return '預購欄位 ' + strKeys[k] + ' 必須是字串';
  }
  if (!isValidDateOrEmptyLocal(p.orderDate)) return '預購訂單日期格式錯誤';
  if (!isValidDateOrEmptyLocal(p.due)) return '預購尾款期限格式錯誤';
  if (!isValidPreorderLink(p.link)) return '預購連結必須是安全文字或 http/https 連結';
  if (p.currency !== undefined && p.currency !== 'TWD') return '預購幣別測試版僅支援 TWD';
  if (typeof p.ship === 'string' && p.ship !== '' && PO_SHIP_STATUSES.indexOf(shipStatusOf(p)) === -1) return '預購物流狀態不在允許的列舉值內';
  if (p.linkedTxId !== undefined && p.linkedTxId !== null && typeof p.linkedTxId !== 'string') return '預購連結記帳 ID 必須是字串或空值';
  /* 事件陣列皆為選填（舊紀錄缺少時仍有效）；有值時逐筆驗證，並檢查
     paid 與事件加總一致、付款合計不超付、退款合計不超過已付。 */
  if (p.payments !== undefined) {
    if (!Array.isArray(p.payments)) return '預購付款事件必須是陣列';
    var seenPay = {};
    for (var i = 0; i < p.payments.length; i++) {
      var pe = validatePaymentEvent(p.payments[i]);
      if (pe) return '付款事件[' + i + ']：' + pe;
      if (seenPay[p.payments[i].id]) return '付款事件 ID 重複：' + p.payments[i].id;
      seenPay[p.payments[i].id] = true;
    }
    if (sumEventAmounts(p.payments) > p.total) return '付款事件合計不可超過總金額';
  }
  if (p.refunds !== undefined) {
    if (!Array.isArray(p.refunds)) return '預購退款事件必須是陣列';
    var seenRef = {};
    for (var j = 0; j < p.refunds.length; j++) {
      var re = validateRefundEvent(p.refunds[j]);
      if (re) return '退款事件[' + j + ']：' + re;
      if (seenRef[p.refunds[j].id]) return '退款事件 ID 重複：' + p.refunds[j].id;
      seenRef[p.refunds[j].id] = true;
    }
    if (sumEventAmounts(p.refunds) > sumEventAmounts(p.payments)) return '退款事件合計不可超過已付總額';
  }
  if (Array.isArray(p.payments)) {
    var derived = preorderPaidFromEvents(p);
    if (derived !== p.paid) return '預購已付金額與付款事件加總不一致';
  }
  return null;
}

/* 由使用者輸入建立一筆新預購。
   input：{code, name, seller, qty, total, currency, orderDate, eta, due, note, link,
           initialPaid, initialPaidDate, initialPaidAccount, ship}。
   id 由呼叫端以 genId() 產生後傳入；首筆付款金額 > 0 時建立一筆付款事件
   （日期為 initialPaidDate 或訂單日期），金額為 0 時不建立事件、不自動新增支出。
   回傳 {ok, record, error}；失敗時 record 為 null。 */
function buildPreorderRecord(input, id) {
  if (!isPlainObject(input)) return { ok: false, record: null, error: '輸入不是物件' };
  var total = input.total;
  var initialPaid = isFiniteNum(input.initialPaid) ? input.initialPaid : 0;
  var record = {
    id: id,
    code: typeof input.code === 'string' ? input.code : '',
    name: typeof input.name === 'string' ? input.name.trim() : '',
    seller: typeof input.seller === 'string' ? input.seller.trim() : '',
    qty: input.qty,
    total: total,
    paid: initialPaid,
    currency: 'TWD',
    orderDate: typeof input.orderDate === 'string' ? input.orderDate : '',
    eta: typeof input.eta === 'string' ? input.eta.trim() : '',
    due: typeof input.due === 'string' ? input.due : '',
    note: typeof input.note === 'string' ? input.note.trim() : '',
    link: typeof input.link === 'string' ? input.link.trim() : '',
    ship: typeof input.ship === 'string' && input.ship ? input.ship : '未出貨',
    pay: '',
    unit: isFiniteNum(input.unit) ? input.unit : (isFiniteNum(total) && isFiniteNum(input.qty) && input.qty > 0 ? total / input.qty : 0),
    shipFee: isFiniteNum(input.shipFee) ? input.shipFee : 0,
    payments: [],
    refunds: [],
    linkedTxId: '',
  };
  if (initialPaid > 0) {
    record.payments.push({
      id: id + '-pay-1',
      date: typeof input.initialPaidDate === 'string' && input.initialPaidDate ? input.initialPaidDate : record.orderDate,
      amount: initialPaid,
      account: typeof input.initialPaidAccount === 'string' ? input.initialPaidAccount : '',
      accountId: typeof input.initialPaidAccountId === 'string' ? input.initialPaidAccountId : '',
      linkedTxId: '',
    });
  }
  record.pay = preorderPayStatus(record);
  var err = validatePreorderRecord(record);
  if (err) return { ok: false, record: null, error: err };
  return { ok: true, record: record, error: null };
}

/* 新增：ID 重複或驗證失敗時拒絕，回傳原陣列（新陣列，新紀錄置於最前）。 */
function addPreorder(list, record) {
  if (!Array.isArray(list)) return { ok: false, list: [], error: '預購清單不是陣列' };
  var err = validatePreorderRecord(record);
  if (err) return { ok: false, list: list.slice(), error: err };
  if (list.some(p => p && p.id === record.id)) return { ok: false, list: list.slice(), error: '預購 ID 重複：' + record.id };
  return { ok: true, list: [record].concat(list), error: null };
}
/* 編輯：以 patch 覆蓋指定 ID 預購的已知欄位（id、paid、payments、refunds 不可經此
   逕行更改，付款須經付款事件函式）；找不到或驗證失敗時拒絕，原陣列不變。
   編輯後 pay 顯示字串依金額重新衍生；ship 寫入時正規化舊別名。 */
var PREORDER_EDITABLE = ['code', 'name', 'seller', 'qty', 'total', 'currency', 'orderDate', 'eta', 'due', 'note', 'link', 'ship', 'unit', 'shipFee', 'linkedTxId'];
function updatePreorder(list, id, patch) {
  if (!Array.isArray(list)) return { ok: false, list: [], error: '預購清單不是陣列' };
  var idx = -1;
  for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) { idx = i; break; }
  if (idx === -1) return { ok: false, list: list.slice(), error: '找不到預購紀錄：' + id };
  if (!isPlainObject(patch)) return { ok: false, list: list.slice(), error: '編輯內容不是物件' };
  var merged = {};
  for (var k in list[idx]) if (Object.prototype.hasOwnProperty.call(list[idx], k)) merged[k] = list[idx][k];
  for (var j = 0; j < PREORDER_EDITABLE.length; j++) {
    var key = PREORDER_EDITABLE[j];
    if (Object.prototype.hasOwnProperty.call(patch, key)) merged[key] = patch[key];
  }
  merged.id = list[idx].id;
  if (typeof merged.name === 'string') merged.name = merged.name.trim();
  if (typeof merged.seller === 'string') merged.seller = merged.seller.trim();
  if (typeof merged.note === 'string') merged.note = merged.note.trim();
  if (typeof merged.link === 'string') merged.link = merged.link.trim();
  if (typeof merged.eta === 'string') merged.eta = merged.eta.trim();
  if (typeof merged.ship === 'string' && PO_SHIP_ALIASES[merged.ship]) merged.ship = PO_SHIP_ALIASES[merged.ship];
  if (!Array.isArray(merged.payments)) merged.payments = [];
  if (!Array.isArray(merged.refunds)) merged.refunds = [];
  merged.paid = preorderPaidFromEvents(merged);
  merged.pay = preorderPayStatus(merged);
  var err = validatePreorderRecord(merged);
  if (err) return { ok: false, list: list.slice(), error: err };
  var next = list.slice();
  next[idx] = merged;
  return { ok: true, list: next, error: null };
}
/* 刪除：找不到時拒絕，原陣列不變。刪除預購本身不產生任何交易或退款。 */
function deletePreorder(list, id) {
  if (!Array.isArray(list)) return { ok: false, list: [], error: '預購清單不是陣列' };
  if (!list.some(p => p && p.id === id)) return { ok: false, list: list.slice(), error: '找不到預購紀錄：' + id };
  return { ok: true, list: list.filter(p => p && p.id !== id), error: null };
}
/* 取消訂單：只把物流狀態改為「已取消」；不自動退款、不更動已付金額、
   不建立任何交易。已取消訂單不計入待付合計（preorderPendingTotal）。 */
function markPreorderCancelled(list, id) {
  if (!Array.isArray(list)) return { ok: false, list: [], error: '預購清單不是陣列' };
  var idx = -1;
  for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) { idx = i; break; }
  if (idx === -1) return { ok: false, list: list.slice(), error: '找不到預購紀錄：' + id };
  if (isCancelled(list[idx])) return { ok: false, list: list.slice(), error: '該預購已取消' };
  var next = list.slice();
  var merged = {};
  for (var k in list[idx]) if (Object.prototype.hasOwnProperty.call(list[idx], k)) merged[k] = list[idx][k];
  merged.ship = '已取消';
  if (!Array.isArray(merged.payments)) merged.payments = [];
  if (!Array.isArray(merged.refunds)) merged.refunds = [];
  merged.paid = preorderPaidFromEvents(merged);
  merged.pay = preorderPayStatus(merged);
  next[idx] = merged;
  return { ok: true, list: next, error: null };
}

/* ---- V0.8.0：付款事件 CRUD（皆回傳新清單；paid 一律與事件加總同步） ---- */
function withSyncedPaid(record) {
  var next = {};
  for (var k in record) if (Object.prototype.hasOwnProperty.call(record, k)) next[k] = record[k];
  if (!Array.isArray(next.payments)) next.payments = [];
  if (!Array.isArray(next.refunds)) next.refunds = [];
  next.paid = preorderPaidFromEvents(next);
  next.pay = preorderPayStatus(next);
  return next;
}
function findPreorderIndex(list, id) {
  for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) return i;
  return -1;
}
/* 新增付款事件：事件無效、ID 重複、或加總後超付時拒絕；成功時 paid 同步增加。 */
function addPaymentEvent(list, preorderId, event) {
  if (!Array.isArray(list)) return { ok: false, list: [], error: '預購清單不是陣列' };
  var idx = findPreorderIndex(list, preorderId);
  if (idx === -1) return { ok: false, list: list.slice(), error: '找不到預購紀錄：' + preorderId };
  var err = validatePaymentEvent(event);
  if (err) return { ok: false, list: list.slice(), error: err };
  var rec = list[idx];
  var payments = Array.isArray(rec.payments) ? rec.payments.slice() : [];
  if (payments.some(e => e && e.id === event.id)) return { ok: false, list: list.slice(), error: '付款事件 ID 重複：' + event.id };
  var candidate = withSyncedPaid(rec);
  candidate.payments = payments.concat([{
    id: event.id, date: event.date, amount: event.amount,
    account: typeof event.account === 'string' ? event.account : '',
    accountId: typeof event.accountId === 'string' ? event.accountId : '',
    linkedTxId: typeof event.linkedTxId === 'string' ? event.linkedTxId : '',
  }]);
  candidate.paid = preorderPaidFromEvents(candidate);
  candidate.pay = preorderPayStatus(candidate);
  var verr = validatePreorderRecord(candidate);
  if (verr) return { ok: false, list: list.slice(), error: verr };
  var next = list.slice();
  next[idx] = candidate;
  return { ok: true, list: next, error: null };
}
/* 編輯付款事件：可改日期／金額／帳戶／連結；金額改大後超付時拒絕，原清單不變。
   連結記帳 ID 不可在此改為其他交易時自動同步交易本身：連結僅為參照。 */
function updatePaymentEvent(list, preorderId, eventId, patch) {
  if (!Array.isArray(list)) return { ok: false, list: [], error: '預購清單不是陣列' };
  var idx = findPreorderIndex(list, preorderId);
  if (idx === -1) return { ok: false, list: list.slice(), error: '找不到預購紀錄：' + preorderId };
  if (!isPlainObject(patch)) return { ok: false, list: list.slice(), error: '編輯內容不是物件' };
  var rec = list[idx];
  var payments = Array.isArray(rec.payments) ? rec.payments.slice() : [];
  var eidx = -1;
  for (var i = 0; i < payments.length; i++) if (payments[i] && payments[i].id === eventId) { eidx = i; break; }
  if (eidx === -1) return { ok: false, list: list.slice(), error: '找不到付款事件：' + eventId };
  var mergedEv = {};
  for (var k in payments[eidx]) if (Object.prototype.hasOwnProperty.call(payments[eidx], k)) mergedEv[k] = payments[eidx][k];
  var evKeys = ['date', 'amount', 'account', 'accountId', 'linkedTxId'];
  for (var j = 0; j < evKeys.length; j++) {
    if (Object.prototype.hasOwnProperty.call(patch, evKeys[j])) mergedEv[evKeys[j]] = patch[evKeys[j]];
  }
  mergedEv.id = eventId;
  var candidate = withSyncedPaid(rec);
  candidate.payments = payments.slice();
  candidate.payments[eidx] = mergedEv;
  candidate.paid = preorderPaidFromEvents(candidate);
  candidate.pay = preorderPayStatus(candidate);
  var verr = validatePreorderRecord(candidate);
  if (verr) return { ok: false, list: list.slice(), error: verr };
  var next = list.slice();
  next[idx] = candidate;
  return { ok: true, list: next, error: null };
}
/* 刪除付款事件：找不到時拒絕；成功時 paid 同步減少（尾款隨之增加）。
   若事件有連結記帳，僅移除參照，不刪除或修改任何交易（呼叫端須先提示使用者）。 */
function deletePaymentEvent(list, preorderId, eventId) {
  if (!Array.isArray(list)) return { ok: false, list: [], error: '預購清單不是陣列' };
  var idx = findPreorderIndex(list, preorderId);
  if (idx === -1) return { ok: false, list: list.slice(), error: '找不到預購紀錄：' + preorderId };
  var rec = list[idx];
  var payments = Array.isArray(rec.payments) ? rec.payments : [];
  if (!payments.some(e => e && e.id === eventId)) return { ok: false, list: list.slice(), error: '找不到付款事件：' + eventId };
  var candidate = withSyncedPaid(rec);
  candidate.payments = payments.filter(e => e && e.id !== eventId);
  candidate.paid = preorderPaidFromEvents(candidate);
  candidate.pay = preorderPayStatus(candidate);
  var verr = validatePreorderRecord(candidate);
  if (verr) return { ok: false, list: list.slice(), error: verr };
  var next = list.slice();
  next[idx] = candidate;
  return { ok: true, list: next, error: null };
}
/* 新增退款事件：金額必須 > 0，且退款合計不可超過已付總額（已付 − 既有退款）；
   成功時 paid 同步減少。取消訂單不會自動產生退款事件。 */
function addRefundEvent(list, preorderId, event) {
  if (!Array.isArray(list)) return { ok: false, list: [], error: '預購清單不是陣列' };
  var idx = findPreorderIndex(list, preorderId);
  if (idx === -1) return { ok: false, list: list.slice(), error: '找不到預購紀錄：' + preorderId };
  var err = validateRefundEvent(event);
  if (err) return { ok: false, list: list.slice(), error: err };
  var rec = list[idx];
  var refunds = Array.isArray(rec.refunds) ? rec.refunds.slice() : [];
  if (refunds.some(e => e && e.id === event.id)) return { ok: false, list: list.slice(), error: '退款事件 ID 重複：' + event.id };
  var candidate = withSyncedPaid(rec);
  candidate.refunds = refunds.concat([{
    id: event.id, date: event.date, amount: event.amount,
    account: typeof event.account === 'string' ? event.account : '',
  }]);
  candidate.paid = preorderPaidFromEvents(candidate);
  candidate.pay = preorderPayStatus(candidate);
  var verr = validatePreorderRecord(candidate);
  if (verr) return { ok: false, list: list.slice(), error: verr };
  var next = list.slice();
  next[idx] = candidate;
  return { ok: true, list: next, error: null };
}
/* 刪除退款事件：找不到時拒絕；成功時 paid 同步回復（尾款隨之減少）。 */
function deleteRefundEvent(list, preorderId, eventId) {
  if (!Array.isArray(list)) return { ok: false, list: [], error: '預購清單不是陣列' };
  var idx = findPreorderIndex(list, preorderId);
  if (idx === -1) return { ok: false, list: list.slice(), error: '找不到預購紀錄：' + preorderId };
  var rec = list[idx];
  var refunds = Array.isArray(rec.refunds) ? rec.refunds : [];
  if (!refunds.some(e => e && e.id === eventId)) return { ok: false, list: list.slice(), error: '找不到退款事件：' + eventId };
  var candidate = withSyncedPaid(rec);
  candidate.refunds = refunds.filter(e => e && e.id !== eventId);
  candidate.paid = preorderPaidFromEvents(candidate);
  candidate.pay = preorderPayStatus(candidate);
  var verr = validatePreorderRecord(candidate);
  if (verr) return { ok: false, list: list.slice(), error: verr };
  var next = list.slice();
  next[idx] = candidate;
  return { ok: true, list: next, error: null };
}

/* ---- V0.8.0：舊已付金額遷移 ----
   舊紀錄（無 payments 陣列或為空）且 paid > 0 時，把舊 paid 轉為一筆明示歷史
   付款事件（ID 固定為 <預購ID>-pay-legacy，日期為訂單日期或傳入的 todayStr），
   不自動新增任何交易／支出。已含付款事件者原樣回傳（冪等）。 */
function migrateLegacyPaidToEvents(p, todayStr) {
  if (!isPlainObject(p)) return { record: p, migrated: false };
  var hasEvents = Array.isArray(p.payments) && p.payments.length > 0;
  if (hasEvents) return { record: p, migrated: false };
  if (!(num(p.paid) > 0)) {
    var plain = {};
    for (var k in p) if (Object.prototype.hasOwnProperty.call(p, k)) plain[k] = p[k];
    if (!Array.isArray(plain.payments)) plain.payments = [];
    if (!Array.isArray(plain.refunds)) plain.refunds = [];
    return { record: plain, migrated: false };
  }
  var next = {};
  for (var k2 in p) if (Object.prototype.hasOwnProperty.call(p, k2)) next[k2] = p[k2];
  next.payments = [{
    id: p.id + '-pay-legacy',
    date: (typeof p.orderDate === 'string' && isValidDateStrLocal(p.orderDate)) ? p.orderDate : (isValidDateStrLocal(todayStr) ? todayStr : ''),
    amount: p.paid,
    account: '',
    accountId: '',
    linkedTxId: '',
  }];
  if (!Array.isArray(next.refunds)) next.refunds = [];
  return { record: next, migrated: true };
}
/* 對整份清單執行舊已付遷移（冪等）：回傳新清單與遷移筆數。 */
function migratePreorderListLegacyPaid(list, todayStr) {
  if (!Array.isArray(list)) return { list: [], migratedCount: 0 };
  var count = 0;
  var next = list.map(function (p) {
    var r = migrateLegacyPaidToEvents(p, todayStr);
    if (r.migrated) count++;
    return r.record;
  });
  return { list: next, migratedCount: count };
}

/* ---- V0.8.0：連結付款同步／阻止 ----
   找出所有引用指定記帳 ID 的付款事件（預購層級 linkedTxId 與付款事件層級皆查）。
   呼叫端（記帳刪除）應在結果非空時阻止刪除並提示使用者，而非靜默解除連結。 */
function findLinkedPaymentRefs(preorders, txId) {
  var out = [];
  if (!Array.isArray(preorders) || typeof txId !== 'string' || !txId) return out;
  for (var i = 0; i < preorders.length; i++) {
    var p = preorders[i];
    if (!p) continue;
    if (p.linkedTxId === txId) out.push({ preorderId: p.id, preorderName: p.name || '', eventId: null, amount: num(p.paid) });
    if (Array.isArray(p.payments)) {
      for (var j = 0; j < p.payments.length; j++) {
        var ev = p.payments[j];
        if (ev && ev.linkedTxId === txId) out.push({ preorderId: p.id, preorderName: p.name || '', eventId: ev.id, amount: num(ev.amount) });
      }
    }
  }
  return out;
}
/* 記帳刪除前檢查：有預購付款連結該筆記帳時拒絕（回傳參照清單供提示用）。 */
function canDeleteLinkedTx(preorders, txId) {
  var refs = findLinkedPaymentRefs(preorders, txId);
  if (refs.length > 0) return { ok: false, refs: refs, error: '該筆記帳已被預購付款連結，刪除前請先解除連結' };
  return { ok: true, refs: [], error: null };
}

/* ---- V0.8.0：搜尋／篩選／排序／統計 ---- */
/* 搜尋：對商品名稱、店家、備註、code 做不分大小寫子字串比對；空查詢回傳全部（新陣列）。 */
function searchPreorders(list, query) {
  if (!Array.isArray(list)) return [];
  var q = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!q) return list.slice();
  return list.filter(p => p && [p.name, p.seller, p.note, p.code].some(v => typeof v === 'string' && v.toLowerCase().indexOf(q) !== -1));
}
/* 篩選：pay 為 'all' 或付款狀態（未付／部分／付清，以金額判定）；
   ship 為 'all' 或物流狀態（舊別名視為正規化後狀態）；
   from／to 為訂單日期 YYYY-MM-DD（含當日），非法邊界視為無該邊界。 */
function filterPreorders(list, opts) {
  if (!Array.isArray(list)) return [];
  var o = isPlainObject(opts) ? opts : {};
  var pay = typeof o.pay === 'string' ? o.pay : '';
  var ship = typeof o.ship === 'string' ? o.ship : '';
  var from = isValidDateStrLocal(o.from) ? o.from : '';
  var to = isValidDateStrLocal(o.to) ? o.to : '';
  return list.filter(p => {
    if (!p) return false;
    if (pay && pay !== 'all' && preorderPayStatus(p) !== pay) return false;
    if (ship && ship !== 'all' && shipStatusOf(p) !== ship) return false;
    if (from && (typeof p.orderDate !== 'string' || p.orderDate < from)) return false;
    if (to && (typeof p.orderDate !== 'string' || p.orderDate > to)) return false;
    return true;
  });
}
/* 排序：key 為 orderDate／total／pending／name；direction 為 asc／desc，預設 orderDate desc。
   同值時以 orderDate desc、再以 id 字串排序，保證結果確定；原陣列不動。 */
function sortPreorders(list, key, direction) {
  if (!Array.isArray(list)) return [];
  var k = (key === 'total' || key === 'pending' || key === 'name' || key === 'orderDate') ? key : 'orderDate';
  var dir = direction === 'asc' ? 1 : -1;
  return list.slice().sort((a, b) => {
    var cmp = 0;
    if (k === 'name') cmp = String((a && a.name) || '').localeCompare(String((b && b.name) || ''));
    else if (k === 'pending') cmp = preorderPending(a) - preorderPending(b);
    else if (k === 'total') cmp = num(a && a.total) - num(b && b.total);
    else cmp = String((a && a.orderDate) || '').localeCompare(String((b && b.orderDate) || ''));
    if (cmp === 0) cmp = String((b && b.orderDate) || '').localeCompare(String((a && a.orderDate) || ''));
    if (cmp === 0) cmp = String((a && a.id) || '').localeCompare(String((b && b.id) || ''));
    return cmp * dir;
  });
}
/* 統計：總筆數、總額、已付合計、待付合計（取消不計）、已取消筆數、已完成筆數、
   依付款狀態與物流狀態分組筆數。 */
function preorderStats(list) {
  var out = { count: 0, total: 0, paidTotal: 0, pendingTotal: 0, cancelledCount: 0, completedCount: 0, byPayStatus: { '未付': 0, '部分': 0, '付清': 0 }, byShipStatus: { '未出貨': 0, '已出貨': 0, '已收貨': 0, '已取消': 0 } };
  if (!Array.isArray(list)) return out;
  for (var i = 0; i < list.length; i++) {
    var p = list[i];
    if (!p) continue;
    out.count++;
    out.total += num(p.total);
    out.paidTotal += num(p.paid);
    if (!isCancelled(p)) out.pendingTotal += preorderPending(p);
    if (isCancelled(p)) out.cancelledCount++;
    if (isPreorderComplete(p)) out.completedCount++;
    var ps = preorderPayStatus(p);
    if (out.byPayStatus[ps] !== undefined) out.byPayStatus[ps]++;
    var ss = shipStatusOf(p);
    if (out.byShipStatus[ss] !== undefined) out.byShipStatus[ss]++;
  }
  return out;
}
/* 單筆摘要：待付、已付、付款狀態、物流狀態、是否完成、是否取消。 */
function preorderSummary(p) {
  if (!p) return { pending: 0, paid: 0, payStatus: '未付', shipStatus: '', complete: false, cancelled: false };
  return {
    pending: preorderPending(p),
    paid: num(p.paid),
    payStatus: preorderPayStatus(p),
    shipStatus: shipStatusOf(p),
    complete: isPreorderComplete(p),
    cancelled: isCancelled(p),
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    isCancelled: isCancelled, shipStatusOf: shipStatusOf,
    preorderPending: preorderPending,
    preorderPendingTotal: preorderPendingTotal, preorderPaidTotal: preorderPaidTotal,
    preorderPayStatus: preorderPayStatus, isPreorderComplete: isPreorderComplete,
    remainingAfterPayment: remainingAfterPayment,
    PO_PAY_STATUSES: PO_PAY_STATUSES, PO_SHIP_STATUSES: PO_SHIP_STATUSES,
    sumEventAmounts: sumEventAmounts, preorderPaidFromEvents: preorderPaidFromEvents,
    isValidPreorderLink: isValidPreorderLink,
    validatePaymentEvent: validatePaymentEvent, paymentAccountLabel: paymentAccountLabel, validateRefundEvent: validateRefundEvent,
    validatePreorderRecord: validatePreorderRecord,
    buildPreorderRecord: buildPreorderRecord,
    addPreorder: addPreorder, updatePreorder: updatePreorder, deletePreorder: deletePreorder,
    markPreorderCancelled: markPreorderCancelled,
    addPaymentEvent: addPaymentEvent, updatePaymentEvent: updatePaymentEvent,
    deletePaymentEvent: deletePaymentEvent,
    addRefundEvent: addRefundEvent, deleteRefundEvent: deleteRefundEvent,
    migrateLegacyPaidToEvents: migrateLegacyPaidToEvents,
    migratePreorderListLegacyPaid: migratePreorderListLegacyPaid,
    findLinkedPaymentRefs: findLinkedPaymentRefs, canDeleteLinkedTx: canDeleteLinkedTx,
    searchPreorders: searchPreorders, filterPreorders: filterPreorders,
    sortPreorders: sortPreorders, preorderStats: preorderStats, preorderSummary: preorderSummary,
  };
}
