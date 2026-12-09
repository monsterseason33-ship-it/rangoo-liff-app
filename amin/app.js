// ============================================================================
// 🚀 BOSS OWNER COMMAND CENTER (/amin)
// Real-time Daily Sales Dashboard, Ready-to-Sell Stock per App (Excl. Broken),
// Restock Requests Hub, Future Broken Account Issue Reports, & Custom PIN Lock
// ============================================================================

const API_BASE_URL = "https://winter-boat-b3d1.monsterseason33.workers.dev";
const API_KEY = "cloudflare_d1_unlimited";

const DEFAULT_PIN = "1234";
const OWNER_SETTINGS_ROW_ID = "__boss_owner_settings_v1__";
const OWNER_SETTINGS_ROW_TITLE = "__SYSTEM_OWNER_SETTINGS__";
const OWNER_REQ_FALLBACK_TITLE = "__SYSTEM_OWNER_REQUEST__";
const OWNER_REQ_FALLBACK_PREFIX = "__boss_owner_req_";

const LS_PIN_KEY = "boss_owner_pin_v1";
const LS_UNLOCK_UNTIL_KEY = "boss_owner_unlock_until_v1";
const LS_THRESHOLD_KEY = "boss_owner_low_threshold_v1";
const LS_SOUND_KEY = "boss_owner_sound_enabled_v1";

// Global State
const state = {
  isUnlocked: false,
  currentPin: localStorage.getItem(LS_PIN_KEY) || DEFAULT_PIN,
  enteredPin: "",
  lowStockThreshold: parseInt(localStorage.getItem(LS_THRESHOLD_KEY) || "2", 10) || 2,
  soundEnabled: localStorage.getItem(LS_SOUND_KEY) !== "false",

  activeTab: "overview", // overview | stock | disney-devices | requests | issues
  overviewSubTab: "apps", // apps | feed
  salesRange: "today",   // today | yesterday | 7days | month
  salesSearch: "",
  salesFeedLimit: 30,

  stockFilter: "all",    // all | low | ready | requested
  stockSearch: "",
  expandedStockPkgIds: new Set(),

  disneyDeviceFilter: "all",     // all | active_only | tv | mobile | ipad | pc | multi
  disneyDeviceSearch: "",
  disneyDeviceSort: "tv_desc",   // tv_desc | customers_desc | expiry_asc | email_asc
  disneyExpandedEmails: new Set(),
  disneyRenderLimit: 24,
  _disneyAuditCacheFp: "",
  _disneyAuditCacheData: null,

  reqStatusFilter: "active", // active | fulfilled | all
  reqAppFilter: "",          // "" | app_id or normalized app name

  brokenSearch: "",

  // Storage mode for owner requests: null (unknown) | "table" (owner_requests) | "fallback" (quick_replies)
  requestStorageMode: null,

  // Raw DB Data
  apps: [],
  packages: [],
  accounts: [],
  bindings: [],
  requests: [],

  // Tracking for live alerts & change detection
  hasLoadedOnce: false,
  lastFingerprint: "",
  lastTodayRevenue: 0,
  lastTodayOrders: 0,
  knownRequestIds: new Set(),
  knownSaleIds: new Set(),
  newlyArrivedSaleIds: new Set(),
  lastAppRevenueMap: new Map(),
  lastChartRange: "",
  lastChartSlotAmounts: new Map(),
  lastReadyAccounts: null,
  lastPendingReqQty: null,
  isFetching: false,
  syncTimer: null,

  // Active Reply modal target
  replyTargetRequest: null,
  ownerNewReqUrgency: "normal"
};

// ============================================================================
// Brand Theme & Official Logo Mapping (Reuses /stock/logos/*.jpg)
// ============================================================================
function ico(name, tone = "", size = 15, extraClass = "") {
  if (window.OwnerIcons && typeof window.OwnerIcons.svg === "function") {
    return window.OwnerIcons.svg(name, { size, tone, className: extraClass });
  }
  return "";
}

function orb(tone = "emerald") {
  if (window.OwnerIcons && typeof window.OwnerIcons.orb === "function") {
    return window.OwnerIcons.orb(tone);
  }
  return "";
}

function getAppTheme(appOrName) {
  const primary = typeof appOrName === "object" && appOrName !== null
    ? (appOrName.display_name || appOrName.name || "")
    : (appOrName || "");
  const secondary = typeof appOrName === "object" && appOrName !== null
    ? (appOrName.name || "")
    : "";
  const norm = `${primary} ${secondary}`.toLowerCase().trim();

  if (norm.includes("netflix")) return { color: "#e50914", logo: "/stock/logos/netflix.jpg", iconName: "tvPlay" };
  if (norm.includes("prime") || norm.includes("amazon")) return { color: "#00a8e1", logo: "/stock/logos/prime.jpg", iconName: "cube" };
  if (norm.includes("disney") || norm.includes("hotstar")) return { color: "#00d2ff", logo: "/stock/logos/disney.jpg", iconName: "sparkles" };
  if (norm.includes("youtube")) return { color: "#ff0000", logo: "/stock/logos/youtube.jpg", iconName: "tvPlay" };
  if (norm.includes("viu")) return { color: "#ffbc00", logo: "/stock/logos/viu.jpg", iconName: "tvPlay" };
  if (norm.includes("wetv") || norm.includes("we tv")) return { color: "#ff8200", logo: "/stock/logos/wetv.jpg", iconName: "tvPlay" };
  if (norm.includes("bilibili") || norm.includes("bili")) return { color: "#00a1d6", logo: "/stock/logos/bilibili.jpg", iconName: "tvPlay" };
  if (norm.includes("iqiyi") || /\biq\b/.test(norm) || norm.includes("อ้ายฉีอี้")) return { color: "#00c234", logo: "/stock/logos/iqiyi.jpg", iconName: "tvPlay" };
  if (norm.includes("hbo") || (norm.includes("max") && !norm.includes("mono"))) return { color: "#a855f7", logo: "/stock/logos/hbo.jpg", iconName: "tvPlay" };
  if (norm.includes("canva")) return { color: "#00c4cc", logo: "/stock/logos/canva.jpg", iconName: "sparkles" };
  if (norm.includes("spotify")) return { color: "#1db954", logo: "/stock/logos/spotify.jpg", iconName: "sparkles" };
  if (norm.includes("monomax") || norm.includes("mono")) return { color: "#ed1c24", logo: "/stock/logos/monomax.jpg", iconName: "tvPlay" };
  if (norm.includes("one d") || norm.includes("oned")) return { color: "#ff5c00", logo: "/stock/logos/oned.jpg", iconName: "tvPlay" };
  if (norm.includes("youku")) return { color: "#1aa3ff", logo: "/stock/logos/youku.jpg", iconName: "tvPlay" };
  if (norm.includes("gaga")) return { color: "#f43f5e", logo: "/stock/logos/gagaoolala.jpg", iconName: "tvPlay" };

  const customColor = (typeof appOrName === "object" && appOrName && appOrName.theme_color) ? appOrName.theme_color : "#38bdf8";
  return { color: customColor, logo: null, iconName: "tvPlay" };
}

function renderAppLogo(appOrName, sizeClass = "") {
  const theme = getAppTheme(appOrName);
  const cls = sizeClass ? ` ${sizeClass}` : "";
  if (theme.logo) {
    return `<img class="app-logo-img${cls}" src="${theme.logo}" alt="" loading="lazy" onerror="this.style.display='none'">`;
  }
  const sz = sizeClass === "lg" ? 16 : (sizeClass === "md" ? 14 : 12);
  return `<span class="app-logo-fallback${cls}">${ico(theme.iconName || "tvPlay", "sky", sz)}</span>`;
}

// ============================================================================
// Utilities: Escape HTML, Dates (D1 UTC Safe), Money, Audio Chime, Toast
// ============================================================================
function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function parseUtcDate(rawDate) {
  if (!rawDate) return null;
  if (rawDate instanceof Date) return isNaN(rawDate.getTime()) ? null : rawDate;
  let str = String(rawDate).trim();
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2}[\sT]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(str)) {
    str = str.replace(" ", "T") + "Z";
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    str = str + "T00:00:00Z";
  }
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
}

function formatThaiTime(rawDate) {
  const d = parseUtcDate(rawDate);
  if (!d) return "-";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")} น.`;
}

function formatThaiDateTime(rawDate) {
  const d = parseUtcDate(rawDate);
  if (!d) return "-";
  const day = d.getDate();
  const months = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  return `${day} ${months[d.getMonth()]} ${formatThaiTime(d)}`;
}

function formatRelativeTime(rawDate) {
  const d = parseUtcDate(rawDate);
  if (!d) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (diffSec < 60) return "เมื่อสักครู่";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} นาทีที่แล้ว`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} ชม. ที่แล้ว`;
  const days = Math.floor(hrs / 24);
  return `${days} วันที่แล้ว`;
}

function formatBaht(num) {
  return Math.round(Number(num) || 0).toLocaleString("th-TH");
}

// ============================================================================
// ⚡ Cyber Motion Engine: Smooth Number Rollers, Laser Sync, Holographic Flash
// ============================================================================
const animNumericState = new Map();
const animNumericRaf = new Map();

function animateNumericElement(elId, targetValue, formatter, opts = {}) {
  const el = document.getElementById(elId);
  if (!el) return;
  const target = Number(targetValue) || 0;
  const hasPrev = animNumericState.has(elId);
  const start = opts.fromZero ? 0 : (hasPrev ? animNumericState.get(elId) : 0);
  const duration = opts.duration || (hasPrev ? 480 : 680);

  if (animNumericRaf.has(elId)) {
    cancelAnimationFrame(animNumericRaf.get(elId));
    animNumericRaf.delete(elId);
  }

  animNumericState.set(elId, target);

  if (start === target) {
    el.textContent = formatter(target);
    return;
  }

  // Trigger glow/pop micro-pulse on live change
  if (hasPrev && start !== target) {
    const cls = opts.popClass || "num-pop-up";
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  const startTime = performance.now();
  const step = (now) => {
    const progress = Math.min(1, (now - startTime) / duration);
    // Cubic ease-out for silky deceleration
    const eased = 1 - Math.pow(1 - progress, 3);
    const current = start + (target - start) * eased;
    el.textContent = formatter(progress < 1 ? Math.round(current) : target);
    if (progress < 1) {
      animNumericRaf.set(elId, requestAnimationFrame(step));
    } else {
      animNumericRaf.delete(elId);
    }
  };
  animNumericRaf.set(elId, requestAnimationFrame(step));
}

function triggerElementPulse(elOrId, className, durationMs = 950) {
  const el = typeof elOrId === "string" ? document.getElementById(elOrId) : elOrId;
  if (!el) return;
  el.classList.remove(className);
  void el.offsetWidth;
  el.classList.add(className);
  setTimeout(() => el.classList.remove(className), durationMs);
}

function spawnHeroDelta(diffAmount) {
  if (!diffAmount || diffAmount <= 0) return;
  const layer = document.getElementById("hero-delta-layer");
  if (!layer) return;
  const badge = document.createElement("span");
  badge.className = "delta-pop-badge";
  badge.textContent = `+฿${formatBaht(diffAmount)}`;
  layer.appendChild(badge);
  setTimeout(() => badge.remove(), 2200);
}

function setSyncLaserActive(active) {
  const bar = document.getElementById("sync-laser-bar");
  if (!bar) return;
  bar.classList.toggle("is-sweeping", Boolean(active));
}

function restartSyncCountdown() {
  const fill = document.getElementById("sync-countdown-fill");
  if (!fill) return;
  fill.classList.remove("running");
  void fill.offsetWidth;
  if (state.isUnlocked && !document.hidden) {
    fill.classList.add("running");
  }
}

function pulseVisibleDashboardScan() {
  const activeTabEl = document.querySelector(".tab-view.active");
  if (!activeTabEl) return;
  const cards = activeTabEl.querySelectorAll(".glass-card");
  cards.forEach((card, i) => {
    setTimeout(() => triggerElementPulse(card, "scan-sweep", 900), Math.min(i, 4) * 70);
  });
}

function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const iconByType = {
    success: ico("checkCircle", "emerald", 16),
    warning: ico("alertTri", "amber", 16),
    error: ico("xCircle", "rose", 16),
    info: ico("sparkles", "cyan", 16)
  };
  const el = document.createElement("div");
  el.className = `toast-item ${type}`;
  el.innerHTML = `${iconByType[type] || iconByType.info}<span>${escapeHtml(message)}</span>`;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateY(-8px)";
    el.style.transition = "all 0.25s ease";
    setTimeout(() => el.remove(), 260);
  }, 3600);
}

// ============================================================================
// 🪙 Realistic Metal Coin-Drop Synthesizer ("กริ๊ง... กริ๊ง.. กริ้งๆ!")
// Persistent unlocked AudioContext so live async 12s polls ALWAYS play audio!
// ============================================================================
let sharedAudioCtx = null;
let cachedCoinNoiseBuffer = null;

function getOrCreateAudioContext() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

function unlockAudioEngine() {
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    // Silent 1-sample unlock for iOS Safari / Mobile Chrome
    const buf = ctx.createBuffer(1, 1, ctx.sampleRate);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start(0);
  } catch (e) {}
}

function getCoinImpactNoiseBuffer(ctx) {
  if (cachedCoinNoiseBuffer && cachedCoinNoiseBuffer.sampleRate === ctx.sampleRate) {
    return cachedCoinNoiseBuffer;
  }
  const len = Math.floor(ctx.sampleRate * 0.035);
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) {
    // Fast exponential decay noise burst for metallic surface contact
    const env = Math.exp(-i / (ctx.sampleRate * 0.0045));
    data[i] = (Math.random() * 2 - 1) * env;
  }
  cachedCoinNoiseBuffer = buffer;
  return buffer;
}

function playCoinDropSound(ctx) {
  const now = ctx.currentTime + 0.01;
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.42, now);
  master.connect(ctx.destination);

  // Authentic metallic alloy coin overtone partials (inharmonic ring ratios)
  const basePartials = [
    { freq: 2960, amp: 0.34, decay: 0.34 },
    { freq: 4435, amp: 0.28, decay: 0.28 },
    { freq: 6190, amp: 0.22, decay: 0.22 },
    { freq: 7850, amp: 0.14, decay: 0.17 },
    { freq: 9420, amp: 0.08, decay: 0.12 }
  ];

  // 5 physics-based accelerating coin bounces on hard surface ("กริ๊ง... กริ๊ง.. กริ้งๆ!")
  const bounces = [
    { delay: 0.000, vol: 1.00, pitch: 1.00, ringScale: 1.00 },
    { delay: 0.138, vol: 0.84, pitch: 1.12, ringScale: 1.08 },
    { delay: 0.236, vol: 0.56, pitch: 1.18, ringScale: 0.85 },
    { delay: 0.302, vol: 0.36, pitch: 1.23, ringScale: 0.72 },
    { delay: 0.352, vol: 0.22, pitch: 1.27, ringScale: 1.15 }
  ];

  const noiseBuf = getCoinImpactNoiseBuffer(ctx);

  bounces.forEach((b) => {
    const t0 = now + b.delay;

    // 1. Crisp metallic surface strike transient ("คลิก/ติ๊ง")
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(6400 * b.pitch, t0);
    bp.Q.setValueAtTime(3.2, t0);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.28 * b.vol, t0);
    nGain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.028);

    noiseSrc.connect(bp);
    bp.connect(nGain);
    nGain.connect(master);
    noiseSrc.start(t0);
    noiseSrc.stop(t0 + 0.032);

    // 2. Shimmering metallic coin bell partials ("กริ้งๆ")
    basePartials.forEach((p, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx % 2 === 0 ? "sine" : "triangle";

      const startFreq = p.freq * b.pitch;
      // Subtle micro-pitch wobble simulating spinning/settling metal coin
      osc.frequency.setValueAtTime(startFreq, t0);
      osc.frequency.exponentialRampToValueAtTime(startFreq * 1.004, t0 + 0.06);

      const dur = p.decay * b.ringScale;
      const peak = p.amp * b.vol;
      gain.gain.setValueAtTime(0.0005, t0);
      gain.gain.linearRampToValueAtTime(peak, t0 + 0.0025);
      gain.gain.exponentialRampToValueAtTime(0.0005, t0 + dur);

      osc.connect(gain);
      gain.connect(master);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    });
  });
}

function playNotificationChime(kind = "sale", forcePlay = false) {
  if (!forcePlay && !state.soundEnabled) return;
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return;

    const triggerSound = () => {
      if (kind === "sale") {
        playCoinDropSound(ctx);
      } else {
        // Crisp futuristic 3-note chime for incoming admin requests
        const notes = [659.25, 880, 1174.66];
        notes.forEach((freq, i) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "sine";
          osc.frequency.value = freq;
          const start = ctx.currentTime + i * 0.08;
          gain.gain.setValueAtTime(0.001, start);
          gain.gain.exponentialRampToValueAtTime(0.11, start + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.001, start + 0.26);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(start);
          osc.stop(start + 0.28);
        });
      }
    };

    if (ctx.state === "suspended") {
      ctx.resume().then(triggerSound).catch(() => {});
    } else {
      triggerSound();
    }
  } catch (e) {
    // Ignore audio errors if blocked before interaction
  }
}

function apiHeaders() {
  return {
    "apikey": API_KEY,
    "Authorization": `Bearer ${API_KEY}`,
    "Content-Type": "application/json"
  };
}

// ============================================================================
// Service Worker Registration
// ============================================================================
if ("serviceWorker" in navigator && window.location.protocol.startsWith("http")) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/amin/sw.js").catch(() => {});
  });
}

// ============================================================================
// PIN Security & D1 Settings Sync
// ============================================================================
async function syncOwnerSettingsFromD1() {
  try {
    const res = await fetch(
      `${API_BASE_URL}/rest/v1/quick_replies?id=eq.${encodeURIComponent(OWNER_SETTINGS_ROW_ID)}&cache=false`,
      { headers: apiHeaders(true) }
    );
    if (!res.ok) return;
    const rows = await res.json();
    if (Array.isArray(rows) && rows.length > 0 && rows[0].message) {
      const parsed = JSON.parse(rows[0].message);
      if (parsed && typeof parsed === "object") {
        if (parsed.pin && /^\d{4}$/.test(String(parsed.pin))) {
          state.currentPin = String(parsed.pin);
          localStorage.setItem(LS_PIN_KEY, state.currentPin);
        }
        if (typeof parsed.lowStockThreshold === "number" && parsed.lowStockThreshold >= 0) {
          state.lowStockThreshold = parsed.lowStockThreshold;
          localStorage.setItem(LS_THRESHOLD_KEY, String(state.lowStockThreshold));
        }
      }
    }
  } catch (e) {
    console.warn("[OwnerSettings] Sync skipped:", e);
  }
}

async function saveOwnerSettingsToD1(partial) {
  const payloadObj = {
    pin: partial.pin || state.currentPin || DEFAULT_PIN,
    lowStockThreshold: typeof partial.lowStockThreshold === "number" ? partial.lowStockThreshold : state.lowStockThreshold,
    updated_at: new Date().toISOString()
  };
  const payloadStr = JSON.stringify(payloadObj);

  try {
    const patchRes = await fetch(
      `${API_BASE_URL}/rest/v1/quick_replies?id=eq.${encodeURIComponent(OWNER_SETTINGS_ROW_ID)}`,
      {
        method: "PATCH",
        headers: apiHeaders(true),
        body: JSON.stringify({ title: OWNER_SETTINGS_ROW_TITLE, message: payloadStr })
      }
    );
    if (patchRes.ok) {
      const updated = await patchRes.json().catch(() => []);
      if (Array.isArray(updated) && updated.length > 0) return true;
    }
    const postRes = await fetch(`${API_BASE_URL}/rest/v1/quick_replies`, {
      method: "POST",
      headers: apiHeaders(true),
      body: JSON.stringify({
        id: OWNER_SETTINGS_ROW_ID,
        title: OWNER_SETTINGS_ROW_TITLE,
        message: payloadStr
      })
    });
    return postRes.ok;
  } catch (e) {
    console.warn("[OwnerSettings] D1 save failed:", e);
    return false;
  }
}

function checkSavedUnlock() {
  const until = parseInt(localStorage.getItem(LS_UNLOCK_UNTIL_KEY) || "0", 10);
  if (until && Date.now() < until) {
    unlockApp(false);
    return true;
  }
  const sessionOk = sessionStorage.getItem("boss_owner_session_unlocked") === "1";
  if (sessionOk) {
    unlockApp(false);
    return true;
  }
  return false;
}

function unlockApp(remember) {
  state.isUnlocked = true;
  state.enteredPin = "";
  updatePinDotsUI();
  sessionStorage.setItem("boss_owner_session_unlocked", "1");
  if (remember) {
    localStorage.setItem(LS_UNLOCK_UNTIL_KEY, String(Date.now() + 12 * 60 * 60 * 1000));
  }
  const lockScreen = document.getElementById("pin-lock-screen");
  if (lockScreen && lockScreen.classList.contains("active")) {
    lockScreen.classList.add("unlocking");
    setTimeout(() => {
      lockScreen.classList.remove("active", "unlocking");
    }, 300);
  }
  document.getElementById("app-shell")?.classList.remove("is-locked");

  if (!state.hasLoadedOnce) {
    loadAllData(true);
  }
  startLivePolling();
}

function lockAppNow() {
  state.isUnlocked = false;
  state.enteredPin = "";
  sessionStorage.removeItem("boss_owner_session_unlocked");
  localStorage.removeItem(LS_UNLOCK_UNTIL_KEY);
  updatePinDotsUI();
  document.getElementById("pin-error-msg").textContent = "";
  document.getElementById("app-shell")?.classList.add("is-locked");
  document.getElementById("pin-lock-screen")?.classList.add("active");
  stopLivePolling();
}

function updatePinDotsUI(isError = false) {
  const dots = document.querySelectorAll("#pin-dots .pin-dot");
  dots.forEach((dot, idx) => {
    dot.classList.toggle("filled", idx < state.enteredPin.length && !isError);
    dot.classList.toggle("error", isError);
  });
}

function handlePinInput(digit) {
  if (state.isUnlocked) return;
  if (state.enteredPin.length >= 4) return;
  state.enteredPin += String(digit);
  document.getElementById("pin-error-msg").textContent = "";
  updatePinDotsUI(false);

  if (state.enteredPin.length === 4) {
    setTimeout(() => verifyEnteredPin(), 120);
  }
}

function verifyEnteredPin() {
  const expected = state.currentPin || DEFAULT_PIN;
  if (state.enteredPin === expected) {
    const remember = document.getElementById("pin-remember-checkbox")?.checked !== false;
    unlockApp(remember);
    showToast("ปลดล็อกศูนย์สั่งการเจ้าของร้านสำเร็จ", "success");
  } else {
    updatePinDotsUI(true);
    const dotsWrap = document.getElementById("pin-dots");
    const errEl = document.getElementById("pin-error-msg");
    if (errEl) errEl.textContent = "รหัส PIN ไม่ถูกต้อง กรุณาลองใหม่";
    if (dotsWrap) {
      dotsWrap.classList.remove("shake");
      void dotsWrap.offsetWidth;
      dotsWrap.classList.add("shake");
    }
    setTimeout(() => {
      state.enteredPin = "";
      updatePinDotsUI(false);
    }, 480);
  }
}

// ============================================================================
// Dual-Mode Owner Requests Storage Engine (owner_requests -> quick_replies fallback)
// ============================================================================
function normalizeRequestRecord(raw, storageSource = "table") {
  if (!raw) return null;
  if (storageSource === "fallback") {
    try {
      const data = typeof raw.message === "string" ? JSON.parse(raw.message) : raw.message;
      if (!data || typeof data !== "object") return null;
      return {
        id: data.id || raw.id,
        _rowId: raw.id,
        _storage: "fallback",
        request_type: data.request_type || "restock",
        app_id: data.app_id || "",
        app_name: data.app_name || "ไม่ระบุแอป",
        package_id: data.package_id || "",
        package_name: data.package_name || "",
        quantity: Math.max(1, parseInt(data.quantity, 10) || 1),
        urgency: data.urgency || "normal",
        status: data.status || "pending",
        note: data.note || "",
        requested_by: data.requested_by || "แอดมิน",
        source: data.source || "stock_webapp",
        owner_note: data.owner_note || "",
        created_at: data.created_at || raw.created_at || new Date().toISOString(),
        updated_at: data.updated_at || data.created_at || raw.created_at || new Date().toISOString(),
        fulfilled_at: data.fulfilled_at || null
      };
    } catch (e) {
      return null;
    }
  }

  return {
    id: raw.id,
    _rowId: raw.id,
    _storage: "table",
    request_type: raw.request_type || "restock",
    app_id: raw.app_id || "",
    app_name: raw.app_name || "ไม่ระบุแอป",
    package_id: raw.package_id || "",
    package_name: raw.package_name || "",
    quantity: Math.max(1, parseInt(raw.quantity, 10) || 1),
    urgency: raw.urgency || "normal",
    status: raw.status || "pending",
    note: raw.note || "",
    requested_by: raw.requested_by || "แอดมิน",
    source: raw.source || "stock_webapp",
    owner_note: raw.owner_note || "",
    created_at: raw.created_at || new Date().toISOString(),
    updated_at: raw.updated_at || raw.created_at || new Date().toISOString(),
    fulfilled_at: raw.fulfilled_at || null
  };
}

const OWNER_REQ_MODE_TTL_MS = 12 * 60 * 60 * 1000;

function readCachedOwnerReqMode() {
  try {
    const raw = localStorage.getItem(`boss_owner_restock_mode_${API_BASE_URL}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || (parsed.mode !== "table" && parsed.mode !== "fallback")) return null;
    if (parsed.mode === "fallback" && Date.now() - (Number(parsed.ts) || 0) > OWNER_REQ_MODE_TTL_MS) {
      return null;
    }
    return parsed.mode;
  } catch (_) {
    return null;
  }
}

function writeCachedOwnerReqMode(mode) {
  try {
    localStorage.setItem(`boss_owner_restock_mode_${API_BASE_URL}`, JSON.stringify({ mode, ts: Date.now() }));
  } catch (_) {}
}

async function fetchOwnerRequestsFromD1() {
  const mergedMap = new Map();

  if (!state.requestStorageMode) {
    state.requestStorageMode = readCachedOwnerReqMode();
  }

  // 1. Try dedicated owner_requests table (unless already known unavailable)
  if (state.requestStorageMode !== "fallback") {
    try {
      const tableRes = await fetch(
        `${API_BASE_URL}/rest/v1/owner_requests?order=created_at.desc&limit=500&cache=false`,
        { headers: apiHeaders(true), cache: "no-store" }
      );
      if (tableRes.ok) {
        state.requestStorageMode = "table";
        writeCachedOwnerReqMode("table");
        const rows = await tableRes.json();
        (Array.isArray(rows) ? rows : []).forEach(r => {
          const norm = normalizeRequestRecord(r, "table");
          if (norm) mergedMap.set(norm.id, norm);
        });
      } else {
        state.requestStorageMode = "fallback";
        const errBody = await tableRes.text().catch(() => "");
        if (tableRes.status === 404 || /no such table|42P01|not found/i.test(errBody)) {
          writeCachedOwnerReqMode("fallback");
        }
      }
    } catch (e) {
      state.requestStorageMode = "fallback";
    }
  }

  // 2. Always check fallback system rows too (handles zero-migration mode & seamless transitions)
  try {
    const fbRes = await fetch(
      `${API_BASE_URL}/rest/v1/quick_replies?title=eq.${encodeURIComponent(OWNER_REQ_FALLBACK_TITLE)}&order=created_at.desc&cache=false`,
      { headers: apiHeaders(true) }
    );
    if (fbRes.ok) {
      const fbRows = await fbRes.json();
      (Array.isArray(fbRows) ? fbRows : []).forEach(r => {
        const norm = normalizeRequestRecord(r, "fallback");
        if (norm && !mergedMap.has(norm.id)) {
          mergedMap.set(norm.id, norm);
        }
      });
    }
  } catch (e) {
    console.warn("[OwnerRequests] Fallback fetch error:", e);
  }

  updateStorageModeBadges();

  return Array.from(mergedMap.values()).sort((a, b) => {
    const da = parseUtcDate(a.created_at)?.getTime() || 0;
    const db = parseUtcDate(b.created_at)?.getTime() || 0;
    return db - da;
  });
}

async function createOwnerRequestInD1(payload) {
  const nowIso = new Date().toISOString();
  const uid = (crypto && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const record = {
    id: `req_${uid}`,
    request_type: payload.request_type || "restock",
    app_id: payload.app_id || "",
    app_name: payload.app_name || "ไม่ระบุแอป",
    package_id: payload.package_id || "",
    package_name: payload.package_name || "",
    quantity: Math.max(1, parseInt(payload.quantity, 10) || 1),
    urgency: payload.urgency || "normal",
    status: "pending",
    note: (payload.note || "").trim(),
    requested_by: payload.requested_by || "เจ้าของร้าน",
    source: payload.source || "owner_dashboard",
    owner_note: "",
    created_at: nowIso,
    updated_at: nowIso,
    fulfilled_at: null
  };

  if (state.requestStorageMode === "table") {
    const res = await fetch(`${API_BASE_URL}/rest/v1/owner_requests`, {
      method: "POST",
      headers: apiHeaders(true),
      body: JSON.stringify(record)
    });
    if (res.ok) return { ...record, _rowId: record.id, _storage: "table" };
  }

  // Fallback atomic row in quick_replies
  const rowId = `${OWNER_REQ_FALLBACK_PREFIX}${uid}`;
  record.id = rowId;
  const fbRes = await fetch(`${API_BASE_URL}/rest/v1/quick_replies`, {
    method: "POST",
    headers: apiHeaders(true),
    body: JSON.stringify({
      id: rowId,
      title: OWNER_REQ_FALLBACK_TITLE,
      message: JSON.stringify(record)
    })
  });
  if (!fbRes.ok) throw new Error("ไม่สามารถบันทึกคำขอลงฐานข้อมูลได้");
  return { ...record, _rowId: rowId, _storage: "fallback" };
}

async function updateOwnerRequestInD1(reqObj, updates) {
  const nowIso = new Date().toISOString();
  const merged = {
    ...reqObj,
    ...updates,
    updated_at: nowIso
  };
  if (updates.status === "fulfilled" && !merged.fulfilled_at) {
    merged.fulfilled_at = nowIso;
  }
  if (updates.status === "pending") {
    merged.fulfilled_at = null;
  }

  if (reqObj._storage === "table") {
    const cleanPatch = {
      status: merged.status,
      owner_note: merged.owner_note || "",
      updated_at: merged.updated_at,
      fulfilled_at: merged.fulfilled_at
    };
    const res = await fetch(
      `${API_BASE_URL}/rest/v1/owner_requests?id=eq.${encodeURIComponent(reqObj.id)}`,
      { method: "PATCH", headers: apiHeaders(true), body: JSON.stringify(cleanPatch) }
    );
    if (!res.ok) throw new Error("อัปเดตสถานะไม่สำเร็จ");
    return merged;
  }

  // Fallback row update
  const { _rowId, _storage, ...cleanData } = merged;
  const res = await fetch(
    `${API_BASE_URL}/rest/v1/quick_replies?id=eq.${encodeURIComponent(reqObj._rowId || reqObj.id)}`,
    {
      method: "PATCH",
      headers: apiHeaders(true),
      body: JSON.stringify({ message: JSON.stringify(cleanData) })
    }
  );
  if (!res.ok) throw new Error("อัปเดตสถานะไม่สำเร็จ");
  return merged;
}

async function deleteOwnerRequestInD1(reqObj) {
  const endpoint = reqObj._storage === "table"
    ? `${API_BASE_URL}/rest/v1/owner_requests?id=eq.${encodeURIComponent(reqObj.id)}`
    : `${API_BASE_URL}/rest/v1/quick_replies?id=eq.${encodeURIComponent(reqObj._rowId || reqObj.id)}`;
  const res = await fetch(endpoint, { method: "DELETE", headers: apiHeaders(true) });
  if (!res.ok) throw new Error("ลบคำขอไม่สำเร็จ");
  return true;
}

function updateStorageModeBadges() {
  const label = state.requestStorageMode === "table"
    ? "Cloudflare D1 (owner_requests)"
    : "Cloudflare D1 Live Sync";
  const b1 = document.getElementById("storage-mode-badge");
  const b2 = document.getElementById("settings-storage-mode");
  if (b1) b1.textContent = label;
  if (b2) b2.textContent = state.requestStorageMode === "table"
    ? "ตารางเฉพาะ owner_requests (พร้อมเต็มระบบ)"
    : "Zero-Migration D1 Sync (ใช้งานได้ทันที ไม่ต้องรัน SQL)";
}

// ============================================================================
// Core Data Loader & Smart Real-Time Polling
// ============================================================================
function setLiveStatus(mode, text) {
  const pill = document.getElementById("live-sync-pill");
  const txt = document.getElementById("live-sync-text");
  if (!pill || !txt) return;
  pill.classList.remove("is-syncing", "is-error");
  if (mode === "syncing") pill.classList.add("is-syncing");
  if (mode === "error") pill.classList.add("is-error");
  txt.textContent = text;
}

async function loadAllData(force = false) {
  if (state.isFetching) return;
  state.isFetching = true;

  const refreshBtn = document.getElementById("btn-manual-refresh");
  setSyncLaserActive(true);
  if (force) {
    refreshBtn?.classList.add("spinning");
    setLiveStatus("syncing", "กำลังซิงก์...");
  }

  try {
    const cacheQuery = force ? "?cache=false" : "";
    const bindQuery = force
      ? "?order=created_at.desc&limit=10000&cache=false"
      : "?order=created_at.desc&limit=10000";

    const [accRes, appsRes, pkgsRes, bindRes, reqList] = await Promise.all([
      fetch(`${API_BASE_URL}/api/accounts${cacheQuery}`, { headers: apiHeaders(force) }),
      fetch(`${API_BASE_URL}/api/apps`, { headers: apiHeaders(false) }),
      fetch(`${API_BASE_URL}/api/packages`, { headers: apiHeaders(false) }),
      fetch(`${API_BASE_URL}/api/customer_bindings${bindQuery}`, { headers: apiHeaders(force) }),
      fetchOwnerRequestsFromD1()
    ]);

    if (!accRes.ok) throw new Error(`Accounts HTTP ${accRes.status}`);

    const newAccounts = await accRes.json();
    const newApps = appsRes.ok ? await appsRes.json() : state.apps;
    const newPackages = pkgsRes.ok ? await pkgsRes.json() : state.packages;
    const newBindings = bindRes.ok ? await bindRes.json() : state.bindings;

    const accountsArr = Array.isArray(newAccounts) ? newAccounts : [];
    const appsArr = Array.isArray(newApps) ? newApps : [];
    const pkgsArr = Array.isArray(newPackages) ? newPackages : [];
    const bindingsArr = Array.isArray(newBindings) ? newBindings : [];

    // Compute live alerts & diff highlights on subsequent polls
    const newTodayMetrics = computeSalesStats(bindingsArr, appsArr, pkgsArr, "today");
    const newActiveRequests = reqList.filter(r => r.request_type !== "issue" && (r.status === "pending" || r.status === "processing"));

    let liveRevenueDelta = 0;
    let hasNewRequestLive = false;

    if (state.hasLoadedOnce) {
      // Track brand-new sale IDs for animated slide-in in Live Feed
      const incomingNewSales = bindingsArr.filter(b => b && b.id && !b.reverted && !state.knownSaleIds.has(b.id));
      if (incomingNewSales.length > 0) {
        incomingNewSales.forEach(b => state.newlyArrivedSaleIds.add(b.id));
        setTimeout(() => {
          incomingNewSales.forEach(b => state.newlyArrivedSaleIds.delete(b.id));
        }, 12000);
      }

      // Check for newly arrived restock requests
      const newlyArrived = newActiveRequests.filter(r => !state.knownRequestIds.has(r.id));
      if (newlyArrived.length > 0) {
        hasNewRequestLive = true;
        const first = newlyArrived[0];
        playNotificationChime("request");
        showToast(`คำขอใหม่! ${first.app_name} ขอเพิ่ม ${first.quantity} บัญชี (${first.requested_by})`, "warning");
      }

      // Check for live sales update (revenue increased or new order arrived today)
      const revIncreased = newTodayMetrics.totalRevenue > state.lastTodayRevenue;
      const ordersIncreased = newTodayMetrics.totalOrders > state.lastTodayOrders;
      if (revIncreased || ordersIncreased) {
        liveRevenueDelta = Math.max(0, newTodayMetrics.totalRevenue - state.lastTodayRevenue);
        playNotificationChime("sale");
        if (liveRevenueDelta > 0) {
          showToast(`ยอดขายเข้าใหม่ +฿${formatBaht(liveRevenueDelta)} (รวมวันนี้ ฿${formatBaht(newTodayMetrics.totalRevenue)})`, "success");
        } else {
          showToast(`มีรายการขายใหม่เข้า (+${newTodayMetrics.totalOrders - state.lastTodayOrders} จอ)`, "success");
        }
      }
    }

    state.lastTodayRevenue = newTodayMetrics.totalRevenue;
    state.lastTodayOrders = newTodayMetrics.totalOrders;
    state.knownRequestIds = new Set(reqList.map(r => r.id));
    state.knownSaleIds = new Set(bindingsArr.filter(b => b && b.id).map(b => b.id));

    const latestBindId = bindingsArr[0]?.id || "";
    const fp = `${accountsArr.length}:${bindingsArr.length}:${latestBindId}:${reqList.map(r => r.id + r.status + r.updated_at).join(",")}`;
    const isInitialLoad = !state.hasLoadedOnce;
    const changed = force || isInitialLoad || fp !== state.lastFingerprint;

    state.accounts = accountsArr;
    state.apps = appsArr;
    state.packages = pkgsArr;
    state.bindings = bindingsArr;
    state.requests = reqList;
    state.lastFingerprint = fp;
    state.hasLoadedOnce = true;

    if (changed) {
      renderAllViews({ animateEntrance: isInitialLoad || force });
      if (liveRevenueDelta > 0 && state.salesRange === "today") {
        spawnHeroDelta(liveRevenueDelta);
        triggerElementPulse("hero-revenue-card", "card-live-flash", 1000);
      }
      if (hasNewRequestLive) {
        triggerElementPulse("kpi-card-requests", "card-live-flash", 1000);
      }
      if (force && !isInitialLoad) {
        pulseVisibleDashboardScan();
      }
    }

    const now = new Date();
    setLiveStatus("live", `LIVE • ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`);
    triggerElementPulse("live-sync-pill", "pulse-hit", 780);
    restartSyncCountdown();
  } catch (err) {
    console.error("[OwnerHub] Load error:", err);
    setLiveStatus("error", "เชื่อมต่อขัดข้อง");
    if (force) showToast("โหลดข้อมูลไม่สำเร็จ: " + (err.message || err), "error");
  } finally {
    state.isFetching = false;
    setSyncLaserActive(false);
    refreshBtn?.classList.remove("spinning");
  }
}

function startLivePolling() {
  stopLivePolling();
  state.syncTimer = setInterval(() => {
    if (!document.hidden && state.isUnlocked) {
      loadAllData(false);
    }
  }, 12000);
}

function stopLivePolling() {
  if (state.syncTimer) {
    clearInterval(state.syncTimer);
    state.syncTimer = null;
  }
}

// ============================================================================
// Sales Calculations (Exact parity with Chrome Extension content.js)
// ============================================================================
function resolveBindingPrice(b, appsList, packagesList) {
  let price = parseFloat(b.price_paid);
  if (!isNaN(price) && price > 0) return price;
  const appObj = appsList.find(a => a.display_name === b.app_name || a.name === b.app_name);
  if (appObj) {
    const pkgObj = packagesList.find(p => p.app_id === appObj.id && p.name === b.package_name);
    if (pkgObj && !isNaN(parseFloat(pkgObj.price))) return parseFloat(pkgObj.price);
  }
  return 0;
}

function getRangeBounds(range) {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterdayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const sevenDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  return { now, todayStart, yesterdayStart, sevenDaysAgo, monthStart };
}

function filterBindingsByRange(bindingsList, range) {
  const { todayStart, yesterdayStart, sevenDaysAgo, monthStart } = getRangeBounds(range);
  return (bindingsList || []).filter(b => {
    if (!b || b.reverted) return false;
    const rawDate = b.created_at || b.sold_at || b.expiry_date;
    const d = parseUtcDate(rawDate);
    if (!d) return false;
    if (range === "today") return d >= todayStart;
    if (range === "yesterday") return d >= yesterdayStart && d < todayStart;
    if (range === "7days") return d >= sevenDaysAgo;
    if (range === "month") return d >= monthStart;
    return true;
  });
}

function computeSalesStats(bindingsList, appsList, packagesList, range) {
  const filtered = filterBindingsByRange(bindingsList, range);
  let totalRevenue = 0;
  const appMap = {};
  const enriched = [];

  filtered.forEach(b => {
    const price = resolveBindingPrice(b, appsList, packagesList);
    const dateObj = parseUtcDate(b.created_at || b.sold_at) || new Date();
    totalRevenue += price;

    const appName = b.app_name || "อื่นๆ";
    if (!appMap[appName]) {
      const appObj = appsList.find(a => a.display_name === appName || a.name === appName);
      const theme = getAppTheme(appObj || appName);
      appMap[appName] = {
        appName,
        amount: 0,
        count: 0,
        color: theme.color,
        appObj: appObj || null
      };
    }
    appMap[appName].amount += price;
    appMap[appName].count += 1;

    enriched.push({
      ...b,
      _price: price,
      _dateObj: dateObj
    });
  });

  const totalOrders = enriched.length;
  const avgPrice = totalOrders > 0 ? Math.round(totalRevenue / totalOrders) : 0;

  return {
    totalRevenue,
    totalOrders,
    avgPrice,
    appMap,
    items: enriched
  };
}

// ============================================================================
// Ready-to-Sell Stock Calculation (STRICTLY Excludes Broken & Expired/<24H)
// ============================================================================
function computeReadyStockStats() {
  const now = new Date();
  const MS_24H = 24 * 60 * 60 * 1000;

  // 1. Collect all broken emails (any account email with a broken screen is excluded)
  const brokenEmailsSet = new Set();
  const brokenGroupsMap = new Map();

  (state.accounts || []).forEach(acc => {
    if (!acc || acc.status !== "broken") return;
    const emailNorm = (acc.email || "").trim().toLowerCase();
    if (emailNorm) brokenEmailsSet.add(emailNorm);

    const appObj = state.apps.find(a => a.id === acc.app_id);
    const appName = appObj ? (appObj.display_name || appObj.name) : "อื่นๆ";
    const key = `${acc.app_id || "other"}::${emailNorm || acc.id}`;
    if (!brokenGroupsMap.has(key)) {
      brokenGroupsMap.set(key, {
        appId: acc.app_id || "",
        appName,
        appObj,
        email: acc.email || "-",
        screensCount: 0,
        expiry_date: acc.expiry_date || null
      });
    }
    brokenGroupsMap.get(key).screensCount += 1;
  });

  // 2. Active restock requests grouped by app
  const activeReqs = (state.requests || []).filter(
    r => r.request_type !== "issue" && (r.status === "pending" || r.status === "processing")
  );
  const reqByAppId = new Map();
  const reqByAppName = new Map();
  activeReqs.forEach(r => {
    const qty = r.quantity || 1;
    if (r.app_id) reqByAppId.set(r.app_id, (reqByAppId.get(r.app_id) || 0) + qty);
    const normName = String(r.app_name || "").trim().toLowerCase();
    if (normName) reqByAppName.set(normName, (reqByAppName.get(normName) || 0) + qty);
  });

  // 3. Build app buckets (include ALL apps from state.apps so 0-stock apps are visible!)
  const appStatsMap = new Map();
  (state.apps || []).forEach(app => {
    const displayName = app.display_name || app.name || "ไม่ระบุแอป";
    appStatsMap.set(app.id, {
      appId: app.id,
      appName: displayName,
      appObj: app,
      emailsSet: new Set(),
      totalScreens: 0,
      packages: new Map(), // pkgName -> { emailsSet, screens }
      soonestExpiry: null,
      brokenCount: 0,
      requestedQty: 0
    });
  });

  // Count broken accounts per app
  brokenGroupsMap.forEach(bg => {
    if (appStatsMap.has(bg.appId)) {
      appStatsMap.get(bg.appId).brokenCount += 1;
    }
  });

  // 4. Filter strictly ready-to-sell accounts
  (state.accounts || []).forEach(acc => {
    if (!acc || acc.status !== "available") return;
    const emailNorm = (acc.email || "").trim().toLowerCase();
    if (emailNorm && brokenEmailsSet.has(emailNorm)) return; // Exclude broken emails!

    if (acc.expiry_date) {
      const exp = parseUtcDate(acc.expiry_date);
      if (exp && (exp.getTime() - now.getTime()) <= MS_24H) return; // Exclude expired or <24h!
    }

    let bucket = appStatsMap.get(acc.app_id);
    if (!bucket) {
      const appObj = state.apps.find(a => a.id === acc.app_id);
      const appName = appObj ? (appObj.display_name || appObj.name) : "อื่นๆ";
      bucket = {
        appId: acc.app_id || "other",
        appName,
        appObj: appObj || null,
        emailsSet: new Set(),
        totalScreens: 0,
        packages: new Map(),
        soonestExpiry: null,
        brokenCount: 0,
        requestedQty: 0
      };
      appStatsMap.set(bucket.appId, bucket);
    }

    const emailKey = emailNorm || `acc_${acc.id}`;
    bucket.emailsSet.add(emailKey);
    bucket.totalScreens += 1;

    const pkgObj = acc.package_id ? state.packages.find(p => p.id === acc.package_id) : null;
    const pkgName = (pkgObj ? pkgObj.name : (acc.package_name || "ทั่วไป")).trim() || "ทั่วไป";
    if (!bucket.packages.has(pkgName)) {
      bucket.packages.set(pkgName, { pkgName, emailsSet: new Set(), screens: 0 });
    }
    const pb = bucket.packages.get(pkgName);
    pb.emailsSet.add(emailKey);
    pb.screens += 1;

    if (acc.expiry_date) {
      const exp = parseUtcDate(acc.expiry_date);
      if (exp && (!bucket.soonestExpiry || exp < bucket.soonestExpiry)) {
        bucket.soonestExpiry = exp;
      }
    }
  });

  // Finalize array & attach requested qty
  let totalReadyAccounts = 0;
  let totalReadyScreens = 0;
  let readyAppsCount = 0;
  let lowAppsCount = 0;

  const appsSummary = Array.from(appStatsMap.values()).map(b => {
    const accountCount = b.emailsSet.size;
    const reqQty = reqByAppId.get(b.appId) || reqByAppName.get(b.appName.trim().toLowerCase()) || 0;
    totalReadyAccounts += accountCount;
    totalReadyScreens += b.totalScreens;
    if (accountCount > 0) readyAppsCount += 1;
    if (accountCount <= state.lowStockThreshold) lowAppsCount += 1;

    return {
      appId: b.appId,
      appName: b.appName,
      appObj: b.appObj,
      accountCount,
      screenCount: b.totalScreens,
      brokenCount: b.brokenCount,
      requestedQty: reqQty,
      soonestExpiry: b.soonestExpiry,
      packages: Array.from(b.packages.values())
        .map(p => ({ pkgName: p.pkgName, accounts: p.emailsSet.size, screens: p.screens }))
        .sort((a, b2) => b2.accounts - a.accounts || b2.screens - a.screens)
    };
  });

  // Sort: requested first, then empty/low, then highest accounts
  appsSummary.sort((a, b) => {
    if (b.requestedQty !== a.requestedQty) return b.requestedQty - a.requestedQty;
    const aLow = a.accountCount <= state.lowStockThreshold ? 1 : 0;
    const bLow = b.accountCount <= state.lowStockThreshold ? 1 : 0;
    if (bLow !== aLow) return bLow - aLow;
    return b.accountCount - a.accountCount || a.appName.localeCompare(b.appName, "th");
  });

  return {
    totalReadyAccounts,
    totalReadyScreens,
    readyAppsCount,
    lowAppsCount,
    totalBrokenAccounts: brokenGroupsMap.size,
    brokenAccountsList: Array.from(brokenGroupsMap.values()),
    appsSummary
  };
}

// ============================================================================
// Render Master Function
// ============================================================================
function renderAllViews(opts = {}) {
  const stockStats = computeReadyStockStats();
  const disneyAudit = getDisneyDeviceAuditCached();
  const restockReqs = state.requests.filter(r => r.request_type !== "issue");
  const issueReqs = state.requests.filter(r => r.request_type === "issue");
  const activeRestockReqs = restockReqs.filter(r => r.status === "pending" || r.status === "processing");

  updateGlobalNavBadges(stockStats, activeRestockReqs, issueReqs, disneyAudit);
  renderOverviewTab(stockStats, activeRestockReqs, opts);
  renderStockTab(stockStats, opts);
  renderRequestsTab(restockReqs, activeRestockReqs, opts);
  renderIssuesTab(stockStats, issueReqs, opts);
  if (state.activeTab === "disney-devices") {
    renderDisneyDevicesTab(disneyAudit, opts);
  }
  populateOwnerRequestAppSelect();
}

function updateGlobalNavBadges(stockStats, activeRestockReqs, issueReqs, disneyAudit = null) {
  const reqCount = activeRestockReqs.length;
  const lowCount = stockStats.lowAppsCount;
  const issueCount = issueReqs.filter(r => r.status !== "fulfilled").length + stockStats.totalBrokenAccounts;
  const disneyCount = disneyAudit ? disneyAudit.summary.activeMasterAccounts : 0;

  const setBadge = (id, count) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (count > 0) {
      el.textContent = count > 99 ? "99+" : String(count);
      el.style.display = "inline-flex";
    } else {
      el.style.display = "none";
    }
  };

  setBadge("nav-badge-requests", reqCount);
  setBadge("mnav-badge-requests", reqCount);
  setBadge("nav-badge-lowstock", lowCount);
  setBadge("mnav-badge-lowstock", lowCount);
  setBadge("nav-badge-disney", disneyCount);
  setBadge("mnav-badge-disney", disneyCount);
  setBadge("nav-badge-issues", issueCount);
  setBadge("mnav-badge-issues", issueCount);
}

// ============================================================================
// Render TAB 1: Real-Time Sales Dashboard
// ============================================================================
function renderOverviewTab(stockStats, activeRestockReqs, opts = {}) {
  const stats = computeSalesStats(state.bindings, state.apps, state.packages, state.salesRange);
  const yesterdayStats = computeSalesStats(state.bindings, state.apps, state.packages, "yesterday");
  const animateEntrance = Boolean(opts.animateEntrance);

  const rangeTitles = {
    today: "ยอดขายวันนี้ (LIVE)",
    yesterday: "ยอดขายเมื่อวาน",
    "7days": "ยอดขาย 7 วันล่าสุด",
    month: "ยอดขายเดือนนี้"
  };

  const now = new Date();
  const thaiDateShort = now.toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "2-digit" });
  document.getElementById("hero-period-label").textContent = rangeTitles[state.salesRange] || rangeTitles.today;
  document.getElementById("hero-date-label").textContent = thaiDateShort;

  // Smooth Animated Number Rollers for Hero KPIs
  animateNumericElement("kpi-total-revenue", stats.totalRevenue, (v) => formatBaht(v), {
    duration: animateEntrance ? 720 : 520,
    popClass: "tick-glow"
  });
  animateNumericElement("kpi-total-orders", stats.totalOrders, (v) => `${v.toLocaleString("th-TH")} จอ`, {
    duration: 520
  });
  animateNumericElement("kpi-avg-price", stats.avgPrice, (v) => `฿${formatBaht(v)}`, {
    duration: 520
  });

  // Trend pill (Today vs Yesterday)
  const trendEl = document.getElementById("hero-trend-pill");
  if (state.salesRange === "today") {
    const yRev = yesterdayStats.totalRevenue;
    if (yRev > 0) {
      const pct = Math.round(((stats.totalRevenue - yRev) / yRev) * 100);
      trendEl.className = `trend-pill ${pct >= 0 ? "up" : "down"}`;
      trendEl.innerHTML = `${ico(pct >= 0 ? "trendUp" : "trendDown", pct >= 0 ? "emerald" : "rose", 13)}<span>${Math.abs(pct)}% (เมื่อวาน ฿${formatBaht(yRev)})</span>`;
    } else {
      trendEl.className = "trend-pill neutral";
      trendEl.innerHTML = `<span>เมื่อวาน ฿0</span>`;
    }
  } else {
    trendEl.className = "trend-pill neutral";
    trendEl.innerHTML = `<span>${stats.totalOrders} รายการ</span>`;
  }

  // Secondary Executive Tiles (Animated Rollers + Flash on Live Change)
  if (state.lastReadyAccounts !== null && state.lastReadyAccounts !== stockStats.totalReadyAccounts) {
    triggerElementPulse("kpi-card-stock", "card-live-flash", 950);
  }
  state.lastReadyAccounts = stockStats.totalReadyAccounts;

  animateNumericElement("kpi-ready-accounts", stockStats.totalReadyAccounts, (v) => v.toLocaleString("th-TH"), { duration: 540 });
  document.getElementById("kpi-ready-screens").textContent = `${stockStats.totalReadyScreens.toLocaleString()} จอ`;
  document.getElementById("kpi-low-apps").textContent = `${stockStats.lowAppsCount} ใกล้หมด`;

  const totalPendingQty = activeRestockReqs.reduce((s, r) => s + (r.quantity || 1), 0);
  const urgentCnt = activeRestockReqs.filter(r => r.urgency === "urgent").length;
  if (state.lastPendingReqQty !== null && state.lastPendingReqQty !== totalPendingQty) {
    triggerElementPulse("kpi-card-requests", "card-live-flash", 950);
  }
  state.lastPendingReqQty = totalPendingQty;

  animateNumericElement("kpi-pending-req-qty", totalPendingQty, (v) => v.toLocaleString("th-TH"), { duration: 540 });
  document.getElementById("kpi-pending-req-count").textContent = `${activeRestockReqs.length} คำขอ`;
  document.getElementById("kpi-urgent-req-count").textContent = `${urgentCnt} ด่วน`;

  // Urgent Banner on Overview if requests exist
  const alertBanner = document.getElementById("overview-request-alert");
  if (activeRestockReqs.length > 0) {
    const appNames = [...new Set(activeRestockReqs.map(r => r.app_name))].slice(0, 4).join(", ");
    document.getElementById("overview-request-alert-title").textContent =
      `มีคำขอบัญชีเพิ่ม ${activeRestockReqs.length} รายการ (รวม ${totalPendingQty} บัญชี)`;
    document.getElementById("overview-request-alert-sub").textContent =
      `แอปที่ขอ: ${appNames}${activeRestockReqs.length > 4 ? " และอื่นๆ" : ""}`;
    alertBanner.style.display = "flex";
  } else {
    alertBanner.style.display = "none";
  }

  // Render Interactive Chart
  renderSalesChart(stats, animateEntrance);

  // Render App Revenue Share
  renderAppRevenueBreakdown(stats, animateEntrance);

  // Render Live Sales Feed
  renderSalesFeed(stats.items, animateEntrance);
}

function renderSalesChart(stats, animateWave = false) {
  const container = document.getElementById("sales-chart-container");
  const titleEl = document.getElementById("chart-title");
  const tooltipEl = document.getElementById("chart-active-tooltip");
  const peakEl = document.getElementById("kpi-peak-slot");
  if (!container) return;

  const slots = [];
  const now = new Date();

  if (state.salesRange === "today" || state.salesRange === "yesterday") {
    titleEl.textContent = state.salesRange === "today" ? "กราฟยอดขายรายชั่วโมงวันนี้" : "กราฟยอดขายรายชั่วโมงเมื่อวาน";
    for (let h = 0; h < 24; h++) {
      slots.push({
        key: String(h),
        label: String(h).padStart(2, "0"),
        fullLabel: `${String(h).padStart(2, "0")}:00 - ${String(h).padStart(2, "0")}:59 น.`,
        amount: 0,
        count: 0,
        isNow: state.salesRange === "today" && h === now.getHours()
      });
    }
    stats.items.forEach(item => {
      const h = item._dateObj.getHours();
      if (slots[h]) {
        slots[h].amount += item._price;
        slots[h].count += 1;
      }
    });
  } else {
    const daysCount = state.salesRange === "7days" ? 7 : now.getDate();
    titleEl.textContent = state.salesRange === "7days" ? "แนวโน้มยอดขาย 7 วันล่าสุด" : "แนวโน้มยอดขายรายวันเดือนนี้";
    const monthsShort = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
    const slotMap = new Map();
    for (let i = daysCount - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const k = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
      const obj = {
        key: k,
        label: `${d.getDate()}`,
        fullLabel: `${d.getDate()} ${monthsShort[d.getMonth()]}`,
        amount: 0,
        count: 0,
        isNow: i === 0
      };
      slots.push(obj);
      slotMap.set(k, obj);
    }
    stats.items.forEach(item => {
      const d = item._dateObj;
      const k = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
      const slot = slotMap.get(k);
      if (slot) {
        slot.amount += item._price;
        slot.count += 1;
      }
    });
  }

  let maxVal = 0;
  let peakSlot = null;
  slots.forEach(s => {
    if (s.amount > maxVal) {
      maxVal = s.amount;
      peakSlot = s;
    }
  });

  if (peakEl) {
    peakEl.textContent = peakSlot && peakSlot.amount > 0
      ? (state.salesRange === "today" || state.salesRange === "yesterday" ? `${peakSlot.label}:00 น.` : peakSlot.fullLabel)
      : "-";
  }

  if (tooltipEl) {
    tooltipEl.textContent = peakSlot && peakSlot.amount > 0
      ? `พีคสุด ${peakSlot.fullLabel} • ฿${formatBaht(peakSlot.amount)}`
      : "ยังไม่มีรายการขาย";
  }

  const shouldWaveRise = animateWave || state.lastChartRange !== state.salesRange || !container.querySelector(".chart-bars-stage");
  const existingCols = container.querySelectorAll(".chart-col");

  // Smooth in-place height transition + pulse on changed bar when polling in the SAME range!
  if (!shouldWaveRise && existingCols.length === slots.length) {
    slots.forEach((s, idx) => {
      const col = existingCols[idx];
      const bar = col.querySelector(".chart-bar-fill");
      if (!bar) return;
      const pct = maxVal > 0 ? Math.max(s.amount > 0 ? 8 : 2, Math.round((s.amount / maxVal) * 100)) : 3;
      const isPeak = peakSlot && s.key === peakSlot.key && s.amount > 0;
      const prevAmt = state.lastChartSlotAmounts.get(s.key) || 0;

      col.classList.toggle("is-now", Boolean(s.isNow));
      col.title = `${s.fullLabel}: ฿${formatBaht(s.amount)} (${s.count} จอ)`;
      bar.classList.toggle("zero", s.amount === 0);
      bar.classList.toggle("peak", Boolean(isPeak));
      bar.style.height = `${pct}%`;

      if (s.amount > prevAmt) {
        triggerElementPulse(bar, "bar-pulse-hit", 1150);
      }
    });
  } else {
    const barsHtml = slots.map((s, idx) => {
      const pct = maxVal > 0 ? Math.max(s.amount > 0 ? 8 : 2, Math.round((s.amount / maxVal) * 100)) : 3;
      const isPeak = peakSlot && s.key === peakSlot.key && s.amount > 0;
      return `
        <div class="chart-col ${s.isNow ? "is-now" : ""}" data-slot-idx="${idx}" title="${escapeHtml(s.fullLabel)}: ฿${formatBaht(s.amount)} (${s.count} จอ)">
          <div class="chart-bar-track">
            <div class="chart-bar-fill bar-rise-in ${s.amount === 0 ? "zero" : ""} ${isPeak ? "peak" : ""}" style="height: ${pct}%; --bar-i: ${idx};"></div>
          </div>
          <span class="chart-lbl">${escapeHtml(s.label)}</span>
        </div>
      `;
    }).join("");

    container.innerHTML = `<div class="chart-bars-stage">${barsHtml}</div>`;
  }

  state.lastChartRange = state.salesRange;
  state.lastChartSlotAmounts = new Map(slots.map(s => [s.key, s.amount]));

  // Interactive hover/tap readout (bound dynamically against latest slots)
  container.querySelectorAll(".chart-col").forEach(col => {
    const activate = () => {
      const idx = parseInt(col.dataset.slotIdx, 10);
      const s = slots[idx];
      if (!s) return;
      container.querySelectorAll(".chart-col.selected").forEach(c => c.classList.remove("selected"));
      col.classList.add("selected");
      if (tooltipEl) {
        tooltipEl.textContent = `${s.fullLabel} • ฿${formatBaht(s.amount)} (${s.count} จอ)`;
      }
    };
    col.onmouseenter = activate;
    col.onclick = activate;
  });
}

function renderAppRevenueBreakdown(stats, animateEntrance = false) {
  const listEl = document.getElementById("app-revenue-list");
  const badgeEl = document.getElementById("app-rev-count-badge");
  if (!listEl) return;

  const sorted = Object.values(stats.appMap).sort((a, b) => b.amount - a.amount || b.count - a.count);
  if (badgeEl) badgeEl.textContent = String(sorted.length);

  if (sorted.length === 0) {
    listEl.innerHTML = `<div class="empty-mini">${ico("inboxEmpty", "slate", 15)}<span>ยังไม่มียอดขายในช่วงเวลานี้</span></div>`;
    return;
  }

  listEl.innerHTML = sorted.map((row, idx) => {
    const pct = stats.totalRevenue > 0 ? Math.round((row.amount / stats.totalRevenue) * 100) : 0;
    const prevAmt = state.lastAppRevenueMap.get(row.appName);
    const justGrew = !animateEntrance && prevAmt !== undefined && row.amount > prevAmt;
    const rowCls = `${idx === 0 ? "is-top-app" : ""} ${animateEntrance ? "stagger-in" : ""} ${justGrew ? "row-live-hit" : ""}`;
    return `
      <div class="app-rev-row ${rowCls}" style="--stagger-i:${idx};">
        <div class="app-rev-top">
          <div class="app-rev-left">
            ${renderAppLogo(row.appObj || row.appName)}
            <span class="app-rev-name">${escapeHtml(row.appName)}</span>
            <span class="app-rev-cnt">${row.count} จอ</span>
          </div>
          <div class="app-rev-right">
            <span class="app-rev-amt">฿${formatBaht(row.amount)}</span>
            <span class="app-rev-pct">(${pct}%)</span>
          </div>
        </div>
        <div class="neon-bar-bg">
          <div class="neon-bar-fill ${animateEntrance ? "bar-grow-x" : ""}" style="width:${Math.max(pct, 2)}%; --stagger-i:${idx}; background: linear-gradient(90deg, ${row.color}, #38bdf8); box-shadow: 0 0 12px ${row.color}66;"></div>
        </div>
      </div>
    `;
  }).join("");

  state.lastAppRevenueMap = new Map(sorted.map(r => [r.appName, r.amount]));
}

function renderModernSaleTimeHtml(dateObj) {
  const d = parseUtcDate(dateObj);
  if (!d) return `<span class="tx-time-pill is-past"><span class="tx-t-clock">-</span></span>`;

  const now = new Date();
  const diffMs = Math.max(0, now.getTime() - d.getTime());
  const diffMin = Math.floor(diffMs / 60000);

  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  const clockStr = `${hh}:${mm}`;

  const months = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  const fullTooltip = `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear() + 543} • ${hh}:${mm}:${ss} น.`;

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterdayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);

  if (diffMin < 2) {
    return `
      <span class="tx-time-pill is-just-now" title="${escapeHtml(fullTooltip)}">
        <span class="tx-live-mini-dot"></span>
        <span class="tx-t-rel">${diffMin < 1 ? "สดๆ" : "1 นาที"}</span>
        <span class="tx-t-sep"></span>
        <span class="tx-t-clock">${clockStr}</span>
      </span>
    `;
  }

  if (diffMin < 60 && d >= todayStart) {
    return `
      <span class="tx-time-pill is-recent" title="${escapeHtml(fullTooltip)}">
        <span class="tx-t-rel">${diffMin} นาทีที่แล้ว</span>
        <span class="tx-t-sep"></span>
        <span class="tx-t-clock">${clockStr}</span>
      </span>
    `;
  }

  if (d >= todayStart) {
    return `
      <span class="tx-time-pill is-today" title="${escapeHtml(fullTooltip)}">
        <span class="tx-t-rel">วันนี้</span>
        <span class="tx-t-sep"></span>
        <span class="tx-t-clock">${clockStr}</span>
      </span>
    `;
  }

  const dayLabel = d >= yesterdayStart ? "เมื่อวาน" : `${d.getDate()} ${months[d.getMonth()]}`;
  return `
    <span class="tx-time-pill is-past" title="${escapeHtml(fullTooltip)}">
      <span class="tx-t-rel">${escapeHtml(dayLabel)}</span>
      <span class="tx-t-sep"></span>
      <span class="tx-t-clock">${clockStr}</span>
    </span>
  `;
}

function refreshRelativeTimePills() {
  document.querySelectorAll(".sale-tx-time[data-ts]").forEach(el => {
    const ts = Number(el.dataset.ts);
    if (!isNaN(ts) && ts > 0) {
      el.innerHTML = renderModernSaleTimeHtml(new Date(ts));
    }
  });
}

function renderSalesFeed(items, animateEntrance = false) {
  const listEl = document.getElementById("sales-feed-list");
  const countEl = document.getElementById("sales-feed-count");
  const moreWrap = document.getElementById("sales-feed-more-wrap");
  if (!listEl) return;

  const q = state.salesSearch.trim().toLowerCase();
  const filtered = q
    ? items.filter(b =>
        `${b.app_name || ""} ${b.package_name || ""} ${b.customer_name || ""}`.toLowerCase().includes(q)
      )
    : items;

  if (countEl) countEl.textContent = String(filtered.length);

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="empty-mini">${ico("inboxEmpty", "slate", 15)}<span>ไม่มีรายการขายที่ตรงกับเงื่อนไข</span></div>`;
    if (moreWrap) moreWrap.style.display = "none";
    return;
  }

  const sliced = filtered.slice(0, state.salesFeedLimit);
  listEl.innerHTML = sliced.map((b, idx) => {
    const appObj = state.apps.find(a => a.display_name === b.app_name || a.name === b.app_name);
    const theme = getAppTheme(appObj || b.app_name);
    const isNewLive = b.id && state.newlyArrivedSaleIds.has(b.id);
    const animCls = isNewLive ? "tx-new-arrive" : (animateEntrance ? "stagger-in" : "");
    const tsMs = b._dateObj ? b._dateObj.getTime() : 0;
    return `
      <div class="sale-tx-row ${animCls}" style="border-left-color: ${theme.color}; --stagger-i:${idx};">
        <div class="sale-tx-left">
          ${renderAppLogo(appObj || b.app_name, "md")}
          <div class="sale-tx-info">
            <div class="sale-tx-title-line">
              ${isNewLive ? `<span class="tx-new-tag">NEW</span>` : ""}
              <span class="sale-tx-app">${escapeHtml(b.app_name || "อื่นๆ")}</span>
              <span class="sale-tx-pkg">${escapeHtml(b.package_name || "-")}</span>
            </div>
            <div class="sale-tx-cust">${ico("user", "slate", 11)}<span>${escapeHtml(b.customer_name || "ลูกค้าทั่วไป")}</span></div>
          </div>
        </div>
        <div class="sale-tx-right">
          <div class="sale-tx-price">+฿${formatBaht(b._price)}</div>
          <div class="sale-tx-time" data-ts="${tsMs}">${renderModernSaleTimeHtml(b._dateObj)}</div>
        </div>
      </div>
    `;
  }).join("");

  if (moreWrap) {
    moreWrap.style.display = filtered.length > state.salesFeedLimit ? "block" : "none";
  }
}

// ============================================================================
// Render TAB 2: Ready-to-Sell Stock per App (Excludes Broken)
// ============================================================================
function renderStockTab(stockStats, opts = {}) {
  const animateEntrance = Boolean(opts.animateEntrance);
  animateNumericElement("stock-total-accounts", stockStats.totalReadyAccounts, (v) => v.toLocaleString("th-TH"), { duration: 500 });
  animateNumericElement("stock-total-screens", stockStats.totalReadyScreens, (v) => v.toLocaleString("th-TH"), { duration: 500 });
  animateNumericElement("stock-ready-apps", stockStats.readyAppsCount, (v) => v.toLocaleString("th-TH"), { duration: 480 });
  animateNumericElement("stock-low-apps", stockStats.lowAppsCount, (v) => v.toLocaleString("th-TH"), { duration: 480 });
  document.getElementById("stock-broken-excluded-pill").innerHTML =
    `${ico("shieldCheck", "amber", 13)}<span>ตัด ${stockStats.totalBrokenAccounts} มีปัญหา</span>`;

  const grid = document.getElementById("stock-apps-grid");
  if (!grid) return;

  const q = state.stockSearch.trim().toLowerCase();
  const filtered = stockStats.appsSummary.filter(app => {
    if (q && !app.appName.toLowerCase().includes(q)) return false;
    if (state.stockFilter === "low") return app.accountCount <= state.lowStockThreshold;
    if (state.stockFilter === "ready") return app.accountCount > 0;
    if (state.stockFilter === "requested") return app.requestedQty > 0;
    return true;
  });

  if (filtered.length === 0) {
    grid.innerHTML = `<div class="empty-mini" style="grid-column:1/-1;">ไม่พบแอปพลิเคชันตามตัวกรองที่เลือก</div>`;
    return;
  }

  grid.innerHTML = filtered.map((app, idx) => {
    const isEmpty = app.accountCount === 0;
    const isLow = !isEmpty && app.accountCount <= state.lowStockThreshold;
    const cardState = isEmpty ? "status-empty" : (isLow ? "status-low" : "");
    const statusBadge = isEmpty
      ? `<span class="stock-status-tag empty">${orb("rose")}<span>หมด</span></span>`
      : isLow
        ? `<span class="stock-status-tag low">${orb("amber")}<span>ใกล้หมด</span></span>`
        : `<span class="stock-status-tag healthy">${orb("emerald")}<span>พร้อม</span></span>`;

    const reqBadge = app.requestedQty > 0
      ? `<button type="button" class="stock-req-tag" data-jump-req-app="${escapeHtml(app.appId || app.appName)}">${ico("inboxPlus", "rose", 11)}<span>+${app.requestedQty}</span></button>`
      : "";

    const numClass = isEmpty ? "rose" : (isLow ? "amber" : "emerald");
    const appKey = String(app.appId || app.appName);
    const isExpanded = state.expandedStockPkgIds.has(appKey);
    const pkgCount = app.packages.length;

    const pkgHtml = pkgCount > 0
      ? `<div class="stock-pkg-list ${isExpanded ? "expanded" : ""}">${app.packages.map(p => `
          <div class="stock-pkg-item">
            <span class="stock-pkg-name">• ${escapeHtml(p.pkgName)}</span>
            <span class="stock-pkg-qty">${p.accounts}บ/${p.screens}จ</span>
          </div>
        `).join("")}</div>`
      : "";

    const togglePkgBtn = pkgCount > 0
      ? `<button type="button" class="stock-pkg-toggle-btn" data-toggle-pkg-app="${escapeHtml(appKey)}">แพ็กเกจ (${pkgCount}) ${isExpanded ? "▴" : "▾"}</button>`
      : `<span class="stock-pkg-toggle-btn" style="cursor:default; opacity:0.65;">${app.brokenCount > 0 ? `ตัดเสีย ${app.brokenCount}` : "ไม่มีจอว่าง"}</span>`;

    return `
      <div class="stock-app-card ${cardState} ${animateEntrance ? "stagger-in" : ""}" style="--stagger-i:${idx};">
        <div class="stock-app-head">
          ${renderAppLogo(app.appObj || app.appName, "lg")}
          <div class="stock-app-meta">
            <div class="stock-app-name">${escapeHtml(app.appName)}</div>
            <div class="stock-app-subline">
              ${statusBadge}
              ${reqBadge}
            </div>
          </div>
        </div>

        <div class="stock-numbers-row">
          <div class="stock-num-box">
            <span class="stock-num-val ${numClass}">${app.accountCount}</span>
            <span class="stock-num-lbl">บัญชีพร้อม</span>
          </div>
          <div class="stock-num-box">
            <span class="stock-num-val sky">${app.screenCount}</span>
            <span class="stock-num-lbl">จอว่าง</span>
          </div>
        </div>

        ${pkgHtml}

        <div class="stock-app-footer">
          ${togglePkgBtn}
          <button type="button" class="mini-action-link" data-create-req-app="${escapeHtml(app.appId)}">+ ขอเพิ่ม</button>
        </div>
      </div>
    `;
  }).join("");
}

// ============================================================================
// Render TAB 3: Restock Requests Hub
// ============================================================================
function renderRequestsTab(allRestockReqs, activeRestockReqs) {
  const fulfilledReqs = allRestockReqs.filter(r => r.status === "fulfilled");
  document.getElementById("chip-cnt-active").textContent = activeRestockReqs.length;
  document.getElementById("chip-cnt-fulfilled").textContent = fulfilledReqs.length;
  document.getElementById("chip-cnt-all").textContent = allRestockReqs.length;

  // 1. Aggregated Summary By App (only active requests)
  const totalActiveQty = activeRestockReqs.reduce((s, r) => s + (r.quantity || 1), 0);
  document.getElementById("req-summary-total-badge").textContent = `รวม ${totalActiveQty} บัญชี (${activeRestockReqs.length} คำขอ)`;

  const byAppMap = new Map();
  activeRestockReqs.forEach(r => {
    const key = (r.app_id || r.app_name || "other").toLowerCase();
    if (!byAppMap.has(key)) {
      const appObj = state.apps.find(a => a.id === r.app_id || a.display_name === r.app_name || a.name === r.app_name);
      byAppMap.set(key, {
        key,
        appId: r.app_id || "",
        appName: r.app_name,
        appObj,
        qty: 0,
        count: 0,
        hasUrgent: false
      });
    }
    const g = byAppMap.get(key);
    g.qty += (r.quantity || 1);
    g.count += 1;
    if (r.urgency === "urgent") g.hasUrgent = true;
  });

  const summaryEl = document.getElementById("req-by-app-summary");
  const groups = Array.from(byAppMap.values()).sort((a, b) => (b.hasUrgent - a.hasUrgent) || (b.qty - a.qty));

  if (groups.length === 0) {
    summaryEl.innerHTML = `<div class="empty-mini" style="grid-column:1/-1;">${ico("checkCircle", "emerald", 15)}<span>เยี่ยมมาก! ไม่มีคำขอบัญชีเพิ่มค้างอยู่เลยครับ</span></div>`;
  } else {
    summaryEl.innerHTML = groups.map(g => {
      const isSelected = state.reqAppFilter && state.reqAppFilter === g.key;
      return `
        <button type="button" class="req-app-pill-card ${isSelected ? "active" : ""}" data-filter-req-app="${escapeHtml(g.key)}" data-filter-req-name="${escapeHtml(g.appName)}">
          ${renderAppLogo(g.appObj || g.appName, "md")}
          <div class="req-app-pill-info">
            <div class="req-app-pill-name icon-heading"><span>${escapeHtml(g.appName)}</span>${g.hasUrgent ? ico("flame", "rose", 12) : ""}</div>
            <div class="req-app-pill-sub">${g.count} คำขอค้าง</div>
          </div>
          <div class="req-app-pill-qty">+${g.qty}</div>
        </button>
      `;
    }).join("");
  }

  // Filter indicator
  const filterPill = document.getElementById("req-app-filter-pill");
  if (state.reqAppFilter) {
    const matchedGroup = groups.find(g => g.key === state.reqAppFilter);
    document.getElementById("req-app-filter-name").textContent = matchedGroup ? matchedGroup.appName : state.reqAppFilter;
    filterPill.style.display = "inline-flex";
  } else {
    filterPill.style.display = "none";
  }

  // 2. Render Request Cards List
  let list = allRestockReqs;
  if (state.reqStatusFilter === "active") {
    list = activeRestockReqs;
  } else if (state.reqStatusFilter === "fulfilled") {
    list = fulfilledReqs;
  }

  if (state.reqAppFilter) {
    list = list.filter(r => ((r.app_id || r.app_name || "other").toLowerCase() === state.reqAppFilter));
  }

  // Sort active: urgent first, then newest
  const urgRank = { urgent: 3, high: 2, normal: 1 };
  list = [...list].sort((a, b) => {
    if (state.reqStatusFilter === "active") {
      const uDiff = (urgRank[b.urgency] || 1) - (urgRank[a.urgency] || 1);
      if (uDiff !== 0) return uDiff;
    }
    return (parseUtcDate(b.created_at)?.getTime() || 0) - (parseUtcDate(a.created_at)?.getTime() || 0);
  });

  const feedEl = document.getElementById("requests-feed-list");
  if (list.length === 0) {
    feedEl.innerHTML = `<div class="glass-card empty-mini">${ico("inboxEmpty", "slate", 15)}<span>ไม่มีรายการคำขอในหมวดนี้</span></div>`;
    return;
  }

  const statusLabels = {
    pending: `${orb("amber")}<span>รอเติม</span>`,
    processing: `${orb("sky")}<span>กำลังจัดหา</span>`,
    fulfilled: `${orb("emerald")}<span>เติมแล้ว</span>`
  };
  const urgLabels = {
    urgent: `${ico("flame", "rose", 12)}<span>ด่วนมาก</span>`,
    high: `${ico("bolt", "amber", 12)}<span>เร่งด่วน</span>`,
    normal: `${ico("cube", "slate", 12)}<span>ปกติ</span>`
  };
  const sourceLabels = {
    stock_webapp: "Webapp /stock",
    chrome_extension: "Chrome Extension",
    owner_dashboard: "เจ้าของร้าน"
  };

  feedEl.innerHTML = list.map((r, idx) => {
    const appObj = state.apps.find(a => a.id === r.app_id || a.display_name === r.app_name || a.name === r.app_name);
    const isFulfilled = r.status === "fulfilled";
    const isProcessing = r.status === "processing";

    return `
      <div class="req-card stagger-in urg-${escapeHtml(r.urgency)} status-${escapeHtml(r.status)}" style="--stagger-i:${idx};" data-req-id="${escapeHtml(r.id)}">
        <div class="req-card-top">
          <div class="req-card-app">
            ${renderAppLogo(appObj || r.app_name, "lg")}
            <div class="req-title-block">
              <div class="req-app-line">
                <span class="req-app-title">${escapeHtml(r.app_name)}</span>
                <span class="req-qty-pill">ขอเพิ่ม +${r.quantity} บัญชี</span>
              </div>
              ${r.package_name ? `<div class="req-pkg-line">${ico("cube", "sky", 12)}<span>แพ็กเกจ: ${escapeHtml(r.package_name)}</span></div>` : ""}
            </div>
          </div>
          <div class="req-status-col">
            <span class="badge-pill ${escapeHtml(r.status)}">${statusLabels[r.status] || escapeHtml(r.status)}</span>
            <span class="badge-pill urg-${escapeHtml(r.urgency)}">${urgLabels[r.urgency] || urgLabels.normal}</span>
          </div>
        </div>

        ${r.note ? `<div class="req-note-box">${ico("fileText", "slate", 13)}<span><strong>หมายเหตุแอดมิน:</strong> ${escapeHtml(r.note)}</span></div>` : ""}
        ${r.owner_note ? `<div class="req-owner-reply-box">${ico("crown", "emerald", 13)}<span><strong>ตอบกลับจากเจ้าของร้าน:</strong> ${escapeHtml(r.owner_note)}</span></div>` : ""}

        <div class="req-meta-row">
          <span>${ico("user", "slate", 12)}<span>ส่งโดย: <strong>${escapeHtml(r.requested_by)}</strong> (${sourceLabels[r.source] || r.source})</span></span>
          <span>${ico("clock", "slate", 12)}<span>${escapeHtml(formatThaiDateTime(r.created_at))} (${escapeHtml(formatRelativeTime(r.created_at))})</span></span>
        </div>

        <div class="req-actions-row">
          ${!isFulfilled && !isProcessing ? `<button type="button" class="req-act-btn processing" data-req-action="processing" data-id="${escapeHtml(r.id)}">${ico("hourglass", "sky", 13)}<span>รับเรื่อง / กำลังจัดหา</span></button>` : ""}
          ${!isFulfilled ? `<button type="button" class="req-act-btn fulfill" data-req-action="fulfill" data-id="${escapeHtml(r.id)}">${ico("checkCircle", "emerald", 13)}<span>เติมแล้ว</span></button>` : ""}
          ${!isFulfilled ? `<button type="button" class="req-act-btn" data-req-action="reply" data-id="${escapeHtml(r.id)}">${ico("message", "slate", 13)}<span>ตอบกลับ / อัปเดต</span></button>` : ""}
          ${isFulfilled ? `<button type="button" class="req-act-btn" data-req-action="reopen" data-id="${escapeHtml(r.id)}">${ico("rotateCcw", "slate", 13)}<span>เปิดคำขอใหม่</span></button>` : ""}
          <button type="button" class="req-act-btn danger" data-req-action="delete" data-id="${escapeHtml(r.id)}">${ico("trash", "rose", 13)}<span>ลบ</span></button>
        </div>
      </div>
    `;
  }).join("");
}

// ============================================================================
// Render TAB 4: Broken Accounts & Future Admin Issue Tickets
// ============================================================================
function renderIssuesTab(stockStats, issueReqs) {
  const issueBadge = document.getElementById("issue-tickets-count-badge");
  const issueListEl = document.getElementById("issue-tickets-list");
  if (issueBadge) issueBadge.textContent = `${issueReqs.length} เคส`;

  if (issueReqs.length === 0) {
    issueListEl.innerHTML = `
      <div class="future-compact-banner">
        ${ico("shieldCheck", "violet", 16)}
        <span><strong>คำร้องบัญชีมีปัญหาจากแอดมิน (เฟสถัดไป):</strong> โครงสร้างพร้อมรองรับแล้ว เคสที่แอดมินส่งมาจะแสดงตรงนี้ทันที</span>
      </div>
    `;
  } else {
    issueListEl.innerHTML = `<div class="requests-feed-list">${issueReqs.map(r => `
      <div class="req-card">
        <div class="req-card-top">
          <div class="req-card-app">
            ${renderAppLogo(r.app_name, "md")}
            <div class="req-title-block">
              <div class="req-app-title">${escapeHtml(r.app_name)}</div>
              <div class="req-pkg-line">${escapeHtml(r.note || "แจ้งปัญหาบัญชี")}</div>
            </div>
          </div>
          <span class="badge-pill ${escapeHtml(r.status)}">${escapeHtml(r.status)}</span>
        </div>
      </div>
    `).join("")}</div>`;
  }

  // Live Broken Accounts Snapshot from DB (with search filter)
  const brokenBadge = document.getElementById("broken-accounts-count-badge");
  const brokenListEl = document.getElementById("broken-accounts-list");
  const allBroken = stockStats.brokenAccountsList || [];
  const q = (state.brokenSearch || "").trim().toLowerCase();
  const brokenList = q
    ? allBroken.filter(b => `${b.appName || ""} ${b.email || ""}`.toLowerCase().includes(q))
    : allBroken;

  if (brokenBadge) brokenBadge.textContent = `${allBroken.length} บัญชี`;

  if (brokenList.length === 0) {
    brokenListEl.innerHTML = `<div class="empty-mini" style="grid-column:1/-1;">${allBroken.length === 0 ? `${ico("checkCircle", "emerald", 15)}<span>ไม่มีบัญชีติดสถานะมีปัญหาในคลังขณะนี้</span>` : "ไม่พบบัญชีที่ค้นหา"}</div>`;
  } else {
    brokenListEl.innerHTML = brokenList.map(b => `
      <div class="broken-row">
        <div class="broken-left">
          ${renderAppLogo(b.appObj || b.appName, "md")}
          <div style="min-width:0;">
            <div class="broken-email" title="${escapeHtml(b.email)}">${escapeHtml(b.email)}</div>
            <div class="broken-sub">${escapeHtml(b.appName)} • เสีย ${b.screensCount} จอ</div>
          </div>
        </div>
        <span class="badge-pill pending">Broken</span>
      </div>
    `).join("");
  }
}

// ============================================================================
// Modals & Interactive Actions
// ============================================================================
function openModal(id) {
  document.getElementById(id)?.classList.add("open");
}

function closeModal(id) {
  document.getElementById(id)?.classList.remove("open");
}

function switchTab(tabName) {
  const prevTab = state.activeTab;
  state.activeTab = tabName;
  document.querySelectorAll(".tab-view").forEach(sec => sec.classList.remove("active"));
  document.getElementById(`tab-${tabName}`)?.classList.add("active");

  document.querySelectorAll("#desktop-nav .nav-pill, #mobile-bottom-nav .mnav-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });

  // Trigger crisp staggered entrance when switching to a tab
  if (state.hasLoadedOnce && prevTab !== tabName) {
    if (tabName === "disney-devices") {
      renderDisneyDevicesTab(getDisneyDeviceAuditCached(), { animateEntrance: true });
    } else {
      const stockStats = computeReadyStockStats();
      if (tabName === "overview") {
        const activeReqs = state.requests.filter(r => r.request_type !== "issue" && (r.status === "pending" || r.status === "processing"));
        renderOverviewTab(stockStats, activeReqs, { animateEntrance: true });
      } else if (tabName === "stock") {
        renderStockTab(stockStats, { animateEntrance: true });
      }
    }
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// ============================================================================
// TAB 5: Disney+ Password Master Accounts — Customer Device Audit (READ-ONLY)
// Lightweight, memoized O(A + B) aggregation with lazy card roster rendering
// ============================================================================
const DISNEY_DEVICE_META = {
  tv: { key: "tv", label: "สมาร์ททีวี", shortLabel: "ทีวี", icon: "smartTv", tone: "amber", filterKey: "tv" },
  mobile: { key: "mobile", label: "มือถือ", shortLabel: "มือถือ", icon: "smartphone", tone: "cyan", filterKey: "mobile" },
  ipad: { key: "ipad", label: "ไอแพด", shortLabel: "ไอแพด", icon: "tablet", tone: "violet", filterKey: "ipad" },
  pc: { key: "pc", label: "คอมพิวเตอร์", shortLabel: "คอม/PC", icon: "laptop", tone: "sky", filterKey: "pc" },
  multi_non_tv: { key: "multi_non_tv", label: "มือถือ/iPad/PC", shortLabel: "มือถือ/iPad/PC", icon: "devices", tone: "emerald", filterKey: "multi" },
  all: { key: "all", label: "ทุกอุปกรณ์", shortLabel: "ทุกอุปกรณ์", icon: "allDevices", tone: "rose", filterKey: "multi" },
  other: { key: "other", label: "ไม่ระบุอุปกรณ์", shortLabel: "ไม่ระบุ", icon: "globe", tone: "slate", filterKey: "all" }
};

const DISNEY_DEVICE_ORDER = ["tv", "mobile", "ipad", "pc", "multi_non_tv", "all", "other"];
let disneyCurrentGroupsByEmail = new Map();

function isDisneyAppRecord(appOrName) {
  if (!appOrName) return false;
  if (typeof appOrName === "string") return /disney|hotstar/i.test(appOrName);
  return /disney|hotstar/i.test(appOrName.name || "") || /disney|hotstar/i.test(appOrName.display_name || "");
}

function hasRealDisneyPassword(rawPw) {
  const pw = String(rawPw ?? "").trim();
  if (pw.length < 2) return false;
  if (/^[-—–_.\s]+$/.test(pw)) return false;
  if (/^(?:none|null|undefined|n\/a|na|ไม่มี|ไม่มีรหัส|ไม่มีรหัสผ่าน|ไม่ใช้รหัส|otp|otp\s*only|รับ\s*otp|รับรหัส\s*otp|ใช้\s*otp|login\s*otp)$/i.test(pw)) {
    return false;
  }
  return true;
}

function extractRawDeviceFromText(rawText) {
  if (!rawText) return "";
  const m = String(rawText).match(/(?:อุปกรณ์|device)\s*[:：\-]\s*([^\n\r|]+)/i);
  return m ? m[1].trim() : "";
}

function classifyDisneyDevice(bindDevice, rawAccountData, pkgName, accDevice) {
  const rawCandidate = (bindDevice && String(bindDevice).trim())
    || extractRawDeviceFromText(rawAccountData)
    || (pkgName && String(pkgName).trim())
    || (accDevice && String(accDevice).trim())
    || "";

  const clean = String(rawCandidate)
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!clean || clean === "-") {
    return { ...DISNEY_DEVICE_META.other, displayLabel: "ไม่ระบุอุปกรณ์" };
  }

  if (/ทุกอุปกรณ์|all\s*device/i.test(clean)) {
    return { ...DISNEY_DEVICE_META.all, displayLabel: "ทุกอุปกรณ์" };
  }
  if (/(?:สมาร์ททีวี|ทีวี|\btv\b)/i.test(clean) && /(?:pc|คอม)/i.test(clean)) {
    return { ...DISNEY_DEVICE_META.tv, displayLabel: "TV / PC" };
  }
  if (/(?:สมาร์ททีวี|ทีวี|\btv\b)/i.test(clean) && !/มือถือ/i.test(clean)) {
    return { ...DISNEY_DEVICE_META.tv, displayLabel: "สมาร์ททีวี" };
  }
  if (/(?:มือถือ.*(?:แท็บเล็ต|ipad|ไอแพด|pc|คอม)|(?:แท็บเล็ต|ipad|ไอแพด|pc|คอม).*มือถือ)/i.test(clean)) {
    return { ...DISNEY_DEVICE_META.multi_non_tv, displayLabel: "มือถือ/iPad/PC" };
  }
  if (/(?:ไอแพด|ipad|แท็บเล็ต|tablet)/i.test(clean)) {
    return { ...DISNEY_DEVICE_META.ipad, displayLabel: "ไอแพด" };
  }
  if (/(?:คอมพิวเตอร์|คอม|\bpc\b|computer|mac|notebook|laptop)/i.test(clean)) {
    return { ...DISNEY_DEVICE_META.pc, displayLabel: "คอมพิวเตอร์" };
  }
  if (/(?:มือถือ|mobile|phone|iphone|android)/i.test(clean)) {
    return { ...DISNEY_DEVICE_META.mobile, displayLabel: "มือถือ" };
  }
  if (/(?:ทีวี|\btv\b)/i.test(clean)) {
    return { ...DISNEY_DEVICE_META.tv, displayLabel: "สมาร์ททีวี" };
  }
  return { ...DISNEY_DEVICE_META.other, displayLabel: clean.length > 26 ? `${clean.slice(0, 26)}…` : clean };
}

function formatThaiShortDate(rawDate) {
  const d = parseUtcDate(rawDate);
  if (!d) return "-";
  const months = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  return `${d.getDate()} ${months[d.getMonth()]} ${String((d.getFullYear() + 543) % 100).padStart(2, "0")}`;
}

function computeDisneyDeviceAudit() {
  const nowMs = Date.now();
  const disneyAppIds = new Set(
    (state.apps || []).filter(isDisneyAppRecord).map(a => String(a.id))
  );

  // 1. Group Disney+ accounts by master email & keep ONLY master accounts that have a real password
  const rawGroups = new Map();
  (state.accounts || []).forEach(acc => {
    if (!acc) return;
    const isDisney = (acc.app_id && disneyAppIds.has(String(acc.app_id))) || isDisneyAppRecord(acc.app_name);
    if (!isDisney) return;
    const emailRaw = String(acc.email || "").trim();
    const emailKey = emailRaw.toLowerCase();
    if (!emailKey) return;

    if (!rawGroups.has(emailKey)) {
      rawGroups.set(emailKey, {
        emailKey,
        email: emailRaw,
        hasPassword: false,
        screens: [],
        screenIds: new Set(),
        earliestCreatedMs: Infinity,
        latestExpiryMs: null,
        latestExpiryRaw: null,
        hasBroken: false,
        availableScreens: 0,
        usedScreens: 0
      });
    }
    const g = rawGroups.get(emailKey);
    if (hasRealDisneyPassword(acc.password)) g.hasPassword = true;
    g.screens.push(acc);
    if (acc.id) g.screenIds.add(String(acc.id));
    if (acc.status === "broken") g.hasBroken = true;
    else if (acc.status === "available") g.availableScreens += 1;
    else if (acc.status === "used") g.usedScreens += 1;

    const createdD = parseUtcDate(acc.created_at);
    if (createdD && createdD.getTime() < g.earliestCreatedMs) {
      g.earliestCreatedMs = createdD.getTime();
    }
    const expD = parseUtcDate(acc.expiry_date);
    if (expD) {
      const expMs = expD.getTime();
      if (g.latestExpiryMs === null || expMs > g.latestExpiryMs) {
        g.latestExpiryMs = expMs;
        g.latestExpiryRaw = acc.expiry_date;
      }
    }
  });

  // Retain ONLY password-enabled master accounts & index screenId -> group
  const passwordGroups = new Map();
  const screenIdToGroup = new Map();
  const screenById = new Map();
  rawGroups.forEach((g, emailKey) => {
    if (!g.hasPassword) return;
    passwordGroups.set(emailKey, g);
    g.screens.forEach(s => {
      if (s.id) {
        screenIdToGroup.set(String(s.id), g);
        screenById.set(String(s.id), s);
      }
    });
  });

  // 2. Attach non-reverted Disney+ customer bindings in single O(B) pass
  const bindingsByEmail = new Map();
  const boundScreenIds = new Set();

  (state.bindings || []).forEach(b => {
    if (!b || b.reverted) return;
    let targetGroup = null;
    let linkedScreen = null;

    if (b.account_id && screenIdToGroup.has(String(b.account_id))) {
      targetGroup = screenIdToGroup.get(String(b.account_id));
      linkedScreen = screenById.get(String(b.account_id)) || null;
    } else if (isDisneyAppRecord(b.app_name)) {
      const raw = String(b.raw_account_data || "");
      const m = raw.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/i);
      if (m) {
        const emKey = m[0].trim().toLowerCase();
        const candGroup = passwordGroups.get(emKey);
        if (candGroup) {
          const bExp = parseUtcDate(b.expiry_date);
          const cycleOk = !bExp || candGroup.earliestCreatedMs === Infinity || candGroup.earliestCreatedMs <= bExp.getTime();
          if (cycleOk) targetGroup = candGroup;
        }
      }
    }

    if (!targetGroup) return;
    if (linkedScreen && linkedScreen.id) boundScreenIds.add(String(linkedScreen.id));

    const dev = classifyDisneyDevice(b.device_type, b.raw_account_data, b.package_name, linkedScreen?.device_type);
    const custExp = parseUtcDate(b.expiry_date);
    const custExpMs = custExp ? custExp.getTime() : null;
    const isExpired = custExpMs !== null && custExpMs <= nowMs;
    const remDays = custExpMs !== null ? Math.ceil((custExpMs - nowMs) / 86400000) : null;

    let profileName = linkedScreen?.profile_name || "";
    if (!profileName && b.raw_account_data) {
      const pm = String(b.raw_account_data).match(/(?:โปรไฟล์|เข้า\s*จอ|จอหมายเลข|จอ)\s*[:：\-]?\s*([^\s\n\r]+)/i);
      if (pm) profileName = pm[1].startsWith("จอ") ? pm[1] : `จอ ${pm[1]}`;
    }
    let displayId = linkedScreen?.display_id || "";
    if (!displayId && b.raw_account_data) {
      const dm = String(b.raw_account_data).match(/(?:ID\s*(?:จอ|ฌอ)|ID)\s*[:：\-]?\s*#?(\d+)/i);
      if (dm) displayId = dm[1];
    }

    if (!bindingsByEmail.has(targetGroup.emailKey)) bindingsByEmail.set(targetGroup.emailKey, []);
    bindingsByEmail.get(targetGroup.emailKey).push({
      id: b.id,
      customerName: String(b.customer_name || "ไม่ระบุชื่อ").trim(),
      profileName: profileName || "โปรไฟล์",
      displayId: displayId ? String(displayId) : "",
      packageName: String(b.package_name || "").trim(),
      deviceKey: dev.key,
      deviceLabel: dev.displayLabel,
      deviceIcon: dev.icon,
      deviceTone: dev.tone,
      expiryRaw: b.expiry_date || null,
      expiryShort: formatThaiShortDate(b.expiry_date),
      remDays,
      isExpired,
      isExpiringSoon: !isExpired && remDays !== null && remDays <= 3
    });
  });

  // Fallback for legacy used screens with customer_id but no customer_bindings record
  passwordGroups.forEach(g => {
    g.screens.forEach(s => {
      if (s.status !== "used" || !s.customer_id || (s.id && boundScreenIds.has(String(s.id)))) return;
      const dev = classifyDisneyDevice("", "", s.package_name, s.device_type);
      const exp = parseUtcDate(s.expiry_date);
      const expMs = exp ? exp.getTime() : null;
      const isExpired = expMs !== null && expMs <= nowMs;
      const remDays = expMs !== null ? Math.ceil((expMs - nowMs) / 86400000) : null;
      if (!bindingsByEmail.has(g.emailKey)) bindingsByEmail.set(g.emailKey, []);
      bindingsByEmail.get(g.emailKey).push({
        id: `legacy_${s.id}`,
        customerName: String(s.customer_id).trim(),
        profileName: s.profile_name || "โปรไฟล์",
        displayId: s.display_id ? String(s.display_id) : "",
        packageName: String(s.package_name || "").trim(),
        deviceKey: dev.key,
        deviceLabel: dev.displayLabel,
        deviceIcon: dev.icon,
        deviceTone: dev.tone,
        expiryRaw: s.expiry_date || null,
        expiryShort: formatThaiShortDate(s.expiry_date),
        remDays,
        isExpired,
        isExpiringSoon: !isExpired && remDays !== null && remDays <= 3
      });
    });
  });

  // 3. Finalize per-account summaries & global totals
  const globalDeviceCounts = { tv: 0, mobile: 0, ipad: 0, pc: 0, multi_non_tv: 0, all: 0, other: 0 };
  let activeMasterAccounts = 0;
  let expiredMasterAccounts = 0;
  let totalCustomers = 0;
  let accountsWithTv = 0;
  let accountsWithMobile = 0;
  let accountsWithIpad = 0;
  let accountsWithPc = 0;
  let accountsWithMulti = 0;

  const accounts = [];
  passwordGroups.forEach(g => {
    const customers = (bindingsByEmail.get(g.emailKey) || []).sort((a, b) => {
      // TV first, then screen number, then customer name
      const tvDiff = (b.deviceKey === "tv" ? 1 : 0) - (a.deviceKey === "tv" ? 1 : 0);
      if (tvDiff !== 0) return tvDiff;
      const na = parseInt((a.profileName || "").match(/\d+/)?.[0] || "99", 10);
      const nb = parseInt((b.profileName || "").match(/\d+/)?.[0] || "99", 10);
      if (na !== nb) return na - nb;
      return a.customerName.localeCompare(b.customerName, "th");
    });

    const deviceCounts = { tv: 0, mobile: 0, ipad: 0, pc: 0, multi_non_tv: 0, all: 0, other: 0 };
    let expiredCustCount = 0;
    customers.forEach(c => {
      deviceCounts[c.deviceKey] = (deviceCounts[c.deviceKey] || 0) + 1;
      globalDeviceCounts[c.deviceKey] = (globalDeviceCounts[c.deviceKey] || 0) + 1;
      if (c.isExpired) expiredCustCount += 1;
    });

    const masterRemDays = g.latestExpiryMs !== null ? Math.ceil((g.latestExpiryMs - nowMs) / 86400000) : null;
    const isMasterExpired = g.latestExpiryMs !== null && g.latestExpiryMs <= nowMs;
    const isMasterExpiring = !isMasterExpired && masterRemDays !== null && masterRemDays <= 3;
    const masterStatus = g.hasBroken ? "broken" : (isMasterExpired ? "expired" : (isMasterExpiring ? "expiring" : "active"));

    if (isMasterExpired) expiredMasterAccounts += 1;
    else activeMasterAccounts += 1;

    totalCustomers += customers.length;
    if (deviceCounts.tv > 0) accountsWithTv += 1;
    if (deviceCounts.mobile > 0) accountsWithMobile += 1;
    if (deviceCounts.ipad > 0) accountsWithIpad += 1;
    if (deviceCounts.pc > 0) accountsWithPc += 1;
    if (deviceCounts.multi_non_tv > 0 || deviceCounts.all > 0) accountsWithMulti += 1;

    const searchBlob = [
      g.email,
      ...customers.map(c => `${c.customerName} ${c.displayId} ${c.profileName} ${c.deviceLabel} ${c.packageName}`)
    ].join(" ").toLowerCase();

    accounts.push({
      emailKey: g.emailKey,
      email: g.email,
      totalScreens: g.screens.length,
      availableScreens: g.availableScreens,
      usedScreens: g.usedScreens,
      masterExpiryRaw: g.latestExpiryRaw,
      masterExpiryShort: formatThaiShortDate(g.latestExpiryRaw),
      masterRemDays,
      isMasterExpired,
      masterStatus,
      totalCustomers: customers.length,
      expiredCustCount,
      deviceCounts,
      customers,
      searchBlob
    });
  });

  return {
    accounts,
    summary: {
      totalMasterAccounts: accounts.length,
      activeMasterAccounts,
      expiredMasterAccounts,
      totalCustomers,
      accountsWithTv,
      accountsWithMobile,
      accountsWithIpad,
      accountsWithPc,
      accountsWithMulti,
      deviceCounts: globalDeviceCounts
    }
  };
}

function getDisneyDeviceAuditCached() {
  const fp = `${state.lastFingerprint || "init"}::${state.accounts.length}::${state.bindings.length}`;
  if (state._disneyAuditCacheData && state._disneyAuditCacheFp === fp) {
    return state._disneyAuditCacheData;
  }
  const computed = computeDisneyDeviceAudit();
  state._disneyAuditCacheFp = fp;
  state._disneyAuditCacheData = computed;
  return computed;
}

function buildDisneyDeviceMixBarHtml(deviceCounts, total) {
  if (!total || total <= 0) {
    return `<div class="dd-mix-empty-bar"></div>`;
  }
  return DISNEY_DEVICE_ORDER.map(key => {
    const cnt = deviceCounts[key] || 0;
    if (cnt <= 0) return "";
    const pct = Math.max(3, (cnt / total) * 100);
    const meta = DISNEY_DEVICE_META[key];
    return `<div class="dd-mix-seg tone-${meta.tone}" style="flex-basis:${pct.toFixed(2)}%; flex-grow:${cnt};" title="${escapeHtml(meta.label)}: ${cnt} เครื่อง (${Math.round((cnt / total) * 100)}%)"></div>`;
  }).join("");
}

function buildDisneyAccountRosterHtml(acc, highlightQuery = "") {
  if (!acc.customers || acc.customers.length === 0) {
    return `
      <div class="dd-roster-empty">
        <span>ยังไม่มีลูกค้าผูกสิทธิ์ในบัญชีนี้</span>
      </div>
    `;
  }

  return `
    <div class="dd-roster-list">
      ${acc.customers.map(c => {
        const isHit = Boolean(highlightQuery && `${c.customerName} ${c.displayId} ${c.profileName} ${c.deviceLabel}`.toLowerCase().includes(highlightQuery));
        const expText = c.isExpired
          ? `<span class="dd-cust-exp is-expired" title="หมดอายุ ${escapeHtml(c.expiryShort)}">หมดอายุ</span>`
          : (c.remDays !== null
            ? `<span class="dd-cust-exp ${c.isExpiringSoon ? "is-soon" : "is-ok"}" title="หมดอายุ ${escapeHtml(c.expiryShort)}">${c.remDays} วัน</span>`
            : `<span class="dd-cust-exp is-muted">—</span>`);
        const rowTitle = c.packageName ? `${c.customerName} • ${c.packageName}` : c.customerName;

        return `
          <div class="dd-cust-row${isHit ? " is-hit" : ""}${c.isExpired ? " is-expired-row" : ""}" title="${escapeHtml(rowTitle)}">
            <div class="dd-cust-left">
              <span class="dd-prof-col">
                <span class="dd-prof-label">${escapeHtml(c.profileName)}</span>
                ${c.displayId ? `<span class="dd-id-hash">#${escapeHtml(c.displayId)}</span>` : ""}
              </span>
              <span class="dd-cust-name">${escapeHtml(c.customerName)}</span>
            </div>
            <div class="dd-cust-right">
              <span class="dd-dev-tag tone-${escapeHtml(c.deviceTone)}" title="อุปกรณ์: ${escapeHtml(c.deviceLabel)}">
                ${ico(c.deviceIcon, c.deviceTone, 13)}
                <span>${escapeHtml(c.deviceLabel)}</span>
              </span>
              ${expText}
            </div>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

function syncDisneyToggleAllButton(visibleAccounts) {
  const lblEl = document.getElementById("dd-toggle-all-label");
  const btnEl = document.getElementById("btn-dd-toggle-all");
  if (!lblEl || !btnEl) return;
  const allExpanded = visibleAccounts.length > 0 && visibleAccounts.every(a => state.disneyExpandedEmails.has(a.emailKey));
  lblEl.textContent = allExpanded ? "พับทั้งหมด" : "กางทั้งหมด";
  btnEl.classList.toggle("is-expanded-all", allExpanded);
}

function renderDisneyDevicesTab(auditData, opts = {}) {
  const data = auditData || getDisneyDeviceAuditCached();
  const s = data.summary;
  const dc = s.deviceCounts;
  const portableTotal = (dc.mobile || 0) + (dc.ipad || 0) + (dc.pc || 0) + (dc.multi_non_tv || 0) + (dc.all || 0);
  const avgPerAcc = s.totalMasterAccounts > 0 ? (s.totalCustomers / s.totalMasterAccounts).toFixed(1) : "0";

  // 1. Update Executive Summary Strip
  const setText = (id, txt) => {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  };
  const tvPct = s.totalCustomers > 0 ? Math.round(((dc.tv || 0) / s.totalCustomers) * 100) : 0;
  const portablePct = s.totalCustomers > 0 ? Math.round((portableTotal / s.totalCustomers) * 100) : 0;

  setText("dd-kpi-accounts", String(s.totalMasterAccounts));
  setText("dd-kpi-accounts-sub", s.expiredMasterAccounts > 0 ? `ใช้งาน ${s.activeMasterAccounts} · หมดอายุ ${s.expiredMasterAccounts}` : `ใช้งานอยู่ทั้งหมด`);
  setText("dd-kpi-customers", s.totalCustomers.toLocaleString("th-TH"));
  setText("dd-kpi-customers-sub", `เฉลี่ย ${avgPerAcc} / บัญชี`);
  setText("dd-kpi-tv", String(dc.tv || 0));
  setText("dd-kpi-tv-sub", `${tvPct}% · ${s.accountsWithTv} บัญชี`);
  setText("dd-kpi-portable", String(portableTotal));
  setText("dd-kpi-portable-sub", `${portablePct}% · มือถือ ${dc.mobile || 0} · ไอแพด ${dc.ipad || 0}`);

  // 2. Global Device Mix Bar & Minimalist Inline Legend
  const mixBarEl = document.getElementById("dd-global-mix-bar");
  if (mixBarEl) mixBarEl.innerHTML = buildDisneyDeviceMixBarHtml(dc, s.totalCustomers);

  const legendEl = document.getElementById("dd-global-mix-legend");
  if (legendEl) {
    legendEl.innerHTML = DISNEY_DEVICE_ORDER.map(key => {
      const cnt = dc[key] || 0;
      if (cnt <= 0) return "";
      const meta = DISNEY_DEVICE_META[key];
      const pct = s.totalCustomers > 0 ? Math.round((cnt / s.totalCustomers) * 100) : 0;
      const isActive = state.disneyDeviceFilter === meta.filterKey && meta.filterKey !== "all";
      return `
        <button type="button" class="dd-legend-item tone-${meta.tone}${isActive ? " active" : ""}" data-dd-legend-filter="${meta.filterKey}" title="แตะเพื่อกรองเฉพาะ ${escapeHtml(meta.label)}">
          <span class="dd-legend-dot tone-${meta.tone}"></span>
          <span class="dd-legend-name">${escapeHtml(meta.label)}</span>
          <strong class="dd-legend-cnt">${cnt}</strong>
          <span class="dd-legend-pct">${pct}%</span>
        </button>
      `;
    }).join("") || `<span class="dd-legend-empty">ยังไม่มีข้อมูลอุปกรณ์ที่ผูกสิทธิ์</span>`;
  }

  // 3. Filter Chip Counts
  setText("dd-chip-all", String(s.totalMasterAccounts));
  setText("dd-chip-active", String(s.activeMasterAccounts));
  setText("dd-chip-tv", String(s.accountsWithTv));
  setText("dd-chip-mobile", String(s.accountsWithMobile));
  setText("dd-chip-ipad", String(s.accountsWithIpad));
  setText("dd-chip-pc", String(s.accountsWithPc));
  setText("dd-chip-multi", String(s.accountsWithMulti));

  document.querySelectorAll("#dd-filter-chips .dd-fchip").forEach(c => {
    c.classList.toggle("active", c.dataset.ddFilter === state.disneyDeviceFilter);
  });

  // 4. Filter + Search + Sort
  const q = (state.disneyDeviceSearch || "").trim().toLowerCase();
  let list = data.accounts;

  if (state.disneyDeviceFilter === "active_only") {
    list = list.filter(a => !a.isMasterExpired);
  } else if (state.disneyDeviceFilter === "tv") {
    list = list.filter(a => a.deviceCounts.tv > 0);
  } else if (state.disneyDeviceFilter === "mobile") {
    list = list.filter(a => a.deviceCounts.mobile > 0);
  } else if (state.disneyDeviceFilter === "ipad") {
    list = list.filter(a => a.deviceCounts.ipad > 0);
  } else if (state.disneyDeviceFilter === "pc") {
    list = list.filter(a => a.deviceCounts.pc > 0);
  } else if (state.disneyDeviceFilter === "multi") {
    list = list.filter(a => (a.deviceCounts.multi_non_tv + a.deviceCounts.all) > 0);
  }

  if (q) {
    list = list.filter(a => a.searchBlob.includes(q));
  }

  list = [...list].sort((a, b) => {
    // Active master accounts before expired unless explicitly sorting by email
    if (state.disneyDeviceSort !== "email_asc" && a.isMasterExpired !== b.isMasterExpired) {
      return a.isMasterExpired ? 1 : -1;
    }
    if (state.disneyDeviceSort === "tv_desc") {
      return (b.deviceCounts.tv - a.deviceCounts.tv) || (b.totalCustomers - a.totalCustomers) || a.email.localeCompare(b.email);
    }
    if (state.disneyDeviceSort === "customers_desc") {
      return (b.totalCustomers - a.totalCustomers) || (b.deviceCounts.tv - a.deviceCounts.tv) || a.email.localeCompare(b.email);
    }
    if (state.disneyDeviceSort === "expiry_asc") {
      const da = a.masterRemDays === null ? 9999 : a.masterRemDays;
      const db = b.masterRemDays === null ? 9999 : b.masterRemDays;
      return (da - db) || (b.totalCustomers - a.totalCustomers);
    }
    return a.email.localeCompare(b.email);
  });

  disneyCurrentGroupsByEmail = new Map(list.map(a => [a.emailKey, a]));

  const gridEl = document.getElementById("dd-accounts-grid");
  const loadMoreWrap = document.getElementById("dd-load-more-wrap");
  const loadMoreBtn = document.getElementById("btn-dd-load-more");
  if (!gridEl) return;

  if (list.length === 0) {
    gridEl.innerHTML = `
      <div class="glass-card empty-mini dd-empty-card">
        ${ico("devices", "slate", 22)}
        <span>${s.totalMasterAccounts === 0
          ? "ไม่พบบัญชีหลัก Disney+ ที่มีรหัสผ่านในระบบ"
          : "ไม่พบบัญชีหลัก Disney+ ที่ตรงกับตัวกรองหรือคำค้นหา"}</span>
      </div>
    `;
    if (loadMoreWrap) loadMoreWrap.style.display = "none";
    syncDisneyToggleAllButton([]);
    return;
  }

  const visible = list.slice(0, state.disneyRenderLimit);
  const autoExpandForSearch = Boolean(q && q.length >= 2);
  syncDisneyToggleAllButton(visible);

  gridEl.innerHTML = visible.map((acc, idx) => {
    const isExpanded = autoExpandForSearch || state.disneyExpandedEmails.has(acc.emailKey);
    const statusHtml = acc.masterStatus === "broken"
      ? `<span class="dd-status-inline is-expired">${orb("rose")}<span>มีปัญหา</span></span>`
      : (acc.masterStatus === "expired"
        ? `<span class="dd-status-inline is-expired">${orb("rose")}<span>หมดอายุแล้ว</span></span>`
        : (acc.masterStatus === "expiring"
          ? `<span class="dd-status-inline is-expiring">${orb("amber")}<span>เหลือ ${acc.masterRemDays} วัน</span></span>`
          : (acc.masterRemDays !== null
            ? `<span class="dd-status-inline is-active">${orb("emerald")}<span>เหลือ ${acc.masterRemDays} วัน</span></span>`
            : `<span class="dd-status-inline is-active">${orb("sky")}<span>ใช้งานอยู่</span></span>`)));

    const devicePillsHtml = DISNEY_DEVICE_ORDER.map(key => {
      const cnt = acc.deviceCounts[key] || 0;
      if (cnt <= 0) return "";
      const meta = DISNEY_DEVICE_META[key];
      return `
        <span class="dd-summary-dev-tag tone-${meta.tone}">
          ${ico(meta.icon, meta.tone, 12)}
          <span>${escapeHtml(meta.shortLabel)}</span>
          <strong>${cnt}</strong>
        </span>
      `;
    }).join("") || `<span class="dd-summary-dev-tag tone-slate"><span>ยังไม่มีลูกค้าผูก</span></span>`;

    const metaSubText = `${acc.totalCustomers} คน · ${acc.totalScreens} จอ`;
    const metaTitle = acc.masterExpiryShort && acc.masterExpiryShort !== "-"
      ? `หมดอายุบัญชีหลัก: ${acc.masterExpiryShort}`
      : "";

    return `
      <article class="dd-account-card${isExpanded ? " is-expanded" : ""}${acc.isMasterExpired ? " is-master-expired" : ""}${opts.animateEntrance ? " stagger-in" : ""}" style="--stagger-i:${Math.min(idx, 10)};" data-dd-email="${escapeHtml(acc.emailKey)}">
        <button type="button" class="dd-card-head-btn" data-dd-toggle="${escapeHtml(acc.emailKey)}" aria-expanded="${isExpanded ? "true" : "false"}">
          <div class="dd-card-top-row">
            <span class="dd-account-email" title="${escapeHtml(acc.email)}">${escapeHtml(acc.email)}</span>
            <div class="dd-card-right-badges">
              ${statusHtml}
              <span class="dd-chevron-wrap" aria-hidden="true">${ico("chevronDown", "slate", 14)}</span>
            </div>
          </div>

          <div class="dd-card-overview-row">
            <div class="dd-card-dev-pills">
              ${devicePillsHtml}
            </div>
            <span class="dd-card-counts" title="${escapeHtml(metaTitle)}">
              ${metaSubText}${acc.expiredCustCount > 0 ? ` <span class="dd-exp-warn-dot" title="มีลูกค้าหมดอายุค้าง ${acc.expiredCustCount} คน">• ค้าง ${acc.expiredCustCount}</span>` : ""}
            </span>
          </div>

          <div class="dd-card-mix-track" aria-hidden="true">
            ${buildDisneyDeviceMixBarHtml(acc.deviceCounts, acc.totalCustomers)}
          </div>
        </button>

        <div class="dd-card-roster-wrap" data-dd-roster-loaded="${isExpanded ? "1" : "0"}">
          ${isExpanded ? buildDisneyAccountRosterHtml(acc, q) : ""}
        </div>
      </article>
    `;
  }).join("");

  if (loadMoreWrap && loadMoreBtn) {
    if (list.length > visible.length) {
      loadMoreWrap.style.display = "block";
      loadMoreBtn.textContent = `แสดงเพิ่มอีก ${list.length - visible.length} บัญชี (แสดงอยู่ ${visible.length}/${list.length})`;
    } else {
      loadMoreWrap.style.display = "none";
    }
  }
}

function populateOwnerRequestAppSelect(preselectAppId = "") {
  const select = document.getElementById("owner-req-app");
  if (!select) return;
  const currentVal = preselectAppId || select.value;
  select.innerHTML = (state.apps || []).map(a => {
    const label = a.display_name || a.name;
    return `<option value="${escapeHtml(a.id)}">${escapeHtml(label)}</option>`;
  }).join("");
  if (currentVal && Array.from(select.options).some(o => o.value === currentVal)) {
    select.value = currentVal;
  }
  populateOwnerRequestPkgSelect();
}

function populateOwnerRequestPkgSelect() {
  const appId = document.getElementById("owner-req-app")?.value || "";
  const pkgSel = document.getElementById("owner-req-pkg");
  if (!pkgSel) return;
  const pkgs = (state.packages || []).filter(p => p.app_id === appId);
  pkgSel.innerHTML = `<option value="">-- ไม่ระบุแพ็กเกจ / ทั่วไป --</option>` + pkgs.map(p =>
    `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} (${formatBaht(p.price)}฿)</option>`
  ).join("");
}

function openOwnerNewRequestModal(preselectAppId = "") {
  populateOwnerRequestAppSelect(preselectAppId);
  document.getElementById("owner-req-qty").value = "1";
  document.getElementById("owner-req-note").value = "";
  state.ownerNewReqUrgency = "normal";
  document.querySelectorAll("#modal-new-request .qty-chip").forEach(c => c.classList.toggle("active", c.dataset.qty === "1"));
  document.querySelectorAll("#owner-req-urgency-group .urg-chip").forEach(c => c.classList.toggle("active", c.dataset.urgency === "normal"));
  openModal("modal-new-request");
}

function openReplyModal(reqObj) {
  state.replyTargetRequest = reqObj;
  document.getElementById("reply-modal-title").textContent = `อัปเดตคำขอ: ${reqObj.app_name}`;
  document.getElementById("reply-request-summary").innerHTML = `
    <strong>${escapeHtml(reqObj.app_name)}</strong> • ขอเพิ่ม <strong>+${reqObj.quantity} บัญชี</strong>
    ${reqObj.package_name ? `<div style="font-size:12px; color:var(--sky); margin-top:2px;">แพ็กเกจ: ${escapeHtml(reqObj.package_name)}</div>` : ""}
    ${reqObj.note ? `<div style="font-size:12px; color:var(--text-muted); margin-top:4px;">หมายเหตุแอดมิน: ${escapeHtml(reqObj.note)}</div>` : ""}
  `;
  document.getElementById("reply-owner-note").value = reqObj.owner_note || "";
  openModal("modal-reply-request");
}

async function handleRequestStatusAction(reqId, action) {
  const reqObj = state.requests.find(r => r.id === reqId);
  if (!reqObj) return;

  if (action === "reply") {
    openReplyModal(reqObj);
    return;
  }

  const cardEl = document.querySelector(`.req-card[data-req-id="${CSS.escape(reqId)}"]`);
  if (cardEl && action !== "delete") cardEl.classList.add("status-updating");

  try {
    if (action === "processing") {
      await updateOwnerRequestInD1(reqObj, { status: "processing" });
      showToast(`อัปเดต "${reqObj.app_name}" เป็นกำลังจัดหาแล้ว`, "info");
    } else if (action === "fulfill") {
      await updateOwnerRequestInD1(reqObj, { status: "fulfilled", owner_note: reqObj.owner_note || "เติมเข้าคลังเรียบร้อยแล้ว" });
      showToast(`ทำเครื่องหมาย "${reqObj.app_name} (+${reqObj.quantity})" เติมแล้ว!`, "success");
    } else if (action === "reopen") {
      await updateOwnerRequestInD1(reqObj, { status: "pending" });
      showToast(`เปิดคำขอ "${reqObj.app_name}" ใหม่อีกครั้ง`, "info");
    } else if (action === "delete") {
      if (!confirm(`ต้องการลบคำขอ "${reqObj.app_name} (+${reqObj.quantity} บัญชี)" ใช่หรือไม่?`)) return;
      await deleteOwnerRequestInD1(reqObj);
      showToast("ลบรายการคำขอเรียบร้อย", "info");
    }
    await loadAllData(true);
  } catch (err) {
    showToast("ดำเนินการไม่สำเร็จ: " + (err.message || err), "error");
  }
}

async function copyShoppingListSummary() {
  const active = state.requests.filter(r => r.request_type !== "issue" && (r.status === "pending" || r.status === "processing"));
  if (active.length === 0) {
    showToast("ไม่มีรายการคำขอค้างให้คัดลอกครับ", "info");
    return;
  }
  const byApp = new Map();
  active.forEach(r => {
    const key = r.app_name;
    if (!byApp.has(key)) byApp.set(key, { appName: key, qty: 0, details: [] });
    const g = byApp.get(key);
    g.qty += (r.quantity || 1);
    const parts = [`+${r.quantity}`];
    if (r.package_name) parts.push(r.package_name);
    if (r.urgency === "urgent") parts.push("🔥ด่วนมาก");
    if (r.note) parts.push(`(${r.note})`);
    g.details.push(parts.join(" "));
  });

  const nowStr = formatThaiDateTime(new Date());
  let text = `📋 สรุปรายการบัญชีที่ต้องเติม (${nowStr})\n────────────────────\n`;
  let grandTotal = 0;
  Array.from(byApp.values())
    .sort((a, b) => b.qty - a.qty)
    .forEach((g, idx) => {
      grandTotal += g.qty;
      text += `${idx + 1}. ${g.appName}: ${g.qty} บัญชี\n   ↳ ${g.details.join(" | ")}\n`;
    });
  text += `────────────────────\nรวมทั้งหมด ${grandTotal} บัญชี (${active.length} คำขอ)`;

  try {
    await navigator.clipboard.writeText(text);
    showToast("คัดลอกสรุปรายการต้องเติมเรียบร้อย!", "success");
  } catch (e) {
    showToast("คัดลอกไม่สำเร็จ กรุณาลองใหม่", "error");
  }
}

// ============================================================================
// Live Clock & Initialization
// ============================================================================
function startLiveClock() {
  const clockEl = document.getElementById("live-clock-text");
  const tick = () => {
    if (!clockEl) return;
    const now = new Date();
    clockEl.textContent = now.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  };
  tick();
  setInterval(tick, 1000);
}

function bindEvents() {
  // PIN Keypad clicks
  document.getElementById("pin-keypad")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".pin-key");
    if (!btn) return;
    if (btn.dataset.digit !== undefined) {
      handlePinInput(btn.dataset.digit);
    } else if (btn.dataset.action === "backspace") {
      state.enteredPin = state.enteredPin.slice(0, -1);
      updatePinDotsUI(false);
    } else if (btn.dataset.action === "clear") {
      state.enteredPin = "";
      updatePinDotsUI(false);
    }
  });

  // Physical keyboard for PIN Lock
  document.addEventListener("keydown", (e) => {
    if (state.isUnlocked) return;
    if (/^\d$/.test(e.key)) {
      handlePinInput(e.key);
    } else if (e.key === "Backspace") {
      state.enteredPin = state.enteredPin.slice(0, -1);
      updatePinDotsUI(false);
    } else if (e.key === "Escape") {
      state.enteredPin = "";
      updatePinDotsUI(false);
    }
  });

  // Navigation (Desktop + Mobile)
  document.querySelectorAll("#desktop-nav .nav-pill, #mobile-bottom-nav .mnav-btn").forEach(btn => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  // Overview KPI shortcuts
  document.getElementById("kpi-card-stock")?.addEventListener("click", () => switchTab("stock"));
  document.getElementById("kpi-card-requests")?.addEventListener("click", () => switchTab("requests"));
  document.getElementById("btn-jump-requests")?.addEventListener("click", () => switchTab("requests"));

  // Header buttons
  const soundBtn = document.getElementById("btn-toggle-sound");
  const updateSoundBtnUI = () => {
    if (!soundBtn) return;
    soundBtn.classList.toggle("active", state.soundEnabled);
    const span = document.getElementById("sound-icon-span");
    if (span) span.innerHTML = state.soundEnabled ? ico("bell", "amber", 17) : ico("bellOff", "slate", 17);
  };
  updateSoundBtnUI();
  soundBtn?.addEventListener("click", () => {
    unlockAudioEngine();
    state.soundEnabled = !state.soundEnabled;
    localStorage.setItem(LS_SOUND_KEY, String(state.soundEnabled));
    updateSoundBtnUI();
    showToast(state.soundEnabled ? "เปิดเสียงเหรียญตกเมื่อยอดขายเข้าแล้ว" : "ปิดเสียงแจ้งเตือนแล้ว", "info");
    if (state.soundEnabled) playNotificationChime("sale", true);
  });

  document.getElementById("btn-test-coin-sound")?.addEventListener("click", () => {
    unlockAudioEngine();
    playNotificationChime("sale", true);
    showToast("ทดสอบเสียงเหรียญตก (กริ้งๆ)", "success");
  });

  // Unlock persistent AudioContext on first user gesture so background 12s live polls ALWAYS play coin audio
  const handleFirstGestureAudioUnlock = () => {
    unlockAudioEngine();
    document.removeEventListener("pointerdown", handleFirstGestureAudioUnlock);
    document.removeEventListener("touchstart", handleFirstGestureAudioUnlock);
    document.removeEventListener("keydown", handleFirstGestureAudioUnlock);
  };
  document.addEventListener("pointerdown", handleFirstGestureAudioUnlock, { passive: true });
  document.addEventListener("touchstart", handleFirstGestureAudioUnlock, { passive: true });
  document.addEventListener("keydown", handleFirstGestureAudioUnlock, { passive: true });

  // Live relative timestamp ticker every 30s
  setInterval(() => {
    if (!document.hidden && state.isUnlocked) {
      refreshRelativeTimePills();
    }
  }, 30000);

  document.getElementById("btn-manual-refresh")?.addEventListener("click", () => loadAllData(true));
  document.getElementById("btn-lock-now")?.addEventListener("click", lockAppNow);

  document.getElementById("btn-open-settings")?.addEventListener("click", () => {
    document.getElementById("pin-change-current").value = "";
    document.getElementById("pin-change-new").value = "";
    document.getElementById("pin-change-confirm").value = "";
    document.getElementById("setting-low-threshold").value = String(state.lowStockThreshold);
    updateStorageModeBadges();
    openModal("modal-settings");
  });

  // Modal Close Buttons & Overlay Clicks
  document.querySelectorAll("[data-close-modal]").forEach(btn => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll(".modal-overlay").forEach(ov => {
    ov.addEventListener("click", (e) => {
      if (e.target === ov) ov.classList.remove("open");
    });
  });

  // Sales Range Tabs (animated number roll + wave chart rise + holographic sweep)
  document.getElementById("sales-range-tabs")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".range-btn");
    if (!btn) return;
    if (state.salesRange === btn.dataset.range) return;
    state.salesRange = btn.dataset.range;
    state.salesFeedLimit = 30;
    document.querySelectorAll("#sales-range-tabs .range-btn").forEach(b => b.classList.toggle("active", b === btn));
    const stockStats = computeReadyStockStats();
    const activeReqs = state.requests.filter(r => r.request_type !== "issue" && (r.status === "pending" || r.status === "processing"));
    renderOverviewTab(stockStats, activeReqs, { animateEntrance: true });
    triggerElementPulse("hero-revenue-card", "scan-sweep", 850);
  });

  // Overview Sub-Tabs (App Revenue Breakdown vs Live Sales Feed)
  document.getElementById("overview-sub-tabs")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".sub-tab-btn");
    if (!btn) return;
    const sub = btn.dataset.subtab;
    state.overviewSubTab = sub;
    document.querySelectorAll("#overview-sub-tabs .sub-tab-btn").forEach(b => b.classList.toggle("active", b === btn));
    document.getElementById("overview-subpane-apps")?.classList.toggle("active", sub === "apps");
    document.getElementById("overview-subpane-feed")?.classList.toggle("active", sub === "feed");
    const searchEl = document.getElementById("sales-search-input");
    if (searchEl) searchEl.style.display = sub === "feed" ? "block" : "none";

    // Replay sleek staggered entrance on sub-tab switch
    const stats = computeSalesStats(state.bindings, state.apps, state.packages, state.salesRange);
    if (sub === "apps") renderAppRevenueBreakdown(stats, true);
    else renderSalesFeed(stats.items, true);
  });

  // Sales Search & Load More
  document.getElementById("sales-search-input")?.addEventListener("input", (e) => {
    state.salesSearch = e.target.value;
    state.salesFeedLimit = 30;
    const stats = computeSalesStats(state.bindings, state.apps, state.packages, state.salesRange);
    renderSalesFeed(stats.items);
  });
  document.getElementById("btn-sales-load-more")?.addEventListener("click", () => {
    state.salesFeedLimit += 40;
    const stats = computeSalesStats(state.bindings, state.apps, state.packages, state.salesRange);
    renderSalesFeed(stats.items);
  });

  // Stock Filter & Search & Card Actions
  document.getElementById("stock-filter-chips")?.addEventListener("click", (e) => {
    const chip = e.target.closest(".filter-chip");
    if (!chip) return;
    state.stockFilter = chip.dataset.filter;
    document.querySelectorAll("#stock-filter-chips .filter-chip").forEach(c => c.classList.toggle("active", c === chip));
    renderStockTab(computeReadyStockStats(), { animateEntrance: true });
  });
  document.getElementById("stock-search-input")?.addEventListener("input", (e) => {
    state.stockSearch = e.target.value;
    renderStockTab(computeReadyStockStats());
  });
  document.getElementById("stock-apps-grid")?.addEventListener("click", (e) => {
    const pkgToggle = e.target.closest("[data-toggle-pkg-app]");
    if (pkgToggle) {
      const key = pkgToggle.dataset.togglePkgApp;
      if (state.expandedStockPkgIds.has(key)) state.expandedStockPkgIds.delete(key);
      else state.expandedStockPkgIds.add(key);
      renderStockTab(computeReadyStockStats());
      return;
    }
    const reqJump = e.target.closest("[data-jump-req-app]");
    if (reqJump) {
      state.reqAppFilter = reqJump.dataset.jumpReqApp.toLowerCase();
      state.reqStatusFilter = "active";
      switchTab("requests");
      renderAllViews();
      return;
    }
    const createBtn = e.target.closest("[data-create-req-app]");
    if (createBtn) {
      openOwnerNewRequestModal(createBtn.dataset.createReqApp);
    }
  });

  // Broken Accounts Search (Tab 4)
  document.getElementById("broken-search-input")?.addEventListener("input", (e) => {
    state.brokenSearch = e.target.value;
    const stockStats = computeReadyStockStats();
    const issueReqs = state.requests.filter(r => r.request_type === "issue");
    renderIssuesTab(stockStats, issueReqs);
  });

  // Disney+ Password Accounts Device Audit (Tab 5 — Strictly Read-Only)
  document.getElementById("dd-filter-chips")?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-dd-filter]");
    if (!chip) return;
    state.disneyDeviceFilter = chip.dataset.ddFilter || "all";
    state.disneyRenderLimit = 24;
    renderDisneyDevicesTab(getDisneyDeviceAuditCached(), { animateEntrance: true });
  });

  document.getElementById("dd-global-mix-legend")?.addEventListener("click", (e) => {
    const pill = e.target.closest("[data-dd-legend-filter]");
    if (!pill) return;
    const nextFilter = pill.dataset.ddLegendFilter || "all";
    state.disneyDeviceFilter = (state.disneyDeviceFilter === nextFilter && nextFilter !== "all") ? "all" : nextFilter;
    state.disneyRenderLimit = 24;
    renderDisneyDevicesTab(getDisneyDeviceAuditCached(), { animateEntrance: true });
  });

  let ddSearchDebounceTimer = null;
  document.getElementById("dd-search-input")?.addEventListener("input", (e) => {
    const val = e.target.value;
    clearTimeout(ddSearchDebounceTimer);
    ddSearchDebounceTimer = setTimeout(() => {
      state.disneyDeviceSearch = val;
      state.disneyRenderLimit = 24;
      renderDisneyDevicesTab(getDisneyDeviceAuditCached());
    }, 150);
  });

  document.getElementById("dd-sort-select")?.addEventListener("change", (e) => {
    state.disneyDeviceSort = e.target.value || "tv_desc";
    renderDisneyDevicesTab(getDisneyDeviceAuditCached(), { animateEntrance: true });
  });

  document.getElementById("btn-dd-toggle-all")?.addEventListener("click", () => {
    const visibleCards = Array.from(document.querySelectorAll("#dd-accounts-grid .dd-account-card"));
    if (visibleCards.length === 0) return;
    const shouldExpand = visibleCards.some(c => !c.classList.contains("is-expanded"));
    const q = (state.disneyDeviceSearch || "").trim().toLowerCase();
    visibleCards.forEach(card => {
      const emailKey = card.dataset.ddEmail;
      if (!emailKey) return;
      const rosterEl = card.querySelector(".dd-card-roster-wrap");
      const headBtn = card.querySelector(".dd-card-head-btn");
      if (shouldExpand) {
        state.disneyExpandedEmails.add(emailKey);
        if (rosterEl && rosterEl.dataset.ddRosterLoaded !== "1") {
          const accObj = disneyCurrentGroupsByEmail.get(emailKey);
          if (accObj) rosterEl.innerHTML = buildDisneyAccountRosterHtml(accObj, q);
          rosterEl.dataset.ddRosterLoaded = "1";
        }
        card.classList.add("is-expanded");
        headBtn?.setAttribute("aria-expanded", "true");
      } else {
        state.disneyExpandedEmails.delete(emailKey);
        card.classList.remove("is-expanded");
        headBtn?.setAttribute("aria-expanded", "false");
      }
    });
    const visibleModels = visibleCards.map(c => disneyCurrentGroupsByEmail.get(c.dataset.ddEmail)).filter(Boolean);
    syncDisneyToggleAllButton(visibleModels);
  });

  // In-place delegated accordion toggle (zero full-grid DOM rebuild!)
  document.getElementById("dd-accounts-grid")?.addEventListener("click", (e) => {
    const headBtn = e.target.closest("[data-dd-toggle]");
    if (!headBtn) return;
    const emailKey = headBtn.dataset.ddToggle;
    const card = headBtn.closest(".dd-account-card");
    if (!emailKey || !card) return;

    const willExpand = !card.classList.contains("is-expanded");
    const rosterEl = card.querySelector(".dd-card-roster-wrap");
    if (willExpand) {
      state.disneyExpandedEmails.add(emailKey);
      if (rosterEl && rosterEl.dataset.ddRosterLoaded !== "1") {
        const accObj = disneyCurrentGroupsByEmail.get(emailKey);
        const q = (state.disneyDeviceSearch || "").trim().toLowerCase();
        if (accObj) rosterEl.innerHTML = buildDisneyAccountRosterHtml(accObj, q);
        rosterEl.dataset.ddRosterLoaded = "1";
      }
      card.classList.add("is-expanded");
      headBtn.setAttribute("aria-expanded", "true");
    } else {
      state.disneyExpandedEmails.delete(emailKey);
      card.classList.remove("is-expanded");
      headBtn.setAttribute("aria-expanded", "false");
    }
    const visibleModels = Array.from(document.querySelectorAll("#dd-accounts-grid .dd-account-card"))
      .map(c => disneyCurrentGroupsByEmail.get(c.dataset.ddEmail)).filter(Boolean);
    syncDisneyToggleAllButton(visibleModels);
  });

  document.getElementById("btn-dd-load-more")?.addEventListener("click", () => {
    state.disneyRenderLimit += 32;
    renderDisneyDevicesTab(getDisneyDeviceAuditCached());
  });

  // Requests Tab Controls
  document.getElementById("btn-copy-shopping-list")?.addEventListener("click", copyShoppingListSummary);
  document.getElementById("btn-owner-new-request")?.addEventListener("click", () => openOwnerNewRequestModal());

  document.getElementById("req-by-app-summary")?.addEventListener("click", (e) => {
    const card = e.target.closest("[data-filter-req-app]");
    if (!card) return;
    const key = card.dataset.filterReqApp;
    state.reqAppFilter = (state.reqAppFilter === key) ? "" : key;
    const restockReqs = state.requests.filter(r => r.request_type !== "issue");
    const activeReqs = restockReqs.filter(r => r.status === "pending" || r.status === "processing");
    renderRequestsTab(restockReqs, activeReqs);
  });

  document.getElementById("btn-clear-req-app-filter")?.addEventListener("click", () => {
    state.reqAppFilter = "";
    const restockReqs = state.requests.filter(r => r.request_type !== "issue");
    const activeReqs = restockReqs.filter(r => r.status === "pending" || r.status === "processing");
    renderRequestsTab(restockReqs, activeReqs);
  });

  document.getElementById("req-status-chips")?.addEventListener("click", (e) => {
    const chip = e.target.closest(".filter-chip");
    if (!chip) return;
    state.reqStatusFilter = chip.dataset.status;
    document.querySelectorAll("#req-status-chips .filter-chip").forEach(c => c.classList.toggle("active", c === chip));
    const restockReqs = state.requests.filter(r => r.request_type !== "issue");
    const activeReqs = restockReqs.filter(r => r.status === "pending" || r.status === "processing");
    renderRequestsTab(restockReqs, activeReqs);
  });

  document.getElementById("requests-feed-list")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-req-action]");
    if (!btn) return;
    handleRequestStatusAction(btn.dataset.id, btn.dataset.reqAction);
  });

  // Settings: Change PIN
  document.getElementById("btn-save-new-pin")?.addEventListener("click", async () => {
    const cur = (document.getElementById("pin-change-current").value || "").trim();
    const next = (document.getElementById("pin-change-new").value || "").trim();
    const conf = (document.getElementById("pin-change-confirm").value || "").trim();

    if (cur !== state.currentPin) {
      showToast("รหัส PIN ปัจจุบันไม่ถูกต้อง", "error");
      return;
    }
    if (!/^\d{4}$/.test(next)) {
      showToast("รหัส PIN ใหม่ต้องเป็นตัวเลข 4 หลักเท่านั้น", "warning");
      return;
    }
    if (next !== conf) {
      showToast("ยืนยันรหัส PIN ใหม่ไม่ตรงกัน", "warning");
      return;
    }

    const btn = document.getElementById("btn-save-new-pin");
    btn.disabled = true;
    btn.innerHTML = `${ico("hourglass", "", 15)}<span>กำลังบันทึกรหัส PIN...</span>`;

    state.currentPin = next;
    localStorage.setItem(LS_PIN_KEY, next);
    const synced = await saveOwnerSettingsToD1({ pin: next });

    btn.disabled = false;
    btn.innerHTML = `${ico("save", "", 15)}<span>บันทึกรหัส PIN ใหม่ (ซิงก์ทุกอุปกรณ์)</span>`;
    closeModal("modal-settings");
    showToast(synced ? "เปลี่ยนรหัส PIN และซิงก์ขึ้นคลาวด์สำเร็จ!" : "เปลี่ยนรหัส PIN ในเครื่องนี้เรียบร้อยแล้ว", "success");
  });

  // Settings: Save Low Stock Threshold
  document.getElementById("btn-save-threshold")?.addEventListener("click", async () => {
    const val = Math.max(0, parseInt(document.getElementById("setting-low-threshold").value || "2", 10));
    state.lowStockThreshold = val;
    localStorage.setItem(LS_THRESHOLD_KEY, String(val));
    await saveOwnerSettingsToD1({ lowStockThreshold: val });
    renderAllViews();
    showToast(`ตั้งค่าเตือนสต็อกใกล้หมดที่ ≤ ${val} บัญชีเรียบร้อย`, "success");
  });

  // Owner Create Request Modal Controls
  document.getElementById("owner-req-app")?.addEventListener("change", populateOwnerRequestPkgSelect);
  document.querySelectorAll("#modal-new-request .qty-chip").forEach(chip => {
    chip.addEventListener("click", () => {
      document.getElementById("owner-req-qty").value = chip.dataset.qty;
      document.querySelectorAll("#modal-new-request .qty-chip").forEach(c => c.classList.toggle("active", c === chip));
    });
  });
  document.querySelectorAll("#owner-req-urgency-group .urg-chip").forEach(chip => {
    chip.addEventListener("click", () => {
      state.ownerNewReqUrgency = chip.dataset.urgency;
      document.querySelectorAll("#owner-req-urgency-group .urg-chip").forEach(c => c.classList.toggle("active", c === chip));
    });
  });
  document.getElementById("btn-submit-owner-req")?.addEventListener("click", async () => {
    const appId = document.getElementById("owner-req-app").value;
    const appObj = state.apps.find(a => a.id === appId);
    if (!appObj) {
      showToast("กรุณาเลือกแอปพลิเคชัน", "warning");
      return;
    }
    const pkgId = document.getElementById("owner-req-pkg").value;
    const pkgObj = pkgId ? state.packages.find(p => p.id === pkgId) : null;
    const qty = Math.max(1, parseInt(document.getElementById("owner-req-qty").value || "1", 10));
    const note = document.getElementById("owner-req-note").value.trim();

    const btn = document.getElementById("btn-submit-owner-req");
    btn.disabled = true;
    btn.innerHTML = `${ico("hourglass", "", 15)}<span>กำลังบันทึก...</span>`;
    try {
      await createOwnerRequestInD1({
        app_id: appObj.id,
        app_name: appObj.display_name || appObj.name,
        package_id: pkgObj ? pkgObj.id : "",
        package_name: pkgObj ? pkgObj.name : "",
        quantity: qty,
        urgency: state.ownerNewReqUrgency,
        note,
        requested_by: "เจ้าของร้าน",
        source: "owner_dashboard"
      });
      closeModal("modal-new-request");
      showToast(`บันทึกคำขอ ${appObj.display_name || appObj.name} (+${qty} บัญชี) เรียบร้อย!`, "success");
      await loadAllData(true);
    } catch (err) {
      showToast("บันทึกไม่สำเร็จ: " + (err.message || err), "error");
    } finally {
      btn.disabled = false;
      btn.innerHTML = `${ico("send", "", 15)}<span>บันทึกคำขอเติมบัญชี</span>`;
    }
  });

  // Reply / Update Status Modal Controls
  document.querySelectorAll("#modal-reply-request .qr-pill").forEach(pill => {
    pill.addEventListener("click", () => {
      document.getElementById("reply-owner-note").value = pill.dataset.note;
    });
  });

  const submitReplyStatus = async (newStatus) => {
    const target = state.replyTargetRequest;
    if (!target) return;
    const ownerNote = document.getElementById("reply-owner-note").value.trim();
    try {
      await updateOwnerRequestInD1(target, { status: newStatus, owner_note: ownerNote });
      closeModal("modal-reply-request");
      showToast(newStatus === "fulfilled" ? "อัปเดตเป็นเติมแล้วเรียบร้อย!" : "อัปเดตเป็นกำลังจัดหาแล้ว", "success");
      await loadAllData(true);
    } catch (err) {
      showToast("อัปเดตไม่สำเร็จ: " + (err.message || err), "error");
    }
  };
  document.getElementById("btn-confirm-reply-processing")?.addEventListener("click", () => submitReplyStatus("processing"));
  document.getElementById("btn-confirm-reply-fulfilled")?.addEventListener("click", () => submitReplyStatus("fulfilled"));

  // Immediate refresh on tab focus
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.isUnlocked) {
      loadAllData(false);
    }
  });
}

// ============================================================================
// Bootstrap
// ============================================================================
document.addEventListener("DOMContentLoaded", async () => {
  startLiveClock();
  bindEvents();
  await syncOwnerSettingsFromD1();
  if (!checkSavedUnlock()) {
    // Keep locked, wait for PIN
  }
});
