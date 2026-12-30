/* PERSONAL SYSTEM V0.6.20 — js/domain/copy.js — 複製結果判定（純函式）
   自 V0.6.16 app.js 逐字搬移：剪貼簿成功或 fallback 成功才算成功；
   fallback 回傳 false 絕不可報成功。 */

function copyOutcome(clipboardOk, execOk) {
  if (clipboardOk) return { ok: true, message: '已複製 ' };
  if (execOk) return { ok: true, message: '已複製 ' };
  return { ok: false, message: '複製失敗，請手動複製' };
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
copyOutcome: copyOutcome
  };
}
