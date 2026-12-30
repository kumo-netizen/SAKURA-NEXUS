/* PERSONAL SYSTEM V0.6.20 — js/domain/dates.js — 本地日期純函式
   自 V0.6.16 app.js 逐字搬移。isValidDateStr 在此與 js/storage.js 各有一份逐字相同
   的副本：刻意重複，使本檔案可獨立 require／獨立測試，不依賴載入順序；兩份
   副本由 tests/test-c.js 同時驗證行為一致。絕不用 toISOString（UTC 換算）。 */

function isValidDateStr(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  // 以本地年月日分量驗證，絕不用 toISOString（UTC 換算在台灣時區會把本地午夜算成前一天）。
  const y = Number(v.slice(0, 4)), m = Number(v.slice(5, 7)), d = Number(v.slice(8, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}
function isValidDateOrEmpty(v) { return v === '' || v === undefined || isValidDateStr(v); }

function localDateStr(d) {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + day;
}
function localTodayStr() { return localDateStr(new Date()); }
/* 本地年月鍵 'YYYY-MM'（供本月篩選）。 */
function localMonthKey(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }
/* 只保留 refDate 本地年月內的交易；其他月份資料原封不動保留在陣列中（不刪除）。 */
function filterTxByLocalMonth(txs, refDate) {
  const key = localMonthKey(refDate);
  return txs.filter(t => typeof t.date === 'string' && t.date.slice(0, 7) === key);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
isValidDateStr: isValidDateStr,
    isValidDateOrEmpty: isValidDateOrEmpty,
    localDateStr: localDateStr,
    localTodayStr: localTodayStr,
    localMonthKey: localMonthKey,
    filterTxByLocalMonth: filterTxByLocalMonth
  };
}
