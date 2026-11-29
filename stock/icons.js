/* ============================================================================
   BOSS STOCK — Duotone Glass / Neon SVG Icon System
   Replaces plain Unicode UI emojis with crisp, modern Duotone Neon SVGs
   while preserving raw emojis inside textareas, inputs, selects, and copied
   LINE customer scripts.
   ============================================================================ */
(function () {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";

  // --------------------------------------------------------------------------
  // 1. Handcrafted 24x24 Duotone Glass / Neon SVG Symbols
  // --------------------------------------------------------------------------
  const SYMBOLS = {
    // Stock & Packages
    box: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    store: '<path d="M4 10h16v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19v-9z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8"/><path d="M3 10l1.6-5.5A1.5 1.5 0 0 1 6 3.5h12a1.5 1.5 0 0 1 1.4 1L21 10M9 20.5V14h6v6.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    bag: '<path d="M6 8h12l-1 12.5a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 7 20.5L6 8z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9 8V6a3 3 0 0 1 6 0v2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    cart: '<path d="M6 6h15l-1.5 8.5a2 2 0 0 1-2 1.5H9a2 2 0 0 1-2-1.6L5 3H2.5" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="10" cy="20" r="1.5" fill="currentColor"/><circle cx="17.5" cy="20" r="1.5" fill="currentColor"/>',

    // Actions & CRUD
    plus: '<circle cx="12" cy="12" r="9" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8"/><path d="M12 8v8M8 12h8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    edit: '<path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4.5 1.5L5 15L16.5 3.5z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M14.5 5.5l4 4" stroke="currentColor" stroke-width="1.6"/>',
    trash: '<path d="M5 7h14l-1.1 12.5a1.8 1.8 0 0 1-1.8 1.5H7.9a1.8 1.8 0 0 1-1.8-1.5L5 7z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M3.5 7h17M9.5 3.5h5A1 1 0 0 1 15.5 4.5V7h-7V4.5a1 1 0 0 1 1-1zM10 11v6M14 11v6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    copy: '<rect x="9" y="8" width="11" height="13" rx="2.2" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8"/><path d="M15 8V5.2A2.2 2.2 0 0 0 12.8 3H6.2A2.2 2.2 0 0 0 4 5.2v9.6A2.2 2.2 0 0 0 6.2 17H9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    save: '<path d="M5 4h11l4 4v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 20V5.5A1.5 1.5 0 0 1 5.5 4z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M8 4v5h7V4M8 21.5v-7h8v7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    refresh: '<path d="M20 12a8 8 0 0 0-14.2-5M4 4.2v4.6h4.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 12a8 8 0 0 0 14.2 5M20 19.8v-4.6h-4.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    search: '<circle cx="11" cy="11" r="7" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.9"/><path d="M20 20l-4.2-4.2" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/>',
    close: '<path d="M18 6L6 18M6 6l12 12" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
    xCircle: '<circle cx="12" cy="12" r="9" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8"/><path d="M15 9l-6 6M9 9l6 6" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
    check: '<path d="M5 13l4.5 4.5L19 7" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>',
    checkCircle: '<circle cx="12" cy="12" r="9" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8"/><path d="M8.5 12.5l2.5 2.5 4.8-5.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    rocket: '<path d="M14.5 9.5L9.5 14.5M19.5 4.5c-4.5.3-8.5 2.5-11.2 6.2L5 14l5 5 3.3-3.3c3.7-2.7 5.9-6.7 6.2-11.2z" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 19l2-2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="14.5" cy="9.5" r="1.2" fill="currentColor"/>',
    dice: '<rect x="4" y="4" width="16" height="16" rx="3.5" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8"/><circle cx="9" cy="9" r="1.3" fill="currentColor"/><circle cx="15" cy="9" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="9" cy="15" r="1.3" fill="currentColor"/><circle cx="15" cy="15" r="1.3" fill="currentColor"/>',
    clean: '<path d="M15 3l6 6-8.5 8.5a4 4 0 0 1-5.6 0L3.5 14a4 4 0 0 1 0-5.6L12 3" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M11 7l6 6M5 20h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.6 0l3-3a4 4 0 0 0-5.6-5.6l-1.5 1.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><path d="M14 10a4 4 0 0 0-5.6 0l-3 3a4 4 0 0 0 5.6 5.6l1.5-1.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
    arrowRight: '<path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',

    // Auth, Credentials & Users
    mail: '<rect x="3" y="5" width="18" height="14" rx="2.5" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8"/><path d="M4 7l8 6 8-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    inbox: '<path d="M4 13l2.2-7A1.5 1.5 0 0 1 7.6 5h8.8a1.5 1.5 0 0 1 1.4 1L20 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-5z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M4 13h4.5l1.5 2.5h4L15.5 13H20" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    key: '<circle cx="8" cy="14" r="4.2" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.85"/><path d="M11.2 11.2L19.5 3M16.5 6l2.5 2.5M14 8.5l2 2" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/>',
    lock: '<rect x="5" y="10" width="14" height="10" rx="2.5" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8"/><path d="M8 10V7a4 4 0 0 1 8 0v3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="15" r="1.3" fill="currentColor"/>',
    unlock: '<rect x="5" y="10" width="14" height="10" rx="2.5" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8"/><path d="M8 10V7a4 4 0 0 1 7.5-1.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="15" r="1.3" fill="currentColor"/>',
    eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.8" fill="currentColor" fill-opacity="0.3" stroke="currentColor" stroke-width="1.8"/>',
    eyeOff: '<path d="M3 3l18 18M10.6 10.6a2.5 2.5 0 0 0 3.5 3.5M9.4 5.8A9.5 9.5 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16.5 16.5 0 0 1-3.2 4M6.2 7.5A16 16 0 0 0 2.5 12s3.5 6.5 9.5 6.5c1.5 0 2.8-.3 4-.9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    idBadge: '<rect x="3" y="5" width="18" height="14" rx="2.5" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8"/><circle cx="8.5" cy="11" r="2" fill="currentColor"/><path d="M13 10h5M13 14h4M6 16c.6-1.4 1.5-2 2.5-2s1.9.6 2.5 2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
    user: '<circle cx="12" cy="8" r="3.8" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8"/><path d="M5 19.5c.8-3.4 3.5-5 7-5s6.2 1.6 7 5" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    users: '<circle cx="9" cy="8.5" r="3.2" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8"/><path d="M3.5 19c.6-2.8 2.8-4.2 5.5-4.2s4.9 1.4 5.5 4.2" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="16.5" cy="9.5" r="2.5" stroke="currentColor" stroke-width="1.7"/><path d="M16.5 14.5c2 0 3.7 1.1 4.2 3.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
    phone: '<path d="M6.5 4h3l1.5 4-2 1.5a11 11 0 0 0 5.5 5.5l1.5-2 4 1.5v3a2 2 0 0 1-2.2 2A15.5 15.5 0 0 1 4.5 6.2 2 2 0 0 1 6.5 4z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    hash: '<path d="M9 4L7 20M17 4l-2 16M4 9h16M3 15h16" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',

    // Media, Devices & Apps
    film: '<rect x="3" y="5" width="18" height="14" rx="2.5" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8"/><path d="M7 5v14M17 5v14M3 9.5h4M17 9.5h4M3 14.5h4M17 14.5h4" stroke="currentColor" stroke-width="1.6"/>',
    tv: '<rect x="3" y="5" width="18" height="12" rx="2.5" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8"/><path d="M8 20h8M12 17v3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    mobile: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8"/><path d="M10.5 18.2h3" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
    laptop: '<rect x="4" y="5" width="16" height="11" rx="2" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8"/><path d="M2 19h20" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    globe: '<circle cx="12" cy="12" r="9" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8"/><ellipse cx="12" cy="12" rx="4" ry="9" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 9.5h17M3.5 14.5h17" stroke="currentColor" stroke-width="1.6"/>',
    castle: '<path d="M4 20V9h3v2h2V7l3-3 3 3v4h2V9h3v11H4z" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M10 20v-4a2 2 0 0 1 4 0v4" stroke="currentColor" stroke-width="1.7"/>',
    headphones: '<path d="M4 13a8 8 0 0 1 16 0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><rect x="3.5" y="13" width="3.5" height="6" rx="1.5" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.8"/><rect x="17" y="13" width="3.5" height="6" rx="1.5" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.8"/>',

    // Tools, Navigation & Status
    bolt: '<path d="M13 2.5L4.5 13.5h6.5L10 21.5l9.5-11.5h-6.5L13 2.5z" fill="currentColor" fill-opacity="0.24" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    sparkles: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z" fill="currentColor" fill-opacity="0.24" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2z" fill="currentColor"/>',
    megaphone: '<path d="M4 10v4a1.5 1.5 0 0 0 1.5 1.5H8l7.5 3.5V5L8 8.5H5.5A1.5 1.5 0 0 0 4 10z" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M18.5 9.5a3.5 3.5 0 0 1 0 5M7 15.5l1.2 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    palette: '<path d="M12 3a9 9 0 0 0 0 18h1.5a2.5 2.5 0 0 0 0-5h-.5a2 2 0 0 1 0-4h2a6 6 0 0 0 6-6c0-1.6-4-3-9-3z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="7.5" cy="10.5" r="1.2" fill="currentColor"/><circle cx="11" cy="7.5" r="1.2" fill="currentColor"/><circle cx="15.5" cy="8.5" r="1.2" fill="currentColor"/>',
    sliders: '<path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="9" cy="7" r="2.2" fill="currentColor" fill-opacity="0.3" stroke="currentColor" stroke-width="1.8"/><circle cx="15" cy="12" r="2.2" fill="currentColor" fill-opacity="0.3" stroke="currentColor" stroke-width="1.8"/><circle cx="10" cy="17" r="2.2" fill="currentColor" fill-opacity="0.3" stroke="currentColor" stroke-width="1.8"/>',
    settings: '<circle cx="12" cy="12" r="3.2" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.8"/><path d="M12 3v2.2M12 18.8V21M4.2 7.5l1.9 1.1M17.9 15.4l1.9 1.1M4.2 16.5l1.9-1.1M17.9 8.6l1.9-1.1" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
    wrench: '<path d="M14.7 6.3a4.5 4.5 0 0 0-5.8 5.8l-5.2 5.2a1.8 1.8 0 0 0 2.5 2.5l5.2-5.2a4.5 4.5 0 0 0 5.8-5.8l-2.3 2.3-2.5-2.5 2.3-2.3z" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    chat: '<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8A2.5 2.5 0 0 1 17.5 17H10l-4.5 3v-3H6.5A2.5 2.5 0 0 1 4 14.5v-8z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    folder: '<path d="M3.5 6.5A2 2 0 0 1 5.5 4.5h4l2 2.5h7a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-11z" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    clock: '<circle cx="12" cy="12" r="8.5" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8"/><path d="M12 7.5V12l3 2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    wallet: '<rect x="3" y="6" width="18" height="13" rx="2.5" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8"/><path d="M15 12.5h6M3 10h18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="16.5" cy="12.5" r="1.2" fill="currentColor"/>',
    target: '<circle cx="12" cy="12" r="8.5" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="4.8" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/>',
    pin: '<path d="M12 21s6.5-5.8 6.5-11a6.5 6.5 0 1 0-13 0c0 5.2 6.5 11 6.5 11z" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="10" r="2.2" fill="currentColor"/>',
    bulb: '<path d="M9 17.5h6M10 20.5h4M12 3.5a6 6 0 0 0-3.8 10.6c.7.6 1.2 1.5 1.3 2.4h5c.1-.9.6-1.8 1.3-2.4A6 6 0 0 0 12 3.5z" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    bot: '<rect x="4" y="7" width="16" height="12" rx="3" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8"/><path d="M12 3v4M9 12.5h.01M15 12.5h.01M9.5 16h5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    flame: '<path d="M12 2.8c2.8 3.2 6 6.2 6 10.4a6 6 0 1 1-12 0c0-2.5 1.2-4.8 2.8-6.6.2 1.6 1 2.6 2 3.2-.3-2.4.3-4.9 1.2-7z" fill="currentColor" fill-opacity="0.24" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    alert: '<path d="M12 3.5L2.8 19.5a1.2 1.2 0 0 0 1 1.8h16.4a1.2 1.2 0 0 0 1-1.8L12 3.5z" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 9.5v4.5M12 17.5h.01" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/>',
    ban: '<circle cx="12" cy="12" r="8.5" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8"/><path d="M6.2 6.2l11.6 11.6" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
    hourglass: '<path d="M6.5 3.5h11M6.5 20.5h11M7.5 3.5v3.2a4.5 4.5 0 0 0 2 3.8l2.5 1.5-2.5 1.5a4.5 4.5 0 0 0-2 3.8v3.2h9v-3.2a4.5 4.5 0 0 0-2-3.8L12 12l2.5-1.5a4.5 4.5 0 0 0 2-3.8V3.5" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
    star: '<path d="M12 3.2l2.7 5.5 6 .9-4.3 4.2 1 6-5.4-2.8-5.4 2.8 1-6-4.3-4.2 6-.9L12 3.2z" fill="currentColor" fill-opacity="0.26" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"/>',
    heart: '<path d="M12 20s-7.5-4.6-8.8-9.2A5 5 0 0 1 12 6.6a5 5 0 0 1 8.8 4.2C19.5 15.4 12 20 12 20z" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    diamond: '<path d="M12 3.5l7.5 8.5-7.5 8.5L4.5 12 12 3.5z" fill="currentColor" fill-opacity="0.28" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    celebrate: '<path d="M4 20l4.5-12 7.5 7.5L4 20z" fill="currentColor" fill-opacity="0.24" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M14 5l1-2M19 10l2-1M16.5 7.5l2.5-2.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
    play: '<circle cx="12" cy="12" r="9" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8"/><path d="M10 8.5l6 3.5-6 3.5v-7z" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>',
    crown: '<path d="M3.5 18l1.5-10 4.5 4L12 6l2.5 6 4.5-4 1.5 10H3.5z" fill="currentColor" fill-opacity="0.24" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>'
  };

  // --------------------------------------------------------------------------
  // 2. Emoji -> Icon / Status Orb Mapping (with Duotone Neon Tone)
  // --------------------------------------------------------------------------
  const EMOJI_MAP = {
    // Glowing Status Orbs
    "🟢": { orb: "emerald" },
    "🟡": { orb: "amber" },
    "🔴": { orb: "rose" },
    "🟣": { orb: "violet" },
    "🔵": { orb: "sky" },
    "⚪": { orb: "slate" },

    // Stock & Packages
    "📦": { id: "box", tone: "sky" },
    "🏪": { id: "store", tone: "cyan" },
    "🛍": { id: "bag", tone: "pink" },
    "🛒": { id: "cart", tone: "emerald" },

    // Actions & CRUD
    "➕": { id: "plus", tone: "emerald" },
    "✏": { id: "edit", tone: "amber" },
    "🗑": { id: "trash", tone: "rose" },
    "📋": { id: "copy", tone: "sky" },
    "💾": { id: "save", tone: "emerald" },
    "🔄": { id: "refresh", tone: "sky" },
    "🔍": { id: "search", tone: "sky" },
    "✕": { id: "close", tone: "inherit" },
    "❌": { id: "xCircle", tone: "rose" },
    "✓": { id: "check", tone: "emerald" },
    "✅": { id: "checkCircle", tone: "emerald" },
    "🚀": { id: "rocket", tone: "sky" },
    "🎲": { id: "dice", tone: "violet" },
    "🧹": { id: "clean", tone: "amber" },
    "🔗": { id: "link", tone: "cyan" },
    "➔": { id: "arrowRight", tone: "inherit" },

    // Auth & Users
    "📧": { id: "mail", tone: "sky" },
    "✉": { id: "mail", tone: "sky" },
    "📬": { id: "inbox", tone: "cyan" },
    "📭": { id: "inbox", tone: "slate" },
    "🔑": { id: "key", tone: "amber" },
    "🔒": { id: "lock", tone: "amber" },
    "🔐": { id: "lock", tone: "violet" },
    "🔓": { id: "unlock", tone: "slate" },
    "👁": { id: "eye", tone: "sky" },
    "🙈": { id: "eyeOff", tone: "slate" },
    "🆔": { id: "idBadge", tone: "indigo" },
    "👤": { id: "user", tone: "sky" },
    "👥": { id: "users", tone: "violet" },
    "📞": { id: "phone", tone: "emerald" },
    "🔢": { id: "hash", tone: "indigo" },

    // Media & Devices
    "🎬": { id: "film", tone: "rose" },
    "🍿": { id: "film", tone: "rose" },
    "📺": { id: "tv", tone: "sky" },
    "📱": { id: "mobile", tone: "cyan" },
    "💻": { id: "laptop", tone: "indigo" },
    "🖥": { id: "laptop", tone: "indigo" },
    "🍎": { id: "mobile", tone: "slate" },
    "🌐": { id: "globe", tone: "cyan" },
    "🏰": { id: "castle", tone: "sky" },
    "🎧": { id: "headphones", tone: "violet" },

    // Tools & Navigation
    "⚡": { id: "bolt", tone: "amber" },
    "✨": { id: "sparkles", tone: "amber" },
    "📢": { id: "megaphone", tone: "violet" },
    "🎨": { id: "palette", tone: "pink" },
    "🎛": { id: "sliders", tone: "violet" },
    "⚙": { id: "settings", tone: "slate" },
    "🛠": { id: "wrench", tone: "amber" },
    "💬": { id: "chat", tone: "sky" },
    "📁": { id: "folder", tone: "amber" },
    "📅": { id: "calendar", tone: "sky" },
    "📆": { id: "calendar", tone: "sky" },
    "🕒": { id: "clock", tone: "amber" },
    "⏱": { id: "clock", tone: "amber" },
    "💰": { id: "wallet", tone: "emerald" },
    "💳": { id: "wallet", tone: "cyan" },
    "🎯": { id: "target", tone: "rose" },
    "📌": { id: "pin", tone: "rose" },
    "📍": { id: "pin", tone: "rose" },
    "💡": { id: "bulb", tone: "amber" },
    "🤖": { id: "bot", tone: "cyan" },
    "🔥": { id: "flame", tone: "orange" },
    "⚠": { id: "alert", tone: "amber" },
    "🚫": { id: "ban", tone: "rose" },
    "⏳": { id: "hourglass", tone: "amber" },
    "★": { id: "star", tone: "amber" },
    "✦": { id: "sparkles", tone: "sky" },
    "❖": { id: "diamond", tone: "sky" },
    "🔹": { id: "diamond", tone: "sky" },
    "💖": { id: "heart", tone: "pink" },
    "🧡": { id: "play", tone: "orange" },
    "💛": { id: "play", tone: "amber" },
    "💚": { id: "play", tone: "emerald" },
    "💙": { id: "play", tone: "sky" },
    "💜": { id: "play", tone: "violet" },
    "🤍": { id: "heart", tone: "slate" },
    "🥝": { id: "play", tone: "emerald" },
    "👑": { id: "crown", tone: "amber" },
    "💎": { id: "diamond", tone: "cyan" },
    "⭐": { id: "star", tone: "amber" },
    "🌟": { id: "star", tone: "amber" },
    "🎉": { id: "celebrate", tone: "amber" },
    "🙏": { id: "sparkles", tone: "amber" }
  };

  // Build single compiled regex matching all mapped emojis (+ optional variation selector FE0F)
  const sortedKeys = Object.keys(EMOJI_MAP).sort((a, b) => b.length - a.length);
  const escapedKeys = sortedKeys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const EMOJI_REGEX = new RegExp(`(?:${escapedKeys.join("|")})\uFE0F?`, "g");

  // Tags & selectors where raw emojis MUST be preserved (inputs, LINE script boxes, etc.)
  const SKIP_TAGS = new Set([
    "SCRIPT", "STYLE", "TEXTAREA", "INPUT", "SELECT", "OPTION", "OPTGROUP",
    "SVG", "SYMBOL", "USE", "PATH", "CIRCLE", "RECT", "TITLE", "NOSCRIPT", "CODE", "PRE"
  ]);

  function shouldSkipElement(el) {
    if (!el || el.nodeType !== 1) return false;
    if (SKIP_TAGS.has(el.tagName)) return true;
    if (el.isContentEditable) return true;
    if (el.hasAttribute("data-keep-emoji") || el.classList.contains("keep-emoji")) return true;
    return false;
  }

  // Public helper for direct HTML generation
  window.uiIcon = function uiIcon(name, tone) {
    const t = tone || "inherit";
    return `<svg class="ui-ico ico-${t}" viewBox="0 0 24 24" aria-hidden="true"><use href="#ico-${name}"></use></svg>`;
  };

  window.uiStatusOrb = function uiStatusOrb(tone) {
    return `<span class="ui-status-orb orb-${tone || "emerald"}" aria-hidden="true"></span>`;
  };

  function createIconNode(spec) {
    if (spec.orb) {
      const span = document.createElement("span");
      span.className = `ui-status-orb orb-${spec.orb}`;
      span.setAttribute("aria-hidden", "true");
      return span;
    }
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", `ui-ico ico-${spec.tone || "inherit"}`);
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS(SVG_NS, "use");
    use.setAttribute("href", `#ico-${spec.id}`);
    svg.appendChild(use);
    return svg;
  }

  function injectSprite() {
    if (document.getElementById("boss-svg-sprite")) return;
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.id = "boss-svg-sprite";
    svg.setAttribute("aria-hidden", "true");
    svg.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;pointer-events:none;";
    let inner = "<defs>";
    for (const [id, paths] of Object.entries(SYMBOLS)) {
      inner += `<symbol id="ico-${id}" viewBox="0 0 24 24">${paths}</symbol>`;
    }
    inner += "</defs>";
    svg.innerHTML = inner;
    if (document.body) {
      document.body.insertBefore(svg, document.body.firstChild);
    }
  }

  function upgradeTextNode(textNode) {
    const val = textNode.nodeValue;
    if (!val) return;
    EMOJI_REGEX.lastIndex = 0;
    if (!EMOJI_REGEX.test(val)) return;
    EMOJI_REGEX.lastIndex = 0;

    const frag = document.createDocumentFragment();
    let lastIndex = 0;
    let match;
    let changed = false;

    while ((match = EMOJI_REGEX.exec(val)) !== null) {
      const raw = match[0].replace(/\uFE0F/g, "");
      const spec = EMOJI_MAP[raw];
      if (!spec) continue;

      if (match.index > lastIndex) {
        frag.appendChild(document.createTextNode(val.slice(lastIndex, match.index)));
      }
      frag.appendChild(createIconNode(spec));
      lastIndex = match.index + match[0].length;
      changed = true;
    }

    if (!changed) return;
    if (lastIndex < val.length) {
      frag.appendChild(document.createTextNode(val.slice(lastIndex)));
    }
    if (textNode.parentNode) {
      textNode.parentNode.replaceChild(frag, textNode);
    }
  }

  function upgradeSubtree(root) {
    if (!root) return;
    if (root.nodeType === 3) {
      if (root.parentElement && !shouldSkipElement(root.parentElement)) {
        upgradeTextNode(root);
      }
      return;
    }
    if (root.nodeType !== 1 || shouldSkipElement(root)) return;

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        let cur = p;
        while (cur && cur !== root) {
          if (shouldSkipElement(cur)) return NodeFilter.FILTER_REJECT;
          cur = cur.parentElement;
        }
        return shouldSkipElement(root) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      }
    });

    const nodes = [];
    let current;
    while ((current = walker.nextNode())) {
      nodes.push(current);
    }
    for (let i = 0; i < nodes.length; i++) {
      upgradeTextNode(nodes[i]);
    }
  }

  let observer = null;
  let isUpgrading = false;

  function startObserver() {
    if (observer || !document.body) return;
    observer = new MutationObserver((mutations) => {
      if (isUpgrading) return;
      isUpgrading = true;
      try {
        for (let i = 0; i < mutations.length; i++) {
          const m = mutations[i];
          if (m.type === "characterData") {
            upgradeSubtree(m.target);
          } else if (m.type === "childList") {
            for (let j = 0; j < m.addedNodes.length; j++) {
              const n = m.addedNodes[j];
              if (n.nodeType === 1 && (n.classList.contains("ui-ico") || n.classList.contains("ui-status-orb"))) {
                continue;
              }
              upgradeSubtree(n);
            }
          }
        }
      } finally {
        isUpgrading = false;
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  function initBossIcons() {
    injectSprite();
    isUpgrading = true;
    try {
      upgradeSubtree(document.body);
    } finally {
      isUpgrading = false;
    }
    startObserver();
  }

  window.upgradeBossIcons = function (root) {
    isUpgrading = true;
    try {
      upgradeSubtree(root || document.body);
    } finally {
      isUpgrading = false;
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initBossIcons, { once: true });
  } else {
    initBossIcons();
  }
})();
