/* PERSONAL SYSTEM V0.6.20 — js/ui/digits.js — SVG 數字字形（靜態常數＋純字串產生）
   自 V0.6.16 app.js 逐字搬移。僅產生靜態 SVG 字串，不含使用者文字、不碰 DOM；
   放在 ui/ 而非 domain/，因為它是呈現層字形（C 款首頁數字、月份數字），
   其輸出由 ui/app.js 經 innerHTML 寫入（僅此處的靜態 SVG 允許 innerHTML）。 */

const DIGITS = {
  '0': '<path fill="url(#mNumGrad)" fill-rule="evenodd" d="M5 0 H19 Q24 0 24 5 V45 Q24 50 19 50 H5 Q0 50 0 45 V5 Q0 0 5 0 Z M9 6 H15 Q18 6 18 9 V41 Q18 44 15 44 H9 Q6 44 6 41 V9 Q6 6 9 6 Z"/>',
  '1': '<path d="M12 10 L18 3 V47" fill="none" stroke="url(#mNumGrad)" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>',
  '2': '<path d="M3 12 V9 Q3 3 9 3 H15 Q21 3 21 9 V19 L3 40 V47 H21" fill="none" stroke="url(#mNumGrad)" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>',
  '3': '<path d="M3 3 H15 Q21 3 21 9 V19 Q21 25 15 25 H9 M15 25 Q21 25 21 31 V41 Q21 47 15 47 H3" fill="none" stroke="url(#mNumGrad)" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>',
  '4': '<path d="M3 3 V28 H21 M21 3 V47" fill="none" stroke="url(#mNumGrad)" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>',
  '5': '<path d="M21 3 H3 V25 H15 Q21 25 21 31 V41 Q21 47 15 47 H3" fill="none" stroke="url(#mNumGrad)" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>',
  '6': '<path d="M21 3 H9 Q3 3 3 9 V41 Q3 47 9 47 H15 Q21 47 21 41 V31 Q21 25 15 25 H3" fill="none" stroke="url(#mNumGrad)" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>',
  '7': '<path d="M3 3 H21 L8 47" fill="none" stroke="url(#mNumGrad)" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>',
  '8': '<path d="M9 25 Q3 25 3 19 V9 Q3 3 9 3 H15 Q21 3 21 9 V19 Q21 25 15 25 H9 Q3 25 3 31 V41 Q3 47 9 47 H15 Q21 47 21 41 V31 Q21 25 15 25" fill="none" stroke="url(#mNumGrad)" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>',
  '9': '<path d="M21 25 H9 Q3 25 3 19 V9 Q3 3 9 3 H15 Q21 3 21 9 V41 Q21 47 15 47 H3" fill="none" stroke="url(#mNumGrad)" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>',
};
function monthNumSVG(padded) {
  const t = padded[0], u = padded[1];
  let x1 = 10, x2 = 36;
  if (padded === '11') { x1 = 10; x2 = 31; }
  else if (t === '1') { x1 = 5; }
  return `<svg viewBox="0 0 60 50" role="img" aria-label="${padded}"><g transform="translate(${x1} 0)">${DIGITS[t]}</g><g transform="translate(${x2} 0)">${DIGITS[u]}</g></svg>`;
}

/* C 款高瘦精密數字（V0.6.12） */
const DIGITS_C = {
  '0': '<rect x="1" y="3" width="22" height="44" rx="5" fill="none" stroke="url(#cNumGrad)" stroke-width="5.5"/>',
  '1': '<path d="M4 10 L11 3 V47" fill="none" stroke="url(#cNumGrad)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>',
  '2': '<path d="M1 12 V9 Q1 3 7 3 H15 Q21 3 21 9 V19 L1 40 V47 H21" fill="none" stroke="url(#cNumGrad)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>',
  '3': '<path d="M2 3 H15 Q21 3 21 9 V19 Q21 25 15 25 H9 M15 25 Q21 25 21 31 V41 Q21 47 15 47 H2" fill="none" stroke="url(#cNumGrad)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>',
  '4': '<path d="M3 3 V28 H22 M22 3 V47" fill="none" stroke="url(#cNumGrad)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>',
  '5': '<path d="M21 3 H3 V25 H15 Q21 25 21 31 V41 Q21 47 15 47 H3" fill="none" stroke="url(#cNumGrad)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>',
  '6': '<path d="M21 3 H9 Q3 3 3 9 V41 Q3 47 9 47 H15 Q21 47 21 41 V31 Q21 25 15 25 H3" fill="none" stroke="url(#cNumGrad)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>',
  '7': '<path d="M3 3 H21 L8 47" fill="none" stroke="url(#cNumGrad)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>',
  '8': '<path d="M9 25 Q3 25 3 19 V9 Q3 3 9 3 H15 Q21 3 21 9 V19 Q21 25 15 25 H9 Q3 25 3 31 V41 Q3 47 9 47 H15 Q21 47 21 41 V31 Q21 25 15 25" fill="none" stroke="url(#cNumGrad)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>',
  '9': '<path d="M21 25 H9 Q3 25 3 19 V9 Q3 3 9 3 H15 Q21 3 21 9 V41 Q21 47 15 47 H3" fill="none" stroke="url(#cNumGrad)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>',
  ',': '<path d="M7 45 L4 53" fill="none" stroke="url(#cNumGrad)" stroke-width="5.5" stroke-linecap="round"/>',
  '-': '<path d="M3 25 H21" fill="none" stroke="url(#cNumGrad)" stroke-width="5.5" stroke-linecap="round"/>',
  '.': '<circle cx="6" cy="47" r="3" fill="url(#cNumGrad)"/>',
};
function cNumSVG(value) {
  const str = new Intl.NumberFormat('zh-Hant-TW').format(value);
  const widths = { ',': 16, '-': 31, '.': 16, '1': 21 };
  let x = 2; const parts = [];
  for (const ch of str) {
    const w = widths[ch] ?? 33;
    parts.push(`<g transform="translate(${x} 0)">${DIGITS_C[ch] || ''}</g>`);
    x += w;
  }
  x -= 5;
  const vw = Math.round(x * 1.05), vh = Math.round(56 * 0.92);
  const dispW = Math.round(x * 1.05 / 0.92);
  return `<svg class="core-num-svg" viewBox="0 0 ${vw} ${vh}" width="${dispW}" height="56" role="img" aria-label="${str}"><g transform="scale(1.05 0.92)">${parts.join('')}</g></svg>`;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
DIGITS: DIGITS,
    DIGITS_C: DIGITS_C,
    monthNumSVG: monthNumSVG,
    cNumSVG: cNumSVG
  };
}
