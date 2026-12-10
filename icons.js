// @ts-check
/**
 * @param {any} root
 * @param {() => AiboIconsApi} factory
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === "object") {
    root.AiboIcons = api;
  }
  if (typeof window !== "undefined") {
    window.AiboIcons = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : /** @type {any} */ (this), function () {
  "use strict";

  /** @type {Readonly<Record<string, string>>} */
  const ICONS = Object.freeze({
    search:
      '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    bolt:
      '<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z"/>',
    plus:
      '<path d="M12 5v14M5 12h14"/>',
    sparkle:
      '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 3v4M17 5h4"/>',
    sun:
      '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>',
    moon:
      '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
    help:
      '<circle cx="12" cy="12" r="9"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><circle cx="12" cy="17" r="0.6" fill="currentColor" stroke="none"/>',
    more:
      '<circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
    play:
      '<polygon points="6 4 20 12 6 20 6 4"/>',
    book:
      '<path d="M2 4h6a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2z"/><path d="M22 4h-6a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h7z"/>',
    box:
      '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="M3.3 7 12 12l8.7-5M12 22V12"/>',
    globe:
      '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14.5 14.5 0 0 0 0 18M12 3a14.5 14.5 0 0 1 0 18"/>',
    chart:
      '<path d="M3 3v18h18"/><path d="M7 16v-5M12 16V8M17 16v-8"/>',
    sliders:
      '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="11" cy="18" r="2" fill="currentColor"/>',
    eye:
      '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
    copy:
      '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    check:
      '<path d="M20 6 9 17l-5-5"/>',
    "check-circle":
      '<circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/>',
    x:
      '<path d="M18 6 6 18M6 6l12 12"/>',
    alert:
      '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4"/><circle cx="12" cy="17" r="0.6" fill="currentColor" stroke="none"/>',
    skull:
      '<circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><path d="M8 20v2h8v-2"/><path d="m12.5 17-.5-1-.5 1h1z"/><path d="M16 20a2 2 0 0 0 1.56-3.25 8 8 0 1 0-11.12 0A2 2 0 0 0 8 20"/>',
    link:
      '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    target:
      '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
    compass:
      '<circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
    layers:
      '<polygon points="12 2 2 7 12 12 22 7 12 2"/><path d="m2 12 10 5 10-5M2 17l10 5 10-5"/>',
    filter:
      '<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>',
    refresh:
      '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>',
    download:
      '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/>',
    upload:
      '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5M12 3v12"/>',
    message:
      '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    mail:
      '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>',
    phone:
      '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
    wrench:
      '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
    truck:
      '<path d="M1 3h15v13H1z"/><path d="M16 8h4l3 3v5h-7V8z"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>',
    puzzle:
      '<path d="M19.439 7.85c-.049.322.059.648.289.878l1.568 1.568c.47.47.706 1.087.706 1.704s-.235 1.233-.706 1.704l-1.611 1.611a.98.98 0 0 1-.837.276c-.47-.07-.802-.48-.968-.925a2.5 2.5 0 1 0-3.214 3.214c.446.166.855.497.925.968a.98.98 0 0 1-.276.837l-1.61 1.61a2.4 2.4 0 0 1-1.705.707 2.4 2.4 0 0 1-1.704-.706l-1.568-1.568a1.03 1.03 0 0 0-.877-.29c-.493.074-.84.504-1.02.968a2.5 2.5 0 1 1-3.237-3.237c.464-.18.894-.527.967-1.02a1.03 1.03 0 0 0-.289-.877l-1.568-1.568A2.4 2.4 0 0 1 1.998 12c0-.617.236-1.234.706-1.704L4.23 8.77c.24-.24.581-.353.917-.303.515.077.877.528 1.073 1.01a2.5 2.5 0 1 0 3.259-3.259c-.482-.196-.933-.558-1.01-1.073-.05-.336.062-.676.303-.917l1.525-1.525A2.4 2.4 0 0 1 12 2c.617 0 1.234.236 1.704.706l1.568 1.568c.23.23.556.338.877.29.493-.074.84-.504 1.02-.968a2.5 2.5 0 1 1 3.237 3.237c-.464.18-.894.527-.967 1.02z"/>',
    trash:
      '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6M14 11v6"/>',
    "arrow-right":
      '<path d="M5 12h14"/><path d="m13 5 7 7-7 7"/>',
    "arrow-left":
      '<path d="M19 12H5"/><path d="m11 19-7-7 7-7"/>',
    expand:
      '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
    star:
      '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
    flame:
      '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
    shield:
      '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    cpu:
      '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3"/>',
    database:
      '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.66 4.03 3 9 3s9-1.34 9-3V5"/><path d="M3 12c0 1.66 4.03 3 9 3s9-1.34 9-3"/>',
    broom:
      '<path d="m19 3-7 7"/><path d="M12 10 7 15c-1.5 1.5-2 3.5-1.5 5.5 2 .5 4 0 5.5-1.5l5-5"/><path d="m10 12 4 4"/>',
    lightbulb:
      '<path d="M9 18h6M10 22h4"/><path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14"/>',
    flask:
      '<path d="M10 2v7.31l-5.4 9.01A2 2 0 0 0 6.32 21h11.36a2 2 0 0 0 1.72-2.68L14 9.31V2"/><path d="M8.5 2h7"/><path d="M7 16h10"/>',
    clock:
      '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    lock:
      '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    info:
      '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4"/><circle cx="12" cy="8" r="0.6" fill="currentColor" stroke="none"/>',
    users:
      '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    swap:
      '<path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/>',
    wallet:
      '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
    building:
      '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01M16 6h.01M12 6h.01M12 10h.01M12 14h.01M16 10h.01M16 14h.01M8 10h.01M8 14h.01"/>',
    radar:
      '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M12 12 18.5 5.5"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/>',
    recycle:
      '<path d="M7 19H4.815a1.83 1.83 0 0 1-1.57-.881 1.785 1.785 0 0 1-.004-1.784L7.196 9.5"/><path d="M11 19h8.203a1.83 1.83 0 0 0 1.556-.89 1.784 1.784 0 0 0 0-1.775l-1.226-2.12"/><path d="m14 16-3 3 3 3"/><path d="M8.293 13.596 7.196 9.5 3.1 10.598"/><path d="m9.344 5.811 1.093-1.892A1.83 1.83 0 0 1 11.985 3a1.784 1.784 0 0 1 1.546.888l3.943 6.843"/><path d="m13.378 9.633 4.096 1.098 1.097-4.096"/>',
    sparkles:
      '<path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/><path d="M5 3v4"/><path d="M19 17v4"/><path d="M3 5h4"/><path d="M17 19h4"/>',
    banknote:
      '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
    "trending-up":
      '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>'
  });

  /** @param {unknown} value @returns {string} */
  function sanitizeClass(value) {
    if (!value) return "";
    return String(value).replace(/[^a-zA-Z0-9 _-]/g, "").trim();
  }

  /** @param {string} name @param {AiboIconOptions=} options @returns {string} */
  function svg(name, options) {
    const key = String(name || "");
    const body = ICONS[key];
    if (!body) return "";
    const opts = options && typeof options === "object" ? options : {};
    const parsedSize = Number(opts.size);
    const size = Number.isFinite(parsedSize) && parsedSize > 0 ? parsedSize : 14;
    const extra = sanitizeClass(opts.className);
    const cls = extra ? "aibo-ico " + extra : "aibo-ico";
    return (
      '<svg class="' + cls + '" width="' + size + '" height="' + size +
      '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      body +
      "</svg>"
    );
  }

  var _brandUid = 0;

  /** @param {number=} size @param {string=} extraClass @returns {string} */
  function brandMark(size, extraClass) {
    var px = Number(size) || 24;
    var uid = "abm" + (++_brandUid);
    var cls = extraClass ? ("aibo-brand-svg " + String(extraClass).trim()) : "aibo-brand-svg";
    return (
      '<svg class="' + cls + '" viewBox="52 24 408 468" width="' + px + '" height="' + px + '" fill="none" aria-hidden="true">' +
        '<defs>' +
          '<linearGradient id="' + uid + 'Star" x1="115" y1="455" x2="385" y2="150" gradientUnits="userSpaceOnUse">' +
            '<stop offset="0%" stop-color="#E63C6D"/><stop offset="28%" stop-color="#F25B63"/><stop offset="58%" stop-color="#FB844F"/><stop offset="84%" stop-color="#FFAE3E"/><stop offset="100%" stop-color="#FFC754"/>' +
          '</linearGradient>' +
          '<radialGradient id="' + uid + 'Glow" cx="288" cy="252" r="195" fx="312" fy="228" gradientUnits="userSpaceOnUse">' +
            '<stop offset="0%" stop-color="#FFD46E" stop-opacity="0.52"/><stop offset="45%" stop-color="#FF974D" stop-opacity="0.22"/><stop offset="100%" stop-color="#D93262" stop-opacity="0"/>' +
          '</radialGradient>' +
          '<linearGradient id="' + uid + 'Arc" x1="65" y1="455" x2="447" y2="455" gradientUnits="userSpaceOnUse">' +
            '<stop offset="0%" style="stop-color:var(--logo-arc-edge)"/><stop offset="50%" style="stop-color:var(--logo-arc-mid)"/><stop offset="100%" style="stop-color:var(--logo-arc-edge)"/>' +
          '</linearGradient>' +
          '<radialGradient id="' + uid + 'Sheen" cx="256" cy="432" r="165" gradientUnits="userSpaceOnUse">' +
            '<stop offset="0%" style="stop-color:var(--logo-arc-sheen)" stop-opacity="0.38"/><stop offset="100%" style="stop-color:var(--logo-arc-mid)" stop-opacity="0"/>' +
          '</radialGradient>' +
          '<linearGradient id="' + uid + 'Gem" x1="322" y1="124" x2="452" y2="54" gradientUnits="userSpaceOnUse">' +
            '<stop offset="0%" stop-color="#4E6DE6"/><stop offset="30%" stop-color="#6F76DF"/><stop offset="54%" stop-color="#A87BC8"/><stop offset="76%" stop-color="#E89E82"/><stop offset="100%" stop-color="#FDC766"/>' +
          '</linearGradient>' +
          '<linearGradient id="' + uid + 'Spk" x1="274" y1="218" x2="368" y2="112" gradientUnits="userSpaceOnUse">' +
            '<stop offset="0%" stop-color="#6B65C7"/><stop offset="50%" stop-color="#B982B3"/><stop offset="100%" stop-color="#FAC163"/>' +
          '</linearGradient>' +
        '</defs>' +
        '<path d="M 76 471 C 146 426, 366 426, 436 471 C 439.5 473.2, 437.2 477.8, 433.2 476.3 C 360 448.5, 152 448.5, 78.8 476.3 C 74.8 477.8, 72.5 473.2, 76 471 Z" fill="url(#' + uid + 'Arc)"/>' +
        '<path d="M 76 471 C 146 426, 366 426, 436 471 C 439.5 473.2, 437.2 477.8, 433.2 476.3 C 360 448.5, 152 448.5, 78.8 476.3 C 74.8 477.8, 72.5 473.2, 76 471 Z" fill="url(#' + uid + 'Sheen)"/>' +
        '<path d="M 229.5 186 C 231.2 182.6, 235.4 182.5, 237.6 185.6 C 251.5 204.5, 265 227.5, 275.8 247.2 C 302.5 234.5, 328.2 213.5, 349.6 190.2 C 352.6 186.9, 357.8 189.6, 356.2 193.8 C 343.2 228.5, 323.5 266.2, 298.8 296.5 C 303.8 338.2, 303.6 391.5, 297.2 436.2 L 289.2 436.2 C 282.5 408.5, 271.2 380.2, 260.4 366.8 C 257.6 363.4, 253.2 363.4, 250.2 366.7 C 232.8 386.2, 211.5 412.8, 190.2 438.4 L 178.4 439.4 C 192.6 403.5, 207.2 359.8, 214.2 323.2 C 194.2 311.6, 171.2 300.8, 150.2 291.6 C 146.4 289.9, 146.6 284.4, 150.6 283.0 C 174.5 274.8, 199.8 268.2, 223.2 263.8 C 225.4 238.5, 226.8 210.2, 229.5 186 Z" fill="url(#' + uid + 'Star)"/>' +
        '<path d="M 229.5 186 C 231.2 182.6, 235.4 182.5, 237.6 185.6 C 251.5 204.5, 265 227.5, 275.8 247.2 C 302.5 234.5, 328.2 213.5, 349.6 190.2 C 352.6 186.9, 357.8 189.6, 356.2 193.8 C 343.2 228.5, 323.5 266.2, 298.8 296.5 C 303.8 338.2, 303.6 391.5, 297.2 436.2 L 289.2 436.2 C 282.5 408.5, 271.2 380.2, 260.4 366.8 C 257.6 363.4, 253.2 363.4, 250.2 366.7 C 232.8 386.2, 211.5 412.8, 190.2 438.4 L 178.4 439.4 C 192.6 403.5, 207.2 359.8, 214.2 323.2 C 194.2 311.6, 171.2 300.8, 150.2 291.6 C 146.4 289.9, 146.6 284.4, 150.6 283.0 C 174.5 274.8, 199.8 268.2, 223.2 263.8 C 225.4 238.5, 226.8 210.2, 229.5 186 Z" fill="url(#' + uid + 'Glow)"/>' +
        '<path d="M 288 200.2 Q 288.6 206.4, 294.8 207 Q 288.6 207.6, 288 213.8 Q 287.4 207.6, 281.2 207 Q 287.4 206.4, 288 200.2 Z" fill="url(#' + uid + 'Spk)"/>' +
        '<path d="M 310 163.2 C 311.4 171.8, 314.2 174.6, 322.8 176 C 314.2 177.4, 311.4 180.2, 310 188.8 C 308.6 180.2, 305.8 177.4, 297.2 176 C 305.8 174.6, 308.6 171.8, 310 163.2 Z" fill="url(#' + uid + 'Spk)"/>' +
        '<path d="M 354 148 C 355.1 154.6, 357.4 156.9, 364 158 C 357.4 159.1, 355.1 161.4, 354 168 C 352.9 161.4, 350.6 159.1, 344 158 C 350.6 156.9, 352.9 154.6, 354 148 Z" fill="url(#' + uid + 'Spk)"/>' +
        '<path d="M 322 112.5 C 323.8 123.6, 327.4 127.2, 338.5 129 C 327.4 130.8, 323.8 134.4, 322 145.5 C 320.2 134.4, 316.6 130.8, 305.5 129 C 316.6 127.2, 320.2 123.6, 322 112.5 Z" fill="url(#' + uid + 'Spk)"/>' +
        '<path class="aibo-gemini-star" d="M 388 37.5 C 389.6 37.5, 390.8 39.0, 391.4 41.2 C 396.8 65.8, 408.2 77.2, 432.8 82.6 C 435.0 83.2, 436.5 84.4, 436.5 86 C 436.5 87.6, 435.0 88.8, 432.8 89.4 C 408.2 94.8, 396.8 106.2, 391.4 130.8 C 390.8 133.0, 389.6 134.5, 388 134.5 C 386.4 134.5, 385.2 133.0, 384.6 130.8 C 379.2 106.2, 367.8 94.8, 343.2 89.4 C 341.0 88.8, 339.5 87.6, 339.5 86 C 339.5 84.4, 341.0 83.2, 343.2 82.6 C 367.8 77.2, 379.2 65.8, 384.6 41.2 C 385.2 39.0, 386.4 37.5, 388 37.5 Z" fill="url(#' + uid + 'Gem)"/>' +
      '</svg>'
    );
  }

  /** @param {number=} size @param {string=} extraClass @returns {string} */
  function brandBadge(size, extraClass) {
    var box = Number(size) || 36;
    var inner = Math.round(box * 0.72);
    var cls = extraClass ? ("brand-emblem-badge " + String(extraClass).trim()) : "brand-emblem-badge";
    return '<span class="' + cls + '" aria-hidden="true">' + brandMark(inner) + '</span>';
  }

  /** @returns {string[]} */
  function names() {
    return Object.keys(ICONS);
  }

  /** @param {string} name @returns {boolean} */
  function has(name) {
    return Object.prototype.hasOwnProperty.call(ICONS, String(name || ""));
  }

  return Object.freeze({
    svg: svg,
    brandMark: brandMark,
    brandBadge: brandBadge,
    names: names,
    has: has
  });
});
