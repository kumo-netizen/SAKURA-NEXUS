/* PERSONAL SYSTEM V0.6.20 — js/domain/months.js — 月份資料與搜尋（純函式）
   自 V0.6.16 app.js 逐字搬移（MONTHS 常數、searchMonths、selectedMonthAfterSearch）。 */

const MONTHS = [
  [1, '一月', 'January', 'Jan'], [2, '二月', 'February', 'Feb'], [3, '三月', 'March', 'Mar'],
  [4, '四月', 'April', 'Apr'], [5, '五月', 'May', 'May'], [6, '六月', 'June', 'Jun'],
  [7, '七月', 'July', 'Jul'], [8, '八月', 'August', 'Aug'], [9, '九月', 'September', 'Sep'],
  [10, '十月', 'October', 'Oct'], [11, '十一月', 'November', 'Nov'], [12, '十二月', 'December', 'Dec'],
];

/* 月份搜尋（純函式）：支援 1、01、12、1月、中文、英文全名、縮寫；不區分大小寫。回傳符合的月份數字陣列。 */
function searchMonths(q) {
  const query = String(q === undefined || q === null ? '' : q).trim().toLowerCase();
  if (!query) return MONTHS.map(m => m[0]);
  const numMatch = query.match(/^0?(\d{1,2})月?$/);
  if (numMatch) {
    const n = parseInt(numMatch[1], 10);
    return (n >= 1 && n <= 12) ? [n] : [];
  }
  return MONTHS.filter(([n, zh, en, ab]) =>
    // 中文用精確匹配（避免「一月」同時命中「十一月」）；單字查詢才用包含比對。
    zh === query || (query.length === 1 && zh.includes(query)) ||
    en.toLowerCase().includes(query) || ab.toLowerCase().includes(query)
  ).map(m => m[0]);
}
/* 搜尋後若目前選取的月份不在可見清單內，清除選取（呼叫端同時隱藏月份詳細卡）。 */
function selectedMonthAfterSearch(selected, visibleMonths) {
  if (selected === null || selected === undefined) return null;
  return visibleMonths.indexOf(selected) !== -1 ? selected : null;
}

/* V0.12.0：月份資訊（純函式）。n 須為 1–12 的整數（字串 '1'／'01' 亦接受，
   其餘型別一律拒絕）；回傳 { ok, month }，month 含 num／padded／zh／en／ab。 */
function monthInfo(n) {
  let num = null;
  if (typeof n === 'number' && Number.isInteger(n)) num = n;
  else if (typeof n === 'string' && /^0?(\d{1,2})$/.test(n.trim())) num = parseInt(n.trim(), 10);
  if (num === null || num < 1 || num > 12) return { ok: false, error: '月份必須是 1–12 的整數', month: null };
  const m = MONTHS[num - 1];
  return { ok: true, error: null, month: { num: m[0], padded: String(m[0]).padStart(2, '0'), zh: m[1], en: m[2], ab: m[3] } };
}
/* V0.12.0：月份複製文字（純函式）。kind：'full' 英文全名、'abbr' 縮寫、
   'line' 完整資訊「一月 January (Jan)」；月份無效時回傳 ok:false，呼叫端
   絕不可顯示成功提示（見 js/domain/copy.js 的 copyOutcome 契約）。 */
function monthCopyText(n, kind) {
  const info = monthInfo(n);
  if (!info.ok) return { ok: false, error: info.error, text: '' };
  const m = info.month;
  if (kind === 'abbr') return { ok: true, error: null, text: m.ab };
  if (kind === 'line') return { ok: true, error: null, text: m.zh + ' ' + m.en + ' (' + m.ab + ')' };
  if (kind === 'full' || kind === undefined || kind === null) return { ok: true, error: null, text: m.en };
  return { ok: false, error: '複製種類必須是 full、abbr 或 line', text: '' };
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
MONTHS: MONTHS,
    searchMonths: searchMonths,
    selectedMonthAfterSearch: selectedMonthAfterSearch,
    monthInfo: monthInfo,
    monthCopyText: monthCopyText
  };
}
