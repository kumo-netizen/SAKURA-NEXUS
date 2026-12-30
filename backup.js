/* PERSONAL SYSTEM V0.13.0 — js/domain/backup.js — 備份／還原領域純函式
   V0.13.0 新增（02 備份離線 V0.13.0 規格）：備份 JSON 解析、備份摘要、
   備份檢查（警告層）、匯出→還原等價驗證、不可信 HTML 掃描。
   本檔皆為純函式：無 DOM、無 localStorage、無 window、不改輸入。
   驗證（拒絕層）仍由 js/storage.js 的 validateBackup／validateSnapshot 執行；
   本檔的 inspectBackup 只做「警告」：較新版本備份、未知頂層鍵、未來匯出時間、
   文字欄位中的不可信 HTML 樣式。警告不阻止還原，但會在還原預覽中明示。
   保守決策（見 CHANGELOG）：
   - 未知 schemaVersion 一律拒絕（storage.validateBackup）；未知「頂層鍵」只警告、
     不拒絕——snapshotFromBackup 只取已知欄位重建快照，未知鍵絕不進入快照，
     故較新版本（同 schemaVersion=1）的備份仍可還原，資料不會被未知欄位污染。
   - appVersion 較新（同 schemaVersion=1）只警告、不拒絕：schema 獨立版本化，
     可見版本不是 schema；還原預覽會明示「此備份來自較新版本」。
   - 文字欄位含 `<b>` 等一般 HTML 標籤仍視為有效：渲染一律經 textContent，
     標籤只會顯示為文字，不會執行。真正危險的是連結／來源欄位的 scheme
     與 `<script>` 等可執行樣式：前者由 storage 層連結驗證拒絕（非 http/https、
     含 `<`／`>` 者拒絕）；後者由本檔掃描並警告。
   - 還原預覽的筆數摘要以 backupSummary 產生，涵蓋全部 8 個集合（V0.12.0
     只列 4 個集合，易使使用者誤判備份內容）。
   載入方式：傳統 <script> 依序載入（見 index.html），不使用 ES 模組；
   Node 測試時經 module.exports 匯出。 */

const BACKUP_COLLECTIONS = ['transactions', 'accounts', 'fixed', 'reserves', 'preorders', 'maintenance', 'vehicles', 'categories'];
const BACKUP_REQUIRED_COLLECTIONS = ['transactions', 'fixed', 'preorders', 'maintenance'];
const BACKUP_KNOWN_KEYS = ['schemaVersion', 'appVersion', 'mode', 'exportedAt', 'transactions', 'accounts', 'fixed', 'reserves', 'preorders', 'maintenance', 'vehicles', 'categories', 'settings', 'migratedIds'];

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

/* 解析備份檔案文字。回傳 {ok:true, data} 或 {ok:false, error}。
   非字串、JSON 語法錯誤、解析結果非物件者皆拒絕；絕不拋錯。 */
function parseBackupJson(text) {
  if (typeof text !== 'string') return { ok: false, error: '備份內容不是文字' };
  let parsed;
  try { parsed = JSON.parse(text); } catch (e) { return { ok: false, error: '備份檔案不是有效的 JSON' }; }
  if (!isPlainObject(parsed)) return { ok: false, error: '備份根物件不是物件' };
  return { ok: true, data: parsed };
}

/* 備份摘要（還原預覽用）。回傳 {ok:true, appVersion, schemaVersion, mode,
   exportedAt, counts:{8 個集合筆數}, missing:[缺少的選填集合], total}
   或 {ok:false, errors}。必填集合缺失或非陣列時拒絕；選填集合缺失時計 0
   並列入 missing（舊備份常見，見 MIGRATION.md V0.6.16→V0.13.0）。 */
function backupSummary(backup) {
  if (!isPlainObject(backup)) return { ok: false, errors: ['備份根物件不是物件'] };
  const errors = [];
  for (const k of BACKUP_REQUIRED_COLLECTIONS) {
    if (!Array.isArray(backup[k])) errors.push('缺少 ' + k + ' 陣列');
  }
  if (errors.length > 0) return { ok: false, errors: errors };
  const counts = {};
  const missing = [];
  let total = 0;
  for (const k of BACKUP_COLLECTIONS) {
    if (Array.isArray(backup[k])) { counts[k] = backup[k].length; total += backup[k].length; }
    else { counts[k] = 0; missing.push(k); }
  }
  return {
    ok: true,
    appVersion: typeof backup.appVersion === 'string' ? backup.appVersion : '',
    schemaVersion: backup.schemaVersion,
    mode: backup.mode,
    exportedAt: typeof backup.exportedAt === 'string' ? backup.exportedAt : '',
    counts: counts,
    missing: missing,
    total: total,
  };
}

/* 比較可見版本字串（'V0.13.0' 格式）。回傳 -1／0／1；格式不符者視為相等（0），
   不拋錯。只用於「較新版本備份」警告，不參與拒絕判定。 */
function compareVersions(a, b) {
  const parse = (v) => {
    if (typeof v !== 'string') return null;
    const m = v.match(/^V?(\d+)\.(\d+)\.(\d+)$/);
    if (!m) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  };
  const pa = parse(a), pb = parse(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i] < pb[i]) return -1;
    if (pa[i] > pb[i]) return 1;
  }
  return 0;
}

/* 單一字串是否含不可信 HTML／可執行樣式（大小寫不分）。
   命中樣式：<script、<iframe、<object、<embed、<form、javascript:、
   標籤內的 on* 事件屬性（如 <img onerror=）。一般標籤（如 <b>）不在此列：
   渲染經 textContent，只顯示為文字。 */
function containsUntrustedHtml(value) {
  if (typeof value !== 'string') return false;
  return /<\s*script/i.test(value)
    || /<\s*iframe/i.test(value)
    || /<\s*object/i.test(value)
    || /<\s*embed/i.test(value)
    || /<\s*form/i.test(value)
    || /javascript\s*:/i.test(value)
    || /<\s*[a-z][a-z0-9]*\b[^>]*\son\w+\s*=/i.test(value);
}

/* 掃描備份全部集合的字串欄位，回傳命中清單 [{path, value}]（path 如
   'preorders[0].link'）。只掃描，不拒絕；呼叫端決定警告或拒絕。 */
function scanBackupForUntrustedHtml(backup) {
  const hits = [];
  if (!isPlainObject(backup)) return hits;
  const walk = (v, path) => {
    if (typeof v === 'string') {
      if (containsUntrustedHtml(v)) hits.push({ path: path, value: v });
      return;
    }
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, path + '[' + i + ']')); return; }
    if (isPlainObject(v)) { for (const k of Object.keys(v)) walk(v[k], path ? path + '.' + k : k); }
  };
  for (const k of BACKUP_COLLECTIONS) {
    if (backup[k] !== undefined) walk(backup[k], k);
  }
  return hits;
}

/* 備份檢查（警告層）。回傳 {ok, errors, warnings}：
   errors：結構問題（非物件、缺少／未知 schemaVersion、mode 非法、
     exportedAt 無效）——與 storage.validateBackup 的拒絕條件一致，
     但本檔不做完整集合驗證（完整驗證仍由 storage 層執行）。
   warnings：較新版本備份、未知頂層鍵（還原時將被捨棄，不進入快照）、
     匯出時間在未來、文字欄位含不可信 HTML 樣式、缺少選填集合（將補預設／空陣列）。
   currentAppVersion 為目前可見版本（如 'V0.13.0'），未傳時不做新舊比較。 */
function inspectBackup(backup, currentAppVersion) {
  const errors = [];
  const warnings = [];
  if (!isPlainObject(backup)) return { ok: false, errors: ['備份根物件不是物件'], warnings: warnings };
  if (backup.schemaVersion === undefined) errors.push('缺少 schemaVersion');
  else if (backup.schemaVersion !== 1) errors.push('不支援的 schemaVersion：' + String(backup.schemaVersion));
  if (backup.mode !== "live") errors.push('僅接受正式帳本');
  if (typeof backup.exportedAt !== 'string' || Number.isNaN(Date.parse(backup.exportedAt))) {
    errors.push('exportedAt 不是有效日期字串');
  } else if (Date.parse(backup.exportedAt) > Date.now() + 60000) {
    warnings.push('匯出時間在未來（' + backup.exportedAt + '），請確認備份來源');
  }
  if (typeof currentAppVersion === 'string' && typeof backup.appVersion === 'string'
    && compareVersions(backup.appVersion, currentAppVersion) > 0) {
    warnings.push('此備份來自較新版本 ' + backup.appVersion + '（目前版本 ' + currentAppVersion + '），請確認後再還原');
  }
  const unknownKeys = Object.keys(backup).filter(k => BACKUP_KNOWN_KEYS.indexOf(k) === -1);
  if (unknownKeys.length > 0) warnings.push('備份含未知欄位（還原時將捨棄，不進入資料）：' + unknownKeys.join('、'));
  const missing = BACKUP_COLLECTIONS.filter(k => backup[k] === undefined);
  if (missing.length > 0) warnings.push('備份缺少以下集合，還原時將補預設／空陣列：' + missing.join('、'));
  const hits = scanBackupForUntrustedHtml(backup);
  if (hits.length > 0) warnings.push('備份有 ' + hits.length + ' 處文字含不可信 HTML 樣式（還原後將只顯示為文字，不會執行）：' + hits[0].path);
  return { ok: errors.length === 0, errors: errors, warnings: warnings };
}

/* 匯出→還原等價驗證：比對兩個快照（original 為匯出前快照，restored 為還原後
   快照）。回傳 {ok, differences:[字串]}。比對 schemaVersion、mode、settings、
   migratedIds（排序後比對）與 8 個集合（筆數、ID 集合、逐筆深層相等）。
   differences 為空時 ok=true。 */
function verifyRoundTrip(original, restored) {
  const differences = [];
  if (!isPlainObject(original) || !isPlainObject(restored)) {
    return { ok: false, differences: ['快照不是物件'] };
  }
  if (original.schemaVersion !== restored.schemaVersion) differences.push('schemaVersion 不同：' + String(original.schemaVersion) + ' → ' + String(restored.schemaVersion));
  if (original.mode !== restored.mode) differences.push('mode 不同：' + String(original.mode) + ' → ' + String(restored.mode));
  if (JSON.stringify(original.settings) !== JSON.stringify(restored.settings)) differences.push('settings 不同');
  const origMig = Array.isArray(original.migratedIds) ? original.migratedIds.slice().sort() : [];
  const restMig = Array.isArray(restored.migratedIds) ? restored.migratedIds.slice().sort() : [];
  if (JSON.stringify(origMig) !== JSON.stringify(restMig)) differences.push('migratedIds 不同');
  for (const k of BACKUP_COLLECTIONS) {
    const a = Array.isArray(original[k]) ? original[k] : [];
    const b = Array.isArray(restored[k]) ? restored[k] : [];
    if (a.length !== b.length) { differences.push(k + ' 筆數不同：' + a.length + ' → ' + b.length); continue; }
    const byId = {};
    for (const item of b) { if (isPlainObject(item) && typeof item.id === 'string') byId[item.id] = item; }
    for (const item of a) {
      if (!isPlainObject(item) || typeof item.id !== 'string') { differences.push(k + ' 有無 ID 的項目'); continue; }
      if (!Object.prototype.hasOwnProperty.call(byId, item.id)) { differences.push(k + ' 缺少 ID：' + item.id); continue; }
      if (JSON.stringify(item) !== JSON.stringify(byId[item.id])) differences.push(k + ' 內容不同：' + item.id);
    }
  }
  return { ok: differences.length === 0, differences: differences };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    BACKUP_COLLECTIONS: BACKUP_COLLECTIONS,
    BACKUP_REQUIRED_COLLECTIONS: BACKUP_REQUIRED_COLLECTIONS,
    BACKUP_KNOWN_KEYS: BACKUP_KNOWN_KEYS,
    parseBackupJson: parseBackupJson,
    backupSummary: backupSummary,
    compareVersions: compareVersions,
    containsUntrustedHtml: containsUntrustedHtml,
    scanBackupForUntrustedHtml: scanBackupForUntrustedHtml,
    inspectBackup: inspectBackup,
    verifyRoundTrip: verifyRoundTrip,
  };
}
