/* PERSONAL SYSTEM V0.10.0 — js/domain/fixed.js — 固定支出純函式
   V0.6.20 建立舊版（單一 paid 布林）；V0.10.0 依 02「固定支出與預留 V0.10.0」
   重寫為「期數（occurrence）」模型，舊版函式（unpaidFixedTotal／paidFixedTotal／
   fixedTotal／markFixedPaid／markFixedUnpaid）已移除——舊模型無法表達「每期唯一
   occurrence ID、修改未來期不改歷史、付款連結記帳且防重複」。
   模型：
   - 固定項目：id、name、amount（整數 TWD，非負）、cycle（monthly／yearly／once）、
     dueDay（1–31，月／年週期）、dueMonth（1–12，年週期）、dueDate（YYYY-MM-DD，單次）、
     startDate（YYYY-MM-DD 或空字串＝無起始限制）、endDate（空字串＝無結束限制）、
     enabled（布林）、occurrences（已付／已跳過的期數快照陣列，選填）。
   - 期數（occurrence）：每期唯一 ID＝固定項目 ID＋'@'＋期間鍵（YYYY-MM）；
     月底不存在的到期日取月底（例如 dueDay 31 於 2026-02 → 2026-02-28，閏年 2024-02 → 2024-02-29）。
     期數一律由項目欄位「衍生」：未付期數不儲存，現場由 generateOccurrence 算出；
     只有已付／已跳過的期數才以快照存入 occurrences（快照含當時的 dueDate 與 amount，
     之後修改項目欄位不會改動已付／已跳過的歷史）。enabled＝false 的項目不產生未付期數，
     但已付／已跳過的歷史快照仍保留顯示。
   - 付款連結記帳：occurrence 的 linkedTxId 指向一筆交易；payFixedOccurrence
     同時標記期數已付並加入該筆交易（同一回傳，UI 以一次 tryCommit 寫入），
     已付期數重複付款、同一交易重複連結皆拒絕（防重複）。
   純函式：不碰 DOM、不碰 localStorage、不改輸入物件，一律回傳新物件／新陣列。
   金額為整數 TWD。日期一律以 YYYY-MM-DD／YYYY-MM 字串比較，絕不用 toISOString。 */

function isFiniteNum(v) { return typeof v === 'number' && Number.isFinite(v); }
function isIntTWD(v) { return isFiniteNum(v) && Number.isInteger(v); }
function isNonEmptyString(v) { return typeof v === 'string' && v.length > 0; }
function isValidDateStrLocal(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const y = Number(v.slice(0, 4)), m = Number(v.slice(5, 7)), d = Number(v.slice(8, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}
function isValidDateOrEmptyLocal(v) { return v === '' || v === undefined || isValidDateStrLocal(v); }
function isValidPeriodKey(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}$/.test(v)) return false;
  const m = Number(v.slice(5, 7));
  return m >= 1 && m <= 12;
}
function daysInMonth(year, month) { return new Date(year, month, 0).getDate(); }
function clampDay(year, month, day) { return Math.min(day, daysInMonth(year, month)); }
function periodKeyOf(dateStr) { return typeof dateStr === 'string' ? dateStr.slice(0, 7) : ''; }
function periodYear(periodKey) { return Number(periodKey.slice(0, 4)); }
function periodMonth(periodKey) { return Number(periodKey.slice(5, 7)); }
/* 期間鍵加 n 個月（n 可為負）。 */
function addMonths(periodKey, n) {
  let y = periodYear(periodKey), m = periodMonth(periodKey) + n;
  while (m < 1) { m += 12; y -= 1; }
  while (m > 12) { m -= 12; y += 1; }
  return y + '-' + String(m).padStart(2, '0');
}

const FIXED_CYCLES = ['monthly', 'yearly', 'once'];
const OCCURRENCE_STATUSES = ['unpaid', 'paid', 'skipped'];

/* 每期唯一 occurrence ID：固定項目 ID＋'@'＋期間鍵。 */
function occurrenceId(fixedId, periodKey) { return fixedId + '@' + periodKey; }

/* 舊版固定項目（V0.9.0 以前：{id,name,amount,due:'每月 N 日',paid:bool}）升級為
   新版項目。due 字串「每月 N 日」解析為 dueDay（解析不到時為 1）；舊 paid＝true
   時，為 todayKey（預設本地今月）建立一筆已付快照——舊 paid 無期間資訊，
   保守以升級當月為該筆已付期數，見 CHANGELOG；paid＝false 時不建立快照。
   已是新版者原樣回傳（淺拷貝，occurrences 陣列亦拷貝）。 */
function normalizeFixedItem(item, todayKey) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  if (typeof item.cycle === 'string' && FIXED_CYCLES.indexOf(item.cycle) !== -1) {
    const next = Object.assign({}, item);
    next.occurrences = Array.isArray(item.occurrences) ? item.occurrences.slice() : [];
    if (next.enabled === undefined) next.enabled = true;
    return next;
  }
  const key = todayKey && isValidPeriodKey(todayKey)
    ? todayKey
    : (function () { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); })();
  let dueDay = 1;
  const m = typeof item.due === 'string' ? item.due.match(/(\d{1,2})/) : null;
  if (m) { const n = Number(m[1]); if (n >= 1 && n <= 31) dueDay = n; }
  const next = {
    id: item.id, name: item.name, amount: item.amount,
    cycle: 'monthly', dueDay: dueDay, dueMonth: null, dueDate: '',
    startDate: '', endDate: '', enabled: true, occurrences: [],
  };
  if (item.paid === true) {
    const y = periodYear(key), mo = periodMonth(key);
    const dueDate = key + '-' + String(clampDay(y, mo, dueDay)).padStart(2, '0');
    next.occurrences.push({
      id: occurrenceId(item.id, key), period: key, dueDate: dueDate,
      amount: item.amount, status: 'paid', linkedTxId: '',
    });
  }
  return next;
}

/* ---- 驗證與建構 ---- */
function validateFixedOccurrence(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return '期數不是物件';
  if (!isNonEmptyString(o.id)) return '期數缺少 ID';
  if (!isValidPeriodKey(o.period)) return '期數期間格式錯誤（須為 YYYY-MM）';
  if (!isValidDateStrLocal(o.dueDate)) return '期數到期日格式錯誤';
  if (!isIntTWD(o.amount) || o.amount < 0) return '期數金額必須是非負整數 TWD';
  if (OCCURRENCE_STATUSES.indexOf(o.status) === -1) return '期數狀態必須是 unpaid、paid 或 skipped';
  if (o.linkedTxId !== undefined && o.linkedTxId !== null && typeof o.linkedTxId !== 'string') return '期數連結記帳 ID 必須是字串或空值';
  return null;
}
function validateFixedRecord(f) {
  if (!f || typeof f !== 'object' || Array.isArray(f)) return '固定支出不是物件';
  if (!isNonEmptyString(f.id)) return '固定支出缺少 ID';
  if (!isNonEmptyString(f.name)) return '固定支出缺少名稱';
  if (!isIntTWD(f.amount) || f.amount < 0) return '固定支出金額必須是非負整數 TWD';
  /* 舊版項目（無 cycle）視為合法舊資料，由 normalizeFixedItem 升級；新版項目嚴格驗證。 */
  if (f.cycle === undefined) {
    if (typeof f.due !== 'string') return '固定支出 due 必須是字串';
    if (typeof f.paid !== 'boolean') return '固定支出 paid 必須是布林值';
    return null;
  }
  if (FIXED_CYCLES.indexOf(f.cycle) === -1) return '固定支出週期必須是 monthly、yearly 或 once';
  if (f.cycle === 'monthly' || f.cycle === 'yearly') {
    if (!Number.isInteger(f.dueDay) || f.dueDay < 1 || f.dueDay > 31) return '固定支出到期日（dueDay）必須是 1–31 的整數';
  }
  if (f.cycle === 'yearly') {
    if (!Number.isInteger(f.dueMonth) || f.dueMonth < 1 || f.dueMonth > 12) return '固定支出到期月份（dueMonth）必須是 1–12 的整數';
  }
  if (f.cycle === 'once') {
    if (!isValidDateStrLocal(f.dueDate)) return '單次固定支出須有有效的到期日（dueDate）';
  }
  if (!isValidDateOrEmptyLocal(f.startDate)) return '固定支出開始日格式錯誤';
  if (!isValidDateOrEmptyLocal(f.endDate)) return '固定支出結束日格式錯誤';
  if (f.startDate && f.endDate && f.startDate > f.endDate) return '固定支出開始日不可晚於結束日';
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
function buildFixedRecord(input, id) {
  if (!input || typeof input !== 'object') return { ok: false, error: '固定支出資料格式錯誤', record: null };
  const cycle = input.cycle || 'monthly';
  const record = {
    id: id,
    name: typeof input.name === 'string' ? input.name.trim() : '',
    amount: input.amount,
    cycle: cycle,
    dueDay: input.dueDay,
    dueMonth: input.dueMonth === undefined || input.dueMonth === null ? null : input.dueMonth,
    dueDate: typeof input.dueDate === 'string' ? input.dueDate : '',
    startDate: typeof input.startDate === 'string' ? input.startDate : '',
    endDate: typeof input.endDate === 'string' ? input.endDate : '',
    enabled: input.enabled === undefined ? true : input.enabled,
    occurrences: [],
  };
  if (cycle === 'monthly') { record.dueMonth = null; record.dueDate = ''; }
  if (cycle === 'yearly') { record.dueDate = ''; }
  if (cycle === 'once') { record.dueDay = null; record.dueMonth = null; }
  const err = validateFixedRecord(record);
  if (err) return { ok: false, error: err, record: null };
  return { ok: true, error: null, record: record };
}
function findFixedItem(fixed, id) {
  if (!Array.isArray(fixed)) return null;
  for (const f of fixed) if (f && f.id === id) return f;
  return null;
}
function addFixedItem(fixed, record) {
  const list = Array.isArray(fixed) ? fixed.slice() : [];
  const err = validateFixedRecord(record);
  if (err) return { ok: false, error: err, list: fixed };
  if (findFixedItem(list, record.id)) return { ok: false, error: '固定支出 ID 重複：' + record.id, list: fixed };
  list.unshift(record);
  return { ok: true, error: null, list: list };
}
/* 編輯固定項目：ID 不可更改。只改項目欄位；已付／已跳過的期數快照原樣保留，
   故修改未來期不改歷史；未來未付期數下次衍生時自動取新欄位。 */
function updateFixedItem(fixed, id, patch) {
  const list = Array.isArray(fixed) ? fixed.slice() : [];
  const idx = list.findIndex(f => f && f.id === id);
  if (idx === -1) return { ok: false, error: '找不到固定支出：' + id, list: fixed };
  const base = normalizeFixedItem(list[idx]);
  const next = Object.assign({}, base);
  if (patch && typeof patch === 'object') {
    for (const k of ['name', 'amount', 'cycle', 'dueDay', 'dueMonth', 'dueDate', 'startDate', 'endDate', 'enabled']) {
      if (patch[k] !== undefined) next[k] = patch[k];
    }
    if (typeof next.name === 'string') next.name = next.name.trim();
    if (next.cycle === 'monthly') { next.dueMonth = null; next.dueDate = ''; }
    if (next.cycle === 'yearly') { next.dueDate = ''; }
    if (next.cycle === 'once') { next.dueDay = null; next.dueMonth = null; }
  }
  const err = validateFixedRecord(next);
  if (err) return { ok: false, error: err, list: fixed };
  list[idx] = next;
  return { ok: true, error: null, list: list };
}
function deleteFixedItem(fixed, id) {
  const list = Array.isArray(fixed) ? fixed.slice() : [];
  const idx = list.findIndex(f => f && f.id === id);
  if (idx === -1) return { ok: false, error: '找不到固定支出：' + id, list: fixed };
  list.splice(idx, 1);
  return { ok: true, error: null, list: list };
}
function setFixedEnabled(fixed, id, enabled) {
  const list = Array.isArray(fixed) ? fixed.slice() : [];
  const idx = list.findIndex(f => f && f.id === id);
  if (idx === -1) return { ok: false, error: '找不到固定支出：' + id, list: fixed };
  if (typeof enabled !== 'boolean') return { ok: false, error: '啟用狀態必須是布林值', list: fixed };
  const next = Object.assign({}, normalizeFixedItem(list[idx]), { enabled: enabled });
  list[idx] = next;
  return { ok: true, error: null, list: list };
}

/* ---- 期數衍生 ---- */
/* 該期間的到期日（YYYY-MM-DD），或 null（該期間無此期數）：
   - monthly：每月一期；yearly：僅 dueMonth 的月份有期數；once：僅 dueDate 所在的期間有期數。
   - startDate／endDate 以「期數到期日」比對：到期日在開始日之前或結束日之後者不存在
     （例如結束日 2027-01-10、每月 28 日者，2027-01 期數到期日 2027-01-28 已逾結束日，不存在）。
   - 停用項目不產生未付期數（回傳 null；已付／已跳過快照由 generateOccurrence 另行取回）。
   月底不存在的到期日取月底（dueDay 31 於 2 月 → 2 月最後一日，閏年 2 月 29 日）。 */
function occurrenceDueDate(item, periodKey) {
  if (!item || typeof item !== 'object' || !isValidPeriodKey(periodKey)) return null;
  const f = normalizeFixedItem(item);
  if (!f || f.enabled === false) return null;
  const y = periodYear(periodKey), mo = periodMonth(periodKey);
  let due = null;
  if (f.cycle === 'monthly') {
    due = periodKey + '-' + String(clampDay(y, mo, f.dueDay)).padStart(2, '0');
  } else if (f.cycle === 'yearly') {
    if (f.dueMonth !== mo) return null;
    due = periodKey + '-' + String(clampDay(y, mo, f.dueDay)).padStart(2, '0');
  } else {
    /* once */
    if (periodKeyOf(f.dueDate) !== periodKey) return null;
    due = f.dueDate;
  }
  if (f.startDate && due < f.startDate) return null;
  if (f.endDate && due > f.endDate) return null;
  return due;
}
/* 該期間的期數（衍生＋快照覆蓋），或 null（該期間無此期數）。
   未付期數現場衍生（金額取項目目前金額）；已付／已跳過期數取快照（金額與到期日
   為付款／跳過當時的快照，之後改項目欄位不影響）。 */
function generateOccurrence(item, periodKey) {
  if (!item || typeof item !== 'object' || !isValidPeriodKey(periodKey)) return null;
  const f = normalizeFixedItem(item);
  if (!f) return null;
  const snap = (Array.isArray(f.occurrences) ? f.occurrences : [])
    .find(o => o && o.period === periodKey);
  if (snap) return Object.assign({}, snap);
  const dueDate = occurrenceDueDate(f, periodKey);
  if (!dueDate) return null;
  return {
    id: occurrenceId(f.id, periodKey), period: periodKey, dueDate: dueDate,
    amount: f.amount, status: 'unpaid', linkedTxId: '',
  };
}
function occurrenceFor(fixed, fixedId, periodKey) {
  const item = findFixedItem(fixed, fixedId);
  if (!item) return null;
  return generateOccurrence(item, periodKey);
}
/* 指定期間範圍內（起訖皆為 YYYY-MM，含端點）全部期數，依到期日升序。
   範圍上限 120 個月（防無結束日的月週期無限衍生）。 */
function occurrencesForRange(fixed, fromKey, toKey) {
  const out = [];
  if (!Array.isArray(fixed) || !isValidPeriodKey(fromKey) || !isValidPeriodKey(toKey) || fromKey > toKey) return out;
  let key = fromKey, count = 0;
  while (key <= toKey && count < 120) {
    for (const f of fixed) {
      if (!f) continue;
      const occ = generateOccurrence(f, key);
      if (occ) out.push(Object.assign({ fixedId: f.id, fixedName: f.name || '' }, occ));
    }
    key = addMonths(key, 1);
    count++;
  }
  out.sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0));
  return out;
}
function occurrencesForMonth(fixed, periodKey) {
  return occurrencesForRange(fixed, periodKey, periodKey);
}
/* 期間範圍內未付固定總額（只計 status unpaid 者）。 */
function unpaidFixedTotalForRange(fixed, fromKey, toKey) {
  return occurrencesForRange(fixed, fromKey, toKey)
    .reduce((s, o) => s + (o.status === 'unpaid' ? o.amount : 0), 0);
}
function unpaidFixedTotalForMonth(fixed, periodKey) {
  return unpaidFixedTotalForRange(fixed, periodKey, periodKey);
}
/* 逾期未付＋本期未付期數（供預測用）：自各項目 start 月起至 refKey 為止的未付期數；
   無起始日者只取 refKey 當月（避免無界回溯）；已付／已跳過快照不列入。 */
function unpaidOccurrencesUpTo(fixed, refKey) {
  const out = [];
  if (!Array.isArray(fixed) || !isValidPeriodKey(refKey)) return out;
  for (const f of fixed) {
    if (!f) continue;
    const n = normalizeFixedItem(f);
    if (!n) continue;
    let key = n.startDate ? periodKeyOf(n.startDate) : refKey;
    let guard = 0;
    while (key <= refKey && guard < 120) {
      const occ = generateOccurrence(n, key);
      if (occ && occ.status === 'unpaid') out.push(Object.assign({ fixedId: n.id, fixedName: n.name || '' }, occ));
      key = addMonths(key, 1);
      guard++;
    }
  }
  out.sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0));
  return out;
}

/* ---- 期數狀態變更（快照寫入） ---- */
/* 將期數標為已付／跳過：寫入快照（金額與到期日為當時值，之後改項目不影響）。
   已是 paid／skipped 的期數再次標記時拒絕（防重複操作）。 */
function markOccurrence(fixed, fixedId, periodKey, status, linkedTxId) {
  const list = Array.isArray(fixed) ? fixed.slice() : [];
  if (OCCURRENCE_STATUSES.indexOf(status) === -1 || status === 'unpaid')
    return { ok: false, error: '期數狀態必須是 paid 或 skipped', list: fixed };
  const idx = list.findIndex(f => f && f.id === fixedId);
  if (idx === -1) return { ok: false, error: '找不到固定支出：' + fixedId, list: fixed };
  const occ = generateOccurrence(list[idx], periodKey);
  if (!occ) return { ok: false, error: '該期間無此固定支出期數：' + periodKey, list: fixed };
  if (occ.status !== 'unpaid') return { ok: false, error: '該期數已是「' + (occ.status === 'paid' ? '已付' : '已跳過') + '」，不可重複標記', list: fixed };
  const next = normalizeFixedItem(list[idx]);
  next.occurrences = (Array.isArray(next.occurrences) ? next.occurrences.slice() : [])
    .filter(o => o.period !== periodKey);
  next.occurrences.push({
    id: occ.id, period: periodKey, dueDate: occ.dueDate, amount: occ.amount,
    status: status, linkedTxId: status === 'paid' ? (linkedTxId || '') : '',
  });
  const err = validateFixedRecord(next);
  if (err) return { ok: false, error: err, list: fixed };
  list[idx] = next;
  return { ok: true, error: null, list: list };
}
function markOccurrencePaid(fixed, fixedId, periodKey, linkedTxId) {
  return markOccurrence(fixed, fixedId, periodKey, 'paid', linkedTxId);
}
function markOccurrenceSkipped(fixed, fixedId, periodKey) {
  return markOccurrence(fixed, fixedId, periodKey, 'skipped', '');
}
/* 將已付／已跳過的期數恢復為未付（移除快照；恢復後該期數重新由項目欄位衍生）。
   無快照（本來就未付）時拒絕。 */
function markOccurrenceUnpaid(fixed, fixedId, periodKey) {
  const list = Array.isArray(fixed) ? fixed.slice() : [];
  const idx = list.findIndex(f => f && f.id === fixedId);
  if (idx === -1) return { ok: false, error: '找不到固定支出：' + fixedId, list: fixed };
  const next = normalizeFixedItem(list[idx]);
  const snaps = Array.isArray(next.occurrences) ? next.occurrences : [];
  if (!snaps.some(o => o.period === periodKey)) return { ok: false, error: '該期數本來就是未付', list: fixed };
  next.occurrences = snaps.filter(o => o.period !== periodKey);
  list[idx] = next;
  return { ok: true, error: null, list: list };
}

/* ---- 付款連結記帳（防重複） ---- */
/* 固定支出付款並連結一筆交易（txRecord 為已由 finance.js 建構驗證過的交易紀錄）：
   - 期數須存在且未付，否則拒絕（重複付款防堵）。
   - 同一交易 ID 不可被兩個期數連結（linkedTxId 唯一）；交易 ID 已在 txs 內時拒絕。
   - 成功時回傳新 fixed 清單（期數已付＋linkedTxId）與新 txs 清單（交易置於最前），
     UI 以一次 tryCommit 同時寫入（原子提交）；任一失敗皆不寫入。
   txRecord 本身的有效性（金額／日期／帳戶）由呼叫端以 buildTransactionRecord 先驗證，
   此處只檢查連結層面的重複。 */
function payFixedOccurrence(fixed, txs, fixedId, periodKey, txRecord) {
  const txList = Array.isArray(txs) ? txs.slice() : [];
  if (!txRecord || typeof txRecord !== 'object' || !isNonEmptyString(txRecord.id))
    return { ok: false, error: '付款交易紀錄無效', fixed: fixed, txs: txs };
  if (txList.some(t => t && t.id === txRecord.id))
    return { ok: false, error: '交易 ID 重複：' + txRecord.id, fixed: fixed, txs: txs };
  const list = Array.isArray(fixed) ? fixed : [];
  for (const f of list) {
    if (!f) continue;
    const n = normalizeFixedItem(f);
    const snaps = Array.isArray(n.occurrences) ? n.occurrences : [];
    if (snaps.some(o => o.linkedTxId === txRecord.id))
      return { ok: false, error: '該筆交易已連結另一期固定支出，不可重複連結', fixed: fixed, txs: txs };
  }
  const occ = occurrenceFor(list, fixedId, periodKey);
  if (!occ) return { ok: false, error: '該期間無此固定支出期數：' + periodKey, fixed: fixed, txs: txs };
  if (occ.status !== 'unpaid')
    return { ok: false, error: '該期數已是「' + (occ.status === 'paid' ? '已付' : '已跳過') + '」，不可重複付款', fixed: fixed, txs: txs };
  if (txRecord.amount !== occ.amount)
    return { ok: false, error: '付款交易金額（' + txRecord.amount + '）須等於該期固定支出金額（' + occ.amount + '）', fixed: fixed, txs: txs };
  const marked = markOccurrencePaid(list, fixedId, periodKey, txRecord.id);
  if (!marked.ok) return { ok: false, error: marked.error, fixed: fixed, txs: txs };
  txList.unshift(txRecord);
  return { ok: true, error: null, fixed: marked.list, txs: txList };
}
/* 某筆交易是否被固定支出付款連結（刪除交易前檢查；有連結時阻止刪除並提示，
   與預購 canDeleteLinkedTx 同規則；V0.11.0 前不靜默解除連結）。 */
function canDeleteLinkedTxFixed(fixed, txId) {
  const refs = [];
  if (!Array.isArray(fixed)) return { ok: true, refs: refs };
  for (const f of fixed) {
    if (!f) continue;
    const n = normalizeFixedItem(f);
    const snaps = Array.isArray(n.occurrences) ? n.occurrences : [];
    for (const o of snaps) {
      if (o.linkedTxId === txId) refs.push({ fixedId: f.id, fixedName: f.name || f.id, period: o.period, occurrenceId: o.id });
    }
  }
  return { ok: refs.length === 0, refs: refs };
}
function findFixedRefsByTx(fixed, txId) {
  return canDeleteLinkedTxFixed(fixed, txId).refs;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    FIXED_CYCLES: FIXED_CYCLES,
    OCCURRENCE_STATUSES: OCCURRENCE_STATUSES,
    isValidPeriodKey: isValidPeriodKey,
    daysInMonth: daysInMonth,
    clampDay: clampDay,
    periodKeyOf: periodKeyOf,
    addMonths: addMonths,
    occurrenceId: occurrenceId,
    normalizeFixedItem: normalizeFixedItem,
    validateFixedOccurrence: validateFixedOccurrence,
    validateFixedRecord: validateFixedRecord,
    buildFixedRecord: buildFixedRecord,
    findFixedItem: findFixedItem,
    addFixedItem: addFixedItem,
    updateFixedItem: updateFixedItem,
    deleteFixedItem: deleteFixedItem,
    setFixedEnabled: setFixedEnabled,
    occurrenceDueDate: occurrenceDueDate,
    generateOccurrence: generateOccurrence,
    occurrenceFor: occurrenceFor,
    occurrencesForRange: occurrencesForRange,
    occurrencesForMonth: occurrencesForMonth,
    unpaidFixedTotalForRange: unpaidFixedTotalForRange,
    unpaidFixedTotalForMonth: unpaidFixedTotalForMonth,
    unpaidOccurrencesUpTo: unpaidOccurrencesUpTo,
    markOccurrence: markOccurrence,
    markOccurrencePaid: markOccurrencePaid,
    markOccurrenceSkipped: markOccurrenceSkipped,
    markOccurrenceUnpaid: markOccurrenceUnpaid,
    payFixedOccurrence: payFixedOccurrence,
    canDeleteLinkedTxFixed: canDeleteLinkedTxFixed,
    findFixedRefsByTx: findFixedRefsByTx,
  };
}
