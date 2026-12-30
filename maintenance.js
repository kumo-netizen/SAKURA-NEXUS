/* PERSONAL SYSTEM V0.7.0 — js/domain/maintenance.js — 保養純函式
   V0.7.0 擴充（02 保養 V0.7.0 規格）：完整 CRUD、搜尋／篩選／排序、年度／月
   統計、車輛里程規則、提醒判定、記帳連結欄位（僅儲存，不自動扣款／不新增交易）。
   只顯示總費用，不拆工資／零件；新紀錄不含零件／工資欄位。
   歷史里程絕不自動改變目前里程（vehicleKmAfterRecord 為明示不變函式）；
   手動更正里程向下調整須經確認（setVehicleMileage 的 confirmed 旗標）。
   提醒只依使用者輸入的門檻（nextDate／nextKm），不預設保養週期；到期日期
   或到期里程任一達標即到期；完全未設定門檻者為未知。
   純函式：不碰 DOM、不碰 localStorage、不改輸入陣列／物件。 */
var MAINTENANCE_CATEGORIES = ['定期保養', '維修', '檢查', '其他'];
function isFiniteNum(v) { return typeof v === 'number' && Number.isFinite(v); }
function costOf(m) { return m && isFiniteNum(m.cost) ? m.cost : 0; }
function isValidDateStrLocal(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  var y = Number(v.slice(0, 4)), m = Number(v.slice(5, 7)), d = Number(v.slice(8, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  var dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}
function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function isNonEmptyString(v) { return typeof v === 'string' && v.length > 0; }

/* 全部保養總費用。 */
function maintenanceTotal(list) {
  if (!Array.isArray(list)) return 0;
  return list.reduce((s, m) => s + costOf(m), 0);
}
/* 指定年份總費用（date 為 YYYY-MM-DD 字串）。 */
function maintenanceTotalByYear(list, year) {
  if (!Array.isArray(list)) return 0;
  return list.reduce((s, m) => s + (m && typeof m.date === 'string' && m.date.slice(0, 4) === String(year) ? costOf(m) : 0), 0);
}
/* 指定年月總費用（monthKey 為 YYYY-MM）。 */
function maintenanceTotalByMonth(list, monthKey) {
  if (!Array.isArray(list)) return 0;
  return list.reduce((s, m) => s + (m && typeof m.date === 'string' && m.date.slice(0, 7) === monthKey ? costOf(m) : 0), 0);
}
/* 依日期倒序排列（新在前），回傳新陣列；原陣列不動。 */
function sortMaintenanceByDateDesc(list) {
  if (!Array.isArray(list)) return [];
  return list.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}
/* 依類別篩選（cat 為 定期保養／維修／檢查／其他）。 */
function filterMaintenanceByCategory(list, cat) {
  if (!Array.isArray(list)) return [];
  return list.filter(m => m && m.cat === cat);
}

/* ---- V0.7.0：紀錄驗證（與 js/storage.js 的 validateMtItem 規則一致；
   storage.js 先載入、不可引用本檔，故兩處皆需同步維護） ---- */
function validateMaintenanceRecord(m) {
  if (!isPlainObject(m)) return '維修項目不是物件';
  if (!isNonEmptyString(m.id)) return '維修缺少 ID';
  if (m.vehicleId !== undefined && typeof m.vehicleId !== 'string') return '維修 vehicleId 必須是字串';
  if (!isValidDateStrLocal(m.date)) return '維修日期格式錯誤';
  if (!isNonEmptyString(m.item)) return '維修缺少項目名稱';
  if (MAINTENANCE_CATEGORIES.indexOf(m.cat) === -1) return '維修類別不在允許的列舉值內';
  if (!isFiniteNum(m.cost) || m.cost < 0) return '維修費用必須是非負有限數字';
  if (!isFiniteNum(m.km) || m.km < 0) return '維修里程必須是非負有限數字';
  if (m.note !== undefined && typeof m.note !== 'string') return '維修備註必須是字串';
  if (m.shop !== undefined && typeof m.shop !== 'string') return '維修店家必須是字串';
  if (m.status !== undefined && typeof m.status !== 'string') return '維修狀態必須是字串';
  if (m.next !== undefined && typeof m.next !== 'string') return '維修 next 必須是字串';
  if (m.nextDate !== undefined && m.nextDate !== '' && !isValidDateStrLocal(m.nextDate)) return '維修下次日期格式錯誤';
  if (m.nextKm !== undefined && m.nextKm !== null && (!isFiniteNum(m.nextKm) || m.nextKm < 0)) return '維修下次里程必須是非負有限數字或空值';
  if (m.linkedTxId !== undefined && m.linkedTxId !== null && typeof m.linkedTxId !== 'string') return '維修連結記帳 ID 必須是字串或空值';
  return null;
}

/* 由使用者輸入建立一筆新紀錄（不含零件／工資欄位，只記總費用）。
   input：{vehicleId, date, item, cat, cost, km, note, shop, nextDate, nextKm, linkedTxId}。
   id 由呼叫端以 genId() 產生後傳入（保持本函式純粹、可測試）。
   回傳 {ok, record, error}；失敗時 record 為 null。 */
function buildMaintenanceRecord(input, id) {
  if (!isPlainObject(input)) return { ok: false, record: null, error: '輸入不是物件' };
  var record = {
    id: id,
    vehicleId: typeof input.vehicleId === 'string' ? input.vehicleId : '',
    date: typeof input.date === 'string' ? input.date : '',
    item: typeof input.item === 'string' ? input.item.trim() : '',
    cat: typeof input.cat === 'string' ? input.cat : '',
    cost: input.cost,
    km: input.km,
    note: typeof input.note === 'string' ? input.note.trim() : '',
    shop: typeof input.shop === 'string' ? input.shop.trim() : '',
    status: '已完成',
    next: '',
    nextDate: typeof input.nextDate === 'string' ? input.nextDate : '',
    nextKm: (input.nextKm === null || input.nextKm === undefined || input.nextKm === '') ? null : input.nextKm,
    linkedTxId: typeof input.linkedTxId === 'string' ? input.linkedTxId : '',
  };
  var err = validateMaintenanceRecord(record);
  if (err) return { ok: false, record: null, error: err };
  record.next = nextSummary(record) || '待確認';
  return { ok: true, record: record, error: null };
}

/* 新增：ID 重複或驗證失敗時拒絕，回傳原陣列（新陣列，新紀錄置於最前）。 */
function addMaintenance(list, record) {
  if (!Array.isArray(list)) return { ok: false, list: [], error: '保養清單不是陣列' };
  var err = validateMaintenanceRecord(record);
  if (err) return { ok: false, list: list.slice(), error: err };
  if (list.some(m => m && m.id === record.id)) return { ok: false, list: list.slice(), error: '維修 ID 重複：' + record.id };
  return { ok: true, list: [record].concat(list), error: null };
}
/* 編輯：以 patch 覆蓋指定 ID 紀錄的已知欄位（id 不可更改）；找不到或驗證失敗時拒絕，原陣列不變。 */
var MAINTENANCE_EDITABLE = ['vehicleId', 'date', 'item', 'cat', 'cost', 'km', 'note', 'shop', 'status', 'nextDate', 'nextKm', 'linkedTxId'];
function updateMaintenance(list, id, patch) {
  if (!Array.isArray(list)) return { ok: false, list: [], error: '保養清單不是陣列' };
  var idx = -1;
  for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) { idx = i; break; }
  if (idx === -1) return { ok: false, list: list.slice(), error: '找不到保養紀錄：' + id };
  if (!isPlainObject(patch)) return { ok: false, list: list.slice(), error: '編輯內容不是物件' };
  var merged = {};
  for (var k in list[idx]) if (Object.prototype.hasOwnProperty.call(list[idx], k)) merged[k] = list[idx][k];
  for (var j = 0; j < MAINTENANCE_EDITABLE.length; j++) {
    var key = MAINTENANCE_EDITABLE[j];
    if (Object.prototype.hasOwnProperty.call(patch, key)) merged[key] = patch[key];
  }
  merged.id = list[idx].id;
  if (typeof merged.item === 'string') merged.item = merged.item.trim();
  if (typeof merged.note === 'string') merged.note = merged.note.trim();
  if (typeof merged.shop === 'string') merged.shop = merged.shop.trim();
  if (merged.nextKm === '' || merged.nextKm === undefined) merged.nextKm = null;
  var err = validateMaintenanceRecord(merged);
  if (err) return { ok: false, list: list.slice(), error: err };
  merged.next = nextSummary(merged) || '待確認';
  var next = list.slice();
  next[idx] = merged;
  return { ok: true, list: next, error: null };
}
/* 刪除：找不到時拒絕，原陣列不變。 */
function deleteMaintenance(list, id) {
  if (!Array.isArray(list)) return { ok: false, list: [], error: '保養清單不是陣列' };
  if (!list.some(m => m && m.id === id)) return { ok: false, list: list.slice(), error: '找不到保養紀錄：' + id };
  return { ok: true, list: list.filter(m => m && m.id !== id), error: null };
}

/* 搜尋：對項目、備註、店家、類別做不分大小寫子字串比對；空查詢回傳全部（新陣列）。 */
function searchMaintenance(list, query) {
  if (!Array.isArray(list)) return [];
  var q = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!q) return list.slice();
  return list.filter(m => m && [m.item, m.note, m.shop, m.cat].some(v => typeof v === 'string' && v.toLowerCase().indexOf(q) !== -1));
}
/* 篩選：from／to 為 YYYY-MM-DD（含當日）；非法日期字串的邊界視為無該邊界。
   cat 為 'all' 或空字串時不限類別；vehicleId 為 'all' 或空字串時不限車輛。 */
function filterMaintenance(list, opts) {
  if (!Array.isArray(list)) return [];
  var o = isPlainObject(opts) ? opts : {};
  var from = isValidDateStrLocal(o.from) ? o.from : '';
  var to = isValidDateStrLocal(o.to) ? o.to : '';
  var cat = typeof o.cat === 'string' ? o.cat : '';
  var vehicleId = typeof o.vehicleId === 'string' ? o.vehicleId : '';
  return list.filter(m => {
    if (!m) return false;
    if (from && (typeof m.date !== 'string' || m.date < from)) return false;
    if (to && (typeof m.date !== 'string' || m.date > to)) return false;
    if (cat && cat !== 'all' && m.cat !== cat) return false;
    if (vehicleId && vehicleId !== 'all' && (m.vehicleId || '') !== vehicleId) return false;
    return true;
  });
}
/* 排序：key 為 date／cost／km；direction 為 asc／desc，預設 date desc。
   同值時以 date desc、再以 id 字串排序，保證結果確定；原陣列不動。 */
function sortMaintenance(list, key, direction) {
  if (!Array.isArray(list)) return [];
  var k = (key === 'cost' || key === 'km' || key === 'date') ? key : 'date';
  var dir = direction === 'asc' ? 1 : -1;
  return list.slice().sort((a, b) => {
    var av = a ? a[k] : undefined, bv = b ? b[k] : undefined;
    var cmp = 0;
    if (k === 'date') cmp = String(av || '').localeCompare(String(bv || ''));
    else cmp = (isFiniteNum(av) ? av : 0) - (isFiniteNum(bv) ? bv : 0);
    if (cmp === 0) cmp = String((b && b.date) || '').localeCompare(String((a && a.date) || ''));
    if (cmp === 0) cmp = String((a && a.id) || '').localeCompare(String((b && b.id) || ''));
    return cmp * dir;
  });
}

/* 統計：總筆數、總費用、年度合計、月份合計，以及指定月份（monthKey YYYY-MM）
   的當年度／當月合計。monthKey 非法或空白時，當年度／當月合計為 0。 */
function maintenanceStats(list, monthKey) {
  var empty = { count: 0, total: 0, byYear: {}, byMonth: {}, currentYearTotal: 0, currentMonthTotal: 0 };
  if (!Array.isArray(list)) return empty;
  var mk = (typeof monthKey === 'string' && /^\d{4}-\d{2}$/.test(monthKey)) ? monthKey : '';
  var year = mk ? mk.slice(0, 4) : '';
  var out = { count: 0, total: 0, byYear: {}, byMonth: {}, currentYearTotal: 0, currentMonthTotal: 0 };
  for (var i = 0; i < list.length; i++) {
    var m = list[i];
    if (!m) continue;
    out.count++;
    out.total += costOf(m);
    if (typeof m.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(m.date)) {
      var y = m.date.slice(0, 4), ym = m.date.slice(0, 7);
      out.byYear[y] = (out.byYear[y] || 0) + costOf(m);
      out.byMonth[ym] = (out.byMonth[ym] || 0) + costOf(m);
      if (year && y === year) out.currentYearTotal += costOf(m);
      if (mk && ym === mk) out.currentMonthTotal += costOf(m);
    }
  }
  return out;
}

/* 下次保養顯示字串：日期與里程皆有時以「 / 」串連；皆無時回傳 ''（呼叫端顯示未知）。 */
function formatKm(km) {
  if (!isFiniteNum(km)) return '';
  var parts = String(Math.round(km)).split('.');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return parts.join('.');
}
function nextSummary(record) {
  if (!isPlainObject(record)) return '';
  var parts = [];
  if (typeof record.nextDate === 'string' && record.nextDate) parts.push(record.nextDate);
  if (record.nextKm !== null && record.nextKm !== undefined && record.nextKm !== '') parts.push(formatKm(record.nextKm) + ' km');
  return parts.join(' / ');
}

/* 提醒判定（只依使用者輸入的門檻，不預設週期）：
   - 'unknown'：nextDate 與 nextKm 皆未設定（無任何門檻）。
   - 'due'：到期日期已到（nextDate <= todayStr），或目前里程已達到期里程。
   - 'not-due'：有門檻，但皆未達標（某一門檻未知時，該門檻不參與判定）。
   todayStr 為 YYYY-MM-DD；非法時日期門檻不參與判定。currentKm 為 null／非數字時里程門檻不參與判定。 */
function reminderStatus(record, currentKm, todayStr) {
  if (!isPlainObject(record)) return 'unknown';
  var hasDate = typeof record.nextDate === 'string' && isValidDateStrLocal(record.nextDate);
  var hasKm = record.nextKm !== null && record.nextKm !== undefined && isFiniteNum(record.nextKm) && record.nextKm >= 0;
  if (!hasDate && !hasKm) return 'unknown';
  var todayOk = isValidDateStrLocal(todayStr);
  if (hasDate && todayOk && record.nextDate <= todayStr) return 'due';
  if (hasKm && isFiniteNum(currentKm) && currentKm >= record.nextKm) return 'due';
  return 'not-due';
}
function reminderLabel(status) {
  if (status === 'due') return '到期';
  if (status === 'not-due') return '未到期';
  return '未知';
}

/* ---- V0.7.0：車輛 ---- */
function validateVehicle(v) {
  if (!isPlainObject(v)) return '車輛項目不是物件';
  if (!isNonEmptyString(v.id)) return '車輛缺少 ID';
  if (!isNonEmptyString(v.name)) return '車輛缺少名稱';
  if (!isFiniteNum(v.currentKm) || v.currentKm < 0) return '車輛目前里程必須是非負有限數字';
  if (v.updatedDate !== undefined && v.updatedDate !== '' && !isValidDateStrLocal(v.updatedDate)) return '車輛里程更新日期格式錯誤';
  return null;
}
/* 手動更正目前里程：向上調整直接通過；向下調整（更正）須經 confirmed=true，
   否則回傳 {ok:false, needsConfirm:true} 且車輛不變；updatedDate 以傳入的 todayStr 更新。 */
function setVehicleMileage(vehicle, newKm, todayStr, confirmed) {
  var err = validateVehicle(vehicle);
  if (err) return { ok: false, vehicle: vehicle, needsConfirm: false, error: err };
  if (!isFiniteNum(newKm) || newKm < 0) return { ok: false, vehicle: vehicle, needsConfirm: false, error: '里程必須是非負有限數字' };
  if (newKm < vehicle.currentKm && !confirmed) {
    return { ok: false, vehicle: vehicle, needsConfirm: true, error: '新里程低於目前里程，需確認後才可更正' };
  }
  var next = {};
  for (var k in vehicle) if (Object.prototype.hasOwnProperty.call(vehicle, k)) next[k] = vehicle[k];
  next.currentKm = newKm;
  if (isValidDateStrLocal(todayStr)) next.updatedDate = todayStr;
  return { ok: true, vehicle: next, needsConfirm: false, error: null };
}
/* 歷史保養紀錄的里程絕不自動改變目前里程：無論紀錄里程高低，皆回傳原值。 */
function vehicleKmAfterRecord(vehicle, recordKm) {
  if (!isPlainObject(vehicle) || !isFiniteNum(vehicle.currentKm)) return null;
  return vehicle.currentKm;
}
/* 找出所有引用指定記帳 ID 的保養紀錄（刪除交易前檢查；有連結時阻止刪除並提示，
   與預購 canDeleteLinkedTx／固定 canDeleteLinkedTxFixed 同規則；V0.11.0 前不靜默解除連結）。 */
function findMaintenanceRefsByTx(list, txId) {
  var out = [];
  if (!Array.isArray(list) || typeof txId !== 'string' || !txId) return out;
  for (var i = 0; i < list.length; i++) {
    var m = list[i];
    if (m && m.linkedTxId === txId) out.push({ maintenanceId: m.id, maintenanceItem: m.item || m.id, date: m.date || '' });
  }
  return out;
}
function canDeleteLinkedTxMaintenance(list, txId) {
  var refs = findMaintenanceRefsByTx(list, txId);
  if (refs.length > 0) return { ok: false, refs: refs, error: '該筆記帳已被保養紀錄連結，刪除前請先解除連結' };
  return { ok: true, refs: [], error: null };
}
/* 連結記帳：只儲存 linkedTxId 參照，不建立交易、不扣款、不改任何交易資料。 */
function linkMaintenanceToTx(record, txId) {
  if (!isPlainObject(record)) return { ok: false, record: record, error: '維修項目不是物件' };
  if (txId !== null && txId !== '' && typeof txId !== 'string') return { ok: false, record: record, error: '連結記帳 ID 必須是字串或空值' };
  var next = {};
  for (var k in record) if (Object.prototype.hasOwnProperty.call(record, k)) next[k] = record[k];
  next.linkedTxId = txId === null ? '' : txId;
  return { ok: true, record: next, error: null };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    MAINTENANCE_CATEGORIES: MAINTENANCE_CATEGORIES,
    maintenanceTotal: maintenanceTotal,
    maintenanceTotalByYear: maintenanceTotalByYear,
    maintenanceTotalByMonth: maintenanceTotalByMonth,
    sortMaintenanceByDateDesc: sortMaintenanceByDateDesc,
    filterMaintenanceByCategory: filterMaintenanceByCategory,
    validateMaintenanceRecord: validateMaintenanceRecord,
    buildMaintenanceRecord: buildMaintenanceRecord,
    addMaintenance: addMaintenance,
    updateMaintenance: updateMaintenance,
    deleteMaintenance: deleteMaintenance,
    searchMaintenance: searchMaintenance,
    filterMaintenance: filterMaintenance,
    sortMaintenance: sortMaintenance,
    maintenanceStats: maintenanceStats,
    formatKm: formatKm,
    nextSummary: nextSummary,
    reminderStatus: reminderStatus,
    reminderLabel: reminderLabel,
    validateVehicle: validateVehicle,
    setVehicleMileage: setVehicleMileage,
    vehicleKmAfterRecord: vehicleKmAfterRecord,
    findMaintenanceRefsByTx: findMaintenanceRefsByTx,
    canDeleteLinkedTxMaintenance: canDeleteLinkedTxMaintenance,
    linkMaintenanceToTx: linkMaintenanceToTx,
  };
}
