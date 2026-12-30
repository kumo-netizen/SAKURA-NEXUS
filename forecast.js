/* PERSONAL SYSTEM V0.11.0 — js/domain/forecast.js — 預測純函式
   V0.6.20 新增：依據 02 V0.11.0 測試預設，把「未來已知義務」列舉成純函式。
   V0.10.0：固定支出改為期數模型，未來義務改列「逾期未付＋本期未付」的固定期數
   ＋未取消預購的待付尾款；完整預測期間／跳過政策留待 V0.11.0 定義。
   V0.11.0：完整預測（buildForecast）——按日／月列出未來已知收入、固定到期、
   預購尾款（有期限才排日期，無期限另列；超出預測期間者另列），提供 1／3／6 個月
   測試視圖；預測起點為當前實際餘額，已付交易不重扣、轉帳不當收入；預留與實際
   現金流分開列示（預留是資金分配，不是現金流出，不計入預測餘額的扣除項）；
   明示假設、期間及未知項目；不自行估計薪資或投資報酬。
   未來已知收入的唯一來源：使用者已記入的「未來日期收入交易」（date 在預測起點
   之後、且在預測期間內者）。過去收入已反映於實際餘額，絕不重複計入。
   純函式：不碰 DOM、不碰 localStorage。
   註：本檔呼叫 fixed.js 的 occurrencesForRange／unpaidOccurrencesUpTo／addMonths
   （瀏覽器載入順序 fixed.js 在 forecast.js 之前，全域可見；Node 測試時各檔為
   獨立模組，故另以 require 取得——瀏覽器下 module 不存在，此分支不執行）。
   實際餘額與預留剩餘合計則取自 finance.js（同樣以 require 備援；瀏覽器下用全域）。 */
var fixedDomain = null;
var financeDomain = null;
if (typeof module !== 'undefined' && module.exports) {
  try { fixedDomain = require('./fixed.js'); } catch (e) { fixedDomain = null; }
  try { financeDomain = require('./finance.js'); } catch (e) { financeDomain = null; }
}
function unpaidOccs(fixed, refKey) {
  if (typeof unpaidOccurrencesUpTo === 'function') return unpaidOccurrencesUpTo(fixed, refKey);
  if (fixedDomain && typeof fixedDomain.unpaidOccurrencesUpTo === 'function') return fixedDomain.unpaidOccurrencesUpTo(fixed, refKey);
  return [];
}
function occsForRange(fixed, fromKey, toKey) {
  if (typeof occurrencesForRange === 'function') return occurrencesForRange(fixed, fromKey, toKey);
  if (fixedDomain && typeof fixedDomain.occurrencesForRange === 'function') return fixedDomain.occurrencesForRange(fixed, fromKey, toKey);
  return [];
}
function addMonthsFn(periodKey, n) {
  if (typeof addMonths === 'function') return addMonths(periodKey, n);
  if (fixedDomain && typeof fixedDomain.addMonths === 'function') return fixedDomain.addMonths(periodKey, n);
  var y = Number(periodKey.slice(0, 4)), m = Number(periodKey.slice(5, 7)) + n;
  while (m < 1) { m += 12; y -= 1; }
  while (m > 12) { m -= 12; y += 1; }
  return y + '-' + String(m).padStart(2, '0');
}
function totalBalanceFn(accounts, txs) {
  if (typeof totalAccountBalance === 'function') return totalAccountBalance(accounts, txs);
  if (financeDomain && typeof financeDomain.totalAccountBalance === 'function') return financeDomain.totalAccountBalance(accounts, txs);
  return 0;
}
/* 截至 refDateStr 的實際餘額（預測起點）：只計日期 <= 起點日的交易；未來日期的
   收入／支出／轉帳交易不計入起點（否則未來收入會在起點與未來收入項目中重複計算）。
   期初餘額一律計入；日期無效的交易不計入（寫入時驗證本應拒絕非法日期，此處為防禦）。 */
function balanceAsOf(accounts, txs, refDateStr) {
  let total = 0;
  if (!Array.isArray(accounts)) return 0;
  for (const a of accounts) {
    if (!a || typeof a !== 'object') continue;
    let bal = num(a.openingBalance);
    if (Array.isArray(txs)) {
      for (const t of txs) {
        if (!t || !isValidDateStrLocal(t.date) || t.date > refDateStr) continue;
        if (!Number.isInteger(t.amount) || t.amount <= 0) continue;
        if (t.type === 'income' && t.account === a.id) bal += t.amount;
        else if (t.type === 'expense' && t.account === a.id) bal -= t.amount;
        else if (t.type === 'transfer') {
          if (t.account === a.id) bal -= t.amount;
          if (t.toAccount === a.id) bal += t.amount;
        }
      }
    }
    total += bal;
  }
  return total;
}
function reserveSumFn(reserves, txs) {
  if (typeof reserveSummary === 'function') return reserveSummary(reserves, txs);
  if (financeDomain && typeof financeDomain.reserveSummary === 'function') return financeDomain.reserveSummary(reserves, txs);
  var total = 0;
  if (Array.isArray(reserves)) for (const r of reserves) {
    if (r && r.enabled !== false && typeof r.amount === 'number') total += Math.max(0, r.amount);
  }
  return { items: [], reserveRemainingTotal: total, reserveRemainingTotalAll: total };
}
function isFiniteNum(v) { return typeof v === 'number' && Number.isFinite(v); }
function num(v) { return isFiniteNum(v) ? v : 0; }
function isCancelledPo(p) { return !!p && (p.ship === '已取消' || p.pay === '已取消'); }
function isValidDateStrLocal(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const y = Number(v.slice(0, 4)), m = Number(v.slice(5, 7)), d = Number(v.slice(8, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}
function lastDayOfMonth(periodKey) {
  const y = Number(periodKey.slice(0, 4)), m = Number(periodKey.slice(5, 7));
  return periodKey + '-' + String(new Date(y, m, 0).getDate()).padStart(2, '0');
}

/* 未來已知義務清單（V0.6.20 沿用語意）：未付固定期數（逾期未付＋本期）＋未取消預購的待付尾款。
   有 due 日期者帶 due，無期限者 due 為 null（另列，不排日期）。
   回傳依 due 日期升序、無期限置後的新陣列。
   refDate 為選填（預設今天；測試可傳入固定日期以求確定性）。 */
function upcomingObligations(snapshot, refDate) {
  const out = [];
  const s = snapshot || {};
  const d = refDate instanceof Date && !Number.isNaN(refDate.getTime()) ? refDate : new Date();
  const refKey = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  if (Array.isArray(s.fixed)) {
    for (const o of unpaidOccs(s.fixed, refKey)) {
      if (o && num(o.amount) > 0)
        out.push({ kind: 'fixed', name: o.fixedName || '', amount: num(o.amount), due: o.dueDate || null, id: o.id });
    }
  }
  if (Array.isArray(s.preorders)) {
    for (const p of s.preorders) {
      if (!p || isCancelledPo(p)) continue;
      const pending = Math.max(0, num(p.total) - num(p.paid));
      if (pending > 0)
        out.push({ kind: 'preorder', name: p.name || '', amount: pending, due: (typeof p.due === 'string' && p.due) ? p.due : null, id: p.id });
    }
  }
  out.sort((a, b) => {
    if (a.due && b.due) return a.due.localeCompare(b.due);
    if (a.due) return -1;
    if (b.due) return 1;
    return 0;
  });
  return out;
}
/* 預測餘額 = 當前實際餘額 − 未來已知義務合計。已付項目不在清單內，故不重扣。 */
function projectedBalance(actualBalance, obligations) {
  const total = (Array.isArray(obligations) ? obligations : []).reduce((s, o) => s + num(o && o.amount), 0);
  return { projected: num(actualBalance) - total, obligationsTotal: total };
}
/* 無期限義務（due 為 null 者）另列。 */
function undatedObligations(snapshot) {
  return upcomingObligations(snapshot).filter(o => o.due === null);
}

/* ---- V0.11.0：完整預測 ---- */
const FORECAST_HORIZONS = [1, 3, 6];
function validateForecastMonths(months) {
  if (FORECAST_HORIZONS.indexOf(months) === -1) return '預測期間必須是 1、3 或 6 個月';
  return null;
}
/* 完整預測：buildForecast(snapshot, options)
   options：{months（1／3／6，預設 3）, refDate（Date，預設今天）}。
   回傳 {ok, error, forecast}；forecast 內容：
   - months／refKey／endKey／periodLabel／refDateStr／horizonEndDate：預測期間。
   - isSet／startingBalance：起點為當前實際餘額（帳戶餘額合計）；無帳戶時 isSet false、
     startingBalance 為 null（絕不假設為零餘額），預測餘額亦為 null。
   - items：有期限的已知項目（固定到期＋預購尾款＋未來已知收入），依 due 日期升序；
     每筆 {kind: 'fixed'|'preorder'|'income', name, amount, due, id, overdue}。
     逾期未付（due 在起點之前）列入第一個月，標示 overdue。
   - itemsByMonth：逐月分組 [{period, items, income, fixedTotal, preorderTotal,
     outflow, net, projectedEnd}]；projectedEnd 為該月底預測餘額（起點＋累計收入−累計支出）。
   - undated：無期限的預購尾款（有總額、無到期日），另列、不排入預測餘額。
   - beyondHorizon：到期日在預測期間之後的已知項目，另列、不排入本期預測餘額。
   - totals：{incomeTotal, fixedTotal, preorderTotal, obligationsTotal, projectedEnd}。
   - reserves：{remainingTotal, items, note}——預留剩餘合計與分項，另列、不計入現金流出。
   - assumptions：明示假設字串陣列；unknowns：未知／未估計項目字串陣列。
   假設與排除（測試預設，見 02 V0.11.0）：不估計薪資或投資報酬；未來已知收入只計
   已記入的未來日期收入交易；轉帳絕不計入收入或支出；已付／已跳過的固定期數、
   已取消預購不列入；固定支出以目前項目與金額推算，未來新增／變更不計入。 */
function buildForecast(snapshot, options) {
  const opts = options || {};
  const months = opts.months === undefined ? 3 : opts.months;
  const monthErr = validateForecastMonths(months);
  if (monthErr) return { ok: false, error: monthErr, forecast: null };
  const d = opts.refDate instanceof Date && !Number.isNaN(opts.refDate.getTime()) ? opts.refDate : new Date();
  if (opts.refDate !== undefined && !(opts.refDate instanceof Date && !Number.isNaN(opts.refDate.getTime())))
    return { ok: false, error: '預測起點日期無效', forecast: null };
  const s = snapshot || {};
  const refKey = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  const refDateStr = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const endKey = addMonthsFn(refKey, months - 1);
  const horizonEndDate = lastDayOfMonth(endKey);
  const periodLabel = refKey + ' ～ ' + endKey + '（共 ' + months + ' 個月）';

  const accounts = Array.isArray(s.accounts) ? s.accounts : [];
  const txs = Array.isArray(s.transactions) ? s.transactions : [];
  const isSet = accounts.length > 0;
  const startingBalance = isSet ? balanceAsOf(accounts, txs, refDateStr) : null;

  /* 有期限項目：固定期數（逾期未付＋期間內未付）＋預購尾款（期間內到期者）。 */
  const dated = [];
  const seenFixedIds = {};
  if (Array.isArray(s.fixed)) {
    for (const o of unpaidOccs(s.fixed, refKey)) {
      if (!o || num(o.amount) <= 0 || seenFixedIds[o.id]) continue;
      seenFixedIds[o.id] = true;
      dated.push({ kind: 'fixed', name: o.fixedName || '', amount: num(o.amount), due: o.dueDate || null, id: o.id, overdue: !!(o.dueDate && o.dueDate < refDateStr) });
    }
    for (const o of occsForRange(s.fixed, refKey, endKey)) {
      if (!o || o.status !== 'unpaid' || num(o.amount) <= 0 || seenFixedIds[o.id]) continue;
      seenFixedIds[o.id] = true;
      dated.push({ kind: 'fixed', name: o.fixedName || '', amount: num(o.amount), due: o.dueDate || null, id: o.id, overdue: false });
    }
  }
  const undated = [];
  const beyondHorizon = [];
  if (Array.isArray(s.preorders)) {
    for (const p of s.preorders) {
      if (!p || isCancelledPo(p)) continue;
      const pending = Math.max(0, num(p.total) - num(p.paid));
      if (pending <= 0) continue;
      const due = (typeof p.due === 'string' && p.due) ? p.due : null;
      if (!due || !isValidDateStrLocal(due)) {
        undated.push({ kind: 'preorder', name: p.name || '', amount: pending, due: null, id: p.id, overdue: false });
      } else if (due > horizonEndDate) {
        beyondHorizon.push({ kind: 'preorder', name: p.name || '', amount: pending, due: due, id: p.id, overdue: false });
      } else {
        dated.push({ kind: 'preorder', name: p.name || '', amount: pending, due: due, id: p.id, overdue: due < refDateStr });
      }
    }
  }
  /* 未來已知收入：只計 date 在起點之後、期間內的收入交易；轉帳絕不計入；
     過去收入已反映於實際餘額，絕不重複計入。 */
  if (Array.isArray(txs)) {
    for (const t of txs) {
      if (!t || t.type !== 'income' || !isValidDateStrLocal(t.date)) continue;
      if (t.date <= refDateStr || t.date > horizonEndDate) continue;
      if (!Number.isInteger(t.amount) || t.amount <= 0) continue;
      dated.push({ kind: 'income', name: (t.note || t.category || '未來收入'), amount: t.amount, due: t.date, id: t.id, overdue: false });
    }
  }
  dated.sort((a, b) => {
    if (a.due && b.due) return a.due.localeCompare(b.due);
    if (a.due) return -1;
    if (b.due) return 1;
    return 0;
  });
  undated.sort((a, b) => b.amount - a.amount);
  beyondHorizon.sort((a, b) => (a.due || '').localeCompare(b.due || ''));

  /* 逐月分組：逾期項目歸入第一個月（refKey）。 */
  const itemsByMonth = [];
  let cumIncome = 0, cumOutflow = 0;
  for (let i = 0; i < months; i++) {
    const key = addMonthsFn(refKey, i);
    const monthItems = dated.filter(it => {
      if (!it.due) return false;
      const k = it.due.slice(0, 7);
      return i === 0 ? (k <= key) : (k === key);
    });
    const income = monthItems.filter(it => it.kind === 'income').reduce((s2, it) => s2 + it.amount, 0);
    const fixedTotal = monthItems.filter(it => it.kind === 'fixed').reduce((s2, it) => s2 + it.amount, 0);
    const preorderTotal = monthItems.filter(it => it.kind === 'preorder').reduce((s2, it) => s2 + it.amount, 0);
    const outflow = fixedTotal + preorderTotal;
    cumIncome += income;
    cumOutflow += outflow;
    itemsByMonth.push({
      period: key, items: monthItems, income: income, fixedTotal: fixedTotal,
      preorderTotal: preorderTotal, outflow: outflow, net: income - outflow,
      projectedEnd: isSet ? (startingBalance + cumIncome - cumOutflow) : null,
    });
  }
  const incomeTotal = dated.filter(it => it.kind === 'income').reduce((s2, it) => s2 + it.amount, 0);
  const fixedTotalAll = dated.filter(it => it.kind === 'fixed').reduce((s2, it) => s2 + it.amount, 0);
  const preorderTotalAll = dated.filter(it => it.kind === 'preorder').reduce((s2, it) => s2 + it.amount, 0);
  const obligationsTotal = fixedTotalAll + preorderTotalAll;
  const projectedEnd = isSet ? (startingBalance + incomeTotal - obligationsTotal) : null;

  /* 預留：分開列示，不計入現金流出（預留是資金分配，不是未來支出）。 */
  const reserves = Array.isArray(s.reserves) ? s.reserves : [];
  const rsSum = reserveSumFn(reserves, txs);
  const reserveItems = (rsSum.items || []).map(it => ({
    id: it.id, kind: it.kind, name: it.name, amount: it.amount, used: it.used,
    remaining: it.remaining, enabled: it.enabled,
  }));

  const undatedTotal = undated.reduce((s2, it) => s2 + it.amount, 0);
  const beyondTotal = beyondHorizon.reduce((s2, it) => s2 + it.amount, 0);
  const assumptions = [
    '預測起點為截至 ' + refDateStr + ' 的當前實際餘額（帳戶餘額合計）' + (isSet ? ' NT$ ' + startingBalance : '（尚未設定）') + '；已付交易已反映於餘額，不重複扣除；未來日期交易不計入起點。',
    '預測期間為 ' + periodLabel + '；只列入期間內到期的已知項目。',
    '未來已知收入只計已記入的未來日期收入交易；轉帳不計入收入或支出。',
    '預留剩餘合計 NT$ ' + rsSum.reserveRemainingTotal + ' 為資金分配，另列顯示，不計入現金流出。',
    '固定支出以目前項目與金額推算；未來新增、修改或停用不計入本次預測。',
  ];
  const unknowns = [
    '未估計薪資收入（無固定薪資排程資料）。',
    '未估計投資報酬。',
    '未估計未列入的日常支出（僅列已知固定支出與預購尾款）。',
  ];
  if (undated.length > 0) unknowns.push('無期限預購尾款 ' + undated.length + ' 筆、合計 NT$ ' + undatedTotal + ' 未排入預測餘額（無到期日，無法排定月份）。');
  if (beyondHorizon.length > 0) unknowns.push('超出預測期間的預購尾款 ' + beyondHorizon.length + ' 筆、合計 NT$ ' + beyondTotal + ' 未排入本期預測餘額。');
  if (!isSet) unknowns.push('尚未設定帳戶，無法計算預測餘額（絕不假設為零餘額）。');

  return {
    ok: true, error: null,
    forecast: {
      months: months, refKey: refKey, endKey: endKey, refDateStr: refDateStr,
      horizonEndDate: horizonEndDate, periodLabel: periodLabel,
      isSet: isSet, startingBalance: startingBalance,
      items: dated, itemsByMonth: itemsByMonth,
      undated: undated, undatedTotal: undatedTotal,
      beyondHorizon: beyondHorizon, beyondTotal: beyondTotal,
      totals: {
        incomeTotal: incomeTotal, fixedTotal: fixedTotalAll, preorderTotal: preorderTotalAll,
        obligationsTotal: obligationsTotal, projectedEnd: projectedEnd,
      },
      reserves: {
        remainingTotal: rsSum.reserveRemainingTotal, items: reserveItems,
        note: '預留為資金分配，不計入現金流出；預測餘額不扣除預留。',
      },
      assumptions: assumptions, unknowns: unknowns,
    },
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    upcomingObligations: upcomingObligations,
    projectedBalance: projectedBalance,
    undatedObligations: undatedObligations,
    FORECAST_HORIZONS: FORECAST_HORIZONS,
    validateForecastMonths: validateForecastMonths,
    buildForecast: buildForecast,
  };
}
