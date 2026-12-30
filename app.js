/* PERSONAL SYSTEM V0.16.0 — js/ui/app.js — 瀏覽器層（渲染＋事件接線）
   自 V0.6.20 app.js 瀏覽器層搬移；V0.7.0 新增保養完整 CRUD（編輯／刪除／搜尋／
   篩選／排序／統計）、車輛里程編輯、下次保養提醒徽章、記帳連結欄位。
   V0.8.0 新增預購完整 CRUD（編輯／刪除／取消／搜尋／篩選／排序／統計）、
   付款事件與退款事件（新增／編輯／刪除，paid 與事件加總同步）、舊已付金額
   啟動遷移為明示歷史付款事件、連結記帳刪除前阻止。
   V0.9.0 新增帳戶管理（新增／編輯／停用／刪除）、記帳編輯與轉帳（單筆原子
   紀錄）、交易來源連結、歷史查詢（搜尋／篩選／排序）與月／年／自訂區間統計。
   V0.10.0 新增固定支出期數模型（項目 CRUD、期數付款連結記帳／跳過／恢復、
   舊版項目啟動升級）、預留 CRUD 與使用量（明示連結交易計算）、首頁／財務頁
   資金分配摘要由真實資料層計算（統計期間可選：本月／今年／全部期間）。
   V0.11.0 新增未來預測檢視（1／3／6 個月、按月分組、無期限另列、預留分開列示）
   與跨模組連結確認 UI（預購付款帳戶改選真實帳戶、連結／修改／刪除皆經確認對話框
   並以明確同步策略執行，絕不靜默解除連結）。
   V0.12.0 新增月份工具純函式接線（monthCopyText）、分類管理（設定頁新增／改名／
   停用／刪除，改名同步更新交易、被引用者不可刪除）與金額隱藏覆蓋補齊（預測逐月
   標題、帳戶期初、預購付款／退款事件、連結記帳選項文字、固定期數選項、圖表圖例
   百分比皆依隱藏設定處理；確認對話框與 toast 因屬使用者當下確認自身輸入的
   金額，不納入隱藏範圍，見 CHANGELOG 保守決策）。
   V0.13.0 新增備份還原完整接線：還原預覽摘要改由 js/domain/backup.js 的
   backupSummary 產生（全部 8 個集合筆數）並以 inspectBackup 顯示警告（較新版本
   備份、未知欄位、未來匯出時間、不可信 HTML 樣式）；匯入解析改由 parseBackupJson
   執行（無效 JSON 即拒絕，資料不變）；確認還原與復原改走資料層單一路徑
   restoreFromBackup／undoRestore（先驗證、再保存還原前快照、再經 tryCommit 提交；
   任一步失敗皆保留原資料，絕不顯示成功）。取消還原只關閉預覽，不寫入任何資料。
   本檔只做 DOM 工作：所有使用者／匯入文字經 textContent 寫入（靜態 SVG 字形
   與既有 innerHTML 還原路徑除外，見 TEST_REPORT）；所有寫入皆經資料層
   commitDraft → tryCommit。UI 不直接讀寫 localStorage：模式偏好、舊鍵原樣備份、
   還原前快照、備份還原等儲存操作皆為 js/storage.js 的函式（storageGet／storageSet／
   backupLegacyKeysRaw／saveMode／savePrerestore／restoreFromBackup／undoRestore），本檔呼叫時傳入 localStorage。
   依賴由 index.html 以傳統 <script> 依序載入：storage → domain → ui/digits → 本檔。 */

/* V0.12.0：預設分類改由分類集合（snapshot.categories，見 js/domain/categories.js
   的 DEFAULT_CATEGORIES 與 js/storage.js 的 defaultCategorySeed）提供；
   既有寫死的支出／收入分類常數已移除，記帳分類下拉由 setCats() 依分類集合重建。 */

const currentMode = 'live';
let state = blankSnapshot('live');
let txs = [], accounts = [], fixed = [], reserves = [], pos = [], mts = [], vehicles = [], categories = [];
/* V0.10.0：統計期間（month 本月／year 今年／all 全部期間），首頁與財務頁共用。 */
let summaryPeriod = 'month';
/* V0.10.0 固定支出／預留頁狀態：編輯中項目 ID（null 為新增模式）、提交守衛。 */
let fxEditingId = null;
let fxSubmitting = false;
let fxPaySubmitting = false;
let rsEditingId = null;
let rsSubmitting = false;
/* V0.9.0 記帳頁狀態：編輯中交易 ID（null 為新增模式）、帳戶編輯 ID、篩選條件。 */
let txEditingId = null;
let txSubmitting = false;
let accEditingId = null;
let accSubmitting = false;
let txFilter = { q: '', type: 'all', category: 'all', account: 'all', from: '', to: '', sort: 'date-desc' };
/* V0.9.0：記帳表單目前類型（expense／income／transfer），供表單載入／提交共用。 */
let curType = 'expense';
let pendingRestore = null; // 待確認的還原備份物件
/* V0.7.0 保養頁狀態：編輯中紀錄 ID（null 為新增模式）、篩選條件。 */
let mtEditingId = null;
let mtSubmitting = false;
let mtFilter = { q: '', cat: 'all', vehicleId: 'all', from: '', to: '', sort: 'date-desc' };
/* V0.8.0 預購頁狀態：編輯中預購 ID（null 為新增模式）、篩選條件、付款事件編輯狀態。 */
let poEditingId = null;
let poSubmitting = false;
let poFilter = { q: '', pay: 'all', ship: 'all', from: '', to: '', sort: 'orderDate-desc', chip: 'all' };
let poPayEditing = null; // {preorderId, eventId}，null 為新增付款模式
/* V0.11.0：預測期間（1／3／6 個月，預設 3 個月）、預購付款提交守衛。 */
let fcHorizon = 3;
let poPaySubmitting = false;
/* V0.12.0：分類新增提交守衛。 */
let catSubmitting = false;

function syncFromState() {
  txs = state.transactions; accounts = Array.isArray(state.accounts) ? state.accounts : [];
  fixed = state.fixed; reserves = Array.isArray(state.reserves) ? state.reserves : [];
  pos = state.preorders; mts = state.maintenance;
  vehicles = Array.isArray(state.vehicles) ? state.vehicles : [];
  /* V0.12.0：V0.11.0 舊快照缺少 categories 時以預設分類看待（記憶體內），
     啟動遷移 migrateCategoriesDefaults() 會再經 tryCommit 寫回。 */
  categories = Array.isArray(state.categories) ? state.categories : defaultCategories();
}
function accountName(id) {
  if (!id) return '未指定帳戶';
  const a = accounts.find(x => x.id === id);
  return a ? a.name : '帳戶不存在';
}

/* 安全 DOM 小工具：所有使用者／匯入文字一律經 textContent 寫入，永不經 innerHTML。 */
function el(tag, opts, children) {
  const node = document.createElement(tag);
  if (opts) {
    if (opts.text !== undefined) node.textContent = opts.text;
    if (opts.cls) node.className = opts.cls;
    if (opts.dataset) for (const k of Object.keys(opts.dataset)) node.dataset[k] = String(opts.dataset[k]);
    if (opts.attrs) for (const k of Object.keys(opts.attrs)) node.setAttribute(k, opts.attrs[k]);
    if (opts.style) node.setAttribute('style', opts.style);
  }
  if (children) for (const c of children) if (c) node.appendChild(c);
  return node;
}

function downloadLedger(data,fileName){
  const href=URL.createObjectURL(new Blob([data],{type:'application/json'}));
  const a=document.createElement('a');a.href=href;a.download=fileName;a.click();
  setTimeout(()=>URL.revokeObjectURL(href),3000);
}
async function launchLedger() {
  const $ = s => document.querySelector(s);
  const fmt = n => new Intl.NumberFormat('zh-Hant-TW').format(n);
  const modeLabel = m => (m === 'live' ? '正式模式' : '示範模式');

  function toast(m) {
    const t = $('#toast'); t.textContent = m; t.hidden = false;
    clearTimeout(t._h); t._h = setTimeout(() => { t.hidden = true; }, 2200);
  }
  function toastError(m) {
    const t = $('#toast'); t.textContent = m; t.hidden = false;
    clearTimeout(t._h); t._h = setTimeout(() => { t.hidden = true; }, 4000);
  }

  /* 單一提交入口：驗證＋寫入皆成功才更新記憶體與畫面；失敗明確提示並保留舊資料。 */
  async function commitDraft(draft) {
    // Only tagged postings affect savings. Apply the net change once in the same snapshot.
    let balance=BigInt(draft.settings.savings??0);
    for(const t of state.transactions)if(t.savingsDeposit)balance-=BigInt(t.amount);
    for(const t of draft.transactions)if(t.savingsDeposit){
      if(!Number.isSafeInteger(t.amount)){toastError('請輸入有效的存入金額');return false;}
      balance+=BigInt(t.amount);
    }
    if(balance<0n || balance>BigInt(Number.MAX_SAFE_INTEGER)){
      toastError(balance<0n?'儲蓄餘額不足以撤回這筆存入，請先確認手動校正的餘額。':'儲蓄金額超出範圍');return false;
    }
    if(balance!==BigInt(draft.settings.savings??0))draft.settings.savings=Number(balance);
    const res = await Vault.transaction(store=>tryCommit(store, snapshotKey(currentMode), draft, state));
    if (!res.ok) { toastError('儲存失敗：' + res.error + '，資料未變更'); return false; }
    state = res.snapshot;
    syncFromState();
    return true;
  }
  function draftClone() { return JSON.parse(JSON.stringify(state)); }

  /* ---- 安全渲染 ---- */
  function renderCoreNum() {
    const elm = document.getElementById('coreNum'); if (!elm) return;
    if (elm.dataset.unset === '1') {
      // 未設定（無帳戶）：以明確文字取代，不渲染 C 款 SVG 數字、不假設零餘額。
      elm.innerHTML = '<span class="unset-text">尚未設定</span>';
      elm.setAttribute('aria-label', '預估可自由使用額度尚未設定');
      return;
    }
    const v = parseFloat(elm.dataset.amount) || 0;
    elm.innerHTML = cNumSVG(v); // 僅數字產生的靜態 SVG，無使用者文字
    // 金額隱藏時 aria-label 亦不可透露金額（視覺隱私；非加密）。
    elm.setAttribute('aria-label', state.settings.hide
      ? '預估可自由使用額度（金額已隱藏）'
      : '預估可自由使用額度 ' + new Intl.NumberFormat('zh-Hant-TW').format(v) + ' 元');
  }

  /* ---- V0.10.0 資金分配摘要（由真實資料層計算，非寫死數字） ----
     實際餘額＝納入帳戶餘額合計（無帳戶時為未設定，絕不假設為零）；
     未付固定＝統計期間內未付期數合計；未付預購＝全部未取消預購尾款；
     尚未使用預留＝統計期間內啟用預留的剩餘合計；
     自由＝實際 − 未付固定 − 未付預購 − 尚未使用預留（可為負）。
     比例只在餘額 > 0 時顯示；餘額 ≤ 0 或未設定時隱藏分配條與圖例。 */
  function currentAllocation() {
    const range = periodRange(summaryPeriod, new Date());
    const actual = accounts.length === 0 ? null : totalAccountBalance(accounts, txs);
    const fromKey = range.from ? range.from.slice(0, 7) : null;
    const toKey = range.to ? range.to.slice(0, 7) : null;
    let fixedUnpaid;
    if (summaryPeriod === 'all') {
      /* 全部期間：自最早項目起始月起，至最晚結束月（無結束日者以今月＋11 個月為界）。 */
      let start = null, end = null;
      const nowKey = localMonthKey(new Date());
      for (const f of fixed) {
        const n = normalizeFixedItem(f);
        if (!n) continue;
        const s = n.startDate ? n.startDate.slice(0, 7) : nowKey;
        const e = n.endDate ? n.endDate.slice(0, 7) : addMonths(nowKey, 11);
        if (!start || s < start) start = s;
        if (!end || e > end) end = e;
      }
      fixedUnpaid = (start && end) ? unpaidFixedTotalForRange(fixed, start, end) : 0;
    } else {
      fixedUnpaid = unpaidFixedTotalForRange(fixed, fromKey, toKey);
    }
    const preorderPending = preorderPendingTotal(pos);
    const inRange = reserves.filter(r => r && periodKeyInRange(r.period, range));
    const rsSum = reserveSummary(inRange, txs);
    const alloc = computeAllocation({
      actualBalance: actual, fixedUnpaid: fixedUnpaid,
      preorderPending: preorderPending, reserveRemainingTotal: rsSum.reserveRemainingTotal,
    });
    return { range: range, alloc: alloc, rsSum: rsSum, monthSpent: monthSpentTotal(txs, new Date()) };
  }
  function setAmountText(elm, value) {
    if (!elm) return;
    /* 動態數字更新時清除舊的 live 遮罩備份，避免切回示範模式時還原 stale 文字。 */
    delete elm.dataset.origText;
    delete elm.dataset.origAmount;
    if (value === null || value === undefined) {
      elm.textContent = '尚未設定';
      elm.removeAttribute('data-amount');
    } else {
      elm.textContent = 'NT$ ' + fmt(value);
      elm.dataset.amount = value;
    }
  }
  function renderHomeSummary() {
    const s = currentAllocation();
    const coreNum = document.getElementById('coreNum');
    if (coreNum) {
      if (s.alloc.isSet) { delete coreNum.dataset.unset; coreNum.dataset.amount = s.alloc.freeAmount; }
      else coreNum.dataset.unset = '1';
    }
    setAmountText(document.getElementById('homeActual'), s.alloc.actualBalance);
    setAmountText(document.getElementById('homeSpent'), s.monthSpent);
    setAmountText(document.getElementById('homeFixedUnpaid'), s.alloc.fixedUnpaid);
    setAmountText(document.getElementById('homePreorderPending'), s.alloc.preorderPending);
    const living = s.rsSum.items.find(i => i.kind === 'living' && i.enabled);
    const savings = s.rsSum.items.find(i => i.kind === 'savings' && i.enabled);
    const note = document.getElementById('homeAllocNote');
    if (note) {
      delete note.dataset.origHtml;
      note.textContent = '';
      note.appendChild(document.createTextNode('目前資金為已扣除歷史支出後的現有餘額；本月已支出僅作統計展示，不重複扣除。預留生活費 '));
      const lv = document.createElement('span');
      lv.id = 'homeLiving';
      lv.textContent = living ? 'NT$ ' + fmt(living.remaining) : 'NT$ 0';
      if (living) lv.dataset.amount = living.remaining;
      note.appendChild(lv);
      note.appendChild(document.createTextNode(' ／預留儲蓄 '));
      const sv = document.createElement('span');
      sv.id = 'homeSavings';
      sv.textContent = savings ? 'NT$ ' + fmt(savings.remaining) : 'NT$ 0';
      if (savings) sv.dataset.amount = savings.remaining;
      note.appendChild(sv);
      note.appendChild(document.createTextNode('。'));
    }
    const label = document.getElementById('homePeriodLabel');
    if (label) label.textContent = '統計期間：' + s.range.label;
    const hp = document.getElementById('homePeriod');
    if (hp) hp.value = summaryPeriod;
    const fp = document.getElementById('finPeriod');
    if (fp) fp.value = summaryPeriod;
    /* 分配條與圖例：只在已設定且餘額 > 0 時顯示；比例以實際餘額為分母。 */
    const allocBar = document.querySelector('.alloc');
    const legend = document.querySelector('.alloc-legend');
    const allocEmpty = document.getElementById('allocEmpty');
    const showProp = s.alloc.isSet && s.alloc.showProportion;
    if (allocBar) allocBar.hidden = !showProp;
    if (legend) legend.hidden = !showProp;
    if (allocEmpty) allocEmpty.hidden = !(currentMode === 'live' && !s.alloc.isSet);
    if (showProp) {
      const a = s.alloc.actualBalance;
      const pct = v => Math.max(0, Math.min(100, (v / a) * 100));
      const segs = document.querySelectorAll('.alloc-seg');
      const vals = [s.alloc.fixedUnpaid, s.alloc.preorderPending,
        living ? living.remaining : 0, savings ? savings.remaining : 0, s.alloc.freeAmount];
      segs.forEach((seg, i) => { seg.style.width = pct(vals[i]).toFixed(1) + '%'; });
      const legendSpans = document.querySelectorAll('.alloc-legend span');
      const labels = ['固定待繳', '預購待付', '生活預留', '儲蓄預留', '自由額度'];
      legendSpans.forEach((sp, i) => {
        sp.textContent = '';
        const dot = document.createElement('i');
        dot.className = 'dot ' + ['fixed', 'preorder', 'living', 'saving', 'free'][i];
        sp.appendChild(dot);
        /* V0.12.0：圖表標籤納入金額隱藏——隱藏時只顯示項目名稱，不顯示
           由金額算出的百分比（分配條本身的視覺寬度為比例示意，不另行遮蔽，見 CHANGELOG）。 */
        sp.appendChild(document.createTextNode(state.settings.hide ? labels[i] : labels[i] + ' ' + pct(vals[i]).toFixed(1) + '%'));
      });
    }
    renderCoreNum();
  }
  function renderSavingsBalance(){
    const label=state.settings.hide?'••••':'NT$ '+fmt(state.settings.savings??0);
    $('#fundSavings').textContent=label;
    setAmountText($('#savingTotal'),state.settings.savings??0);
    if(state.settings.hide)$('#savingTotal').textContent=label;
  }
  function renderFinanceSummary() {
    renderSavingsBalance();
    const s = currentAllocation();
    setAmountText(document.getElementById('finActual'), s.alloc.actualBalance);
    setAmountText($('#finFixed'), s.alloc.fixedUnpaid);
    setAmountText($('#finOrders'), s.alloc.preorderPending);
    setAmountText(document.getElementById('finReserves'), s.alloc.reserveRemainingTotal);
    setAmountText(document.getElementById('finFree'), s.alloc.freeAmount);
    const label = document.getElementById('finPeriodLabel');
    if (label) label.textContent = s.range.from && s.range.to ? s.range.from + ' 至 ' + s.range.to : s.range.label;
    const fp = document.getElementById('finPeriod');
    if (fp) fp.value = summaryPeriod;
    renderForecast();
  }

  /* ---- V0.11.0 未來預測檢視（財務頁；1／3／6 個月測試視圖） ----
     由 buildForecast 純函式計算：按月分組、有期限項目依日期升序、無期限與超出
     期間者另列、預留分開列示；假設與未知項目明示。金額以 data-amount 呈現，
     沿用既有金額隱藏機制。 */
  function renderForecast() {
    const panel = document.getElementById('fcPanel');
    if (!panel) return;
    const btns = panel.querySelectorAll('[data-fc-horizon]');
    btns.forEach(b => b.classList.toggle('active', Number(b.dataset.fcHorizon) === fcHorizon));
    const assumptionsEl = document.getElementById('fcAssumptions');
    const summaryEl = document.getElementById('fcSummary');
    const monthsEl = document.getElementById('fcMonths');
    const undatedEl = document.getElementById('fcUndated');
    const res = buildForecast({ transactions: txs, accounts: accounts, fixed: fixed, reserves: reserves, preorders: pos }, { months: fcHorizon, refDate: new Date() });
    if (!res.ok) {
      if (assumptionsEl) assumptionsEl.textContent = '預測失敗：' + res.error;
      if (summaryEl) summaryEl.textContent = '';
      if (monthsEl) monthsEl.textContent = '';
      if (undatedEl) undatedEl.textContent = '';
      return;
    }
    const f = res.forecast;
    const fcRow = (label, val) => {
      const r = el('div', { cls: 'fc-row' });
      r.appendChild(el('small', { text: label }));
      if (val === null || val === undefined) r.appendChild(el('strong', { text: '尚未設定' }));
      else r.appendChild(el('strong', { dataset: { amount: val }, text: 'NT$ ' + fmt(val) }));
      return r;
    };
    if (assumptionsEl) assumptionsEl.textContent = '期間：' + f.periodLabel + '。' + f.assumptions[0] + ' ' + f.assumptions[2];
    if (summaryEl) {
      summaryEl.textContent = '';
      summaryEl.appendChild(fcRow('預測起點（當前實際餘額）', f.startingBalance));
      summaryEl.appendChild(fcRow('期間內已知收入', f.totals.incomeTotal));
      summaryEl.appendChild(fcRow('期間內已知支出（固定＋預購尾款）', f.totals.obligationsTotal));
      summaryEl.appendChild(fcRow('預測期末餘額', f.totals.projectedEnd));
      summaryEl.appendChild(fcRow('預留剩餘合計（另列，不計入現金流出）', f.reserves.remainingTotal));
    }
    if (monthsEl) {
      monthsEl.textContent = '';
      for (const m of f.itemsByMonth) {
        const box = el('div', { cls: 'fc-month' });
        /* V0.12.0：逐月標題的收入／支出／月底預測改以 data-amount 金額 span 呈現，
           納入金額隱藏（先前為純文字，隱藏時仍會洩漏金額）。 */
        const head = el('b');
        head.appendChild(document.createTextNode(m.period + '（收入 '));
        head.appendChild(el('span', { dataset: { amount: m.income }, text: 'NT$ ' + fmt(m.income) }));
        head.appendChild(document.createTextNode('／支出 '));
        head.appendChild(el('span', { dataset: { amount: m.outflow }, text: 'NT$ ' + fmt(m.outflow) }));
        head.appendChild(document.createTextNode('／月底預測 '));
        if (m.projectedEnd === null) head.appendChild(document.createTextNode('尚未設定'));
        else head.appendChild(el('span', { dataset: { amount: m.projectedEnd }, text: 'NT$ ' + fmt(m.projectedEnd) }));
        head.appendChild(document.createTextNode('）'));
        box.appendChild(head);
        if (m.items.length === 0) box.appendChild(el('p', { cls: 'empty', text: '本月無已知項目。' }));
        for (const it of m.items) {
          const r = el('div', { cls: 'fc-row' });
          const kindLabel = it.kind === 'fixed' ? '固定支出' : it.kind === 'preorder' ? '預購尾款' : '未來收入';
          r.appendChild(el('small', { text: (it.due || '—') + ' · ' + kindLabel + ' · ' + it.name + (it.overdue ? '（逾期）' : '') }));
          r.appendChild(el('strong', { dataset: { amount: it.amount }, text: (it.kind === 'income' ? '+' : '−') + ' NT$ ' + fmt(it.amount) }));
          box.appendChild(r);
        }
        monthsEl.appendChild(box);
      }
    }
    if (undatedEl) {
      undatedEl.textContent = '';
      if (f.undated.length > 0) {
        undatedEl.appendChild(el('b', { text: '無期限預購尾款（另列，不排入預測餘額）：' }));
        for (const it of f.undated) undatedEl.appendChild(fcRow(it.name, it.amount));
      }
      if (f.beyondHorizon.length > 0) {
        undatedEl.appendChild(el('b', { text: '超出預測期間的預購尾款（另列，不排入本期預測餘額）：' }));
        for (const it of f.beyondHorizon) {
          const r = el('div', { cls: 'fc-row' });
          r.appendChild(el('small', { text: (it.due || '—') + ' · ' + it.name }));
          r.appendChild(el('strong', { dataset: { amount: it.amount }, text: 'NT$ ' + fmt(it.amount) }));
          undatedEl.appendChild(r);
        }
      }
      undatedEl.appendChild(el('p', { cls: 'fc-note', text: '未知項目：' + f.unknowns.join(' ') }));
    }
  }

  async function copyText(txt, label) {
    let clipboardOk = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(txt);
        clipboardOk = true;
      }
    } catch (e) { clipboardOk = false; }
    if (clipboardOk) { toast('已複製 ' + label); return; }
    const ta = document.createElement('textarea'); ta.value = txt; document.body.appendChild(ta); ta.select();
    let execOk = false;
    try { execOk = Boolean(document.execCommand('copy')); } catch (e) { execOk = false; }
    ta.remove();
    // fallback 回傳 false 時絕不可顯示成功 toast。
    const r = copyOutcome(false, execOk);
    if (r.ok) toast('已複製 ' + label);
    else toastError('複製失敗，請手動複製');
  }

  function amountSpan(amount, cls) {
    return el('span', { cls: cls || '', dataset: { amount: amount }, text: 'NT$ ' + fmt(amount) });
  }

  /* V0.12.0：連結記帳下拉選項文字。金額隱藏時不顯示金額（<option> 文字無法
     以 data-amount CSS 遮罩，故依設定省略金額部分；其餘狀態顯示完整資訊）。 */
  function txOptionLabel(t) {
    const sign = t.type === 'income' ? '+' : '−';
    if (state.settings.hide) return t.date + ' · ' + t.category;
    return t.date + ' · ' + t.category + ' · ' + sign + ' NT$ ' + fmt(t.amount);
  }

  function renderPending() {
    const list = $('#pendingList');
    list.textContent = '';
    const pending = pos.filter(p => !isCancelled(p) && preorderPending(p)>0)
      .sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999'));
    for (const p of pending.slice(0,3)) {
      list.appendChild(el('div',{cls:'row'},[
        el('div',null,[el('b',{text:p.name}),el('small',{text:p.due || '未設付款期限'})]),
        amountSpan(preorderPending(p),'num warn')
      ]));
    }
    if (!pending.length) list.textContent='目前沒有待付預購';
  }

  /* ---- V0.10.0 固定支出：本期期數（付款／跳過／恢復） ---- */
  function fxCycleLabel(f) {
    const n = normalizeFixedItem(f);
    if (!n) return '';
    if (n.cycle === 'monthly') return '每月 ' + n.dueDay + ' 日';
    if (n.cycle === 'yearly') return '每年 ' + n.dueMonth + ' 月 ' + n.dueDay + ' 日';
    return '單次 ' + (n.dueDate || '');
  }
  function renderFixed() {
    const list = $('#fixedList');
    list.textContent = '';
    const range = periodRange(summaryPeriod, new Date());
    const fromKey = range.from ? range.from.slice(0, 7) : null;
    const toKey = range.to ? range.to.slice(0, 7) : null;
    let occs;
    if (summaryPeriod === 'all') {
      const nowKey = localMonthKey(new Date());
      let start = null, end = null;
      for (const f of fixed) {
        const n = normalizeFixedItem(f);
        if (!n) continue;
        const s = n.startDate ? n.startDate.slice(0, 7) : nowKey;
        const e = n.endDate ? n.endDate.slice(0, 7) : addMonths(nowKey, 11);
        if (!start || s < start) start = s;
        if (!end || e > end) end = e;
      }
      occs = (start && end) ? occurrencesForRange(fixed, start, end) : [];
    } else {
      occs = occurrencesForRange(fixed, fromKey, toKey);
    }
    if (occs.length === 0) {
      list.appendChild(el('p', { cls: 'empty', text: fixed.length === 0 ? '尚無固定支出項目，請先新增。' : '此統計期間內沒有固定支出期數。' }));
      return;
    }
    for (const o of occs) {
      const small = el('small');
      small.appendChild(document.createTextNode(o.dueDate + ' · ' + fxCycleLabel(findFixedItem(fixed, o.fixedId) || {}) + ' · '));
      small.appendChild(amountSpan(o.amount));
      if (o.linkedTxId) small.appendChild(document.createTextNode(' · 已連結記帳'));
      const left = el('div', null, [el('b', { text: o.fixedName }), small]);
      const right = el('div', { style: 'display:flex;gap:8px;align-items:center' });
      const badgeCls = o.status === 'paid' ? 'ok' : o.status === 'skipped' ? '' : 'warn';
      const badgeTxt = o.status === 'paid' ? '已付' : o.status === 'skipped' ? '已跳過' : '未付';
      right.appendChild(el('span', { cls: 'badge ' + badgeCls, text: badgeTxt }));
      if (o.status === 'unpaid') {
        right.appendChild(el('button', { cls: 'delete-btn', dataset: { fxPay: o.fixedId, fxPeriod: o.period }, attrs: { type: 'button' }, text: '付款' }));
        right.appendChild(el('button', { cls: 'delete-btn', dataset: { fxSkip: o.fixedId, fxPeriod: o.period }, attrs: { type: 'button' }, text: '跳過' }));
      } else {
        right.appendChild(el('button', { cls: 'delete-btn', dataset: { fxUnpay: o.fixedId, fxPeriod: o.period }, attrs: { type: 'button' }, text: '恢復未付' }));
      }
      list.appendChild(el('div', { cls: 'row' }, [left, right]));
    }
  }

  /* ---- V0.10.0 固定支出項目管理（新增／編輯／停用／刪除） ---- */
  function renderFxList() {
    const box = $('#fxList');
    if (!box) return;
    box.textContent = '';
    if (fixed.length === 0) {
      box.appendChild(el('p', { cls: 'empty', text: currentMode === 'live' ? '尚未設定 — 正式模式尚未設定任何固定支出。' : '尚無固定支出項目。' }));
      return;
    }
    for (const f of fixed) {
      const n = normalizeFixedItem(f);
      const small = el('small');
      small.appendChild(document.createTextNode(fxCycleLabel(f) + ' · '));
      small.appendChild(amountSpan(f.amount));
      if (n.startDate || n.endDate) small.appendChild(document.createTextNode(' · ' + (n.startDate || '—') + ' ～ ' + (n.endDate || '—')));
      const left = el('div', null, [el('b', { text: f.name + (f.enabled === false ? '（已停用）' : '') }), small]);
      const right = el('div', { style: 'display:flex;gap:8px;align-items:center' }, [
        el('button', { cls: 'delete-btn', dataset: { fxEdit: f.id }, attrs: { type: 'button' }, text: '編輯' }),
        el('button', { cls: 'delete-btn', dataset: { fxToggle: f.id }, attrs: { type: 'button' }, text: f.enabled === false ? '啟用' : '停用' }),
        el('button', { cls: 'delete-btn', dataset: { fxDel: f.id }, attrs: { type: 'button' }, text: '刪除' }),
      ]);
      box.appendChild(el('div', { cls: 'row' }, [left, right]));
    }
  }

  /* ---- V0.10.0 預留管理（新增／編輯／停用／刪除；使用量由明示連結交易計算） ---- */
  function renderReserves() {
    const box = $('#rsList');
    if (!box) return;
    box.textContent = '';
    if (reserves.length === 0) {
      box.appendChild(el('p', { cls: 'empty', text: currentMode === 'live' ? '尚未設定 — 正式模式尚未設定任何預留。' : '尚無預留項目。' }));
      return;
    }
    const sum = reserveSummary(reserves, txs);
    for (const r of sum.items) {
      const small = el('small');
      small.appendChild(document.createTextNode((RESERVE_KIND_LABELS[r.kind] || r.kind) + ' · 期間 ' + r.period + ' · 已用 '));
      small.appendChild(amountSpan(r.used));
      small.appendChild(document.createTextNode(' · 剩餘 '));
      small.appendChild(amountSpan(r.remaining));
      const left = el('div', null, [el('b', { text: r.name + (r.enabled ? '' : '（已停用）') }), small]);
      const right = el('div', { style: 'display:flex;gap:8px;align-items:center' }, [
        el('span', { cls: 'amt', dataset: { amount: r.amount }, text: 'NT$ ' + fmt(r.amount) }),
        el('button', { cls: 'delete-btn', dataset: { rsEdit: r.id }, attrs: { type: 'button' }, text: '編輯' }),
        el('button', { cls: 'delete-btn', dataset: { rsToggle: r.id }, attrs: { type: 'button' }, text: r.enabled ? '停用' : '啟用' }),
        el('button', { cls: 'delete-btn', dataset: { rsDel: r.id }, attrs: { type: 'button' }, text: '刪除' }),
      ]);
      box.appendChild(el('div', { cls: 'row' }, [left, right]));
    }
  }

  /* ---- V0.10.0 固定支出／預留表單（新增／編輯共用既有 panel 表單） ---- */
  function refreshFxPayForm() {
    const sel = $('#fxPayOcc');
    if (!sel) return;
    const range = periodRange(summaryPeriod, new Date());
    const fromKey = range.from ? range.from.slice(0, 7) : null;
    const toKey = range.to ? range.to.slice(0, 7) : null;
    const occs = summaryPeriod === 'all'
      ? occurrencesForRange(fixed, localMonthKey(new Date()), addMonths(localMonthKey(new Date()), 11)).filter(o => o.status === 'unpaid')
      : occurrencesForRange(fixed, fromKey, toKey).filter(o => o.status === 'unpaid');
    const prev = sel.value;
    sel.textContent = '';
    if (occs.length === 0) sel.appendChild(el('option', { attrs: { value: '' }, text: '此期間無未付期數' }));
    /* V0.12.0：期數選項文字依金額隱藏設定省略金額（<option> 文字無法以
       data-amount CSS 遮罩）。 */
    for (const o of occs) sel.appendChild(el('option', { attrs: { value: o.fixedId + '|' + o.period }, text: state.settings.hide ? o.fixedName + ' · ' + o.dueDate : o.fixedName + ' · ' + o.dueDate + ' · NT$ ' + fmt(o.amount) }));
    if (prev && occs.some(o => (o.fixedId + '|' + o.period) === prev)) sel.value = prev;
    const acc = $('#fxPayAccount');
    if (acc) {
      const prevAcc = acc.value;
      acc.textContent = '';
      acc.appendChild(el('option', { attrs: { value: '' }, text: '未指定帳戶' }));
      for (const a of accounts) if (a.active !== false) acc.appendChild(el('option', { attrs: { value: a.id }, text: a.name }));
      if (prevAcc && accounts.some(a => a.id === prevAcc && a.active !== false)) acc.value = prevAcc;
    }
    refreshFxPayCategory();
    const amt = $('#fxPayAmount');
    if (amt && sel.value) {
      const occ = occs.find(o => (o.fixedId + '|' + o.period) === sel.value);
      if (occ) amt.value = String(occ.amount);
    }
    const d = $('#fxPayDate');
    if (d && !d.value) d.value = localTodayStr();
  }
  function refreshReserveSelect() {
    const sel = $('#txReserve');
    if (!sel) return;
    const prev = sel.value;
    sel.textContent = '';
    sel.appendChild(el('option', { attrs: { value: '' }, text: '不連結預留' }));
    for (const r of reserves) if (r.enabled !== false) sel.appendChild(el('option', { attrs: { value: r.id }, text: r.name + '（' + r.period + '）' }));
    if (prev && reserves.some(r => r.id === prev && r.enabled !== false)) sel.value = prev;
  }
  function fxCycleRows() {
    const cycle = $('#fxCycle') ? $('#fxCycle').value : 'monthly';
    const dayRow = $('#fxDueDayRow'), monthRow = $('#fxDueMonthRow'), dateRow = $('#fxDueDateRow');
    if (dayRow) dayRow.hidden = cycle === 'once';
    if (monthRow) monthRow.hidden = cycle !== 'yearly';
    if (dateRow) dateRow.hidden = cycle !== 'once';
  }
  function resetFxForm() {
    fxEditingId = null;
    const f = $('#fxForm');
    if (f) f.reset();
    const dd = $('#fxDueDay'); if (dd) dd.value = '1';
    const dm = $('#fxDueMonth'); if (dm) dm.value = '1';
    fxCycleRows();
    const s = $('#fxSubmitBtn'); if (s) s.textContent = '新增固定支出';
    const c = $('#fxCancelEdit'); if (c) c.hidden = true;
    const e = $('#fxError'); if (e) e.hidden = true;
  }
  function loadFxIntoForm(f) {
    const n = normalizeFixedItem(f);
    fxEditingId = f.id;
    $('#fxName').value = n.name || '';
    $('#fxAmount').value = String(n.amount);
    $('#fxCycle').value = n.cycle || 'monthly';
    $('#fxDueDay').value = String(n.dueDay || 1);
    $('#fxDueMonth').value = String(n.dueMonth || 1);
    $('#fxDueDate').value = n.dueDate || '';
    $('#fxStartDate').value = n.startDate || '';
    $('#fxEndDate').value = n.endDate || '';
    fxCycleRows();
    const s = $('#fxSubmitBtn'); if (s) s.textContent = '儲存修改';
    const c = $('#fxCancelEdit'); if (c) c.hidden = false;
    $('#fxForm').scrollIntoView({ block: 'start' });
  }
  function collectFxInput() {
    const amountRaw = $('#fxAmount').value.trim();
    const cycle = $('#fxCycle').value;
    const dueDayRaw = $('#fxDueDay').value.trim();
    const dueMonthRaw = $('#fxDueMonth').value.trim();
    return {
      name: $('#fxName').value,
      amount: amountRaw === '' ? NaN : parseFloat(amountRaw),
      cycle: cycle,
      dueDay: cycle === 'once' ? null : (dueDayRaw === '' ? NaN : parseInt(dueDayRaw, 10)),
      dueMonth: cycle === 'yearly' ? (dueMonthRaw === '' ? NaN : parseInt(dueMonthRaw, 10)) : null,
      dueDate: cycle === 'once' ? $('#fxDueDate').value : '',
      startDate: $('#fxStartDate').value || '',
      endDate: $('#fxEndDate').value || '',
    };
  }
  function resetRsForm() {
    rsEditingId = null;
    const f = $('#rsForm');
    if (f) f.reset();
    const p = $('#rsPeriod'); if (p) p.value = localMonthKey(new Date());
    const s = $('#rsSubmitBtn'); if (s) s.textContent = '新增預留';
    const c = $('#rsCancelEdit'); if (c) c.hidden = true;
    const e = $('#rsError'); if (e) e.hidden = true;
  }
  function loadRsIntoForm(r) {
    rsEditingId = r.id;
    $('#rsKind').value = r.kind || 'custom';
    $('#rsName').value = r.name || '';
    $('#rsAmount').value = String(r.amount);
    $('#rsPeriod').value = r.period || '';
    const s = $('#rsSubmitBtn'); if (s) s.textContent = '儲存修改';
    const c = $('#rsCancelEdit'); if (c) c.hidden = false;
    $('#rsForm').scrollIntoView({ block: 'start' });
  }
  function collectRsInput() {
    const raw = $('#rsAmount').value.trim();
    return {
      kind: $('#rsKind').value,
      name: $('#rsName').value,
      amount: raw === '' ? NaN : parseFloat(raw),
      period: $('#rsPeriod').value || '',
    };
  }

  function renderTx() {
    const list = $('#txList');
    list.textContent = '';
    // 本月收支明細：只顯示本地今年今月的交易；其他月份資料仍保留在快照中。
    const rows = filterTxByLocalMonth([...txs], new Date()).sort((a, b) => b.date.localeCompare(a.date));
    for (const e of rows) {
      const small = el('small');
      const desc = e.date + (e.type === 'transfer'
        ? ' · ' + accountName(e.account) + ' → ' + accountName(e.toAccount)
        : ' · ' + accountName(e.account)) + (e.note ? ' · ' + e.note : '');
      small.appendChild(document.createTextNode(desc));
      const left = el('div', null, [el('b', { text: e.category }), small]);
      const sign = e.type === 'income' ? '+' : e.type === 'transfer' ? '⇄' : '−';
      const amt = el('span', { cls: 'amt ' + (e.type === 'income' ? 'in' : 'out'), dataset: { amount: e.amount }, text: sign + ' NT$ ' + fmt(e.amount) });
      const edit = el('button', { cls: 'delete-btn', dataset: { txEdit: e.id }, attrs: { type: 'button' }, text: '編輯' });
      const del = el('button', { cls: 'delete-btn', dataset: { delTx: e.id }, attrs: { type: 'button' }, text: '刪除' });
      const right = el('div', { style: 'display:flex;gap:8px;align-items:center' }, [amt, edit, del]);
      list.appendChild(el('div', { cls: 'row' }, [left, right]));
    }
    $('#txEmpty').hidden = rows.length > 0;
  }

  /* ---- V0.9.0 帳戶：列表（餘額＝期初＋收入−支出−轉出＋轉入；餘額可負） ---- */
  function renderAccounts() {
    const box = $('#accList');
    if (!box) return;
    box.textContent = '';
    if (accounts.length === 0) {
      box.appendChild(el('p', { cls: 'empty', text: currentMode === 'live' ? '尚未設定 — 正式模式尚未設定任何帳戶。' : '尚無帳戶，請先新增帳戶。' }));
      const total = $('#accTotal');
      if (total) { total.textContent = 'NT$ 0'; total.dataset.amount = 0; }
      return;
    }
    const bals = accountBalances(accounts, txs);
    const total = totalAccountBalance(accounts, txs);
    const totalElm = $('#accTotal');
    if (totalElm) { totalElm.textContent = 'NT$ ' + fmt(total); totalElm.dataset.amount = total; }
    for (const b of bals) {
      const card = el('div', { cls: 'row' });
      /* V0.12.0：期初餘額改以 data-amount 金額 span 呈現，納入金額隱藏
         （先前為純文字，隱藏時仍會洩漏期初餘額）。 */
      const opening = el('small');
      opening.appendChild(document.createTextNode('期初 '));
      opening.appendChild(el('span', { dataset: { amount: b.openingBalance }, text: 'NT$ ' + fmt(b.openingBalance) }));
      opening.appendChild(document.createTextNode(' · 生效日 ' + b.effectiveDate));
      const left = el('div', null, [
        el('b', { text: b.name + (b.active ? '' : '（已停用）') }),
        opening,
      ]);
      const right = el('div', { style: 'display:flex;gap:8px;align-items:center' }, [
        el('span', { cls: 'amt', dataset: { amount: b.balance }, text: 'NT$ ' + fmt(b.balance) }),
        el('button', { cls: 'delete-btn', dataset: { accEdit: b.id }, attrs: { type: 'button' }, text: '編輯' }),
        el('button', { cls: 'delete-btn', dataset: { accToggle: b.id }, attrs: { type: 'button' }, text: b.active ? '停用' : '啟用' }),
        el('button', { cls: 'delete-btn', dataset: { accDel: b.id }, attrs: { type: 'button' }, text: '刪除' }),
      ]);
      card.appendChild(left);
      card.appendChild(right);
      box.appendChild(card);
    }
  }

  /* ---- V0.9.0 記帳統計：月／年／自訂區間（轉帳不計收入支出） ---- */
  function renderTxStats() {
    const box = $('#txStats');
    if (!box) return;
    box.textContent = '';
    const st = txStats(txs, { from: txFilter.from || null, to: txFilter.to || null });
    const mkRow = (label, val, isAmount) => {
      const row = el('div', { cls: 'tx-stat-row' });
      row.appendChild(el('span', { text: label }));
      if (isAmount) row.appendChild(el('strong', { dataset: { amount: val }, text: '$' + fmt(val) }));
      else row.appendChild(el('strong', { text: String(val) }));
      return row;
    };
    const rangeLabel = (txFilter.from || txFilter.to)
      ? '自訂區間 ' + (txFilter.from || '—') + ' ～ ' + (txFilter.to || '—')
      : '全部期間';
    box.appendChild(mkRow('統計區間', rangeLabel, false));
    box.appendChild(mkRow('收入合計（' + st.incomeCount + ' 筆）', st.income, true));
    box.appendChild(mkRow('支出合計（' + st.expenseCount + ' 筆）', st.expense, true));
    box.appendChild(mkRow('收支淨額', st.net, true));
    box.appendChild(mkRow('轉帳合計（' + st.transferCount + ' 筆，不計收入支出）', st.transferTotal, true));
    box.appendChild(mkRow('交易總筆數', st.count, false));
    const cats = Object.keys(st.byCategory).sort();
    for (const c of cats) box.appendChild(mkRow('分類：' + c, st.byCategory[c], true));
  }

  /* ---- V0.9.0 記帳歷史：搜尋 → 篩選 → 排序（皆經領域純函式） ---- */
  function renderTxHistory() {
    const box = $('#txHistoryList');
    if (!box) return;
    box.textContent = '';
    let list = searchTransactions(txs, txFilter.q, accounts);
    list = filterTransactions(list, { type: txFilter.type, category: txFilter.category, account: txFilter.account, from: txFilter.from, to: txFilter.to });
    const parts = (txFilter.sort || 'date-desc').split('-');
    list = sortTransactions(list, parts[0] || 'date', parts[parts.length - 1] || 'desc');
    const empty = $('#txHistoryEmpty');
    if (empty) empty.hidden = list.length > 0;
    if (list.length === 0) return;
    for (const e of list) {
      const typeLabel = e.type === 'income' ? '收入' : e.type === 'transfer' ? '轉帳' : '支出';
      const small = el('small');
      const desc = e.date + ' · ' + typeLabel + ' · ' + (e.type === 'transfer'
        ? accountName(e.account) + ' → ' + accountName(e.toAccount)
        : accountName(e.account)) + (e.note ? ' · ' + e.note : '') + (e.source ? ' · 來源：' + e.source : '');
      small.appendChild(document.createTextNode(desc));
      const left = el('div', null, [el('b', { text: e.category }), small]);
      const sign = e.type === 'income' ? '+' : e.type === 'transfer' ? '⇄' : '−';
      const right = el('div', { style: 'display:flex;gap:8px;align-items:center' }, [
        el('span', { cls: 'amt ' + (e.type === 'income' ? 'in' : 'out'), dataset: { amount: e.amount }, text: sign + ' NT$ ' + fmt(e.amount) }),
        el('button', { cls: 'delete-btn', dataset: { txEdit: e.id }, attrs: { type: 'button' }, text: '編輯' }),
        el('button', { cls: 'delete-btn', dataset: { delTx: e.id }, attrs: { type: 'button' }, text: '刪除' }),
      ]);
      box.appendChild(el('div', { cls: 'row' }, [left, right]));
    }
  }

  /* V0.12.0：依目前類型重建分類下拉（來源為設定頁管理的分類集合，僅取啟用者）；
     轉帳時分類固定為「轉帳」且停用下拉。includeName（編輯既有交易時傳入）可讓
     已停用、但該筆交易仍在使用的分類暫時出現在選項中，否則編輯時分類會被清空。 */
  function setCats(includeName) {
    const sel = $('#txCategory');
    if (!sel) return;
    const prev = sel.value;
    sel.textContent = '';
    if (curType === 'transfer') {
      sel.appendChild(el('option', { text: '轉帳' }));
      sel.disabled = true;
      return;
    }
    sel.disabled = false;
    const names = enabledCategoryNames(categories, curType).slice();
    if(curType==='expense'&&!names.includes('儲蓄'))names.push('儲蓄');
    if (names.length === 0) sel.appendChild(el('option', { attrs: { value: '' }, text: '尚無啟用分類（請至設定新增）' }));
    for (const c of names) sel.appendChild(el('option', { text: c }));
    if (includeName && names.indexOf(includeName) === -1 && includeName !== '轉帳')
      sel.appendChild(el('option', { text: includeName }));
    if (prev && Array.from(sel.options).some(o => o.value === prev || o.text === prev)) sel.value = prev;
  }

  /* V0.12.0：記帳歷史分類篩選下拉（來源為分類集合全部名稱，含已停用，另加轉帳）。 */
  function refreshTxCatFilter() {
    const sel = $('#txCatFilter');
    if (!sel) return;
    const prev = sel.value || 'all';
    sel.textContent = '';
    sel.appendChild(el('option', { attrs: { value: 'all' }, text: '全部分類' }));
    for (const c of allCategoryNames(categories)) sel.appendChild(el('option', { text: c }));
    if(!allCategoryNames(categories).includes('儲蓄'))sel.appendChild(el('option',{text:'儲蓄'}));
    sel.appendChild(el('option', { text: '轉帳' }));
    sel.value = Array.from(sel.options).some(o => o.value === prev || o.text === prev) ? prev : 'all';
    txFilter.category = sel.value;
  }

  /* V0.12.0：固定支出付款分類下拉（來源為啟用的支出分類）。 */
  function refreshFxPayCategory() {
    const sel = $('#fxPayCategory');
    if (!sel) return;
    const prev = sel.value;
    const names = enabledCategoryNames(categories, 'expense');
    sel.textContent = '';
    if (names.length === 0) sel.appendChild(el('option', { attrs: { value: '' }, text: '尚無啟用分類（請至設定新增）' }));
    for (const c of names) sel.appendChild(el('option', { text: c }));
    if (prev && names.indexOf(prev) !== -1) sel.value = prev;
  }

  /* ---- V0.9.0 記帳／帳戶表單（新增／編輯共用既有 panel 表單） ---- */
  function refreshTxAccountSelects() {
    const sel = $('#txAccount');
    if (sel) {
      const prev = sel.value;
      sel.textContent = '';
      sel.appendChild(el('option', { attrs: { value: '' }, text: '未指定帳戶' }));
      for (const a of accounts) if (a.active !== false) sel.appendChild(el('option', { attrs: { value: a.id }, text: a.name }));
      if (prev && accounts.some(a => a.id === prev && a.active !== false)) sel.value = prev;
    }
    const to = $('#txToAccount');
    if (to) {
      const prev = to.value;
      to.textContent = '';
      to.appendChild(el('option', { attrs: { value: '' }, text: '請選擇帳戶' }));
      for (const a of accounts) if (a.active !== false) to.appendChild(el('option', { attrs: { value: a.id }, text: a.name }));
      if (prev && accounts.some(a => a.id === prev && a.active !== false)) to.value = prev;
    }
    const filt = $('#txAccountFilter');
    if (filt) {
      const prev = filt.value || 'all';
      filt.textContent = '';
      filt.appendChild(el('option', { attrs: { value: 'all' }, text: '全部帳戶' }));
      for (const a of accounts) filt.appendChild(el('option', { attrs: { value: a.id }, text: a.name }));
      filt.value = accounts.some(a => a.id === prev) ? prev : 'all';
      txFilter.account = filt.value;
    }
  }
  function resetTxForm() {
    txEditingId = null;
    curType = 'expense';
    document.querySelectorAll('.type-btn').forEach(x => x.classList.toggle('active', x.dataset.type === 'expense'));
    setCats();
    const f = $('#txForm');
    if (f) f.reset();
    const d = $('#txDate'); if (d) d.value = localTodayStr();
    const s = $('#txSubmitBtn'); if (s) s.textContent = '加入記帳';
    const c = $('#txCancelEdit'); if (c) c.hidden = true;
    const tr = $('#txTransferRow'); if (tr) tr.hidden = true;
    const cat = $('#txCategory'); if (cat) cat.disabled = false;
    refreshReserveSelect();
  }
  function loadTxIntoForm(t) {
    txEditingId = t.id;
    document.querySelectorAll('.type-btn').forEach(x => x.classList.toggle('active', x.dataset.type === t.type));
    curType = t.type;
    setCats(t.category);
    $('#txAmount').value = String(t.amount);
    $('#txDate').value = t.date || '';
    $('#txCategory').value = t.category || '';
    $('#txNote').value = t.note || '';
    const src = $('#txSource'); if (src) src.value = t.source || '';
    refreshReserveSelect();
    const rsv = $('#txReserve'); if (rsv) rsv.value = t.reserveId || '';
    const tr = $('#txTransferRow'); if (tr) tr.hidden = t.type !== 'transfer';
    const cat = $('#txCategory'); if (cat) cat.disabled = t.type === 'transfer';
    refreshTxAccountSelects();
    const sel = $('#txAccount'); if (sel) sel.value = t.account || '';
    if (t.type === 'transfer') {
      const ta = $('#txToAccount'); if (ta) ta.value = t.toAccount || '';
    }
    const s = $('#txSubmitBtn'); if (s) s.textContent = '儲存修改';
    const c = $('#txCancelEdit'); if (c) c.hidden = false;
    location.hash='entry';
  }
  function collectTxInput() {
    const amountRaw = $('#txAmount').value.trim();
    const isTransfer = curType === 'transfer';
    return {
      type: curType,
      amount: amountRaw === '' ? NaN : parseFloat(amountRaw),
      date: $('#txDate').value,
      account: $('#txAccount').value || '',
      toAccount: isTransfer ? ($('#txToAccount').value || '') : '',
      category: isTransfer ? '轉帳' : $('#txCategory').value,
      note: $('#txNote').value,
      source: ($('#txSource') ? $('#txSource').value : ''),
      /* V0.10.0 連結預留：只在支出時傳入；收入／轉帳不連結（使用量只計支出）。 */
      reserveId: (!isTransfer && curType === 'expense' && $('#txReserve')) ? ($('#txReserve').value || '') : '',
    };
  }
  function resetAccForm() {
    accEditingId = null;
    const f = $('#accForm');
    if (f) f.reset();
    const d = $('#accEffective'); if (d) d.value = localTodayStr();
    const s = $('#accSubmitBtn'); if (s) s.textContent = '新增帳戶';
    const c = $('#accCancelEdit'); if (c) c.hidden = true;
  }
  function loadAccIntoForm(a) {
    accEditingId = a.id;
    $('#accName').value = a.name || '';
    $('#accOpening').value = String(a.openingBalance);
    $('#accEffective').value = a.effectiveDate || '';
    const s = $('#accSubmitBtn'); if (s) s.textContent = '儲存修改';
    const c = $('#accCancelEdit'); if (c) c.hidden = false;
    $('#accForm').scrollIntoView({ block: 'start' });
  }
  function collectAccInput() {
    const raw = $('#accOpening').value.trim();
    return {
      name: $('#accName').value,
      openingBalance: raw === '' ? NaN : parseFloat(raw),
      effectiveDate: $('#accEffective').value,
    };
  }

  function detailRow(label, valueText, amount) {
    const row = el('div');
    row.appendChild(el('span', { text: label }));
    if (amount !== undefined && amount !== null) {
      const v = el('span', { dataset: { amount: amount }, text: '$' + fmt(amount) });
      row.appendChild(v);
    } else {
      row.appendChild(el('span', { text: valueText }));
    }
    return row;
  }

  /* ---- V0.8.0 預購：統計面板 ---- */
  function renderPoStats() {
    const box = $('#poStats');
    if (!box) return;
    box.textContent = '';
    const st = preorderStats(pos);
    const mkRow = (label, val, isAmount) => {
      const row = el('div', { cls: 'po-stat-row' });
      row.appendChild(el('span', { text: label }));
      if (isAmount) row.appendChild(el('strong', { dataset: { amount: val }, text: '$' + fmt(val) }));
      else row.appendChild(el('strong', { text: String(val) }));
      return row;
    };
    box.appendChild(mkRow('預購總筆數', st.count, false));
    box.appendChild(mkRow('預購總金額', st.total, true));
    box.appendChild(mkRow('已付合計', st.paidTotal, true));
    box.appendChild(mkRow('待付合計（已取消不計）', st.pendingTotal, true));
    box.appendChild(mkRow('已完成筆數', st.completedCount, false));
    box.appendChild(mkRow('已取消筆數', st.cancelledCount, false));
  }

  /* V0.12.0：付款事件列改為回傳元素，金額以 data-amount 金額 span 呈現，
     納入金額隱藏（先前為純文字，隱藏時仍會洩漏付款金額與連結記帳金額）。 */
  function poPayEventEl(ev) {
    const s = el('span');
    s.appendChild(document.createTextNode(ev.date + ' · '));
    s.appendChild(el('span', { dataset: { amount: ev.amount }, text: '$' + fmt(ev.amount) }));
    const accLabel = (typeof paymentAccountLabel === 'function' ? paymentAccountLabel(ev, accounts) : ev.account) || '';
    if (accLabel) s.appendChild(document.createTextNode(' · ' + accLabel));
    if (ev.linkedTxId) {
      const t = txs.find(x => x.id === ev.linkedTxId);
      if (t) {
        s.appendChild(document.createTextNode(' · 連結記帳：' + t.date + ' ' + t.category + ' '));
        s.appendChild(el('span', { dataset: { amount: t.amount }, text: '$' + fmt(t.amount) }));
      } else {
        s.appendChild(document.createTextNode(' · 連結記帳不存在（連結保留）'));
      }
    }
    return s;
  }

  /* V0.8.0 預購：搜尋 → 篩選 → 快速篩選（chips）→ 排序皆經領域純函式；
     待付總額以 preorderPendingTotal 計算（已取消訂單不計入）。 */
  function renderPo() {
    renderPoStats();
    let list = searchPreorders(pos, poFilter.q);
    list = filterPreorders(list, { pay: poFilter.pay, ship: poFilter.ship, from: poFilter.from, to: poFilter.to });
    const chip = poFilter.chip || 'all';
    if (chip === 'unpaid') list = list.filter(p => !isCancelled(p) && preorderPending(p) > 0);
    if (chip === 'unshipped') list = list.filter(p => shipStatusOf(p) === '未出貨');
    if (chip === 'done') list = list.filter(p => isPreorderComplete(p));
    if (chip === 'cancelled') list = list.filter(p => isCancelled(p));
    const parts = (poFilter.sort || 'orderDate-desc').split('-');
    const sortKey = parts.length > 2 ? parts.slice(0, parts.length - 1).join('-') : parts[0];
    list = sortPreorders(list, sortKey, parts[parts.length - 1] || 'desc');
    const pendingTotal = preorderPendingTotal(pos);
    const pt = $('#poTotal'); pt.textContent = 'NT$ ' + fmt(pendingTotal); pt.dataset.amount = pendingTotal;
    const box = $('#poList');
    box.textContent = '';
    if (list.length === 0) { box.appendChild(el('p', { cls: 'empty', text: pos.length === 0 ? '尚無預購紀錄。' : '沒有符合的預購。' })); return; }
    for (const p of list) {
      const pending = preorderPending(p);
      const payStatus = preorderPayStatus(p);
      const shipStatus = shipStatusOf(p);
      const cancelled = isCancelled(p);
      const card = el('article', { cls: 'panel po-card' });
      const top = el('div', { cls: 'po-top' });
      top.appendChild(el('span', { cls: 'po-thumb', attrs: { 'aria-hidden': 'true' }, text: 'IMG' }));
      const name = el('div', { cls: 'po-name' }, [el('b', { text: p.name }), el('small', { text: p.code + (cancelled ? ' · 已取消' : '') })]);
      top.appendChild(name);
      const badges = el('div', { style: 'display:flex;flex-direction:column;gap:4px;align-items:flex-end' });
      badges.appendChild(el('span', { cls: 'badge ' + (payStatus === '付清' ? 'ok' : 'warn'), text: '付款：' + payStatus }));
      badges.appendChild(el('span', { cls: 'badge ' + (cancelled ? 'bad' : shipStatus === '已收貨' ? 'ok' : ''), text: '物流：' + shipStatus }));
      top.appendChild(badges);
      card.appendChild(top);
      const amounts = el('div', { cls: 'po-amounts' });
      const mkAmt = (label, val, cls) => {
        const cell = el('div');
        cell.appendChild(el('small', { text: label }));
        cell.appendChild(el('strong', { cls: cls || '', dataset: { amount: val }, text: '$' + fmt(val) }));
        return cell;
      };
      amounts.appendChild(mkAmt('總金額', p.total));
      amounts.appendChild(mkAmt('已付款', p.paid));
      amounts.appendChild(mkAmt('待付款', pending, 'pink'));
      card.appendChild(amounts);
      card.appendChild(el('p', { cls: 'po-eta', text: '預計到貨 ' + (p.eta || '待通知') + ' / ' + shipStatus + ' · 訂單 ' + (p.orderDate || '—') + (p.due ? ' · 尾款期限 ' + p.due : '') }));
      const toggle = el('button', { cls: 'po-toggle', dataset: { poToggle: p.id }, attrs: { type: 'button', 'aria-expanded': 'false' }, text: '展開詳細資料 ∨' });
      card.appendChild(toggle);
      const details = el('div', { cls: 'po-details', attrs: { hidden: '' } });
      // 「數量及單價」：單價以 data-amount 金額 span 呈現，金額隱藏時一併遮罩。
      const qtyRow = el('div');
      qtyRow.appendChild(el('span', { text: '數量及單價' }));
      const qtyVal = el('span');
      qtyVal.appendChild(document.createTextNode(p.qty + ' × '));
      qtyVal.appendChild(el('span', { dataset: { amount: p.unit }, text: '$' + fmt(p.unit) }));
      qtyRow.appendChild(qtyVal);
      details.appendChild(qtyRow);
      details.appendChild(detailRow('運費', null, p.shipFee));
      details.appendChild(detailRow('幣別', p.currency || 'TWD'));
      details.appendChild(detailRow('賣家／購買平台', p.seller || '—'));
      details.appendChild(detailRow('訂單成立日期', p.orderDate || '—'));
      details.appendChild(detailRow('尾款期限', p.due || '—'));
      details.appendChild(detailRow('商品連結', p.link || '—')); // 只以文字顯示，永不產生 href
      details.appendChild(detailRow('備註', p.note || '—'));
      /* 付款事件清單（由事件加總得出已付；刪除／編輯付款事件時 paid 同步變更）。 */
      details.appendChild(el('h3', { cls: 'po-subhead', text: '付款紀錄' }));
      const payments = Array.isArray(p.payments) ? p.payments : [];
      if (payments.length === 0) details.appendChild(el('p', { cls: 'empty', text: '尚無付款紀錄。' }));
      for (const ev of payments) {
        const row = el('div', { cls: 'po-event-row' });
        row.appendChild(poPayEventEl(ev));
        const btns = el('span', { style: 'display:flex;gap:6px' });
        btns.appendChild(el('button', { cls: 'btn small', dataset: { poPayEdit: ev.id, poId: p.id }, attrs: { type: 'button' }, text: '編輯' }));
        btns.appendChild(el('button', { cls: 'btn small', dataset: { poPayDel: ev.id, poId: p.id }, attrs: { type: 'button' }, text: '刪除' }));
        row.appendChild(btns);
        details.appendChild(row);
      }
      /* 付款表單（新增／編輯共用；編輯時由 poPayEditing 填入原值）。 */
      const payForm = el('form', { cls: 'po-pay-form', dataset: { poId: p.id }, attrs: { 'data-po-form': 'pay' } });
      const editingEv = poPayEditing && poPayEditing.preorderId === p.id
        ? payments.find(e => e.id === poPayEditing.eventId) : null;
      const payDate = el('input', { attrs: { type: 'date', required: '', 'aria-label': '付款日期', 'data-po-pay': 'date' } });
      payDate.value = editingEv ? editingEv.date : localTodayStr();
      const payAmt = el('input', { attrs: { type: 'number', min: '1', inputmode: 'decimal', placeholder: '金額 NT$', required: '', 'aria-label': '付款金額', 'data-po-pay': 'amount' } });
      if (editingEv) payAmt.value = String(editingEv.amount);
      /* V0.11.0：付款帳戶改選真實帳戶（accountId）；未選帳戶時才用自由文字欄位。
         舊事件只有自由文字 account 者，select 留空、文字欄位顯示原值（向下相容）。 */
      const payAccId = el('select', { attrs: { 'aria-label': '付款帳戶（真實帳戶）', 'data-po-pay': 'accountId' } });
      payAccId.appendChild(el('option', { attrs: { value: '' }, text: '不指定帳戶' }));
      for (const a of accounts) payAccId.appendChild(el('option', { attrs: { value: a.id }, text: a.name + (a.active === false ? '（已停用）' : '') }));
      if (editingEv && editingEv.accountId) payAccId.value = editingEv.accountId;
      const payAcc = el('input', { attrs: { type: 'text', maxlength: '20', placeholder: '帳戶名稱（未選真實帳戶時可填）', 'aria-label': '付款帳戶（自由文字）', 'data-po-pay': 'account' } });
      if (editingEv) payAcc.value = editingEv.account || '';
      const payLink = el('select', { attrs: { 'aria-label': '連結既有記帳（選填）', 'data-po-pay': 'link' } });
      payLink.appendChild(el('option', { attrs: { value: '' }, text: '不連結記帳' }));
      for (const t of txs) if(!t.savingsDeposit) payLink.appendChild(el('option', { attrs: { value: t.id }, text: txOptionLabel(t) }));
      if (editingEv && editingEv.linkedTxId) payLink.value = editingEv.linkedTxId;
      /* V0.11.0：同時建立連結交易（付款與交易同一提交；與「連結既有記帳」擇一）。 */
      const payCreateTx = el('input', { attrs: { type: 'checkbox', 'aria-label': '同時建立一筆相同金額的支出交易', 'data-po-pay': 'createTx' } });
      const payCreateTxRow = el('div', { style: 'grid-column:1/-1;display:flex;gap:6px;align-items:center' },
        [payCreateTx, el('span', { text: '同時建立一筆相同金額的支出交易（同一提交）' })]);
      payForm.appendChild(payDate);
      payForm.appendChild(payAmt);
      if(combined()&&!editingEv){payAccId.hidden=true;payAcc.hidden=true;}
      payForm.appendChild(payAccId);
      payForm.appendChild(payAcc);
      payForm.appendChild(payLink);
      if (!editingEv) payForm.appendChild(payCreateTxRow);
      payForm.appendChild(el('button', { cls: 'btn primary', attrs: { type: 'submit' }, text: editingEv ? '儲存付款修改' : '新增付款' }));
      if (editingEv) payForm.appendChild(el('button', { cls: 'btn', dataset: { poPayCancel: p.id }, attrs: { type: 'button' }, text: '取消編輯' }));
      details.appendChild(payForm);
      /* 退款事件清單（退款需明示事件；取消訂單不會自動產生退款）。 */
      details.appendChild(el('h3', { cls: 'po-subhead', text: '退款紀錄' }));
      const refunds = Array.isArray(p.refunds) ? p.refunds : [];
      if (refunds.length === 0) details.appendChild(el('p', { cls: 'empty', text: '尚無退款紀錄。' }));
      for (const ev of refunds) {
        const row = el('div', { cls: 'po-event-row' });
        /* V0.12.0：退款金額改以 data-amount 金額 span 呈現，納入金額隱藏。 */
        const rs = el('span');
        rs.appendChild(document.createTextNode(ev.date + ' · '));
        rs.appendChild(el('span', { dataset: { amount: ev.amount }, text: '$' + fmt(ev.amount) }));
        if (ev.account) rs.appendChild(document.createTextNode(' · ' + ev.account));
        row.appendChild(rs);
        row.appendChild(el('button', { cls: 'btn small', dataset: { poRefDel: ev.id, poId: p.id }, attrs: { type: 'button' }, text: '刪除' }));
        details.appendChild(row);
      }
      const refForm = el('form', { cls: 'po-pay-form', dataset: { poId: p.id }, attrs: { 'data-po-form': 'refund' } });
      const refDate = el('input', { attrs: { type: 'date', required: '', 'aria-label': '退款日期', 'data-po-pay': 'date' } });
      refDate.value = localTodayStr();
      const refAmt = el('input', { attrs: { type: 'number', min: '1', inputmode: 'decimal', placeholder: '金額 NT$（不可超過已付）', required: '', 'aria-label': '退款金額', 'data-po-pay': 'amount' } });
      refForm.appendChild(refDate);
      refForm.appendChild(refAmt);
      refForm.appendChild(el('button', { cls: 'btn', attrs: { type: 'submit' }, text: '新增退款' }));
      details.appendChild(refForm);
      card.appendChild(details);
      const actions = el('div', { cls: 'po-actions' });
      actions.appendChild(el('button', { cls: 'btn', dataset: { poEdit: p.id }, attrs: { type: 'button' }, text: '編輯' }));
      actions.appendChild(el('button', { cls: 'btn', dataset: { poDel: p.id }, attrs: { type: 'button' }, text: '刪除' }));
      if (!cancelled) actions.appendChild(el('button', { cls: 'btn', dataset: { poCancel: p.id }, attrs: { type: 'button' }, text: '取消訂單' }));
      card.appendChild(actions);
      box.appendChild(card);
    }
  }

  /* ---- V0.8.0 預購：表單（新增／編輯共用既有 panel 表單；編輯時載入紀錄） ---- */
  function resetPoForm() {
    poEditingId = null;
    const f = $('#poForm');
    if (f) f.reset();
    const d = $('#poOrderDate'); if (d) d.value = localTodayStr();
    const paid = $('#poPaidIn'); if (paid) paid.value = '0';
    const qty = $('#poQty'); if (qty) qty.value = '1';
    const ship = $('#poShip'); if (ship) ship.value = '未出貨';
    const s = $('#poSubmitBtn'); if (s) s.textContent = '新增預購';
    const c = $('#poCancelEdit'); if (c) c.hidden = true;
  }
  function loadPoIntoForm(p) {
    poEditingId = p.id;
    $('#poName').value = p.name || '';
    $('#poSeller').value = p.seller || '';
    $('#poQty').value = String(p.qty || 1);
    $('#poTotalIn').value = String(p.total);
    $('#poCurrency').value = p.currency || 'TWD';
    $('#poPaidIn').value = '0';
    $('#poOrderDate').value = p.orderDate || '';
    $('#poEta').value = p.eta || '';
    $('#poDue').value = p.due || '';
    $('#poShip').value = shipStatusOf(p) || '未出貨';
    $('#poLink').value = p.link === '—' ? '' : (p.link || '');
    $('#poNote').value = p.note || '';
    const s = $('#poSubmitBtn'); if (s) s.textContent = '儲存修改';
    const c = $('#poCancelEdit'); if (c) c.hidden = false;
    location.hash='order';
  }
  function collectPoInput() {
    const totalRaw = $('#poTotalIn').value.trim(), paidRaw = $('#poPaidIn').value.trim();
    const qtyRaw = $('#poQty').value.trim();
    return {
      name: $('#poName').value,
      seller: $('#poSeller').value,
      qty: qtyRaw === '' ? NaN : parseInt(qtyRaw, 10),
      total: totalRaw === '' ? NaN : parseFloat(totalRaw),
      currency: $('#poCurrency').value,
      orderDate: $('#poOrderDate').value,
      eta: $('#poEta').value,
      due: $('#poDue').value || '',
      note: $('#poNote').value,
      link: $('#poLink').value,
      ship: $('#poShip').value,
      initialPaid: paidRaw === '' ? 0 : parseFloat(paidRaw),
      initialPaidDate: $('#poOrderDate').value,
    };
  }

  /* ---- V0.7.0 保養：車輛卡片 ---- */
  function currentVehicle() { return vehicles.length > 0 ? vehicles[0] : null; }
  function vehicleById(id) {
    for (const v of vehicles) if (v.id === id) return v;
    return null;
  }
  function renderVehicle() {
    const nameElm = $('#vehicleName'), infoElm = $('#vehicleInfo');
    if (!nameElm || !infoElm) return;
    const v = currentVehicle();
    if (!v) {
      nameElm.textContent = '尚未設定車輛';
      infoElm.textContent = '目前里程：尚未設定';
      return;
    }
    nameElm.textContent = v.name;
    infoElm.textContent = '目前里程 ' + fmt(v.currentKm) + ' km' + (v.updatedDate ? ' · 更新於 ' + v.updatedDate : '');
  }

  /* ---- V0.7.0 保養：統計面板（年度／月費用，只計總費用） ---- */
  function renderMtStats() {
    const box = $('#mtStats');
    if (!box) return;
    box.textContent = '';
    const st = maintenanceStats(mts, localMonthKey(new Date()));
    const mkRow = (label, val, isAmount) => {
      const row = el('div', { cls: 'mt-stat-row' });
      row.appendChild(el('span', { text: label }));
      if (isAmount) row.appendChild(el('strong', { dataset: { amount: val }, text: '$' + fmt(val) }));
      else row.appendChild(el('strong', { text: String(val) }));
      return row;
    };
    box.appendChild(mkRow('保養總筆數', st.count, false));
    box.appendChild(mkRow('保養總費用', st.total, true));
    box.appendChild(mkRow('本年度費用', st.currentYearTotal, true));
    box.appendChild(mkRow('本月費用', st.currentMonthTotal, true));
    const years = Object.keys(st.byYear).sort().reverse();
    for (const y of years) box.appendChild(mkRow(y + ' 年費用', st.byYear[y], true));
  }

  /* 下次保養顯示：優先用結構化門檻（nextDate／nextKm），舊紀錄無結構化門檻時
     沿用舊 next 字串；皆無時顯示未知。 */
  function mtNextText(m) {
    const s = nextSummary(m);
    if (s) return s;
    if (typeof m.next === 'string' && m.next && m.next !== '待確認') return m.next;
    return '未知（未設定門檻）';
  }
  /* V0.12.0：保養連結記帳列改為回傳元素（detailRow 形式的列），金額以
     data-amount 金額 span 呈現，納入金額隱藏（先前為純文字，隱藏時仍會洩漏金額）。 */
  function mtLinkedTxRow(m) {
    const row = el('div');
    row.appendChild(el('span', { text: '連結記帳' }));
    const val = el('span');
    if (!m.linkedTxId) {
      val.appendChild(document.createTextNode('未連結'));
    } else {
      const t = txs.find(x => x.id === m.linkedTxId);
      if (!t) {
        val.appendChild(document.createTextNode('已連結的記帳不存在（連結保留，未自動建立或刪除任何交易）'));
      } else {
        val.appendChild(document.createTextNode(t.date + ' · ' + t.category + ' · ' + (t.type === 'income' ? '+' : '−') + ' '));
        val.appendChild(el('span', { dataset: { amount: t.amount }, text: 'NT$ ' + fmt(t.amount) }));
      }
    }
    row.appendChild(val);
    return row;
  }

  function renderMt() {
    renderVehicle();
    renderMtStats();
    /* 表單下拉選項與快照同步（車輛、連結記帳），保留使用者正在選的值。 */
    const vehSel = $('#mtVehicle');
    if (vehSel) {
      const prev = vehSel.value;
      vehSel.textContent = '';
      vehSel.appendChild(el('option', { attrs: { value: '' }, text: '未指定車輛' }));
      for (const v of vehicles) vehSel.appendChild(el('option', { attrs: { value: v.id }, text: v.name }));
      if (prev && vehicles.some(v => v.id === prev)) vehSel.value = prev;
    }
    const linkSel = $('#mtLinkTx');
    if (linkSel) {
      const prev = linkSel.value;
      linkSel.textContent = '';
      linkSel.appendChild(el('option', { attrs: { value: '' }, text: '不連結' }));
      for (const t of txs) if(!t.savingsDeposit) linkSel.appendChild(el('option', { attrs: { value: t.id }, text: txOptionLabel(t) }));
      if (prev && txs.some(t => t.id === prev)) linkSel.value = prev;
    }
    const vehFilter = $('#mtVehicleFilter');
    if (vehFilter) {
      const prev = vehFilter.value || 'all';
      vehFilter.textContent = '';
      vehFilter.appendChild(el('option', { attrs: { value: 'all' }, text: '全部車輛' }));
      for (const v of vehicles) vehFilter.appendChild(el('option', { attrs: { value: v.id }, text: v.name }));
      vehFilter.value = vehicles.some(v => v.id === prev) ? prev : 'all';
      mtFilter.vehicleId = vehFilter.value;
    }
    const box = $('#mtList');
    box.textContent = '';
    /* 搜尋 → 篩選 → 排序皆經領域純函式；原陣列不動。 */
    let rows = searchMaintenance(mts, mtFilter.q);
    rows = filterMaintenance(rows, { from: mtFilter.from, to: mtFilter.to, cat: mtFilter.cat, vehicleId: mtFilter.vehicleId });
    const parts = (mtFilter.sort || 'date-desc').split('-');
    rows = sortMaintenance(rows, parts[0] || 'date', parts[1] || 'desc');
    if (rows.length === 0) {
      box.appendChild(el('p', { cls: 'empty', text: mts.length === 0 ? '尚無保養紀錄。' : '沒有符合的保養紀錄。' }));
      return;
    }
    const today = localTodayStr();
    for (const m of rows) {
      const v = m.vehicleId ? vehicleById(m.vehicleId) : null;
      const status = reminderStatus(m, v ? v.currentKm : null, today);
      const card = el('article', { cls: 'panel mt-card' });
      const top = el('div', { cls: 'mt-top' });
      const left = el('div');
      left.appendChild(el('small', { text: m.date.replaceAll('-', '/') }));
      left.appendChild(el('b', { text: m.item }));
      left.appendChild(el('p', { cls: 'mt-sub', text: fmt(m.km) + ' km / ' + m.cat + (v ? ' / ' + v.name : '') }));
      left.appendChild(el('p', { cls: 'mt-next', text: '下次保養 ' + mtNextText(m) }));
      top.appendChild(left);
      const cost = el('div', { cls: 'mt-cost' });
      cost.appendChild(el('span', { cls: 'badge ' + (status === 'due' ? 'bad' : status === 'not-due' ? 'ok' : ''), text: '提醒：' + reminderLabel(status) }));
      cost.appendChild(el('strong', { dataset: { amount: m.cost }, text: '$' + fmt(m.cost) }));
      cost.appendChild(el('small', { text: '總費用' }));
      top.appendChild(cost);
      card.appendChild(top);
      const toggle = el('button', { cls: 'mt-toggle', dataset: { mtToggle: m.id }, attrs: { type: 'button', 'aria-expanded': 'false' }, text: '展開詳細資料 ∨' });
      card.appendChild(toggle);
      const details = el('div', { cls: 'mt-details', attrs: { hidden: '' } });
      details.appendChild(detailRow('車輛', v ? v.name : '未指定'));
      details.appendChild(detailRow('店家', m.shop || '—'));
      details.appendChild(detailRow('下次日期', (m.nextDate || '') === '' ? '—' : m.nextDate));
      details.appendChild(detailRow('下次里程', (m.nextKm === null || m.nextKm === undefined) ? '—' : fmt(m.nextKm) + ' km'));
      details.appendChild(mtLinkedTxRow(m));
      details.appendChild(detailRow('備註', m.note || '—'));
      card.appendChild(details);
      const actions = el('div', { cls: 'mt-actions' });
      actions.appendChild(el('button', { cls: 'btn', dataset: { mtEdit: m.id }, attrs: { type: 'button' }, text: '編輯' }));
      actions.appendChild(el('button', { cls: 'btn', dataset: { mtDel: m.id }, attrs: { type: 'button' }, text: '刪除' }));
      card.appendChild(actions);
      box.appendChild(card);
    }
  }

  /* ---- V0.7.0 保養：表單（新增／編輯共用既有 panel 表單；編輯時載入紀錄） ---- */
  function resetMtForm() {
    $('#mtEditor').open=false;$('#mtEditor summary').textContent='新增保養項目';
    mtEditingId = null;
    const f = $('#mtForm');
    if (f) f.reset();
    const d = $('#mtDate'); if (d) d.value = localTodayStr();
    const s = $('#mtSubmitBtn'); if (s) s.textContent = '新增保養紀錄';
    const c = $('#mtCancelEdit'); if (c) c.hidden = true;
  }
  function loadMtIntoForm(m) {
    $('#mtEditor').open=true;$('#mtEditor summary').textContent='編輯保養項目';
    mtEditingId = m.id;
    $('#mtItem').value = m.item || '';
    $('#mtCost').value = String(m.cost);
    $('#mtKm').value = String(m.km);
    $('#mtCat').value = m.cat || '定期保養';
    $('#mtDate').value = m.date || '';
    $('#mtVehicle').value = m.vehicleId || '';
    $('#mtNextDate').value = m.nextDate || '';
    $('#mtNextKm').value = (m.nextKm === null || m.nextKm === undefined) ? '' : String(m.nextKm);
    $('#mtShop').value = m.shop || '';
    $('#mtNote').value = m.note || '';
    $('#mtLinkTx').value = m.linkedTxId || '';
    const s = $('#mtSubmitBtn'); if (s) s.textContent = '儲存修改';
    const c = $('#mtCancelEdit'); if (c) c.hidden = false;
    $('#mtForm').scrollIntoView({ block: 'start' });
  }
  function collectMtInput() {
    const costRaw = $('#mtCost').value.trim(), kmRaw = $('#mtKm').value.trim();
    const nextKmRaw = $('#mtNextKm').value.trim();
    return {
      vehicleId: $('#mtVehicle').value || '',
      date: $('#mtDate').value,
      item: $('#mtItem').value,
      cat: $('#mtCat').value,
      cost: costRaw === '' ? NaN : parseFloat(costRaw),
      km: kmRaw === '' ? NaN : parseFloat(kmRaw),
      note: $('#mtNote').value,
      shop: $('#mtShop').value,
      nextDate: $('#mtNextDate').value || '',
      nextKm: nextKmRaw === '' ? null : parseFloat(nextKmRaw),
      linkedTxId: $('#mtLinkTx').value || '',
    };
  }

  let selectedMonth = null;
  function renderMonths() {
    const q = ($('#monthSearch').value || '').trim();
    const visible = searchMonths(q);
    // 搜尋後若選取的月份不在結果內，清除選取並隱藏月份詳細卡，不可留下上一個月份的資訊。
    selectedMonth = selectedMonthAfterSearch(selectedMonth, visible);
    if (selectedMonth === null) { const md = $('#monthDetail'); if (md) md.hidden = true; }
    const list = MONTHS.filter(([n]) => visible.indexOf(n) !== -1);
    $('#monthGrid').innerHTML = list.map(([n, zh, en, ab]) => {
      const padded = String(n).padStart(2, '0');
      return `<button class="month-card" type="button" data-month="${n}" aria-pressed="${selectedMonth === n}"><span class="mnum">${monthNumSVG(padded)}</span><span class="mright"><span class="mzh">${zh}</span><span class="mabbr">${ab}</span></span><span class="step-line-sm" aria-hidden="true"><svg viewBox="0 0 200 10" preserveAspectRatio="none"><path d="M0 2 H55 L68 8 H200" fill="none" stroke="url(#stepGrad)" stroke-width="2"/></svg></span></button>`;
    }).join('');
    $('#monthEmpty').hidden = list.length > 0;
  }
  function showMonthDetail(n) {
    const m = MONTHS.find(([x]) => x === n); if (!m) return;
    selectedMonth = n;
    const [num, zh, en, ab] = m, padded = String(num).padStart(2, '0');
    $('#mdNum').innerHTML = monthNumSVG(padded);
    $('#mdRef').textContent = 'REF / MONTH ' + padded;
    $('#mdName').textContent = `${zh} · ${en}`;
    $('#mdSub').textContent = `${num}月 · 縮寫 ${ab}`;
    $('#monthDetail').hidden = false;
    document.querySelectorAll('.month-card').forEach(c => c.setAttribute('aria-pressed', String(Number(c.dataset.month) === n)));
    /* V0.12.0：複製文字由月份純函式 monthCopyText 產生；無效月份不綁定成功提示。 */
    const full = monthCopyText(n, 'full'), abbr = monthCopyText(n, 'abbr'), line = monthCopyText(n, 'line');
    $('#mdCopyFull').onclick = () => { if (full.ok) copyText(full.text, '英文全名 ' + full.text); else toastError('複製失敗：' + full.error); };
    $('#mdCopyAbbr').onclick = () => { if (abbr.ok) copyText(abbr.text, '縮寫 ' + abbr.text); else toastError('複製失敗：' + abbr.error); };
    $('#mdCopyLine').onclick = () => { if (line.ok) copyText(line.text, '月份資訊 ' + line.text); else toastError('複製失敗：' + line.error); };
  }
  // Device-local navigation preferences never change financial data.
  const navDefaults = ['home','history','entry','preorder','more'];
  const navKey='sakura-nexus.nav.1';
  const navBar=document.querySelector('.bottom-nav');
  const navItems=new Map([...navBar.children].map(a=>[a.dataset.nav,a]));
  const extras={
    savings:['儲蓄','儲蓄餘額','M4 7a8 3 0 1 0 16 0a8 3 0 1 0-16 0M4 7v10c0 4 16 4 16 0V7M4 12c0 4 16 4 16 0'],
    finance:['資金','資金管理','M3 20h18 M6 16v-4 M12 16V4 M18 16V8'],
    accounts:['餘額','日常餘額','M3 8l9-5 9 5H3 M6 11v7 M12 11v7 M18 11v7 M3 21h18'],
    fixed:['固定','固定支出與繳款','M4 5h16v16H4z M8 3v4 M16 3v4 M4 10h16 M9 15h6'],
    reserve:['預留','資金預留','M3 6h16v14H3z M3 6l14-3v3 M21 11h-7v5h7z'],
    forecast:['預測','未來預測','M3 19L10 11l4 3 7-10 M14 4h7v7'],
    maintenance:['維修','機車維修','M14 4a5 5 0 0 0-5 6L3 16v4h4l6-6a5 5 0 0 0 6-6l-3 3-5-5z'],
    tools:['月份','月份查詢','M3 5h18v16H3z M7 3v4 M17 3v4 M3 10h18 M8 15h1 M14 15h1'],
    settings:['設定','系統設定','M3 6h5m4 0h9M3 18h10m4 0h4 M8 4h4v4H8z M13 16h4v4h-4z']
  };
  for (const [key,[short,,path]] of Object.entries(extras)) {
    const a=navItems.get('history').cloneNode(true);
    a.href='#'+key; a.dataset.nav=key; a.lastChild.textContent=short;
    a.querySelector('path').setAttribute('d',path); navItems.set(key,a);
  }
  let pins=navDefaults.slice();
  try {
    const saved=JSON.parse(localStorage.getItem(navKey));
    if(Array.isArray(saved)&&saved.length<=6&&saved.includes('more')&&new Set(saved).size===saved.length&&saved.every(k=>navItems.has(k))) pins=saved;
  } catch {}
  function markNav(){
    const key=location.hash.slice(1)||'home';
    const active=key==='navigation'&&pins.includes('settings')?'settings':pins.includes(key)?key:key==='order'&&pins.includes('preorder')?'preorder':'more';
    for(const k of pins) {
      const a=navItems.get(k);
      a.classList.toggle('active',k===active);
      if(k===active)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
    }
  }
  function drawNav(){
    navBar.style.gridTemplateColumns='repeat('+pins.length+',1fr)';
    navBar.replaceChildren(...pins.map(k=>navItems.get(k)));markNav();
    drawEditor('nav',pins,navItems.keys(),6,saveNav);
  }
  function drawEditor(prefix,items,choices,limit,save){
    const home=prefix==='quick';
    const current=$('#'+prefix+'Current'),available=$('#'+prefix+'Available');
    current.replaceChildren();available.replaceChildren();
    $('#'+prefix+'Count').textContent=items.length+' / '+limit;
    const row=(key,idx)=>{
      const name=home?quickNames[key]:extras[key]?.[1] || navItems.get(key).textContent;
      const box=document.createElement('div');box.className='navRow';
      const link=document.createElement('a');link.href='#'+key;
      link.append(navItems.get(key==="order"?"preorder":key).firstElementChild.cloneNode(true),name);
      box.append(link);
      function control(label,desc,action,disabled=false){
        const b=document.createElement('button');b.type='button';b.textContent=label;
        b.setAttribute('aria-label',(home?'首頁快捷欄':'')+desc+name);b.disabled=disabled;
        b.onclick=()=>{const next=items.slice();action(next);save(next);};box.append(b);
      }
      if(idx>=0){
        control('↑','向前移動',n=>n.splice(idx-1,0,...n.splice(idx,1)),idx===0);
        control('↓','向後移動',n=>n.splice(idx+1,0,...n.splice(idx,1)),idx===items.length-1);
        control(key==='more'?'保留':'移除','移除',n=>n.splice(idx,1),key==='more');
        current.append(box);
      }else{
        control('＋ 加入','加入',n=>home?n.push(key):n.splice(n.indexOf('more'),0,key),items.length>=limit);
        available.append(box);
      }
    };
    items.forEach(row);
    for(const key of choices)if(!items.includes(key))row(key,-1);
    $('#'+prefix+'Hint').textContent=items.length===limit?'選單已滿，先移除一項再加入。':home?'點「加入」即可顯示在首頁。':'點名稱開啟頁面，點「加入」放到底部。';
  }
  function saveNav(next){
    try {localStorage.setItem(navKey,JSON.stringify(next));}
    catch {toast('瀏覽器無法儲存，選單保持原樣');return;}
    pins=next;drawNav();
  }
  $('#navReset').onclick=()=>saveNav(navDefaults.slice());
  drawNav();

  const quickNames={entry:'新增記帳',order:'新增預購',history:'收支明細',finance:'資金管理',preorder:'預購清單',accounts:'日常餘額',savings:'儲蓄餘額',fixed:'固定支出',reserve:'資金預留',forecast:'未來預測',maintenance:'機車維修',tools:'月份查詢',settings:'系統設定'};
  const quickKey='sakura-nexus.home.1', quickDefaults=['entry','order','history','finance'];
  function drawQuick(items){
    const grid=$('#homeQuick');
    grid.replaceChildren();
    items.forEach((key,i)=>{
      const a=document.createElement('a');a.href='#'+key;a.className='mod-card';
      const icon=navItems.get(key==='order'?'preorder':key).firstElementChild.cloneNode(true);
      const top=el('span',{cls:'mod-top'},[el('span',{cls:'mod-ico'},[icon]),el('span',{cls:'mod-no',text:'M.0'+(i+1)})]);
      a.append(top,el('strong',{text:quickNames[key]}));grid.append(a);
    });
    if(!items.length)grid.append(el('a',{attrs:{href:'#quick'},text:'＋ 加入常用功能'}));
    drawEditor('quick',items,Object.keys(quickNames),8,saveQuick);
  }
  function saveQuick(items){
    try{ localStorage.setItem(quickKey,JSON.stringify(items)); }
    catch{ toast('無法儲存，已保留原配置');return; }
    drawQuick(items);
  }
  let initial=quickDefaults;
  try{
    const stored=JSON.parse(localStorage.getItem(quickKey));
    if(Array.isArray(stored)&&stored.length<=8&&stored.every(k=>typeof k==='string'&&Object.hasOwn(quickNames,k))&&new Set(stored).size===stored.length)initial=stored;
  }catch{}
  drawQuick(initial);
  $('#quickReset').onclick=()=>saveQuick(quickDefaults);

  function combined(){return state.settings.splitAccounts!==true;}
  // A separate ledger keeps combined-mode entries out of older cash/bank histories.
  function workingAccounts(date=localTodayStr()){
    if(!combined())return accounts;
    const found=accounts.find(a=>a.id==='nexus-daily');
    if(found)return accounts.map(a=>a===found?{...a,active:true,effectiveDate:date&&date<a.effectiveDate?date:a.effectiveDate}:a);
    return [...accounts,{id:'nexus-daily',name:'日常餘額',active:true,openingBalance:0,effectiveDate:date||localTodayStr()}];
  }
  function hintDeposit(){
    const selected=curType==='expense'&&$('#txCategory').value==='儲蓄';
    $('#depositHint').hidden=!selected;
    if(selected)$('#txReserve').closest('details').open=true;
  }
  function renderDeposits(){
    const box=$('#deposits');box.replaceChildren();
    const entries=txs.filter(t=>t.savingsDeposit).sort((a,b)=>b.date.localeCompare(a.date));
    if(!entries.length)box.append(el('p',{cls:'empty',text:'尚無存入紀錄'}));
    for(const t of entries){
      const item=el('div',{cls:'depositRow'});
      const left=el('div',null,[el('b',{text:t.note||'存入儲蓄'}),el('small',{text:t.date+' · '+(combined()?'日常餘額':accountName(t.account))})]);
      const value=el('strong',{text:state.settings.hide?'••••':'+ NT$ '+fmt(t.amount)});
      item.append(left,value,el('button',{cls:'btn small',attrs:{type:'button'},dataset:{txEdit:t.id},text:'編輯'}));
      box.append(item);
    }
  }
  function renderMoney(){
    renderDeposits();hintDeposit();
    const unified=combined();
    $('#accountMode').value=unified?'combined':'split';
    $('#dailyForm').hidden=!unified;
    $('#splitFields').hidden=unified;
    $('#txAccount').closest('label').hidden=unified&&curType!=='transfer';
    $('#txAccountFilter').closest('label').hidden=unified;
    $('#fxPayAccount').closest('label').hidden=unified;
    $('[data-type="transfer"]').hidden=unified&&curType!=='transfer';
    $('#txForm .type-row').style.gridTemplateColumns=unified&&curType!=='transfer'?'1fr 1fr':'';
    $('#saveMode').textContent=modeLabel(currentMode)+' · 獨立存款';
    renderSavingsBalance();
    $('#dailyForm').previousElementSibling.querySelector('small').textContent=unified?'目前日常餘額':'全部帳戶合計';
  }
  $('#accountPrefs').onclick=()=>{$('#moneyPrefs').open=true;};
  $('#accountMode').onchange=async e=>{
    const draft=draftClone();draft.settings.splitAccounts=e.target.value==='split';
    if(await commitDraft(draft)){
      $('#txAccountFilter').value='all';txFilter.account='all';
      if(combined()&&curType==='transfer'&&!txEditingId)resetTxForm();
      renderAll();toast(combined()?'已合併顯示，原帳戶紀錄保留':'已切換為分帳管理');
    }else renderMoney();
  };
  for(const saving of [true,false]){
    const form=saving?$('#savingsForm'):$('#dailyForm');
    form.onsubmit=async e=>{
      e.preventDefault();
      const amount=(saving?$('#savingInput'):$('#dailyInput')).valueAsNumber;
      if(!Number.isSafeInteger(amount)||(saving&&amount<0)){toast('請輸入有效的整數金額');return;}
      const draft=draftClone();
      if(saving)draft.settings.savings=amount;
      else{
        if(!combined())return;
        const delta=amount-totalAccountBalance(accounts,txs);
        draft.accounts=workingAccounts().map(a=>a.id==='nexus-daily'?{...a,openingBalance:a.openingBalance+delta}:a);
        if(!Number.isSafeInteger(delta)||!Number.isSafeInteger(draft.accounts.find(a=>a.id==='nexus-daily').openingBalance)||totalAccountBalance(draft.accounts,txs)!==amount){toast('金額超出範圍');return;}
      }
      if(!await commitDraft(draft))return;
      form.reset();renderAll();toast(saving?'已更新獨立儲蓄餘額':'已更新日常餘額');
    };
  }
  const moduleGroups=[
    ['收支與預購',['entry','history','preorder','order']],
    ['資金管理',['finance','accounts','savings','fixed','reserve','forecast']],
    ['生活與工具',['maintenance','tools','settings']]
  ];
  for(const [heading,keys] of moduleGroups){
    const links=el('div',{cls:'moduleTiles'});
    for(const key of keys){
      const a=el('a',{attrs:{href:'#'+key}});
      a.append(navItems.get(key==='order'?'preorder':key).firstElementChild.cloneNode(true),quickNames[key]);
      links.append(a);
    }
    $('#modules').append(el('h2',{cls:'subhead',text:heading}),links);
  }

  function confirmPo(title,message,action='確認刪除'){
    const dlg=$('#poConfirm');
    if(dlg.open)return Promise.resolve(false);
    const snapshot=state;
    $('#poQuestion').textContent=title;
    $('#poImpact').textContent=message;
    $('#poYes').textContent=action;
    return new Promise(resolve=>{
      let accepted=false;
      function cancel(){dlg.close();}
      window.addEventListener('hashchange',cancel,{once:true});
      dlg.addEventListener('close',()=>{
        window.removeEventListener('hashchange',cancel);
        if(accepted&&snapshot!==state)toast('資料已變動，請重新確認');
        resolve(accepted&&snapshot===state);
      },{once:true});
      $('#poYes').onclick=()=>{accepted=true;dlg.close();};
      $('#poNo').onclick=cancel;
      dlg.showModal();
    });
  }
  function show(view) {
    document.querySelectorAll('.view').forEach(v => { v.hidden = true; });
    const elm = document.getElementById('view-' + view); if (elm) elm.hidden = false;
    document.querySelectorAll('.bottom-nav a').forEach(a => a.classList.toggle('active', a.dataset.nav === view));
    window.scrollTo(0, 0);
  }
  function route() {
    const h = (location.hash || '#home').replace('#', '');
    const map = { savings:'savings',navigation:'navigation',quick:'quick', home: 'home', finance: 'finance', preorder: 'preorder', maintenance: 'maintenance', tools: 'tools', settings: 'settings' };
    const financePages=['finance','entry','history','accounts','fixed','reserve','forecast'];
    const v = financePages.includes(h) ? 'finance' : h==='order' ? 'preorder' : h==='more' ? 'more' : Object.hasOwn(map,h) ? map[h] : 'home';
    document.querySelectorAll('[data-pane]').forEach(node=>node.hidden=node.dataset.pane!==h);
    show(v);renderMoney();
    document.body.classList.toggle('onHome',v==='home');
    markNav();
    if (v === 'home') { renderHomeSummary(); renderPending(); }

    if (v === 'finance') { renderHomeSummary(); renderFinanceSummary(); renderFixed(); renderFxList(); renderReserves(); refreshFxPayForm(); refreshReserveSelect(); renderTx(); renderAccounts(); renderTxStats(); renderTxHistory(); }
    if (v === 'preorder') renderPo();
    if (v === 'maintenance') renderMt();
    if (v === 'tools') renderMonths();
    if (v === 'home' || v === 'finance') applyLiveMasking();
  }
  function renderAll() {
    renderMoney();
    renderHomeSummary(); renderPending(); renderFixed(); renderFxList(); renderReserves(); renderFinanceSummary(); refreshFxPayForm(); refreshReserveSelect(); renderTx(); renderAccounts(); renderTxStats(); renderTxHistory(); renderPo(); renderMt(); renderMonths(); renderCategories(); refreshTxCatFilter();
    applyLiveMasking();
  }

  /* ---- 設定：主題／隱藏（經資料層提交） ---- */
  function applyThemeHide() {
    document.body.dataset.theme = state.settings.theme;
    document.body.classList.toggle('hide-amounts', state.settings.hide);
    if(state.settings.hide){$('#savingInput').value='';$('#dailyInput').value='';}
    const hb = $('#hideBtn'); if (hb) hb.setAttribute('aria-pressed', String(state.settings.hide));
    if(hb) {
      hb.title=state.settings.hide?'顯示金額':'隱藏金額';
      hb.setAttribute('aria-label',hb.title);
    }
    const hb2 = $('#hideBtn2'); if (hb2) hb2.textContent = state.settings.hide ? '顯示金額' : '隱藏金額';
    const tb = $('#themeBtn'); if (tb) tb.textContent = state.settings.theme === 'dark' ? '切換為淺色' : '切換為深色';
    // 隱藏切換後同步更新首頁數字 aria-label（隱藏時不可透露金額）。
    renderCoreNum();
  }

  /* 正式模式假資料遮蔽：首頁與財務摘要的示範資金數字改顯示「尚未設定」，
     示範模式完整還原。僅視覺遮蔽，不改任何資料、不補財務公式。 */
  function maskAmountEl(elm, live) {
    if (live) {
      if (elm.dataset.origText === undefined) elm.dataset.origText = elm.textContent;
      if (elm.dataset.origAmount === undefined && elm.hasAttribute('data-amount')) elm.dataset.origAmount = elm.getAttribute('data-amount');
      elm.removeAttribute('data-amount'); // 移除 data-amount，避免隱藏樣式把「尚未設定」遮成 ••••
      elm.textContent = '尚未設定';
    } else {
      if (elm.dataset.origText !== undefined) elm.textContent = elm.dataset.origText;
      if (elm.dataset.origAmount !== undefined) elm.setAttribute('data-amount', elm.dataset.origAmount);
    }
  }
  /* V0.10.0：正式模式假資料遮蔽改為「未設定才遮蔽」——有真實資料（已設定帳戶）
     的正式模式顯示由資料層計算的數字；無帳戶時顯示「尚未設定」，不假設零餘額。
     分配條／圖例／allocEmpty 的顯示由 renderHomeSummary 擁有，本函式不再覆寫。 */
  function applyLiveMasking() {
    const live = currentMode === 'live';
    const liveUnset = live && accounts.length === 0;
    document.body.classList.toggle('live-mode', liveUnset);
    document.querySelectorAll('.core-grid strong').forEach(elm => maskAmountEl(elm, liveUnset));
    document.querySelectorAll('.fundSheet strong').forEach(elm => maskAmountEl(elm, liveUnset));
    const note = document.querySelector('.core-note');
    if (note) {
      if (liveUnset) {
        if (note.dataset.origHtml === undefined) note.dataset.origHtml = note.innerHTML;
        note.textContent = '設定日常餘額後即可查看可用金額。';
      } else if (note.dataset.origHtml !== undefined) note.innerHTML = note.dataset.origHtml;
    }
    const demoNote = document.querySelector('#view-home .demo-note');
    if (demoNote) {
      if (liveUnset) {
        if (demoNote.dataset.origText === undefined) demoNote.dataset.origText = demoNote.textContent;
        demoNote.textContent = '正式模式：尚未設定資金資料，財務計算邏輯尚未定案。';
      } else if (demoNote.dataset.origText !== undefined) demoNote.textContent = demoNote.dataset.origText;
    }
    const tag = document.querySelector('.core-label .demo-tag');
    if (tag) tag.textContent = live ? '正式模式' : '示範資料';
    /* V0.7.0：車輛卡片由 renderVehicle 依快照渲染；正式模式 vehicles 為空時
       本身即顯示「尚未設定」，不再於此處覆寫文字。 */
  }

  /* ---- 模式 UI ---- */
  function showUpgrade(){
    const info=$('#upgradeInfo'),recover=$('#upgradeRestore'),save=$('#upgradeSave');
    recover.disabled=save.disabled=true;
    try{
      const b=getUpgradeBook(Vault.store,currentMode);
      if(!b){info.textContent=modeLabel(currentMode)+' · 尚無舊帳本，下次更新時會自動備份。';return;}
      info.textContent=modeLabel(currentMode)+' · '+new Date(b.exportedAt).toLocaleString('zh-TW')+' · '+b.transactions.length+' 筆收支';
      recover.disabled=save.disabled=false;
    }catch(e){info.textContent='快照目前無法使用，請重新載入或匯出帳本。';}
  }
  $('#upgradeSave').onclick=async()=>{
    try{
      const b=getUpgradeBook(Vault.store,currentMode);if(!b)return;
      await Vault.saveBackup(b,true);
    }catch{toastError('快照匯出失敗，請確認版本與資料。');}
  };
  $('#upgradeRestore').onclick=async()=>{
    try{
      const mode=currentMode,b=getUpgradeBook(Vault.store,mode);
      if(!b)return;
      if(!await confirmPo('還原更新前的帳本？',modeLabel(mode)+' · '+new Date(b.exportedAt).toLocaleString('zh-TW')+'。之後新增的資料將由快照取代。會先保留目前帳本，可用「復原」撤銷。','確認還原'))return;
      if(mode!==currentMode || JSON.stringify(b)!==JSON.stringify(getUpgradeBook(Vault.store,mode)) || JSON.stringify(JSON.parse(Vault.store.getItem(snapshotKey(mode))))!==JSON.stringify(state)){
        toastError('資料已變動，請重新載入後再試。');return;
      }
      const result=await Vault.transaction(store=>restoreFromBackup(store,mode,b,state));
      if(!result.ok){toastError(result.error);return;}
      location.reload();
    }catch{toastError('無法完成快照還原，請重新載入確認。');}
  };

  function updateModeUI() {
    showUpgrade();
    const label = $('#modeLabel');
    if (label) label.textContent = '目前模式：' + modeLabel(currentMode) + (currentMode === 'live' ? '（初始空白，僅含你新增的資料）' : '（示範資料）');
    const d = $('#modeDemoBtn'), l = $('#modeLiveBtn');
    if (d) d.setAttribute('aria-pressed', String(currentMode === 'demo'));
    if (l) l.setAttribute('aria-pressed', String(currentMode === 'live'));
    const tgt = $('#migTarget');
    if (tgt) tgt.textContent = '遷移目標模式：' + modeLabel(currentMode) + '。遷移前請確認目標模式，示範資料不會自動灌入正式模式。';
  }

  /* ---- V0.8.0：舊已付金額啟動遷移 ----
     目前模式快照中，凡無付款事件陣列（或為空）且 paid > 0 的預購，皆把舊 paid
     轉為一筆明示歷史付款事件（不自動新增交易／支出）。已含事件者不動（冪等）。
     遷移失敗（寫入失敗）時保留舊快照並提示，資料不變。 */
  async function migratePoLegacyPaid() {
    const res = migratePreorderListLegacyPaid(state.preorders, localTodayStr());
    if (res.migratedCount === 0) return;
    const draft = draftClone();
    draft.preorders = res.list;
    if (!await commitDraft(draft)) return; // commitDraft 失敗時已提示，舊資料保留
    toast('已將 ' + res.migratedCount + ' 筆預購的舊已付金額轉為付款紀錄');
  }

  /* ---- V0.10.0：舊版固定支出啟動升級 ----
     目前模式快照中凡為舊版項目（無 cycle、due 自由文字＋paid 布林）者，皆經
     normalizeFixedItem 升級為期數模型（月週期；due「每月 N 日」解析為 dueDay；
     舊 paid＝true 者為升級當月建立一筆已付快照）。已是新版者不動（冪等）。
     升級失敗（寫入失敗）時保留舊快照並提示，資料不變；領域函式與渲染皆可
     直接處理舊版項目，故即使寫回失敗，畫面仍正確顯示。 */
  async function migrateFixedLegacy() {
    const key = localMonthKey(new Date());
    let changed = false;
    const next = state.fixed.map(f => {
      if (!f || typeof f.cycle === 'string') return f;
      changed = true;
      return normalizeFixedItem(f, key);
    });
    if (!changed) return;
    const draft = draftClone();
    draft.fixed = next;
    if (!await commitDraft(draft)) return; // commitDraft 失敗時已提示，舊資料保留
    toast('已將舊版固定支出升級為期數模型');
  }

  /* ---- V0.12.0：分類預設補齊（舊快照升級） ----
     V0.11.0 快照缺少 categories 時，補齊預設分類並經 tryCommit 寫回（冪等；
     已有 categories 者不動）。寫入失敗時保留舊快照並提示，畫面仍以記憶體內
     的預設分類顯示（syncFromState 的備援），不影響操作。 */
  async function migrateCategoriesDefaults() {
    if (Array.isArray(state.categories)) return;
    const draft = draftClone();
    draft.categories = defaultCategorySeed();
    if (!await commitDraft(draft)) return; // commitDraft 失敗時已提示，舊資料保留
    toast('已建立預設分類');
  }

  /* ---- V0.12.0：分類管理（設定頁） ----
     新增／改名／停用／啟用／刪除皆經領域純函式＋tryCommit；改名同步更新交易、
     被引用者刪除時拒絕（皆為同一提交，失敗保留舊資料）。 */
  function kindLabel(kind) {
    return kind === 'expense' ? '支出' : kind === 'income' ? '收入' : '支出與收入通用';
  }
  function renderCategories() {
    const box = $('#catList');
    if (!box) return;
    box.textContent = '';
    if (categories.length === 0) {
      box.appendChild(el('p', { cls: 'empty', text: '尚無分類，請先新增。' }));
      return;
    }
    for (const c of categories) {
      const used = categoryUsageCount(txs, c.name);
      const row = el('div', { cls: 'set-row' });
      const left = el('div', null, [
        el('b', { text: c.name + (c.enabled === false ? '（已停用）' : '') }),
        el('small', { text: kindLabel(c.kind) + (used > 0 ? ' · 被 ' + used + ' 筆交易引用' : ' · 未被交易引用') }),
      ]);
      row.appendChild(left);
      const right = el('span', { style: 'display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end' });
      right.appendChild(el('button', { cls: 'btn small', dataset: { catRename: c.id }, attrs: { type: 'button' }, text: '改名' }));
      right.appendChild(el('button', { cls: 'btn small', dataset: { catToggle: c.id }, attrs: { type: 'button' }, text: c.enabled === false ? '啟用' : '停用' }));
      right.appendChild(el('button', { cls: 'btn small', dataset: { catDel: c.id }, attrs: { type: 'button' }, text: '刪除' }));
      row.appendChild(right);
      box.appendChild(row);
    }
  }
  function refreshCategoryUI() {
    renderCategories();
    setCats();
    refreshTxCatFilter();
    refreshFxPayCategory();
    renderTx();
    renderTxHistory();
    renderTxStats();
  }


  /* ---- 備份／還原 ---- */
  function hideRestoreSummary() {
    pendingRestore = null;
    const s = $('#restoreSummary'); if (s) s.hidden = true;
    const f = $('#importFile'); if (f) f.value = '';
  }
  /* V0.13.0：還原預覽摘要改由 backupSummary 產生（全部 8 個集合筆數，V0.12.0
     只列 4 個集合），警告由 inspectBackup 產生（較新版本備份、未知欄位、未來
     匯出時間、不可信 HTML 樣式）。取消只關閉預覽，不寫入任何資料。 */
  function showRestoreSummary(backup, warnings) {
    pendingRestore = backup;
    const s = $('#restoreSummary'); if (!s) return;
    const t = $('#restoreSummaryText'); if (!t) return;
    t.textContent = '';
    const sum = backupSummary(backup);
    const lines = [
      '備份模式：' + modeLabel(backup.mode) + '（備份檔案）',
      '還原目標：' + modeLabel(currentMode) + '（目前模式）',
      '備份版本：' + backup.appVersion + '／schemaVersion ' + backup.schemaVersion,
    ];
    if (sum.ok) {
      const c = sum.counts;
      lines.push('記帳 ' + c.transactions + ' 筆、帳戶 ' + c.accounts + ' 筆、固定支出 ' + c.fixed + ' 筆、預留 ' + c.reserves + ' 筆、預購 ' + c.preorders + ' 筆、維修 ' + c.maintenance + ' 筆、車輛 ' + c.vehicles + ' 筆、分類 ' + c.categories + ' 筆（共 ' + sum.total + ' 筆）');
    } else {
      lines.push('記帳 ' + backup.transactions.length + ' 筆、固定支出 ' + backup.fixed.length + ' 筆、預購 ' + backup.preorders.length + ' 筆、維修 ' + backup.maintenance.length + ' 筆');
    }
    lines.push('匯出時間：' + backup.exportedAt);
    if (backup.mode !== currentMode) lines.push('警告：備份模式與目前模式不同。確認後將以備份資料覆蓋目前模式的資料，備份模式本身不會被更動。');
    (warnings || []).forEach(w => lines.push('注意：' + w));
    lines.push('確認後將先把目前資料存為還原前備份，之後可用「復原到還原前狀態」回復。');
    for (const line of lines) t.appendChild(el('p', { text: line }));
    s.hidden = false;
  }
  async function doRestoreConfirm() {
    if (!pendingRestore) return;
    const backup = pendingRestore;
    if (backup.mode !== currentMode) {
      if (!window.confirm('備份模式為' + modeLabel(backup.mode) + '，目前模式為' + modeLabel(currentMode) + '。\n確定要用這份備份覆蓋目前模式的資料嗎？此操作不會更動另一個模式的資料。')) return;
    } else {
      if (!window.confirm('確定要用這份備份覆蓋目前模式（' + modeLabel(currentMode) + '）的全部資料嗎？還原前會先保存目前資料。')) return;
    }
    /* V0.13.0：還原走資料層單一路徑 restoreFromBackup（先驗證、再保存還原前
       快照、再經 tryCommit 提交；任一步失敗皆保留原資料，絕不顯示成功）。 */
    const res = await Vault.transaction(store=>restoreFromBackup(store, currentMode, backup, state));
    if (!res.ok) { toastError('還原失敗：' + res.error + '，資料未變更'); return; }
    state = res.snapshot;
    syncFromState();
    hideRestoreSummary();
    applyThemeHide(); renderAll();
    toast('已還原備份');
  }
  async function doPrerestore() {
    /* V0.13.0：復原走資料層單一路徑 undoRestore（讀取還原前快照、解析＋驗證、
       經 tryCommit 寫回；無備份／損壞／驗證失敗時原資料不動）。確認對話框在前。 */
    if (!await confirmPo('復原到還原前狀態？', modeLabel(currentMode)+'的資料將回到最近一次還原之前。','確認復原')) return;
    const res = await Vault.transaction(store=>undoRestore(store, currentMode, state));
    if (!res.ok) {
      if (res.reason === 'none') toast('沒有可復原的還原前備份');
      else toastError(res.error + '，資料未變更');
      return;
    }
    state = res.snapshot;
    syncFromState();
    applyThemeHide(); renderAll();
    toast('已復原到還原前狀態');
  }

  /* ---- 初始化 ---- */
  await (async function init() {
    state = JSON.parse(Vault.store.getItem(snapshotKey(currentMode)));
    syncFromState();
    applyThemeHide();
    updateModeUI();
    await migrateCategoriesDefaults();
    await migrateFixedLegacy();
    await migratePoLegacyPaid();

    // 主題
    $('#themeBtn').addEventListener('click', async () => {
      const draft = draftClone();
      draft.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
      if (!await commitDraft(draft)) return;
      applyThemeHide();
      toast(state.settings.theme === 'dark' ? '已切換深色模式' : '已切換淺色模式');
    });
    // 金額隱藏
    const toggleHide = async () => {
      const draft = draftClone();
      draft.settings.hide = !state.settings.hide;
      if (!await commitDraft(draft)) return;
      applyThemeHide();
      /* V0.12.0：圖例百分比與下拉選項文字非 data-amount 元素，須重新渲染才會
         依隱藏設定顯示／隱藏，故切換後重繪全部畫面。 */
      renderAll();
      toast(state.settings.hide ? '金額已隱藏' : '金額已顯示');
    };
    $('#hideBtn').addEventListener('click', toggleHide);
    $('#hideBtn2').addEventListener('click', toggleHide);

    // V0.12.0：分類新增（設定頁；名稱／種類皆經領域純函式驗證，寫入經 tryCommit）
    const catForm = $('#catForm');
    if (catForm) catForm.addEventListener('submit', async e => {
      e.preventDefault();
      if (catSubmitting) return; // 重複提交守衛
      const err = $('#catError');
      const input = { name: $('#catName').value, kind: $('#catKind').value };
      catSubmitting = true;
      try {
        const built = buildCategoryRecord(input, genId());
        if (!built.ok) { err.textContent = '新增失敗：' + built.error; err.hidden = false; return; }
        const res = addCategory(categories, built.record);
        if (!res.ok) { err.textContent = '新增失敗：' + res.error; err.hidden = false; return; }
        err.hidden = true;
        const draft = draftClone();
        draft.categories = res.list;
        if (!await commitDraft(draft)) return;
        catForm.reset();
        refreshCategoryUI();
        toast('已新增分類「' + built.record.name + '」');
      } finally {
        catSubmitting = false;
      }
    });


    // 記帳（V0.9.0：新增／編輯共用表單，轉帳為單筆原子紀錄；寫入皆經領域純函式＋tryCommit）
    setCats(); $('#txDate').value = localTodayStr(); // 本地今天；只在初次載入設定，不動使用者正在編輯的欄位
    refreshTxAccountSelects();
    document.querySelectorAll('.type-btn').forEach(b => b.addEventListener('click', () => {
      document.querySelectorAll('.type-btn').forEach(x => x.classList.remove('active'));
      b.classList.add('active'); curType = b.dataset.type; setCats();hintDeposit();
      const tr = $('#txTransferRow'); if (tr) tr.hidden = curType !== 'transfer';
      const err = $('#txError'); if (err) err.hidden = true;
    }));
    $('#txCategory').addEventListener('change',hintDeposit);
    const txCancel = $('#txCancelEdit');
    if (txCancel) txCancel.addEventListener('click', () => { resetTxForm(); location.hash='history'; toast('已取消編輯'); });
    $('#txForm').addEventListener('submit', async e => {
      e.preventDefault();
      if (txSubmitting) return; // 重複提交守衛：同一提交未完成前忽略再次提交
      const input = collectTxInput();
      if(combined()&&!txEditingId&&input.type!=='transfer')input.account='nexus-daily';
      /* 金額以整數 TWD 儲存（與基線 Math.round 一致）；非數字、負值、非整數由領域驗證拒絕。 */
      if (Number.isFinite(input.amount)) input.amount = Math.round(input.amount);
      const err = $('#txError');
      const old=txs.find(t=>t.id===txEditingId);
      const deposit=input.type==='expense'&&input.category==='儲蓄'&&(!old||old.savingsDeposit||old.category!=='儲蓄'||old.type!=='expense');
      if(deposit&&old&&!old.savingsDeposit&&!canDeleteLinkedTxAll(state,old.id).ok){
        err.textContent='這筆支出已連結其他項目，無法改為儲蓄。';err.hidden=false;return;
      }
      if(deposit&&!input.account&&combined())input.account='nexus-daily';
      if(deposit&&!input.account){err.textContent='請選擇存入儲蓄的扣款帳戶。';err.hidden=false;return;}
      const editAccounts=combined()&&input.account==='nexus-daily'?workingAccounts(input.date):accounts;
      txSubmitting = true;
      try {
        if (txEditingId) {
          const res = updateTransaction(txs, txEditingId, input, editAccounts, reserves);
          if (!res.ok) { err.textContent = '修改失敗：' + res.error; err.hidden = false; return; }
          err.hidden = true;
          const draft = draftClone();
          draft.transactions = res.list;
          draft.accounts=editAccounts;
          const changed=draft.transactions.find(t=>t.id===txEditingId);
          if(deposit)changed.savingsDeposit=true;else delete changed.savingsDeposit;
          if (!await commitDraft(draft)) return;
          resetTxForm(); location.hash='history'; renderTx(); renderTxStats(); renderTxHistory(); renderAccounts(); renderReserves(); renderHomeSummary(); renderFinanceSummary(); toast('已儲存記帳修改');
        } else {
          const ledgers=workingAccounts(input.date);
          const built = input.type === 'transfer'
            ? buildTransferRecord(input, genId(), ledgers)
            : buildTransactionRecord(input, genId(), ledgers, reserves);
          if (!built.ok) { err.textContent = '請填寫完整記帳資訊：' + built.error; err.hidden = false; return; }
          err.hidden = true;
          if(deposit)built.record.savingsDeposit=true;
          const res = addTransaction(txs, built.record, ledgers);
          if (!res.ok) { err.textContent = '新增失敗：' + res.error; err.hidden = false; return; }
          const draft = draftClone();
          draft.transactions = res.list;
          draft.accounts=ledgers;
          if (!await commitDraft(draft)) return;
          resetTxForm(); location.hash='history'; renderTx(); renderTxStats(); renderTxHistory(); renderAccounts(); renderReserves(); renderHomeSummary(); renderFinanceSummary();
          toast(deposit?'已存入儲蓄':input.type === 'transfer' ? '已加入轉帳（單筆紀錄，不計收入支出）' : '已加入記帳');
        }
      } finally {
        txSubmitting = false;
      }
    });
    // 帳戶（V0.9.0：新增／編輯共用表單；刪除被引用時拒絕，改用停用）
    const accEff = $('#accEffective'); if (accEff) accEff.value = localTodayStr();
    const accForm = $('#accForm');
    if (accForm) accForm.addEventListener('submit', async e => {
      e.preventDefault();
      if (accSubmitting) return; // 重複提交守衛
      const input = collectAccInput();
      if (Number.isFinite(input.openingBalance)) input.openingBalance = Math.round(input.openingBalance);
      accSubmitting = true;
      try {
        if (accEditingId) {
          const res = updateAccount(accounts, accEditingId, input, txs);
          if (!res.ok) { toast('修改失敗：' + res.error); return; }
          const draft = draftClone();
          draft.accounts = res.list;
          if (!await commitDraft(draft)) return;
          resetAccForm(); renderAccounts(); renderTx(); renderTxStats(); renderTxHistory(); renderHomeSummary(); renderFinanceSummary(); refreshFxPayForm(); toast('已儲存帳戶修改');
        } else {
          const built = buildAccountRecord(input, genId());
          if (!built.ok) { toast('請填寫完整帳戶資訊：' + built.error); return; }
          const res = addAccount(accounts, built.record);
          if (!res.ok) { toast('新增失敗：' + res.error); return; }
          const draft = draftClone();
          draft.accounts = res.list;
          if (!await commitDraft(draft)) return;
          resetAccForm(); renderAccounts(); refreshTxAccountSelects(); renderHomeSummary(); renderFinanceSummary(); refreshFxPayForm(); toast('已新增帳戶');
        }
      } finally {
        accSubmitting = false;
      }
    });
    const accCancel = $('#accCancelEdit');
    if (accCancel) accCancel.addEventListener('click', () => { resetAccForm(); toast('已取消編輯'); });
    // 統計期間（V0.10.0：首頁與財務頁共用；切換後重算摘要、期數與付款選項）
    const bindPeriod = (id) => {
      const elm = $(id);
      if (elm) elm.addEventListener('change', () => {
        summaryPeriod = elm.value === 'year' ? 'year' : elm.value === 'all' ? 'all' : 'month';
        renderHomeSummary(); renderFinanceSummary(); renderFixed(); refreshFxPayForm();
      });
    };
    bindPeriod('#homePeriod');
    bindPeriod('#finPeriod');
    // 預測期間（V0.11.0：1／3／6 個月測試視圖）
    document.querySelectorAll('#fcHorizonRow [data-fc-horizon]').forEach(btn => {
      btn.addEventListener('click', () => { fcHorizon = Number(btn.dataset.fcHorizon) || 3; renderForecast(); });
    });
    // 固定支出（V0.10.0：新增／編輯共用表單；寫入皆經領域純函式＋tryCommit）
    const fxCycleSel = $('#fxCycle');
    if (fxCycleSel) fxCycleSel.addEventListener('change', fxCycleRows);
    fxCycleRows();
    const fxPayOccSel = $('#fxPayOcc');
    if (fxPayOccSel) fxPayOccSel.addEventListener('change', () => {
      const v = fxPayOccSel.value;
      if (!v) return;
      const parts = v.split('|');
      const occ = occurrenceFor(fixed, parts[0], parts[1]);
      if (occ) { const amt = $('#fxPayAmount'); if (amt) amt.value = String(occ.amount); }
    });
    const fxForm = $('#fxForm');
    if (fxForm) fxForm.addEventListener('submit', async e => {
      e.preventDefault();
      if (fxSubmitting) return; // 重複提交守衛
      const input = collectFxInput();
      if (Number.isFinite(input.amount)) input.amount = Math.round(input.amount);
      const err = $('#fxError');
      fxSubmitting = true;
      try {
        if (fxEditingId) {
          const res = updateFixedItem(fixed, fxEditingId, input);
          if (!res.ok) { err.textContent = '修改失敗：' + res.error; err.hidden = false; return; }
          err.hidden = true;
          const draft = draftClone();
          draft.fixed = res.list;
          if (!await commitDraft(draft)) return;
          resetFxForm(); renderFixed(); renderFxList(); renderHomeSummary(); renderFinanceSummary(); refreshFxPayForm();
          toast('已儲存固定支出修改（已付／已跳過的期數不變）');
        } else {
          const built = buildFixedRecord(input, genId());
          if (!built.ok) { err.textContent = '請填寫完整固定支出資訊：' + built.error; err.hidden = false; return; }
          err.hidden = true;
          const res = addFixedItem(fixed, built.record);
          if (!res.ok) { err.textContent = '新增失敗：' + res.error; err.hidden = false; return; }
          const draft = draftClone();
          draft.fixed = res.list;
          if (!await commitDraft(draft)) return;
          resetFxForm(); renderFixed(); renderFxList(); renderHomeSummary(); renderFinanceSummary(); refreshFxPayForm();
          toast('已新增固定支出');
        }
      } finally {
        fxSubmitting = false;
      }
    });
    const fxCancel = $('#fxCancelEdit');
    if (fxCancel) fxCancel.addEventListener('click', () => { resetFxForm(); toast('已取消編輯'); });
    // 固定支出付款（V0.10.0：付款交易＋期數標記同一提交；防重複）
    const fxPayForm = $('#fxPayForm');
    if (fxPayForm) fxPayForm.addEventListener('submit', async e => {
      e.preventDefault();
      if (fxPaySubmitting) return; // 重複提交守衛
      const selVal = $('#fxPayOcc').value;
      if (!selVal) { const err = $('#fxPayError'); err.textContent = '請先選擇一筆未付期數'; err.hidden = false; return; }
      const parts = selVal.split('|');
      const occ = occurrenceFor(fixed, parts[0], parts[1]);
      if (!occ || occ.status !== 'unpaid') { const err = $('#fxPayError'); err.textContent = '該期數已不存在或已非未付，請重新整理'; err.hidden = false; return; }
      const amtRaw = $('#fxPayAmount').value.trim();
      const amount = amtRaw === '' ? NaN : parseFloat(amtRaw);
      const input = {
        type: 'expense',
        amount: Number.isFinite(amount) ? Math.round(amount) : amount,
        date: $('#fxPayDate').value,
        account: combined()?'nexus-daily':$('#fxPayAccount').value || '',
        toAccount: '',
        category: $('#fxPayCategory').value,
        note: (findFixedItem(fixed, parts[0]) || {}).name || '固定支出',
        source: '',
        reserveId: '',
      };
      const err = $('#fxPayError');
      fxPaySubmitting = true;
      try {
        const built = buildTransactionRecord(input, genId(), workingAccounts(input.date), reserves);
        if (!built.ok) { err.textContent = '付款失敗：' + built.error; err.hidden = false; return; }
        /* V0.11.0：付款須由使用者選擇帳戶並確認（confirm 對話框）；付款與交易同一提交。 */
        const fxAccLabel = combined()?'日常餘額':input.account ? accountName(input.account) : '未指定帳戶';
        const fxName = (findFixedItem(fixed, parts[0]) || {}).name || '固定支出';
        if (!window.confirm('確認付款並建立連結記帳交易嗎？\n' + fxName + ' · ' + occ.dueDate + ' · NT$ ' + fmt(occ.amount) + ' · 帳戶：' + fxAccLabel + '\n付款與交易將在同一提交寫入；重複付款會被拒絕。')) return;
        const res = payFixedOccurrence(fixed, txs, parts[0], parts[1], built.record);
        if (!res.ok) { err.textContent = '付款失敗：' + res.error; err.hidden = false; return; }
        err.hidden = true;
        const draft = draftClone();
        draft.fixed = res.fixed;
        draft.transactions = res.txs;
        draft.accounts=workingAccounts(input.date);
        if (!await commitDraft(draft)) return;
        renderFixed(); renderTx(); renderAccounts(); renderTxStats(); renderTxHistory(); renderHomeSummary(); renderFinanceSummary(); refreshFxPayForm();
        toast('已付款並連結記帳（' + occ.dueDate + ' · NT$ ' + fmt(occ.amount) + '）');
      } finally {
        fxPaySubmitting = false;
      }
    });
    // 預留（V0.10.0：新增／編輯共用表單；寫入皆經領域純函式＋tryCommit）
    const rsPeriod = $('#rsPeriod');
    if (rsPeriod && !rsPeriod.value) rsPeriod.value = localMonthKey(new Date());
    const rsForm = $('#rsForm');
    if (rsForm) rsForm.addEventListener('submit', async e => {
      e.preventDefault();
      if (rsSubmitting) return; // 重複提交守衛
      const input = collectRsInput();
      if (Number.isFinite(input.amount)) input.amount = Math.round(input.amount);
      const err = $('#rsError');
      rsSubmitting = true;
      try {
        if (rsEditingId) {
          const res = updateReserve(reserves, rsEditingId, input);
          if (!res.ok) { err.textContent = '修改失敗：' + res.error; err.hidden = false; return; }
          err.hidden = true;
          const draft = draftClone();
          draft.reserves = res.list;
          if (!await commitDraft(draft)) return;
          resetRsForm(); renderReserves(); renderHomeSummary(); renderFinanceSummary(); refreshReserveSelect();
          toast('已儲存預留修改');
        } else {
          const built = buildReserveRecord(input, genId());
          if (!built.ok) { err.textContent = '請填寫完整預留資訊：' + built.error; err.hidden = false; return; }
          err.hidden = true;
          const res = addReserve(reserves, built.record);
          if (!res.ok) { err.textContent = '新增失敗：' + res.error; err.hidden = false; return; }
          const draft = draftClone();
          draft.reserves = res.list;
          if (!await commitDraft(draft)) return;
          resetRsForm(); renderReserves(); renderHomeSummary(); renderFinanceSummary(); refreshReserveSelect();
          toast('已新增預留');
        }
      } finally {
        rsSubmitting = false;
      }
    });
    const rsCancel = $('#rsCancelEdit');
    if (rsCancel) rsCancel.addEventListener('click', () => { resetRsForm(); toast('已取消編輯'); });
    // 記帳歷史篩選：搜尋／類型／分類／帳戶／日期區間／排序
    const txSearch = $('#txSearch');
    if (txSearch) txSearch.addEventListener('input', () => { txFilter.q = txSearch.value; renderTxHistory(); renderTxStats(); });
    const bindTxFilter = (id, key) => {
      const elm = $(id);
      if (elm) elm.addEventListener('change', () => { txFilter[key] = elm.value; renderTxHistory(); renderTxStats(); });
    };
    bindTxFilter('#txTypeFilter', 'type');
    bindTxFilter('#txCatFilter', 'category');
    bindTxFilter('#txAccountFilter', 'account');
    bindTxFilter('#txFrom', 'from');
    bindTxFilter('#txTo', 'to');
    bindTxFilter('#txSort', 'sort');
    document.addEventListener('click', async e => {
      const pt = e.target.closest('[data-po-toggle]');
      if (pt) { const d = pt.parentElement.querySelector('.po-details'); const open = d.hidden; d.hidden = !open; pt.textContent = open ? '收合詳細資料 ∧' : '展開詳細資料 ∨'; pt.setAttribute('aria-expanded', String(open)); return; }
      const mt = e.target.closest('[data-mt-toggle]');
      if (mt) { const d = mt.parentElement.querySelector('.mt-details'); const open = d.hidden; d.hidden = !open; mt.textContent = open ? '收合詳細資料 ∧' : '展開詳細資料 ∨'; mt.setAttribute('aria-expanded', String(open)); return; }
      const mte = e.target.closest('[data-mt-edit]');
      if (mte) {
        const rec = mts.find(x => x.id === mte.dataset.mtEdit);
        if (!rec) { toast('找不到保養紀錄'); return; }
        renderMt(); // 先重建下拉選項（車輛／連結記帳），再載入編輯值
        loadMtIntoForm(rec);
        return;
      }
      const mtd = e.target.closest('[data-mt-del]');
      if (mtd) {
        const rec = mts.find(x => x.id === mtd.dataset.mtDel);
        if (!rec) { toast('找不到保養紀錄'); return; }
        /* V0.11.0：已連結記帳的保養紀錄刪除時須明確同步策略——本處採明示保留交易
           （交易為獨立既有紀錄，僅移除連結參照；如需一併刪除交易，請先到財務頁刪除該筆交易）。 */
        if (rec.linkedTxId) {
          if (!window.confirm('這筆保養紀錄已連結一筆記帳。\n刪除保養紀錄時，該筆記帳交易將明示保留（仍為獨立支出紀錄，僅移除連結）。\n確定要刪除這筆保養紀錄嗎？\n' + rec.date + ' · ' + rec.item + ' · 總費用 NT$ ' + fmt(rec.cost))) return;
          const res = deleteLinkedMaintenance(mts, txs, rec.id, 'keep-tx');
          if (!res.ok) { toast('刪除失敗：' + res.error); return; }
          const draft = draftClone();
          draft.maintenance = res.maintenance;
          if (!await commitDraft(draft)) return;
          if (mtEditingId === rec.id) resetMtForm();
          renderMt(); toast('已刪除一筆保養紀錄（連結交易已明示保留）'); return;
        }
        if (!window.confirm('確定要刪除這筆保養紀錄嗎？\n' + rec.date + ' · ' + rec.item + ' · 總費用 NT$ ' + fmt(rec.cost))) return;
        const res = deleteMaintenance(mts, rec.id);
        if (!res.ok) { toast('刪除失敗：' + res.error); return; }
        const draft = draftClone();
        draft.maintenance = res.list;
        if (!await commitDraft(draft)) return;
        if (mtEditingId === rec.id) resetMtForm();
        renderMt(); toast('已刪除一筆保養紀錄'); return;
      }
      const poe = e.target.closest('[data-po-edit]');
      if (poe) {
        const rec = pos.find(x => x.id === poe.dataset.poEdit);
        if (!rec) { toast('找不到預購紀錄'); return; }
        renderPo(); // 先重建列表（付款表單內的連結記帳下拉與快照同步），再載入編輯值
        loadPoIntoForm(rec);
        return;
      }
      const pod = e.target.closest('[data-po-del]');
      if (pod) {
        const rec = pos.find(x => x.id === pod.dataset.poDel);
        if (!rec) { toast('找不到預購紀錄'); return; }
        const impact='這筆預購及其付款、退款紀錄將一併移除。已連結的收支明細會保留，不會自動退款。';
        if(!await confirmPo('刪除預購？', '「'+rec.name+'」 · '+(rec.code||rec.orderDate||'')+'\n'+impact))return;
        const res = deletePreorder(pos, rec.id);
        if (!res.ok) { toast('刪除失敗：' + res.error); return; }
        const draft = draftClone();
        draft.preorders = res.list;
        if (!await commitDraft(draft)) return;
        if (poEditingId === rec.id) resetPoForm();
        if (poPayEditing && poPayEditing.preorderId === rec.id) poPayEditing = null;
        renderPo(); renderHomeSummary(); renderFinanceSummary(); renderPending(); renderTxHistory(); toast('已刪除一筆預購紀錄'); return;
      }
      const poc = e.target.closest('[data-po-cancel]');
      if (poc) {
        const rec = pos.find(x => x.id === poc.dataset.poCancel);
        if (!rec) { toast('找不到預購紀錄'); return; }
        if (!await confirmPo('取消預購？','確定要取消這筆預購訂單嗎？\n' + rec.name + ' · 待付款 NT$ ' + fmt(preorderPending(rec)) + '\n取消後該筆不再計入待付合計；已付金額 NT$ ' + fmt(rec.paid) + ' 不會自動退款，退款需另外新增退款事件。', '確認取消訂單')) return;
        const res = markPreorderCancelled(pos, rec.id);
        if (!res.ok) { toast('取消失敗：' + res.error); return; }
        const draft = draftClone();
        draft.preorders = res.list;
        if (!await commitDraft(draft)) return;
        renderPo(); renderHomeSummary(); renderFinanceSummary(); toast('已取消預購訂單（未自動退款）'); return;
      }
      const ppe = e.target.closest('[data-po-pay-edit]');
      if (ppe) {
        poPayEditing = { preorderId: ppe.dataset.poId, eventId: ppe.dataset.poPayEdit };
        renderPo();
        return;
      }
      const ppc = e.target.closest('[data-po-pay-cancel]');
      if (ppc) { poPayEditing = null; renderPo(); return; }
      const ppd = e.target.closest('[data-po-pay-del]');
      if (ppd) {
        const rec = pos.find(x => x.id === ppd.dataset.poId);
        if (!rec) { toast('找不到預購紀錄'); return; }
        const ev = (rec.payments || []).find(x => x.id === ppd.dataset.poPayDel);
        if (!ev) { toast('找不到付款事件'); return; }
        /* V0.11.0：已連結的付款刪除時須明確同步策略——本處採整筆取消（付款事件與
           連結交易一併刪除），絕不只移除連結參照；取消確認即為拒絕。 */
        if (ev.linkedTxId) {
          if (!await confirmPo('刪除付款？','這筆付款已連結一筆記帳。\n刪除付款將同步刪除該筆記帳交易（整筆取消），不會只解除連結。\n確定要刪除這筆付款（' + ev.date + ' · NT$ ' + fmt(ev.amount) + '）嗎？')) return;
          const res = deleteLinkedPreorderPayment(pos, txs, rec.id, ev.id, 'sync');
          if (!res.ok) { toast('刪除失敗：' + res.error); return; }
          const draft = draftClone();
          draft.preorders = res.preorders; draft.transactions = res.txs;
          if (!await commitDraft(draft)) return;
          if (poPayEditing && poPayEditing.eventId === ev.id) poPayEditing = null;
          renderPo(); renderTx(); renderTxStats(); renderTxHistory(); renderHomeSummary(); renderFinanceSummary(); toast('已刪除付款（連結交易已同步刪除）'); return;
        }
        if (!await confirmPo('刪除付款？','確定要刪除這筆付款（' + ev.date + ' · NT$ ' + fmt(ev.amount) + '）嗎？已付金額將同步減少，尾款隨之增加。')) return;
        const res = deletePaymentEvent(pos, rec.id, ev.id);
        if (!res.ok) { toast('刪除失敗：' + res.error); return; }
        const draft = draftClone();
        draft.preorders = res.list;
        if (!await commitDraft(draft)) return;
        if (poPayEditing && poPayEditing.eventId === ev.id) poPayEditing = null;
        renderPo(); renderHomeSummary(); renderFinanceSummary(); toast('已刪除一筆付款'); return;
      }
      const prd = e.target.closest('[data-po-ref-del]');
      if (prd) {
        const rec = pos.find(x => x.id === prd.dataset.poId);
        if (!rec) { toast('找不到預購紀錄'); return; }
        const ev = (rec.refunds || []).find(x => x.id === prd.dataset.poRefDel);
        if (!ev) { toast('找不到退款事件'); return; }
        if (!await confirmPo('刪除退款？','確定要刪除這筆退款（' + ev.date + ' · NT$ ' + fmt(ev.amount) + '）嗎？已付金額將同步回復，尾款隨之減少。')) return;
        const res = deleteRefundEvent(pos, rec.id, ev.id);
        if (!res.ok) { toast('刪除失敗：' + res.error); return; }
        const draft = draftClone();
        draft.preorders = res.list;
        if (!await commitDraft(draft)) return;
        renderPo(); renderHomeSummary(); renderFinanceSummary(); toast('已刪除一筆退款'); return;
      }
      /* V0.10.0 固定支出／預留操作（皆經領域純函式＋tryCommit；刪除前 confirm） */
      const fxe = e.target.closest('[data-fx-edit]');
      if (fxe) {
        const rec = fixed.find(x => x.id === fxe.dataset.fxEdit);
        if (!rec) { toast('找不到固定支出項目'); return; }
        renderFxList();
        loadFxIntoForm(rec);
        return;
      }
      const fxt = e.target.closest('[data-fx-toggle]');
      if (fxt) {
        const rec = fixed.find(x => x.id === fxt.dataset.fxToggle);
        if (!rec) { toast('找不到固定支出項目'); return; }
        const next = rec.enabled === false;
        if (!next && !window.confirm('確定要停用固定支出「' + rec.name + '」嗎？停用後不再產生新的未付期數，已付／已跳過的歷史快照保留。')) return;
        const res = setFixedEnabled(fixed, rec.id, next);
        if (!res.ok) { toast('操作失敗：' + res.error); return; }
        const draft = draftClone();
        draft.fixed = res.list;
        if (!await commitDraft(draft)) return;
        renderFixed(); renderFxList(); renderHomeSummary(); renderFinanceSummary(); refreshFxPayForm();
        toast(next ? '已啟用固定支出' : '已停用固定支出'); return;
      }
      const fxd = e.target.closest('[data-fx-del]');
      if (fxd) {
        const rec = fixed.find(x => x.id === fxd.dataset.fxDel);
        if (!rec) { toast('找不到固定支出項目'); return; }
        if (!window.confirm('確定要刪除固定支出「' + rec.name + '」嗎？\n該項目的全部期數（含已付／已跳過快照）將一併移除；已連結的記帳交易本身不會被刪除。')) return;
        const res = deleteFixedItem(fixed, rec.id);
        if (!res.ok) { toast('刪除失敗：' + res.error); return; }
        const draft = draftClone();
        draft.fixed = res.list;
        if (!await commitDraft(draft)) return;
        if (fxEditingId === rec.id) resetFxForm();
        renderFixed(); renderFxList(); renderHomeSummary(); renderFinanceSummary(); refreshFxPayForm();
        toast('已刪除固定支出項目'); return;
      }
      const fxp = e.target.closest('[data-fx-pay]');
      if (fxp) {
        refreshFxPayForm();
        const sel = $('#fxPayOcc');
        if (sel) sel.value = fxp.dataset.fxPay + '|' + fxp.dataset.fxPeriod;
        const amt = $('#fxPayAmount');
        if (amt) {
          const occ = occurrenceFor(fixed, fxp.dataset.fxPay, fxp.dataset.fxPeriod);
          if (occ) amt.value = String(occ.amount);
        }
        const form = $('#fxPayForm');
        if (form) form.scrollIntoView({ block: 'start' });
        return;
      }
      const fxs = e.target.closest('[data-fx-skip]');
      if (fxs) {
        const rec = fixed.find(x => x.id === fxs.dataset.fxSkip);
        if (!rec) { toast('找不到固定支出項目'); return; }
        const occ = occurrenceFor(fixed, rec.id, fxs.dataset.fxPeriod);
        if (!occ) { toast('找不到該期固定支出'); return; }
        if (!window.confirm('確定要跳過這期固定支出嗎？\n' + rec.name + ' · ' + occ.dueDate + ' · NT$ ' + fmt(occ.amount) + '\n跳過後該期不再計入未付，可再恢復為未付。')) return;
        const res = markOccurrenceSkipped(fixed, rec.id, fxs.dataset.fxPeriod);
        if (!res.ok) { toast('操作失敗：' + res.error); return; }
        const draft = draftClone();
        draft.fixed = res.list;
        if (!await commitDraft(draft)) return;
        renderFixed(); renderHomeSummary(); renderFinanceSummary(); refreshFxPayForm();
        toast('已跳過該期固定支出'); return;
      }
      const fxu = e.target.closest('[data-fx-unpay]');
      if (fxu) {
        const rec = fixed.find(x => x.id === fxu.dataset.fxUnpay);
        if (!rec) { toast('找不到固定支出項目'); return; }
        const occ = occurrenceFor(fixed, rec.id, fxu.dataset.fxPeriod);
        if (!occ) { toast('找不到該期固定支出'); return; }
        /* V0.11.0：已連結的期數恢復為未付時，須明確同步策略——本處採整筆取消
           （期數恢復未付＋同步刪除連結交易），絕不只移除連結參照；取消確認即為拒絕。 */
        if (occ.linkedTxId) {
          if (!window.confirm('這期固定支出已連結一筆記帳。\n恢復為未付將同步刪除該筆記帳交易（整筆取消），不會只解除連結。\n確定要恢復為未付嗎？')) return;
          const res = deleteLinkedFixedPayment(fixed, txs, rec.id, fxu.dataset.fxPeriod, 'sync');
          if (!res.ok) { toast('操作失敗：' + res.error); return; }
          const draft = draftClone();
          draft.fixed = res.fixed; draft.transactions = res.txs;
          if (!await commitDraft(draft)) return;
          renderFixed(); renderTx(); renderTxStats(); renderTxHistory(); renderAccounts(); renderHomeSummary(); renderFinanceSummary(); refreshFxPayForm();
          toast('已將該期固定支出恢復為未付（連結交易已同步刪除）'); return;
        }
        if (!window.confirm('確定要將這期固定支出恢復為未付嗎？')) return;
        const res = markOccurrenceUnpaid(fixed, rec.id, fxu.dataset.fxPeriod);
        if (!res.ok) { toast('操作失敗：' + res.error); return; }
        const draft = draftClone();
        draft.fixed = res.list;
        if (!await commitDraft(draft)) return;
        renderFixed(); renderHomeSummary(); renderFinanceSummary(); refreshFxPayForm();
        toast('已將該期固定支出恢復為未付'); return;
      }
      const rse = e.target.closest('[data-rs-edit]');
      if (rse) {
        const rec = reserves.find(x => x.id === rse.dataset.rsEdit);
        if (!rec) { toast('找不到預留項目'); return; }
        renderReserves();
        loadRsIntoForm(rec);
        return;
      }
      const rst = e.target.closest('[data-rs-toggle]');
      if (rst) {
        const rec = reserves.find(x => x.id === rst.dataset.rsToggle);
        if (!rec) { toast('找不到預留項目'); return; }
        const next = rec.enabled === false;
        if (!next && !window.confirm('確定要停用預留「' + rec.name + '」嗎？停用後該預留剩餘不再計入自由額度計算，已連結的交易仍保留。')) return;
        const res = setReserveEnabled(reserves, rec.id, next);
        if (!res.ok) { toast('操作失敗：' + res.error); return; }
        const draft = draftClone();
        draft.reserves = res.list;
        if (!await commitDraft(draft)) return;
        renderReserves(); renderHomeSummary(); renderFinanceSummary(); refreshReserveSelect();
        toast(next ? '已啟用預留' : '已停用預留'); return;
      }
      const rsd = e.target.closest('[data-rs-del]');
      if (rsd) {
        const rec = reserves.find(x => x.id === rsd.dataset.rsDel);
        if (!rec) { toast('找不到預留項目'); return; }
        const linked = reserveLinkedTxCount(rec.id, txs);
        if (!window.confirm('確定要刪除預留「' + rec.name + '」嗎？\n該預留金額 NT$ ' + fmt(rec.amount) + ' 將一併移除。'
          + (linked > 0 ? '\n已有 ' + linked + ' 筆交易連結此預留；刪除預留不會刪除這些交易，其連結將失效、使用量改計為 0。' : ''))) return;
        const res = deleteReserve(reserves, rec.id);
        if (!res.ok) { toast('刪除失敗：' + res.error); return; }
        const draft = draftClone();
        draft.reserves = res.list;
        if (!await commitDraft(draft)) return;
        if (rsEditingId === rec.id) resetRsForm();
        renderReserves(); renderHomeSummary(); renderFinanceSummary(); refreshReserveSelect();
        toast('已刪除預留項目'); return;
      }
      const mc = e.target.closest('.month-card');
      if (mc) { showMonthDetail(Number(mc.dataset.month)); return; }
      /* V0.12.0：分類管理（設定頁；改名／停用／刪除皆經領域純函式＋tryCommit）。 */
      const catR = e.target.closest('[data-cat-rename]');
      if (catR) {
        const rec = categories.find(x => x.id === catR.dataset.catRename);
        if (!rec) { toast('找不到分類'); return; }
        const next = window.prompt('重新命名分類「' + rec.name + '」（改名會同步更新所有引用該分類的交易）', rec.name);
        if (next === null) return; // 取消：不變更
        const res = renameCategory(categories, txs, rec.id, next);
        if (!res.ok) { toastError('改名失敗：' + res.error); return; }
        const draft = draftClone();
        draft.categories = res.list;
        draft.transactions = res.txs;
        if (!await commitDraft(draft)) return;
        refreshCategoryUI();
        toast('已將分類改名為「' + next.trim() + '」');
        return;
      }
      const catT = e.target.closest('[data-cat-toggle]');
      if (catT) {
        const rec = categories.find(x => x.id === catT.dataset.catToggle);
        if (!rec) { toast('找不到分類'); return; }
        const next = rec.enabled === false;
        if (!next && categoryUsageCount(txs, rec.name) > 0
          && !window.confirm('確定要停用分類「' + rec.name + '」嗎？\n已有 ' + categoryUsageCount(txs, rec.name) + ' 筆交易使用此分類；停用後不再出現於新增記帳的下拉選項，既有交易與歷史篩選仍保留原名稱。')) return;
        const res = setCategoryEnabled(categories, rec.id, next);
        if (!res.ok) { toast('操作失敗：' + res.error); return; }
        const draft = draftClone();
        draft.categories = res.list;
        if (!await commitDraft(draft)) return;
        refreshCategoryUI();
        toast(next ? '已啟用分類「' + rec.name + '」' : '已停用分類「' + rec.name + '」');
        return;
      }
      const catD = e.target.closest('[data-cat-del]');
      if (catD) {
        const rec = categories.find(x => x.id === catD.dataset.catDel);
        if (!rec) { toast('找不到分類'); return; }
        const used = categoryUsageCount(txs, rec.name);
        if (used > 0) { toastError('分類「' + rec.name + '」已被 ' + used + ' 筆交易引用，不可刪除，請先停用'); return; }
        if (!window.confirm('確定要刪除分類「' + rec.name + '」嗎？\n該分類未被任何交易引用，刪除後無法復原。')) return;
        const res = deleteCategory(categories, txs, rec.id);
        if (!res.ok) { toastError('刪除失敗：' + res.error); return; }
        const draft = draftClone();
        draft.categories = res.list;
        if (!await commitDraft(draft)) return;
        refreshCategoryUI();
        toast('已刪除分類「' + rec.name + '」');
        return;
      }
      const te = e.target.closest('[data-tx-edit]');
      if (te) {
        const rec = txs.find(x => x.id === te.dataset.txEdit);
        if (!rec) { toast('找不到記帳紀錄'); return; }
        renderTx(); renderTxHistory(); // 先重建帳戶下拉（與快照同步），再載入編輯值
        loadTxIntoForm(rec);
        return;
      }
      const d = e.target.closest('[data-del-tx]');
      if (d) {
        /* V0.11.0：該筆記帳若被任何模組連結（預購付款／固定支出／保養），阻止刪除並
           提示來源（不靜默解除連結；請先在來源頁面以明確同步策略處理）。 */
        const allCheck = canDeleteLinkedTxAll({ transactions: txs, accounts: accounts, preorders: pos, fixed: fixed, maintenance: mts, reserves: reserves }, d.dataset.delTx);
        if (!allCheck.ok) {
          const names = allCheck.refs.map(r => r.sourceLabel).join('、');
          toast('無法刪除：該筆記帳已被跨模組連結（' + names + '），請先在來源頁面同步處理連結');
          return;
        }
        const target=txs.find(t=>t.id===d.dataset.delTx);
        if(target?.savingsDeposit){
          if(!await confirmPo('撤回這筆儲蓄？','刪除後會扣回儲蓄餘額並恢復原帳戶金額。','確認撤回'))return;
        }else if (!window.confirm('確定要刪除這筆記帳紀錄嗎？')) return;
        const res = deleteTransaction(txs, d.dataset.delTx);
        if (!res.ok) { toast('刪除失敗：' + res.error); return; }
        const draft = draftClone();
        draft.transactions = res.list;
        if (!await commitDraft(draft)) return;
        if (txEditingId === d.dataset.delTx) resetTxForm();
        renderTx(); renderTxStats(); renderTxHistory(); renderAccounts(); renderReserves(); renderHomeSummary(); renderFinanceSummary(); renderMoney(); toast('已刪除一筆紀錄'); return;
      }
      const ae = e.target.closest('[data-acc-edit]');
      if (ae) {
        const rec = accounts.find(x => x.id === ae.dataset.accEdit);
        if (!rec) { toast('找不到帳戶'); return; }
        loadAccIntoForm(rec);
        return;
      }
      const at = e.target.closest('[data-acc-toggle]');
      if (at) {
        const rec = accounts.find(x => x.id === at.dataset.accToggle);
        if (!rec) { toast('找不到帳戶'); return; }
        const next = rec.active === false;
        if (!next && !window.confirm('確定要停用帳戶「' + rec.name + '」嗎？停用後不可再新增交易，但餘額與統計仍會計算。')) return;
        const res = setAccountActive(accounts, rec.id, next);
        if (!res.ok) { toast('操作失敗：' + res.error); return; }
        const draft = draftClone();
        draft.accounts = res.list;
        if (!await commitDraft(draft)) return;
        renderAccounts(); refreshTxAccountSelects(); renderHomeSummary(); renderFinanceSummary(); refreshFxPayForm(); toast(next ? '已啟用帳戶' : '已停用帳戶'); return;
      }
      const ad = e.target.closest('[data-acc-del]');
      if (ad) {
        const rec = accounts.find(x => x.id === ad.dataset.accDel);
        if (!rec) { toast('找不到帳戶'); return; }
        const refs = findAccountRefs(txs, rec.id);
        if (refs.length > 0) {
          toast('無法刪除：帳戶「' + rec.name + '」仍被 ' + refs.length + ' 筆交易引用，請改用停用');
          return;
        }
        if (!window.confirm('確定要刪除帳戶「' + rec.name + '」嗎？期初餘額 NT$ ' + fmt(rec.openingBalance) + ' 將一併移除。')) return;
        const res = deleteAccount(accounts, rec.id, txs);
        if (!res.ok) { toast('刪除失敗：' + res.error); return; }
        const draft = draftClone();
        draft.accounts = res.list;
        if (!await commitDraft(draft)) return;
        if (accEditingId === rec.id) resetAccForm();
        renderAccounts(); refreshTxAccountSelects(); renderHomeSummary(); renderFinanceSummary(); refreshFxPayForm(); toast('已刪除帳戶'); return;
      }
      const c = e.target.closest('[data-copy]');
      if (c) copyText(c.dataset.copy, c.dataset.label);
    });
    // 預購（V0.8.0：新增／編輯共用表單；刪除／取消／付款／退款皆經領域純函式＋tryCommit）
    document.querySelectorAll('#poChips .chip').forEach(c => c.addEventListener('click', () => {
      document.querySelectorAll('#poChips .chip').forEach(x => x.classList.remove('active'));
      c.classList.add('active'); poFilter.chip = c.dataset.f || 'all'; renderPo();
    }));
    $('#poOrderDate').value = localTodayStr(); // 本地今天；只在初次載入設定
    $('#poForm').addEventListener('submit', async e => {
      e.preventDefault();
      if (poSubmitting) return; // 重複提交守衛：同一提交未完成前忽略再次提交
      const input = collectPoInput();
      /* 金額以整數 TWD 儲存（與基線 Math.round 一致）；非數字或負值由領域驗證拒絕。 */
      if (Number.isFinite(input.total)) input.total = Math.round(input.total);
      if (Number.isFinite(input.initialPaid)) input.initialPaid = Math.round(input.initialPaid);
      poSubmitting = true;
      try {
        if (poEditingId) {
          const patch = {
            name: input.name, seller: input.seller, qty: input.qty, total: input.total,
            currency: input.currency, orderDate: input.orderDate, eta: input.eta || '待通知',
            due: input.due, note: input.note, link: input.link || '—', ship: input.ship,
            unit: (Number.isFinite(input.qty) && input.qty > 0) ? Math.round(input.total / input.qty) : 0,
          };
          const res = updatePreorder(pos, poEditingId, patch);
          if (!res.ok) { toast('修改失敗：' + res.error); return; }
          const draft = draftClone();
          draft.preorders = res.list;
          if (!await commitDraft(draft)) return;
          resetPoForm(); location.hash='preorder'; renderPo(); renderHomeSummary(); renderFinanceSummary(); toast('已儲存預購修改');
        } else {
          const code = 'PREORDER / ' + String(pos.length + 1).padStart(3, '0');
          const built = buildPreorderRecord(Object.assign({}, input, {
            code: code,
            eta: input.eta || '待通知',
            seller: input.seller || '未填寫',
            link: input.link || '—',
            ship: input.ship || '未出貨',
          }), genId());
          if (!built.ok) { toast('請填寫完整預購資訊：' + built.error); return; }
          const res = addPreorder(pos, built.record);
          if (!res.ok) { toast('新增失敗：' + res.error); return; }
          const draft = draftClone();
          draft.preorders = res.list;
          if (!await commitDraft(draft)) return;
          resetPoForm(); location.hash='preorder'; renderPo(); renderHomeSummary(); renderFinanceSummary(); toast('已新增預購');
        }
      } finally {
        poSubmitting = false;
      }
    });
    const poCancel = $('#poCancelEdit');
    if (poCancel) poCancel.addEventListener('click', () => { resetPoForm(); location.hash='preorder'; toast('已取消編輯'); });
    // 預購篩選：搜尋／付款狀態／物流狀態／訂單日期區間／排序
    const poSearch = $('#poSearch');
    if (poSearch) poSearch.addEventListener('input', () => { poFilter.q = poSearch.value; renderPo(); });
    const bindPoFilter = (id, key) => {
      const elm = $(id);
      if (elm) elm.addEventListener('change', () => { poFilter[key] = elm.value; renderPo(); });
    };
    bindPoFilter('#poPayFilter', 'pay');
    bindPoFilter('#poShipFilter', 'ship');
    bindPoFilter('#poFrom', 'from');
    bindPoFilter('#poTo', 'to');
    bindPoFilter('#poSort', 'sort');
    // 預購付款／退款表單（每張卡片內的動態表單，以委派處理 submit）
    // V0.11.0：付款須由使用者選擇帳戶並確認（confirm 對話框）；連結／修改／刪除
    // 皆以明確同步策略執行（sync：同步更新／整筆取消；絕不靜默解除連結）。
    document.addEventListener('submit', async e => {
      const form = e.target;
      if (!form || !form.classList || !form.classList.contains('po-pay-form')) return;
      e.preventDefault();
      if (poPaySubmitting) return; // 重複提交守衛
      const poId = form.dataset.poId;
      const rec = pos.find(x => x.id === poId);
      if (!rec) { toast('找不到預購紀錄'); return; }
      const q = (name) => form.querySelector('[data-po-pay="' + name + '"]');
      const dateVal = q('date') ? q('date').value : '';
      const amtRaw = q('amount') ? q('amount').value.trim() : '';
      const amount = amtRaw === '' ? NaN : parseFloat(amtRaw);
      if (form.dataset.poForm === 'refund') {
        if (!Number.isFinite(amount) || amount <= 0) { toast('請輸入正確的退款金額'); return; }
        const res = addRefundEvent(pos, poId, { id: genId(), date: dateVal, amount: Math.round(amount), account: '' });
        if (!res.ok) { toast('新增退款失敗：' + res.error); return; }
        const draft = draftClone();
        draft.preorders = res.list;
        if (!await commitDraft(draft)) return;
        renderPo(); renderHomeSummary(); renderFinanceSummary(); toast('已新增退款');
        return;
      }
      const accountId = q('accountId') ? q('accountId').value : '';
      const accountText = q('account') ? q('account').value.trim() : '';
      const linkedTxId = q('link') ? q('link').value : '';
      const createTx = q('createTx') ? q('createTx').checked : false;
      if (!Number.isFinite(amount) || amount <= 0) { toast('請輸入正確的付款金額'); return; }
      const ledgers=workingAccounts(dateVal);
      const resolved = resolvePaymentAccount(ledgers, combined()&&createTx&&poPayEditing?.preorderId!==poId?'nexus-daily':accountId, accountText);
      if (!resolved.ok) { toast('付款失敗：' + resolved.error); return; }
      const accountLabel = resolved.accountId==='nexus-daily'?'日常餘額':resolved.accountId ? accountName(resolved.accountId) : (resolved.account || '未指定帳戶');
      poPaySubmitting = true;
      try {
        if (poPayEditing && poPayEditing.preorderId === poId) {
          const editingEv = (rec.payments || []).find(x => x.id === poPayEditing.eventId);
          if (!editingEv) { toast('找不到付款事件'); return; }
          if (createTx) { toast('編輯付款時不可同時建立交易，請先刪除付款再重新新增'); return; }
          if (linkedTxId && linkedTxId !== editingEv.linkedTxId) { toast('更換連結交易須先刪除付款事件再重新新增'); return; }
          const patch = { date: dateVal, amount: Math.round(amount), account: resolved.account, accountId: resolved.accountId, linkedTxId: linkedTxId };
          const confirmText = '確認修改這筆付款嗎？\n' + rec.name + ' · ' + dateVal + ' · NT$ ' + fmt(Math.round(amount)) + ' · 帳戶：' + accountLabel
            + (editingEv.linkedTxId ? '\n已連結的記帳交易將同步更新金額／日期／帳戶（同一提交）。' : (linkedTxId ? '\n將連結一筆既有記帳（同一提交）。' : ''));
          if (!window.confirm(confirmText)) return;
          if (editingEv.linkedTxId) {
            const res = updateLinkedPreorderPayment(pos, txs, poId, poPayEditing.eventId, patch, accounts, 'sync');
            if (!res.ok) { toast('修改付款失敗：' + res.error); return; }
            const draft = draftClone(); draft.preorders = res.preorders; draft.transactions = res.txs;
            draft.accounts=ledgers;
            if (!await commitDraft(draft)) return;
          } else {
            const res = updatePaymentEvent(pos, poId, poPayEditing.eventId, patch);
            if (!res.ok) { toast('修改付款失敗：' + res.error); return; }
            const draft = draftClone(); draft.preorders = res.list;
            if (!await commitDraft(draft)) return;
          }
          poPayEditing = null;
          renderPo(); renderTx(); renderTxStats(); renderTxHistory(); renderHomeSummary(); renderFinanceSummary(); toast('已儲存付款修改（連結交易已同步更新）');
        } else {
          if (createTx && linkedTxId) { toast('同時建立交易與連結既有記帳請擇一'); return; }
          if (createTx && !resolved.accountId) { toast('同時建立交易時須選擇一個真實帳戶'); return; }
          const confirmText = '確認新增這筆付款嗎？\n' + rec.name + ' · ' + dateVal + ' · NT$ ' + fmt(Math.round(amount)) + ' · 帳戶：' + accountLabel
            + (createTx ? '\n將同時建立一筆相同金額的支出交易（同一提交；重複點擊不會重複建立）。' : linkedTxId ? '\n將連結一筆既有記帳（同一提交）。' : '\n不連結記帳（僅記錄付款，不扣款）。');
          if (!window.confirm(confirmText)) return;
          if (createTx) {
            const built = buildTransactionRecord({ type: 'expense', amount: Math.round(amount), date: dateVal, account: resolved.accountId, toAccount: '', category: '購物', note: rec.name, source: '', reserveId: '' }, genId(), accounts, reserves);
            if (!built.ok) { toast('新增付款失敗：' + built.error); return; }
            const res = payPreorderWithTx(pos, txs, poId, { id: genId(), date: dateVal, amount: Math.round(amount), account: resolved.account, accountId: resolved.accountId }, built.record, accounts);
            if (!res.ok) { toast('新增付款失敗：' + res.error); return; }
            const draft = draftClone(); draft.preorders = res.preorders; draft.transactions = res.txs;
            if (!await commitDraft(draft)) return;
            renderPo(); renderTx(); renderTxStats(); renderTxHistory(); renderHomeSummary(); renderFinanceSummary();
            toast(res.idempotent ? '付款已存在，未重複建立' : '已新增付款並建立連結交易');
          } else {
            const res = addPaymentEvent(pos, poId, { id: genId(), date: dateVal, amount: Math.round(amount), account: resolved.account, accountId: resolved.accountId, linkedTxId: linkedTxId });
            if (!res.ok) { toast('新增付款失敗：' + res.error); return; }
            const draft = draftClone(); draft.preorders = res.list;
            if (!await commitDraft(draft)) return;
            renderPo(); renderHomeSummary(); renderFinanceSummary(); toast('已新增付款');
          }
        }
      } finally {
        poPaySubmitting = false;
      }
    });
    // 維修（V0.7.0：新增／編輯共用表單；刪除、編輯皆經領域純函式＋tryCommit）
    $('#mtDate').value = localTodayStr(); // 本地今天；只在初次載入設定
    $('#mtForm').addEventListener('submit', async e => {
      e.preventDefault();
      if (mtSubmitting) return; // 重複提交守衛：同一提交未完成前忽略再次提交
      const input = collectMtInput();
      /* 金額與里程以整數 TWD／km 儲存（與基線 Math.round 一致）；非數字或負值由領域驗證拒絕。 */
      if (Number.isFinite(input.cost)) input.cost = Math.round(input.cost);
      if (Number.isFinite(input.km)) input.km = Math.round(input.km);
      if (Number.isFinite(input.nextKm)) input.nextKm = Math.round(input.nextKm);
      mtSubmitting = true;
      try {
        if (mtEditingId) {
          const res = updateMaintenance(mts, mtEditingId, input);
          if (!res.ok) { toast('修改失敗：' + res.error); return; }
          const draft = draftClone();
          draft.maintenance = res.list;
          if (!await commitDraft(draft)) return;
          resetMtForm(); renderMt(); toast('已儲存保養紀錄修改');
        } else {
          const built = buildMaintenanceRecord(input, genId());
          if (!built.ok) { toast('請填寫完整保養資訊：' + built.error); return; }
          const res = addMaintenance(mts, built.record);
          if (!res.ok) { toast('新增失敗：' + res.error); return; }
          const draft = draftClone();
          draft.maintenance = res.list;
          if (!await commitDraft(draft)) return;
          resetMtForm(); renderMt(); toast('已新增保養紀錄');
        }
      } finally {
        mtSubmitting = false;
      }
    });
    const mtCancel = $('#mtCancelEdit');
    if (mtCancel) mtCancel.addEventListener('click', () => { resetMtForm(); toast('已取消編輯'); });
    // 保養篩選：搜尋／類別／車輛／日期區間／排序
    const mtSearch = $('#mtSearch');
    if (mtSearch) mtSearch.addEventListener('input', () => { mtFilter.q = mtSearch.value; renderMt(); });
    const bindMtFilter = (id, key) => {
      const elm = $(id);
      if (elm) elm.addEventListener('change', () => { mtFilter[key] = elm.value; renderMt(); });
    };
    bindMtFilter('#mtCatFilter', 'cat');
    bindMtFilter('#mtVehicleFilter', 'vehicleId');
    bindMtFilter('#mtFrom', 'from');
    bindMtFilter('#mtTo', 'to');
    bindMtFilter('#mtSort', 'sort');
    // 車輛編輯（名稱／目前里程；向下更正里程須確認）
    const vehEditBtn = $('#vehicleEditBtn');
    if (vehEditBtn) vehEditBtn.addEventListener('click', () => {
      const v = currentVehicle();
      const panel = $('#vehicleEdit');
      if (panel) panel.hidden = false;
      if (v) { $('#vehName').value = v.name; $('#vehKm').value = String(v.currentKm); }
      else { $('#vehName').value = ''; $('#vehKm').value = ''; }
    });
    const vehCancel = $('#vehicleCancelBtn');
    if (vehCancel) vehCancel.addEventListener('click', () => { const p = $('#vehicleEdit'); if (p) p.hidden = true; });
    const vehSave = $('#vehicleSaveBtn');
    if (vehSave) vehSave.addEventListener('click', async () => {
      const name = $('#vehName').value.trim();
      const kmRaw = $('#vehKm').value.trim();
      const newKm = kmRaw === '' ? NaN : parseFloat(kmRaw);
      if (!name) { toast('請輸入車輛名稱'); return; }
      if (!Number.isFinite(newKm) || newKm < 0) { toast('請輸入正確的目前里程'); return; }
      const rounded = Math.round(newKm);
      const v = currentVehicle();
      if (!v) {
        /* 正式模式尚無車輛：建立第一輛車（名稱、里程、更新日期＝今天）。 */
        const draft = draftClone();
        draft.vehicles = [{ id: genId(), name: name, currentKm: rounded, updatedDate: localTodayStr() }];
        if (!await commitDraft(draft)) return;
        const p = $('#vehicleEdit'); if (p) p.hidden = true;
        renderMt(); toast('已設定車輛');
        return;
      }
      const first = setVehicleMileage(v, rounded, localTodayStr(), false);
      if (!first.ok && first.needsConfirm) {
        if (!window.confirm('新里程（' + fmt(rounded) + ' km）低於目前里程（' + fmt(v.currentKm) + ' km）。\n確定要更正目前里程嗎？歷史保養紀錄不會因此改變。')) return;
      } else if (!first.ok) { toast('里程更新失敗：' + first.error); return; }
      const res = setVehicleMileage(v, rounded, localTodayStr(), true);
      if (!res.ok) { toast('里程更新失敗：' + res.error); return; }
      const draft = draftClone();
      draft.vehicles = [res.vehicle].concat(draft.vehicles.slice(1));
      if (!await commitDraft(draft)) return;
      const p = $('#vehicleEdit'); if (p) p.hidden = true;
      renderMt(); toast('已更新車輛里程');
    });
    // 月份搜尋
    $('#monthSearch').addEventListener('input', renderMonths);
    // 備份 / 還原
    $('#exportBtn').onclick=async()=>{
      try{await Vault.saveBackup(buildExport(state,currentMode));toast('已要求下載，請確認檔案已保存');}
      catch{toastError('匯出失敗，請重新載入再試');}
    };
    $('#importFile').onchange=async e=>{
      const file=e.target.files[0];if(!file)return;
      const pw=$('#backupPassword').value;
      $('#backupPassword').value='';hideRestoreSummary();
      try{
        const raw=JSON.parse(await file.text());
        const backup=raw.format?await Vault.decodeBackup(file,pw):raw;
        if(!validateBackup(backup).ok||backup.mode!=='live'||backup.appVersion.localeCompare(APP_VERSION,'en',{numeric:true})>0)throw Error();
        showRestoreSummary(backup,inspectBackup(backup,APP_VERSION).warnings);
      }catch{toastError('請確認備份密碼、版本與檔案完整性，帳本未變更');}
    };
    const rc = $('#restoreConfirmBtn');
    if (rc) rc.addEventListener('click', doRestoreConfirm);
    const rx = $('#restoreCancelBtn');
    if (rx) rx.addEventListener('click', () => { hideRestoreSummary(); toast('已取消還原，資料未變更'); });
    const pr = $('#prerestoreBtn');
    if (pr) pr.addEventListener('click', doPrerestore);

    window.addEventListener('hashchange', route);
    renderAll(); route();
    registerServiceWorker();
  })();

  /* ---- 階段 D：Service Worker 註冊與版本更新提示 ----
     更新策略：sw.js 快取名稱含版本（sakura-nexus 加作用範圍及版本）；新版 worker 安裝時完整快取
     新版資源、activate 時只清理同前綴舊版快取；localStorage 資料完全不受影響（sw.js 不碰
     localStorage）。新 worker 進入 waiting／installed 且已有舊 worker 在控管時，顯示更新
     提示並提供「立即更新」按鈕（要求 waiting worker skipWaiting 後重新載入）；若使用者
     不點按，下次開啟時新版自然生效。離線狀態與重試入口放在設定頁。 */
  function showUpdatePrompt() {
    // 僅在已有舊 worker 控管頁面時才提示更新：首次安裝（無 controller）不是更新，
    // 不可把「新版本已下載」提示當成常駐列顯示。呼叫端另有 reg.waiting 檢查，此為第二道守衛。
    if (!navigator.serviceWorker || !navigator.serviceWorker.controller) return;
    const t = $('#toast');
    t.textContent = '';
    t.appendChild(document.createTextNode('新版本已下載，'));
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = '立即更新';
    b.className = 'btn';
    b.style.marginLeft = '8px';
    b.addEventListener('click', () => {
      // 先要求 waiting 中的新 worker 立即接管，再重新載入取用新版資源。
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
        navigator.serviceWorker.getRegistration().then((r) => {
          if (r && r.waiting) { navigator.serviceWorker.addEventListener('controllerchange',()=>window.location.reload(),{once:true}); r.waiting.postMessage({ type: 'SKIP_WAITING' }); return; }
          window.location.reload();
        }).catch(() => { window.location.reload(); });
      } else {
        window.location.reload();
      }
    });
    t.appendChild(b);
    t.hidden = false;
    clearTimeout(t._h);
    t._h = setTimeout(() => { t.hidden = true; }, 10000);
  }
  async function registerServiceWorker(manual=false) {
    const info=document.getElementById('offlineInfo');
    const retry=document.getElementById('offlineRetry');
    const key='sakura-nexus.offline.deniedUntil';
    const denied='離線檔案存取未獲授權（401）。目前可線上使用，重新登入後可再試。';
    const display=(msg,busy=false)=>{info.textContent=msg;retry.disabled=busy;};
    retry.onclick=()=>registerServiceWorker(true);
    try {
      const sw=navigator.serviceWorker;
      if(!sw){display('這個瀏覽器無法啟用離線功能。',true);return;}
      try {
        if(!manual&&!sw.controller&&Number(localStorage.getItem(key))>Date.now()){
          display(denied);return;
        }
      }catch{}
      display('正在檢查離線功能…',true);
      const reg=await sw.register('./sw.js',{scope:'./',updateViaCache:'none'});
      if(!reg){display('尚未啟用，請稍後重試。');return;}
      try{localStorage.removeItem(key);}catch{}
      const status=()=>{
        if(reg.active?.state==='activated')display('離線程式已啟用。');
        else if(reg.installing||reg.waiting||reg.active)display('離線程式準備中。');
        else display('尚未啟用，請連線後重試。');
      };
      const tracked=new WeakSet();
      const watch=()=>{
        status();
        const worker=reg.installing||reg.waiting||reg.active;
        if(!worker||tracked.has(worker))return;
        tracked.add(worker);
        const update=()=>{
          if(worker.state==='installed'&&sw.controller)showUpdatePrompt();
          if(worker.state==='redundant'&&!reg.active)display('離線檔案未完成安裝，請稍後重試。');
          else status();
        };
        worker.addEventListener('statechange',update);
      };
      if(reg.waiting&&sw.controller)showUpdatePrompt();
      reg.addEventListener('updatefound',watch);
      watch();
    }catch(err){
      if(/\b401\b/.test(String(err))){
        try{localStorage.setItem(key,String(Date.now()+86400000));}catch{}
        display(denied);
      }else display('離線功能暫時無法啟用，請確認網路後重試。');
    }
  }
}

Vault.boot();
