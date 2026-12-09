// ============================================================================
// ✨ BOSS OWNER HUB — Futuristic Duotone Neon SVG Icon Library
// Handcrafted 24x24 geometric duotone vectors with subtle glass fills & glows
// ============================================================================
(function (global) {
  "use strict";

  const ICONS = {
    crown:
      '<path d="M3 17.5L5.2 7.8L10 12L12 5.5L14 12L18.8 7.8L21 17.5H3Z" fill="currentColor" fill-opacity="0.24" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M4.5 20.5H19.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',

    bolt:
      '<path d="M13.2 2.5L4.8 13.4H11.5L10.3 21.5L19.2 10.6H12.5L13.2 2.5Z" fill="currentColor" fill-opacity="0.26" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',

    cube:
      '<path d="M12 2.8L20 7.3V16.7L12 21.2L4 16.7V7.3L12 2.8Z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 12L20 7.3M12 12V21.2M12 12L4 7.3" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',

    inboxPlus:
      '<path d="M4 13.2L6.2 5.6A1.6 1.6 0 0 1 7.7 4.5H16.3A1.6 1.6 0 0 1 17.8 5.6L20 13.2V18A2 2 0 0 1 18 20H6A2 2 0 0 1 4 18V13.2Z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M4 13.5H8.5L10 16H14L15.5 13.5H20" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 7.5V12.5M9.5 10H14.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',

    inboxEmpty:
      '<path d="M4 13.2L6.2 5.6A1.6 1.6 0 0 1 7.7 4.5H16.3A1.6 1.6 0 0 1 17.8 5.6L20 13.2V18A2 2 0 0 1 18 20H6A2 2 0 0 1 4 18V13.2Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M4 13.5H8.5L10 16H14L15.5 13.5H20" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',

    wrenchShield:
      '<path d="M12 2.8L19.5 5.8V11.6C19.5 16.4 16.3 20.1 12 21.5C7.7 20.1 4.5 16.4 4.5 11.6V5.8L12 2.8Z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 8.2V12.5M12 15.8H12.01" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/>',

    shieldCheck:
      '<path d="M12 2.8L19.5 5.8V11.6C19.5 16.4 16.3 20.1 12 21.5C7.7 20.1 4.5 16.4 4.5 11.6V5.8L12 2.8Z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M8.8 12.2L11 14.4L15.6 9.6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',

    bell:
      '<path d="M18 15.5V10.5A6 6 0 0 0 6 10.5V15.5L4 17.5H20L18 15.5Z" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9.6 20A2.6 2.6 0 0 0 14.4 20" stroke="currentColor" stroke-width="1.85" stroke-linecap="round"/>',

    bellOff:
      '<path d="M8.5 5.6A6 6 0 0 1 18 10.5V14.2M6 10.5V15.5L4 17.5H17.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 3L21 21" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',

    refresh:
      '<path d="M20 12A8 8 0 0 0 6 6.8M4 4.2V8.8H8.6" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 12A8 8 0 0 0 18 17.2M20 19.8V15.2H15.4" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"/>',

    settings:
      '<circle cx="12" cy="12" r="3.4" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.8"/><path d="M12 2.8V5.2M12 18.8V21.2M4.1 7.4L6.2 8.6M17.8 15.4L19.9 16.6M4.1 16.6L6.2 15.4M17.8 8.6L19.9 7.4" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',

    lock:
      '<rect x="5" y="10.2" width="14" height="10" rx="2.6" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8"/><path d="M8.2 10.2V7.2A3.8 3.8 0 0 1 15.8 7.2V10.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="15.2" r="1.4" fill="currentColor"/>',

    unlock:
      '<rect x="5" y="10.2" width="14" height="10" rx="2.6" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8"/><path d="M8.2 10.2V7.2A3.8 3.8 0 0 1 15.3 5.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="15.2" r="1.4" fill="currentColor"/>',

    barChart:
      '<rect x="4" y="12.5" width="3.8" height="7.5" rx="1.2" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.7"/><rect x="10.1" y="7.5" width="3.8" height="12.5" rx="1.2" fill="currentColor" fill-opacity="0.35" stroke="currentColor" stroke-width="1.7"/><rect x="16.2" y="4" width="3.8" height="16" rx="1.2" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.7"/>',

    receipt:
      '<path d="M5 3.8A1.3 1.3 0 0 1 6.3 2.5H17.7A1.3 1.3 0 0 1 19 3.8V21L16.2 19.2L13.5 21L10.5 19.2L7.8 21L5 19.2V3.8Z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"/><path d="M8.5 8H15.5M8.5 12H15.5M8.5 15.8H12.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',

    globe:
      '<circle cx="12" cy="12" r="8.8" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8"/><ellipse cx="12" cy="12" rx="4" ry="8.8" stroke="currentColor" stroke-width="1.55"/><path d="M3.6 9.2H20.4M3.6 14.8H20.4" stroke="currentColor" stroke-width="1.55"/>',

    alertTri:
      '<path d="M12 3.4L2.8 19.2A1.2 1.2 0 0 0 3.8 21H20.2A1.2 1.2 0 0 0 21.2 19.2L12 3.4Z" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 9.5V14M12 17.4H12.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',

    checkCircle:
      '<circle cx="12" cy="12" r="8.8" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8"/><path d="M8.5 12.4L10.9 14.8L15.8 9.6" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>',

    xCircle:
      '<circle cx="12" cy="12" r="8.8" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8"/><path d="M15 9L9 15M9 9L15 15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',

    flame:
      '<path d="M12.2 2.8C15 6 18.2 9 18.2 13.3A6.2 6.2 0 1 1 5.8 13.3C5.8 10.6 7.1 8.2 8.7 6.5C9 8.2 9.8 9.2 10.8 9.8C10.5 7.4 11.2 4.9 12.2 2.8Z" fill="currentColor" fill-opacity="0.26" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',

    copy:
      '<rect x="9" y="8" width="11" height="13" rx="2.3" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8"/><path d="M15 8V5.2A2.2 2.2 0 0 0 12.8 3H6.2A2.2 2.2 0 0 0 4 5.2V14.8A2.2 2.2 0 0 0 6.2 17H9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',

    plusCircle:
      '<circle cx="12" cy="12" r="8.8" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8"/><path d="M12 8.2V15.8M8.2 12H15.8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',

    user:
      '<circle cx="12" cy="8" r="3.7" fill="currentColor" fill-opacity="0.24" stroke="currentColor" stroke-width="1.8"/><path d="M5.2 19.6C6 16.2 8.6 14.6 12 14.6C15.4 14.6 18 16.2 18.8 19.6" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',

    clock:
      '<circle cx="12" cy="12" r="8.6" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8"/><path d="M12 7.5V12L15.2 13.8" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',

    hourglass:
      '<path d="M6.8 3.5H17.2M6.8 20.5H17.2M7.8 3.5V6.7A4.4 4.4 0 0 0 9.8 10.4L12 12L9.8 13.6A4.4 4.4 0 0 0 7.8 17.3V20.5H16.2V17.3A4.4 4.4 0 0 0 14.2 13.6L12 12L14.2 10.4A4.4 4.4 0 0 0 16.2 6.7V3.5" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',

    message:
      '<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4H17.5A2.5 2.5 0 0 1 20 6.5V14.5A2.5 2.5 0 0 1 17.5 17H10L5.5 20V17H6.5A2.5 2.5 0 0 1 4 14.5V6.5Z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',

    fileText:
      '<path d="M6.5 3.5H14L18.5 8V19A1.5 1.5 0 0 1 17 20.5H6.5A1.5 1.5 0 0 1 5 19V5A1.5 1.5 0 0 1 6.5 3.5Z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M13.5 3.5V8.5H18.5M8.5 12.5H15M8.5 16H13" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/>',

    trash:
      '<path d="M5.2 7H18.8L17.8 19.2A1.8 1.8 0 0 1 16 20.8H8A1.8 1.8 0 0 1 6.2 19.2L5.2 7Z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M3.5 7H20.5M9.5 3.6H14.5A1 1 0 0 1 15.5 4.6V7H8.5V4.6A1 1 0 0 1 9.5 3.6ZM10 11V16.5M14 11V16.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',

    rotateCcw:
      '<path d="M4.5 12A7.5 7.5 0 1 0 7 6.4L4.5 8.8M4.5 4.2V8.8H9.1" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',

    send:
      '<path d="M21 3.5L10.5 14M21 3.5L14.2 21L10.5 14L3 10.3L21 3.5Z" fill="currentColor" fill-opacity="0.24" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>',

    save:
      '<path d="M5 4H16L20 8V19A1.5 1.5 0 0 1 18.5 20.5H5.5A1.5 1.5 0 0 1 4 19V5.5A1.5 1.5 0 0 1 5.5 4Z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M8 4V9H15V4M8 20.5V13.8H16V20.5" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',

    sparkles:
      '<path d="M12 2.8L13.9 8.1L19.2 10L13.9 11.9L12 17.2L10.1 11.9L4.8 10L10.1 8.1L12 2.8Z" fill="currentColor" fill-opacity="0.26" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"/><path d="M18.5 15.2L19.3 17.4L21.5 18.2L19.3 19L18.5 21.2L17.7 19L15.5 18.2L17.7 17.4L18.5 15.2Z" fill="currentColor"/>',

    ticket:
      '<path d="M3.5 8.5A2 2 0 0 1 5.5 6.5H18.5A2 2 0 0 1 20.5 8.5V10.2A1.8 1.8 0 0 0 20.5 13.8V15.5A2 2 0 0 1 18.5 17.5H5.5A2 2 0 0 1 3.5 15.5V13.8A1.8 1.8 0 0 0 3.5 10.2V8.5Z" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M10 6.8V17.2" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2.2 2.2"/>',

    tvPlay:
      '<rect x="3" y="4.8" width="18" height="12.4" rx="2.6" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8"/><path d="M10.4 8.6L15 11L10.4 13.4V8.6Z" fill="currentColor"/><path d="M8.5 20H15.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',

    close:
      '<path d="M18 6L6 18M6 6L18 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',

    backspace:
      '<path d="M9.5 6H19A2 2 0 0 1 21 8V16A2 2 0 0 1 19 18H9.5L4 12L9.5 6Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M16.2 9.8L11.8 14.2M11.8 9.8L16.2 14.2" stroke="currentColor" stroke-width="1.85" stroke-linecap="round"/>',

    arrowRight:
      '<path d="M5 12H19M13.5 6.5L19 12L13.5 17.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',

    trendUp:
      '<path d="M4 16.5L9.5 11L13.2 14.7L20 7.5M20 7.5H14.8M20 7.5V12.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',

    trendDown:
      '<path d="M4 7.5L9.5 13L13.2 9.3L20 16.5M20 16.5H14.8M20 16.5V11.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',

    devices:
      '<path d="M13 17H4.5A2 2 0 0 1 2.5 15V6.5A2 2 0 0 1 4.5 4.5H16.5A2 2 0 0 1 18.5 6.5V9" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.5 20H12.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><rect x="14.5" y="10.2" width="7" height="10.3" rx="1.8" fill="currentColor" fill-opacity="0.26" stroke="currentColor" stroke-width="1.8"/><circle cx="18" cy="18.2" r="0.8" fill="currentColor"/>',

    smartTv:
      '<rect x="2.6" y="4.5" width="18.8" height="12.5" rx="2.4" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8"/><path d="M8.2 20H15.8M12 17V20" stroke="currentColor" stroke-width="1.85" stroke-linecap="round"/><path d="M10.3 8.8L14.4 10.8L10.3 12.8V8.8Z" fill="currentColor"/>',

    smartphone:
      '<rect x="6.5" y="2.8" width="11" height="18.4" rx="2.4" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8"/><path d="M10.4 5.5H13.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="18" r="1" fill="currentColor"/>',

    tablet:
      '<rect x="4.5" y="3" width="15" height="18" rx="2.4" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8"/><path d="M10.5 18H13.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',

    laptop:
      '<rect x="4.2" y="4.5" width="15.6" height="11" rx="2" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8"/><path d="M2.4 18.8H21.6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',

    allDevices:
      '<rect x="3" y="3.5" width="8" height="7" rx="1.7" fill="currentColor" fill-opacity="0.24" stroke="currentColor" stroke-width="1.7"/><rect x="13" y="3.5" width="8" height="7" rx="1.7" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.7"/><rect x="3" y="13.5" width="8" height="7" rx="1.7" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.7"/><rect x="13" y="13.5" width="8" height="7" rx="1.7" fill="currentColor" fill-opacity="0.24" stroke="currentColor" stroke-width="1.7"/>',

    keyRound:
      '<circle cx="8.2" cy="12" r="4.2" fill="currentColor" fill-opacity="0.24" stroke="currentColor" stroke-width="1.8"/><path d="M12.4 12H20.8M17.2 12V15.4M20.2 12V14.6" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/>',

    eyeLock:
      '<path d="M2.5 12C4.6 7.8 8 5.8 12 5.8C16 5.8 19.4 7.8 21.5 12C19.4 16.2 16 18.2 12 18.2C8 18.2 4.6 16.2 2.5 12Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.8" fill="currentColor" fill-opacity="0.35" stroke="currentColor" stroke-width="1.8"/>',

    usersGroup:
      '<circle cx="9.2" cy="8.2" r="3.3" fill="currentColor" fill-opacity="0.24" stroke="currentColor" stroke-width="1.75"/><path d="M3.2 19.2C3.9 16 6.2 14.5 9.2 14.5C12.2 14.5 14.5 16 15.2 19.2" fill="currentColor" fill-opacity="0.15" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/><circle cx="16.2" cy="9.4" r="2.5" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.65"/><path d="M16.4 14.6C18.6 14.8 20.2 16.1 20.8 18.6" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"/>',

    chevronDown:
      '<path d="M6.5 9.2L12 14.8L17.5 9.2" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>',

    calendar:
      '<rect x="3.5" y="5" width="17" height="15.5" rx="2.4" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8"/><path d="M3.5 9.8H20.5M8 3.2V6.4M16 3.2V6.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',

    search:
      '<circle cx="11" cy="11" r="7" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.9"/><path d="M20.2 20.2L16.2 16.2" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/>'
  };

  function svgIcon(name, opts) {
    const o = opts || {};
    const size = o.size || 16;
    const tone = o.tone ? ` ico-${o.tone}` : "";
    const extraClass = o.className ? ` ${o.className}` : "";
    const body = ICONS[name] || ICONS.sparkles;
    return `<svg class="neon-ico${tone}${extraClass}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">${body}</svg>`;
  }

  function statusOrb(tone = "emerald") {
    return `<span class="neon-orb orb-${tone}" aria-hidden="true"></span>`;
  }

  function hydrate(root) {
    const scope = root || document;
    scope.querySelectorAll("[data-ico]").forEach((el) => {
      const name = el.getAttribute("data-ico");
      const tone = el.getAttribute("data-tone") || "";
      const size = parseInt(el.getAttribute("data-size") || "16", 10) || 16;
      const cls = el.getAttribute("data-ico-class") || "";
      el.innerHTML = svgIcon(name, { size, tone, className: cls });
    });
  }

  global.OwnerIcons = { svg: svgIcon, orb: statusOrb, hydrate, map: ICONS };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => hydrate(document));
  } else {
    hydrate(document);
  }
})(window);
