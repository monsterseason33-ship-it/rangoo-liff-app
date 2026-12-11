// ============================================================================
// BOSS Mobile Stock - Lightweight Web App for Admin
// High performance, 1-Tap Copy, Real-time Stock Sync
// ============================================================================

const PRESET_SHOPS = [
  {
    id: "shop_admin",
    name: "ร้านแอดมิน (Cloudflare D1)",
    type: "cloudflare_d1",
    url: "https://winter-boat-b3d1.monsterseason33.workers.dev",
    key: "cloudflare_d1_unlimited"
  },
  {
    id: "shop_rangoo",
    name: "ร้านกู (Cloudflare D1)",
    type: "cloudflare_d1",
    url: "https://winter-boat-b3d1.monsterseason33.workers.dev",
    key: "cloudflare_d1_unlimited"
  }
];

// App State (Default: ร้านแอดมิน Cloudflare D1)
let currentShop = PRESET_SHOPS[0];
let currentView = "stock"; // "stock" | "bindings"
let rawAccounts = [];
let allAccountsList = [];
let rawBindings = [];
let rawApps = [];
let rawPackages = [];

// ----------------------------------------------------------------------------
// Package Sale Status Helpers (D1-synced via packages.details [SALE_OFF] tag)
// ----------------------------------------------------------------------------
const PKG_SALE_OFF_TAG = "[SALE_OFF]";

function isPackageSaleDisabled(pkg) {
  if (!pkg) return false;
  if (pkg.is_active === false || pkg.is_active === 0 || pkg.is_active === "0" || pkg.sale_disabled === true) {
    return true;
  }
  return /\[SALE_OFF\]/i.test(String(pkg.details || ""));
}

function getCleanPackageDetails(details) {
  return String(details || "").replace(/\s*\[SALE_OFF\]\s*/gi, " ").trim();
}

function buildPackageDetailsWithSaleFlag(details, isDisabled) {
  const clean = getCleanPackageDetails(details);
  if (!isDisabled) return clean || null;
  return clean ? `${clean} ${PKG_SALE_OFF_TAG}` : PKG_SALE_OFF_TAG;
}

function getSaleablePackages(pkgs = rawPackages) {
  return (Array.isArray(pkgs) ? pkgs : []).filter(p => !isPackageSaleDisabled(p));
}
let activeAppFilter = "all";
let activeStockStatusFilter = "available"; // "available" (เฉพาะจอว่าง) | "broken" (มีปัญหา) | "all" (ทั้งหมด)
const expandedBrokenCardKeys = new Set(); // Track expanded broken account cards across re-renders
const expandedSharedBindingIds = new Set(); // Track expanded binding cards inside multi-binding shared-profile groups
let searchQuery = "";
let bindingSearchQuery = "";
let activeSearchCategory = "all"; // "all" | "id" | "email" | "password" | "pin" | "customer" | "app"
let bindingFilter = "all"; // "all" | "active" | "expiring" | "expired" | "reverted"
let bindingAppFilter = "all"; // "all" | canonical app key (e.g. "netflix", "disney", "iqiyi", ...)
let bindingDateTarget = "master"; // "master" | "customer"
let bindingDateMode = "none"; // "none" | "exact" | "today" | "tomorrow" | "3days" | "7days"
let bindingDateExactKey = ""; // "YYYY-MM-DD" in local timezone when bindingDateMode === "exact"
let isPasswordHidden = false;
let appGroups = {};
let allAppGroups = {}; // Complete index across allAccountList (available, expired<=24h, broken, used, pending_verify) for guaranteed search lookup
let targetBindingForSwap = null;
let targetBindingForExtend = null;
let targetBindingForEditCreds = null;
let bindingsRenderLimit = 50;
let parsedBatchAccounts = [];

// Performance & Caching Indexes
let accountsByIdMap = new Map();
let brokenEmailsSet = new Set();
let bindingCoSharersMap = new Map();
let cachedBindingMetrics = { total: 0, active: 0, expiring: 0, reverted: 0 };
let hasRenderedStockFeed = false;
let hasRenderedBindingsFeed = false;
let stockFeedDirty = true;
let bindingsFeedDirty = true;

function isDisneyAppObj(appOrName) {
  if (!appOrName) return false;
  if (typeof appOrName === "string") return /disney|hotstar/i.test(appOrName);
  return /disney|hotstar/i.test(appOrName.name || "") || /disney|hotstar/i.test(appOrName.display_name || "");
}

function isNetflixAppObj(appOrName) {
  if (!appOrName) return false;
  if (typeof appOrName === "string") return /netflix/i.test(appOrName);
  return /netflix/i.test(appOrName.name || "") || /netflix/i.test(appOrName.display_name || "");
}

function isFlexibleStockAppObj(appOrName) {
  return isDisneyAppObj(appOrName) || isNetflixAppObj(appOrName);
}

function resolveAppFlagsForBind(appName, appId = null) {
  let appObj = null;
  if (appId && Array.isArray(rawApps)) {
    appObj = rawApps.find(a => String(a.id) === String(appId)) || null;
  }
  const isDisney = isDisneyAppObj(appName) || (appObj ? isDisneyAppObj(appObj) : false);
  const isNetflix = isNetflixAppObj(appName) || (appObj ? isNetflixAppObj(appObj) : false);
  return { isDisney, isNetflix, defaultsToAllDevices: !isDisney && !isNetflix };
}

function isDisneyAccountRecord(acc) {
  if (!acc) return false;
  if (isDisneyAppObj(acc.app_name || "")) return true;
  if (acc.app_id && Array.isArray(rawApps)) {
    const appObj = rawApps.find(a => a.id === acc.app_id);
    if (appObj && isDisneyAppObj(appObj)) return true;
  }
  return false;
}

function isFlexibleStockAccountRecord(acc) {
  if (!acc) return false;
  if (isFlexibleStockAppObj(acc.app_name || "")) return true;
  if (acc.app_id && Array.isArray(rawApps)) {
    const appObj = rawApps.find(a => a.id === acc.app_id);
    if (appObj && isFlexibleStockAppObj(appObj)) return true;
  }
  return false;
}

function generateScreenNumberPin(index1Based = 1, profileName = "") {
  let num = 0;
  if (profileName) {
    const m = String(profileName).match(/(\d+)/);
    if (m) num = parseInt(m[1], 10);
  }
  if (!num || isNaN(num)) {
    num = parseInt(index1Based, 10) || 1;
  }
  const digit = String(Math.abs(num) % 10);
  return digit.repeat(4);
}

function updateAccountsMap() {
  accountsByIdMap.clear();
  if (Array.isArray(allAccountsList)) {
    allAccountsList.forEach(a => {
      if (!a) return;
      if (!a.app_name && a.app_id && Array.isArray(rawApps)) {
        const appObj = rawApps.find(ap => ap.id === a.app_id);
        if (appObj) a.app_name = appObj.display_name || appObj.name || "";
      }
      if (!a.package_name && a.package_id && Array.isArray(rawPackages)) {
        const pkgObj = rawPackages.find(pk => pk.id === a.package_id);
        if (pkgObj) a.package_name = pkgObj.name || "";
      }
      if (a.id) accountsByIdMap.set(a.id, a);
    });
  }
}

// Register Service Worker for PWA (Only on web http / https protocols)
if ('serviceWorker' in navigator && (window.location.protocol === 'http:' || window.location.protocol === 'https:')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(err => console.log('SW failed', err));
  });
}

// ----------------------------------------------------------------------------
// Initialization
// ----------------------------------------------------------------------------
document.addEventListener("DOMContentLoaded", () => {
  loadSavedShop();
  initUIEventListeners();
  initSmartSync();
  loadData();
  syncScriptStudioTemplatesFromD1();
  syncCentralShopSettingsFromD1();
});

function loadSavedShop() {
  const savedId = localStorage.getItem("boss_stock_active_shop_id");
  if (savedId) {
    const found = PRESET_SHOPS.find(s => s.id === savedId);
    if (found) {
      currentShop = found;
    } else {
      currentShop = PRESET_SHOPS[0]; // Default: ร้านแอดมิน (Cloudflare D1)
    }
  } else {
    currentShop = PRESET_SHOPS[0]; // Default: ร้านแอดมิน (Cloudflare D1)
  }
  updateShopBadgeText();
}

function updateShopBadgeText() {
  const badge = document.getElementById("shop-name-badge");
  if (badge) badge.textContent = currentShop.name;
}

function initUIEventListeners() {
  // Mode Tabs Switching
  const tabBtnStock = document.getElementById("tab-btn-stock");
  if (tabBtnStock) {
    tabBtnStock.addEventListener("click", () => switchView("stock"));
  }
  const tabBtnBindings = document.getElementById("tab-btn-bindings");
  if (tabBtnBindings) {
    tabBtnBindings.addEventListener("click", () => switchView("bindings"));
  }

  // Top Search Input (Controls current active view)
  const searchInput = document.getElementById("search-input");
  const searchClear = document.getElementById("search-clear");
  let searchDebounceTimer = null;
  if (searchInput) {
    searchInput.addEventListener("input", (e) => {
      const val = e.target.value.trim();
      if (searchClear) searchClear.style.display = val ? "block" : "none";
      if (!val) {
        activeSearchCategory = "all";
      } else if (val.startsWith("#") && val.length > 1) {
        activeSearchCategory = "id";
      }

      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => {
        if (currentView === "bindings") {
          bindingSearchQuery = val.toLowerCase();
          renderBindingsFeed();
        } else {
          searchQuery = val.toLowerCase();
          renderStockFeed();
        }
      }, 100);
    });
  }
  if (searchClear) {
    searchClear.addEventListener("click", () => {
      if (searchInput) searchInput.value = "";
      searchClear.style.display = "none";
      activeSearchCategory = "all";
      clearTimeout(searchDebounceTimer);
      if (currentView === "bindings") {
        bindingSearchQuery = "";
        renderBindingsFeed();
      } else {
        searchQuery = "";
        renderStockFeed();
      }
    });
  }

  // Smart Search Facets Bar Event Delegation & Desktop Drag Scroll
  const searchFacetsBar = document.getElementById("search-facets-bar");
  if (searchFacetsBar) {
    searchFacetsBar.addEventListener("click", (e) => {
      const pill = e.target.closest(".search-facet-pill");
      if (!pill || !pill.dataset.facet) return;
      haptic();
      activeSearchCategory = pill.dataset.facet;
      if (currentView === "bindings") {
        renderBindingsFeed();
      } else {
        renderStockFeed();
      }
    });
    enableHorizontalDragScroll(searchFacetsBar);
  }

  // Stock Status Filter Buttons (เฉพาะจอว่าง / มีปัญหา / ทั้งหมด)
  document.querySelectorAll(".status-tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      setStockStatusFilter(btn.dataset.statusFilter);
    });
  });

  // Metric Card click to filter available stock
  const metricAvailCard = document.getElementById("stat-screens")?.closest(".metric-card");
  if (metricAvailCard) {
    metricAvailCard.style.cursor = "pointer";
    metricAvailCard.setAttribute("title", "แตะเพื่อกรองดูเฉพาะจอว่าง");
    metricAvailCard.addEventListener("click", () => {
      setStockStatusFilter("available");
    });
  }

  // Interactive Metrics Click to Filter
  const metricInteractiveRow = document.getElementById("bindings-metrics-interactive");
  if (metricInteractiveRow) {
    metricInteractiveRow.addEventListener("click", (e) => {
      const card = e.target.closest(".interactive-metric");
      if (card && card.dataset.filter) {
        haptic();
        setBindingFilter(card.dataset.filter);
      }
    });
  }

  // Random Customer Button (1-Tap instant randomize from database)
  const randomCustBtn = document.getElementById("btn-random-customer");
  if (randomCustBtn) {
    randomCustBtn.addEventListener("click", pickRandomCustomer);
  }

  // Refresh Bindings Button
  const refreshBindBtn = document.getElementById("btn-refresh-bindings");
  if (refreshBindBtn) {
    refreshBindBtn.addEventListener("click", () => {
      haptic();
      showToast("⏳ กำลังรีเฟรชการผูกสิทธิ์...");
      loadData(true);
    });
  }

  // Binding App Filter Chips Event Delegation + Horizontal Drag Scroll
  const bindAppFilterChips = document.getElementById("binding-app-filter-chips");
  if (bindAppFilterChips) {
    bindAppFilterChips.addEventListener("click", (e) => {
      const chip = e.target.closest(".bind-app-chip");
      if (chip && chip.dataset.appKey) {
        haptic();
        setBindingAppFilter(chip.dataset.appKey);
      }
    });
    enableHorizontalDragScroll(bindAppFilterChips);
  }

  const resetBindAppBtn = document.getElementById("btn-reset-binding-app-filter");
  if (resetBindAppBtn) {
    resetBindAppBtn.addEventListener("click", () => {
      haptic();
      setBindingAppFilter("all");
    });
  }

  // Binding Filter Chips Event Delegation
  const bindFilterChips = document.getElementById("binding-filter-chips");
  if (bindFilterChips) {
    bindFilterChips.addEventListener("click", (e) => {
      const chip = e.target.closest(".bind-filter-chip");
      if (chip && chip.dataset.filter) {
        haptic();
        setBindingFilter(chip.dataset.filter);
      }
    });
    enableHorizontalDragScroll(bindFilterChips);
  }

  // Binding Expiry Date Filter Controls (Master Account / Customer Expiry + Thai Calendar)
  const dateTargetSeg = document.getElementById("binding-date-target-seg");
  if (dateTargetSeg) {
    dateTargetSeg.addEventListener("click", (e) => {
      const btn = e.target.closest(".bind-date-target-btn");
      if (btn && btn.dataset.dateTarget) {
        haptic();
        setBindingDateTarget(btn.dataset.dateTarget);
      }
    });
  }

  const btnBindDatePick = document.getElementById("btn-binding-date-pick");
  if (btnBindDatePick) {
    btnBindDatePick.addEventListener("click", () => {
      haptic();
      let initial = new Date();
      if (bindingDateMode === "exact" && bindingDateExactKey) {
        const parts = bindingDateExactKey.split("-").map(Number);
        if (parts.length === 3) initial = new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 0);
      }
      const targetTxt = bindingDateTarget === "master" ? "บัญชีหลัก" : "ลูกค้า";
      openThaiDatePicker({
        initialDate: initial,
        title: `📅 เลือกวันหมดอายุ${targetTxt} (พ.ศ.)`,
        onConfirm: (_valStr, finalDate) => {
          if (finalDate && !isNaN(finalDate.getTime())) {
            setBindingDateFilter("exact", toLocalDateKey(finalDate));
          }
        }
      });
    });
  }

  const btnBindDateClear = document.getElementById("btn-binding-date-clear");
  if (btnBindDateClear) {
    btnBindDateClear.addEventListener("click", () => {
      haptic();
      setBindingDateFilter("none", "");
    });
  }

  const bindDatePresets = document.getElementById("binding-date-presets");
  if (bindDatePresets) {
    bindDatePresets.addEventListener("click", (e) => {
      const btn = e.target.closest(".bind-date-preset-btn");
      if (btn && btn.dataset.datePreset) {
        haptic();
        const preset = btn.dataset.datePreset;
        if (bindingDateMode === preset) {
          setBindingDateFilter("none", "");
        } else {
          setBindingDateFilter(preset, "");
        }
      }
    });
  }

  // Floating Scroll-to-Top Button
  const scrollTopBtn = document.getElementById("btn-scroll-to-top");
  if (scrollTopBtn) {
    const syncScrollTopVisibility = () => {
      const y = window.scrollY || document.documentElement.scrollTop || 0;
      scrollTopBtn.classList.toggle("visible", y >= 260);
      scrollTopBtn.classList.toggle("in-bindings-view", currentView === "bindings");
    };
    window.addEventListener("scroll", syncScrollTopVisibility, { passive: true });
    scrollTopBtn.addEventListener("click", () => {
      haptic();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    syncScrollTopVisibility();
  }

  // Refresh
  const refreshBtn = document.getElementById("btn-refresh");
  if (refreshBtn) {
    refreshBtn.addEventListener("click", () => {
      haptic();
      showToast("⏳ กำลังโหลดข้อมูลล่าสุด...");
      loadData(true);
    });
  }

  // Password toggle
  const pwdToggle = document.getElementById("btn-toggle-pwd");
  if (pwdToggle) {
    pwdToggle.addEventListener("click", () => {
      haptic();
      isPasswordHidden = !isPasswordHidden;
      pwdToggle.textContent = isPasswordHidden ? "👁️ แสดงรหัส" : "🙈 ซ่อนรหัส";
      renderStockFeed();
    });
  }

  // Bottom action: Copy all
  const copyAllBtn = document.getElementById("btn-copy-all-stock");
  if (copyAllBtn) {
    copyAllBtn.addEventListener("click", copyAllStockScript);
  }

  // Modal shop switch
  const shopBadgeBtn = document.getElementById("shop-badge-btn");
  if (shopBadgeBtn) {
    shopBadgeBtn.addEventListener("click", openShopModal);
  }

  // Stock Form Toggle Listeners
  const toggleStockFormBtn = document.getElementById("btn-toggle-stock-form");
  if (toggleStockFormBtn) {
    toggleStockFormBtn.addEventListener("click", () => toggleStockForm());
  }
  const cleanupExpiredBtn = document.getElementById("btn-open-cleanup-expired-modal");
  if (cleanupExpiredBtn) {
    cleanupExpiredBtn.addEventListener("click", () => {
      haptic();
      openCleanupExpiredAccountsModal();
    });
  }
  const scriptStudioBtn = document.getElementById("btn-open-script-studio");
  if (scriptStudioBtn) {
    scriptStudioBtn.addEventListener("click", () => {
      haptic();
      openScriptStudioModal();
    });
  }
  const deviceConfigBtn = document.getElementById("btn-open-device-config-modal");
  if (deviceConfigBtn) {
    deviceConfigBtn.addEventListener("click", () => {
      haptic();
      openDeliveryDeviceConfigModal(activeAppFilter !== "all" ? activeAppFilter : null, null);
    });
  }
  const sendBindDevCfgBtn = document.getElementById("btn-send-bind-open-device-config");
  if (sendBindDevCfgBtn) {
    sendBindDevCfgBtn.addEventListener("click", () => {
      haptic();
      const ctxAppId = currentSendBindContext ? currentSendBindContext.appId : null;
      const ctxPkgId = (currentSendBindContext && currentSendBindContext.selectedPkgId && currentSendBindContext.selectedPkgId !== "__CUSTOM__")
        ? currentSendBindContext.selectedPkgId
        : null;
      openDeliveryDeviceConfigModal(ctxAppId, ctxPkgId);
    });
  }
  const toggleStockFormHeaderBtn = document.getElementById("btn-toggle-stock-form-header");
  if (toggleStockFormHeaderBtn) {
    toggleStockFormHeaderBtn.addEventListener("click", () => toggleStockForm());
  }
  const closeFormPanelBtn = document.getElementById("btn-close-form-panel");
  if (closeFormPanelBtn) {
    closeFormPanelBtn.addEventListener("click", () => toggleStockForm(false));
  }
  const cancelAccBtn = document.getElementById("btn-cancel-account");
  if (cancelAccBtn) {
    cancelAccBtn.addEventListener("click", () => toggleStockForm(false));
  }

  // Initialize Stock Form Event Listeners
  initStockFormEventListeners();

  // Initialize Troubleshooting Modals Listeners
  initTroubleshootingModalListeners();

  // Global event delegation for any .expiry-cal-btn or datepicker trigger
  document.body.addEventListener("click", (e) => {
    const calBtn = e.target.closest(".expiry-cal-btn");
    if (calBtn) {
      const trigger = calBtn.closest("#acc-expiry-trigger, #edit-creds-expiry-trigger, #batch-master-expiry-trigger, #send-bind-expiry-trigger, .multi-acc-expiry-trigger");
      if (trigger) return; // Managed by specific trigger listener
      const wrapper = calBtn.closest(".acc-expiry-input-wrapper");
      if (wrapper) {
        const input = wrapper.querySelector("input[type='datetime-local'], input[type='text'], input[type='hidden']");
        const text = wrapper.querySelector("span");
        openThaiDatePicker({
          inputEl: input,
          textEl: text,
          title: "📆 เลือกวันหมดอายุ (พ.ศ.)"
        });
      }
    }
  });

  // Chips Event Delegation (App filters + Long-Press / Right-Click Quick Actions + Smart Edge Fade + Keyboard)
  const chipsContainer = document.getElementById("chips-container");
  if (chipsContainer) {
    let chipLongPressTimer = null;
    let chipLongPressFired = false;

    chipsContainer.addEventListener("click", (e) => {
      if (chipLongPressFired) {
        chipLongPressFired = false;
        e.preventDefault();
        return;
      }
      const chip = e.target.closest(".chip-btn");
      if (!chip || !chip.dataset.appId) return;

      if (chip.classList.contains("out-of-stock")) {
        openAddStockForApp(chip.dataset.appId);
        return;
      }
      selectChip(chip.dataset.appId);
    });

    // Desktop Right-Click Quick Menu
    chipsContainer.addEventListener("contextmenu", (e) => {
      const chip = e.target.closest(".chip-btn");
      if (!chip || !chip.dataset.appId || chip.dataset.appId === "all") return;
      e.preventDefault();
      haptic();
      openChipQuickActionMenu(chip.dataset.appId, chip, e.clientX, e.clientY);
    });

    // Mobile Long-Press Quick Menu (~450ms)
    chipsContainer.addEventListener("touchstart", (e) => {
      const chip = e.target.closest(".chip-btn");
      if (!chip || !chip.dataset.appId || chip.dataset.appId === "all") return;
      chipLongPressFired = false;
      clearTimeout(chipLongPressTimer);
      const touch = e.touches[0];
      chipLongPressTimer = setTimeout(() => {
        chipLongPressFired = true;
        haptic();
        openChipQuickActionMenu(chip.dataset.appId, chip, touch ? touch.clientX : null, touch ? touch.clientY : null);
      }, 450);
    }, { passive: true });

    const cancelChipLongPress = () => clearTimeout(chipLongPressTimer);
    chipsContainer.addEventListener("touchmove", cancelChipLongPress, { passive: true });
    chipsContainer.addEventListener("touchend", cancelChipLongPress, { passive: true });
    chipsContainer.addEventListener("touchcancel", cancelChipLongPress, { passive: true });

    // Smart Edge Fade Updater
    chipsContainer.addEventListener("scroll", () => updateChipsEdgeFade(chipsContainer), { passive: true });
    window.addEventListener("resize", () => updateChipsEdgeFade(chipsContainer));

    enableHorizontalDragScroll(chipsContainer);
  }

  // Desktop Keyboard Shortcuts for App Chips (0 = All, 1-9 = Apps, ArrowLeft / ArrowRight = Cycle)
  document.addEventListener("keydown", (e) => {
    if (currentView !== "stock") return;
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target && e.target.isContentEditable)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // Ignore when any modal/overlay is open
    if (hasAnyVisibleModal()) return;

    const chipsBar = document.getElementById("chips-container");
    if (!chipsBar) return;
    const selectableChips = Array.from(chipsBar.querySelectorAll(".chip-btn:not(.out-of-stock)"));
    if (selectableChips.length <= 1) return;

    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const curIdx = selectableChips.findIndex(c => c.classList.contains("active"));
      const nextIdx = e.key === "ArrowRight"
        ? (curIdx + 1) % selectableChips.length
        : (curIdx - 1 + selectableChips.length) % selectableChips.length;
      const targetId = selectableChips[nextIdx]?.dataset.appId;
      if (targetId) selectChip(targetId);
    } else if (/^[0-9]$/.test(e.key)) {
      const idx = parseInt(e.key, 10);
      if (idx < selectableChips.length) {
        const targetId = selectableChips[idx]?.dataset.appId;
        if (targetId) selectChip(targetId);
      }
    }
  });

  // Desktop Mouse Drag & Wheel Scroll for Quick Tools Carousel & Binding Filter Chips
  const toolCarousel = document.getElementById("tool-pills-carousel");
  if (toolCarousel) enableHorizontalDragScroll(toolCarousel);
  if (bindFilterChips) enableHorizontalDragScroll(bindFilterChips);

  // Stock Feed Event Delegation (100% CSP compliant)
  const feed = document.getElementById("stock-feed");
  if (feed) {
    feed.addEventListener("click", (e) => {
      // -1. Toggle Collapsed/Expanded Broken Account Card
      const brokenSummaryBtn = e.target.closest(".broken-card-summary");
      if (brokenSummaryBtn && !e.target.closest(".btn-toggle-group-broken, .btn-send-group-pending-verify, [data-copy-val]")) {
        e.stopPropagation();
        const card = brokenSummaryBtn.closest(".account-card.broken-collapsible");
        if (card) {
          haptic();
          const isExpanded = card.classList.toggle("is-expanded");
          brokenSummaryBtn.setAttribute("aria-expanded", isExpanded ? "true" : "false");
          const labelEl = brokenSummaryBtn.querySelector(".broken-expand-label");
          if (labelEl) {
            labelEl.textContent = isExpanded ? "พับเก็บ" : "ดูรายละเอียด";
          }
          const collapseKey = card.dataset.collapseKey;
          if (collapseKey) {
            if (isExpanded) {
              expandedBrokenCardKeys.add(collapseKey);
            } else {
              expandedBrokenCardKeys.delete(collapseKey);
            }
          }
        }
        return;
      }

      // 0. Open Package Picker Modal (Group level or Account level)
      const pkgBtn = e.target.closest(".btn-open-pkg-picker");
      if (pkgBtn) {
        e.stopPropagation();
        const groupKey = pkgBtn.dataset.groupKey;
        const email = pkgBtn.dataset.email || null;
        openChangePackageModal(groupKey, email);
        return;
      }

      // 1. Send single screen (Phase 1: Open Send & Bind Modal with Auto-Rename Customer Generator)
      const sendBtn = e.target.closest(".btn-screen-send");
      if (sendBtn) {
        e.stopPropagation();
        openSendBindModal(sendBtn.dataset, sendBtn);
        return;
      }

      // 1.1 Edit single screen in stock account
      const screenEditBtn = e.target.closest(".btn-screen-edit");
      if (screenEditBtn) {
        e.stopPropagation();
        openEditStockAccountModal(screenEditBtn.dataset.groupKey, screenEditBtn.dataset.emailKey, screenEditBtn.dataset.accountId);
        return;
      }

      // 1.2 Edit full stock account / password
      const accEditBtn = e.target.closest(".btn-edit-account-all, .btn-mini-edit-acc-pw");
      if (accEditBtn) {
        e.stopPropagation();
        openEditStockAccountModal(accEditBtn.dataset.groupKey, accEditBtn.dataset.emailKey, null);
        return;
      }

      // 1.25 Delete entire stock account group
      const delAccBtn = e.target.closest(".btn-delete-account-group");
      if (delAccBtn) {
        e.stopPropagation();
        openDeleteAccountModal(delAccBtn.dataset.groupKey, delAccBtn.dataset.emailKey);
        return;
      }

      // 2. Copy entire app stock
      const copyAppBtn = e.target.closest(".group-copy-app-btn");
      if (copyAppBtn) {
        e.stopPropagation();
        copyAppStockScript(copyAppBtn.dataset.appId);
        return;
      }

      // 2.05 Open Disney Wizard from group card header
      const disneyBtn = e.target.closest(".group-disney-btn");
      if (disneyBtn) {
        e.stopPropagation();
        openDisneyOverlayWizard(disneyBtn.dataset.appId);
        return;
      }

      // 2.06 Open Smart Fetch Modal from group card header
      const smartFetchBtn = e.target.closest(".group-smart-fetch-btn");
      if (smartFetchBtn) {
        e.stopPropagation();
        openSmartFetchModal(smartFetchBtn.dataset.appId);
        return;
      }

      // 2.1 Quick Copy Normal Sales Script (1-Tap from card header)
      const salesBtn = e.target.closest(".group-sales-btn");
      if (salesBtn) {
        e.stopPropagation();
        handleQuickCopySalesScript(salesBtn.dataset.appId, salesBtn);
        return;
      }

      // 2.2 Toggle Group Broken or Open Resolve Broken Modal
      const brokenToggleBtn = e.target.closest(".btn-toggle-group-broken");
      if (brokenToggleBtn) {
        e.stopPropagation();
        const email = brokenToggleBtn.dataset.email;
        const appId = brokenToggleBtn.dataset.appId;
        const isBroken = brokenToggleBtn.classList.contains("active");
        handleToggleGroupBroken(email, appId, isBroken);
        return;
      }

      // 2.25 Send Account Group Back to Pending Verification Queue (รอตรวจเช็ค)
      const pendingVerifyBtn = e.target.closest(".btn-send-group-pending-verify");
      if (pendingVerifyBtn) {
        e.stopPropagation();
        const email = pendingVerifyBtn.dataset.email;
        const appId = pendingVerifyBtn.dataset.appId;
        handleSendGroupToPendingVerify(email, appId, pendingVerifyBtn);
        return;
      }

      // 3. Copy account script
      const copyAccBtn = e.target.closest(".btn-copy-account-script");
      if (copyAccBtn) {
        e.stopPropagation();
        copyAccountScript(copyAccBtn.dataset.groupKey, copyAccBtn.dataset.emailKey, copyAccBtn);
        return;
      }

      // 4. Inline toggle password
      const pwdToggleBtn = e.target.closest(".btn-inline-pwd-toggle");
      if (pwdToggleBtn) {
        e.stopPropagation();
        toggleInlinePwd(pwdToggleBtn);
        return;
      }

      // 5. Copy single value (from mini copy button or capsule or screen ID tag)
      const copyValTarget = e.target.closest("[data-copy-val]");
      if (copyValTarget) {
        e.stopPropagation();
        const val = copyValTarget.dataset.copyVal;
        const label = copyValTarget.dataset.copyLabel || "ข้อมูล";
        const animBtn = copyValTarget.querySelector(".btn-mini-copy") || copyValTarget;
        copySingleValue(val, label, animBtn);
        return;
      }
    });
  }

  // Modal shop switch & close events
  const shopOverlay = document.getElementById("shop-modal-overlay");
  if (shopOverlay) {
    shopOverlay.addEventListener("click", (e) => {
      if (e.target === shopOverlay) closeShopModal();
    });
  }
  const closeShopBtn = document.getElementById("btn-close-shop-modal");
  if (closeShopBtn) {
    closeShopBtn.addEventListener("click", closeShopModal);
  }
  const shopListContainer = document.getElementById("shop-list-container");
  if (shopListContainer) {
    shopListContainer.addEventListener("click", (e) => {
      const itemBtn = e.target.closest(".shop-item-btn");
      if (itemBtn && itemBtn.dataset.shopId) {
        selectShop(itemBtn.dataset.shopId);
      }
    });
  }

  // Package Picker Modal Listeners
  const closePkgModalBtn = document.getElementById("btn-close-change-pkg-modal");
  if (closePkgModalBtn) {
    closePkgModalBtn.addEventListener("click", closeChangePackageModal);
  }
  const changePkgModalOverlay = document.getElementById("modal-change-package");
  if (changePkgModalOverlay) {
    changePkgModalOverlay.addEventListener("click", (e) => {
      if (e.target === changePkgModalOverlay) closeChangePackageModal();
    });
  }
  const pkgListContainer = document.getElementById("change-pkg-list-container");
  if (pkgListContainer) {
    pkgListContainer.addEventListener("click", (e) => {
      const card = e.target.closest(".pkg-picker-card");
      if (card && card.dataset.pkgId) {
        const rawPkgId = card.dataset.pkgId;
        if (rawPkgId === "__UNASSIGNED__") {
          if (confirm(`คุณต้องการปรับเป็น "รอกำหนดประเภทแพ็กเกจ" (ล้างแพ็กเกจออก โดยคงจำนวนจอเดิมไว้) ใช่หรือไม่?`)) {
            applyPackageChange(null, "รอกำหนดประเภทแพ็กเกจ", null);
          }
          return;
        }
        const pkgId = rawPkgId;
        const pkgName = card.dataset.pkgName;
        const pkgScreens = parseInt(card.dataset.pkgScreens, 10) || 1;

        if (confirm(`คุณต้องการเปลี่ยนแพ็กเกจเป็น "${pkgName}" (${pkgScreens} จอ) ใช่หรือไม่?\n\n(ระบบจะเปลี่ยนแพ็กเกจและปรับเพิ่ม/ลดจำนวนจอให้มี ${pkgScreens} จอตามที่ตั้งค่าไว้ในแพ็กเกจโดยอัตโนมัติ)`)) {
          applyPackageChange(pkgId, pkgName, pkgScreens);
        }
      }
    });
  }

  // Phase 1: Send & Bind Modal Listeners
  const closeSendBindBtn = document.getElementById("btn-close-send-bind-modal");
  if (closeSendBindBtn) closeSendBindBtn.addEventListener("click", closeSendBindModal);

  const modalSendBind = document.getElementById("modal-send-bind-screen");
  if (modalSendBind) {
    modalSendBind.addEventListener("click", (e) => {
      if (e.target === modalSendBind) closeSendBindModal();
    });
  }

  const btnRandomName = document.getElementById("btn-send-bind-random-name");
  if (btnRandomName) btnRandomName.addEventListener("click", executeRandomizeCustomerName);

  const btnCopyName = document.getElementById("btn-send-bind-copy-name");
  if (btnCopyName) btnCopyName.addEventListener("click", executeCopyCustomerName);

  const nameInputEl = document.getElementById("send-bind-customer-name");
  if (nameInputEl) {
    nameInputEl.addEventListener("input", (e) => {
      updateCustomerNameStatusDisplay(e.target.value);
    });
    nameInputEl.addEventListener("change", (e) => {
      updateCustomerNameStatusDisplay(e.target.value);
    });
    nameInputEl.addEventListener("paste", (e) => {
      handleOcrCustomerNamePaste(e, nameInputEl, updateCustomerNameStatusDisplay);
    });
  }

  const sendBindPkgSelect = document.getElementById("send-bind-pkg-select");
  if (sendBindPkgSelect) {
    sendBindPkgSelect.addEventListener("change", (e) => {
      haptic();
      applySendBindSelectedPackage(e.target.value, { syncFields: true });
    });
  }

  const sendBindPkgChips = document.getElementById("send-bind-pkg-chips");
  if (sendBindPkgChips) {
    sendBindPkgChips.addEventListener("click", (e) => {
      const chip = e.target.closest(".btn-send-bind-pkg-chip");
      if (!chip) return;
      haptic();
      const pkgId = chip.dataset.pkgId || "__CUSTOM__";
      applySendBindSelectedPackage(pkgId, { syncFields: true });
    });
  }

  const daysInputEl = document.getElementById("send-bind-days");
  if (daysInputEl) {
    daysInputEl.addEventListener("input", (e) => {
      updateQuickDayChips(e.target.value);
      syncSendBindExpiryFromDays(e.target.value);
      syncSendBindPackageForDaysAndDevice(e.target.value, document.getElementById("send-bind-device")?.value);
    });
  }

  document.querySelectorAll(".btn-quick-day-chip").forEach(chip => {
    chip.addEventListener("click", () => {
      haptic();
      const d = chip.dataset.days;
      if (daysInputEl) daysInputEl.value = d;
      updateQuickDayChips(d);
      syncSendBindExpiryFromDays(d);
      syncSendBindPackageForDaysAndDevice(d, document.getElementById("send-bind-device")?.value);
    });
  });

  const sendBindExpTrigger = document.getElementById("send-bind-expiry-trigger");
  if (sendBindExpTrigger) {
    sendBindExpTrigger.addEventListener("click", () => {
      const expInput = document.getElementById("send-bind-expiry");
      const expText = document.getElementById("send-bind-expiry-text");
      openThaiDatePicker({
        inputEl: expInput,
        textEl: expText,
        title: "📆 เลือกวันหมดอายุลูกค้า (พ.ศ.)",
        onConfirm: (_valStr, finalDate) => {
          if (finalDate && !isNaN(finalDate.getTime())) {
            const todayMid = new Date();
            todayMid.setHours(0, 0, 0, 0);
            const targetMid = new Date(finalDate.getFullYear(), finalDate.getMonth(), finalDate.getDate());
            const computedDays = Math.max(1, Math.round((targetMid.getTime() - todayMid.getTime()) / 86400000) + 1);
            if (daysInputEl) daysInputEl.value = computedDays;
            updateQuickDayChips(computedDays);
            syncSendBindPackageForDaysAndDevice(computedDays, document.getElementById("send-bind-device")?.value);
          }
        }
      });
    });
  }

  // Device Selection Chips for Send-Bind Modal (event delegation for dynamic Disney+ / standard options)
  const sendBindChipsContainer = document.getElementById("send-bind-device-chips");
  if (sendBindChipsContainer) {
    sendBindChipsContainer.addEventListener("click", (e) => {
      const chip = e.target.closest(".btn-device-chip");
      if (!chip) return;
      haptic();
      const dev = chip.dataset.device;
      const deviceSelect = document.getElementById("send-bind-device");
      if (deviceSelect && dev) {
        deviceSelect.value = dev;
        updateSendBindDeviceUI(dev);
        deviceSelect.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
  }

  const deviceSelect = document.getElementById("send-bind-device");
  if (deviceSelect) {
    deviceSelect.addEventListener("change", () => {
      updateSendBindDeviceUI(deviceSelect.value);
      syncSendBindPackageForDaysAndDevice(document.getElementById("send-bind-days")?.value, deviceSelect.value);
    });
  }

  const btnConfirmSendBind = document.getElementById("btn-confirm-send-bind");
  if (btnConfirmSendBind) btnConfirmSendBind.addEventListener("click", executeConfirmSendBind);

  const btnSendBindCopyOnly = document.getElementById("btn-send-bind-copy-only");
  if (btnSendBindCopyOnly) btnSendBindCopyOnly.addEventListener("click", executeSendBindCopyOnly);

  // Smart Fetch Modal Event Listeners
  const btnOpenSmartFetch = document.getElementById("btn-open-smart-fetch-modal");
  if (btnOpenSmartFetch) {
    btnOpenSmartFetch.addEventListener("click", () => openSmartFetchModal());
  }

  const btnCloseSmartFetch = document.getElementById("btn-close-smart-fetch-modal");
  if (btnCloseSmartFetch) {
    btnCloseSmartFetch.addEventListener("click", closeSmartFetchModal);
  }

  const modalSmartFetch = document.getElementById("modal-smart-fetch");
  if (modalSmartFetch) {
    modalSmartFetch.addEventListener("click", (e) => {
      if (e.target === modalSmartFetch) closeSmartFetchModal();
    });
  }

  // Recent Messages & Multi-App Upsell Modal (div#recent-msg-modal-overlay.recent-msg-modal-overlay.open)
  const btnOpenRecentMsgModal = document.getElementById("btn-open-recent-msg-modal");
  if (btnOpenRecentMsgModal) {
    btnOpenRecentMsgModal.addEventListener("click", () => {
      haptic();
      openRecentMessagesModal("multi");
    });
  }

  const btnCloseRecentMsgModal = document.getElementById("btn-close-recent-msg-modal");
  if (btnCloseRecentMsgModal) {
    btnCloseRecentMsgModal.addEventListener("click", () => {
      haptic();
      closeRecentMessagesModal();
    });
  }

  const recentMsgOverlay = document.getElementById("recent-msg-modal-overlay");
  if (recentMsgOverlay) {
    recentMsgOverlay.addEventListener("click", (e) => {
      if (e.target === recentMsgOverlay) {
        haptic();
        closeRecentMessagesModal();
      }
    });

    recentMsgOverlay.querySelectorAll(".recent-msg-modal-tab-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        haptic();
        const tab = btn.getAttribute("data-tab");
        currentRecentMessagesTab = tab;
        recentMsgOverlay.querySelectorAll(".recent-msg-modal-tab-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        renderRecentMessagesModalContent();
      });
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (closeTopmostModal()) {
      e.preventDefault();
    }
  });

  const btnSmartFetchRandomName = document.getElementById("btn-smart-fetch-random-name");
  if (btnSmartFetchRandomName) {
    btnSmartFetchRandomName.addEventListener("click", executeSmartFetchRandomName);
  }

  const btnSmartFetchCopyName = document.getElementById("btn-smart-fetch-copy-name");
  if (btnSmartFetchCopyName) {
    btnSmartFetchCopyName.addEventListener("click", executeSmartFetchCopyName);
  }

  const smartFetchNameInput = document.getElementById("smart-fetch-customer-name");
  if (smartFetchNameInput) {
    smartFetchNameInput.addEventListener("input", (e) => {
      updateSmartFetchCustomerNameStatus(e.target.value);
    });
    smartFetchNameInput.addEventListener("change", (e) => {
      updateSmartFetchCustomerNameStatus(e.target.value);
    });
    smartFetchNameInput.addEventListener("paste", (e) => {
      handleOcrCustomerNamePaste(e, smartFetchNameInput, updateSmartFetchCustomerNameStatus);
    });
  }

  const smartFetchDaysInput = document.getElementById("smart-fetch-days");
  if (smartFetchDaysInput) {
    smartFetchDaysInput.addEventListener("input", (e) => {
      updateSmartFetchQuickDayChips(e.target.value);
      updateSmartFetchModalCandidates({ preserveDevice: true });
    });
  }

  const smartFetchQuickDayChips = document.getElementById("smart-fetch-quick-day-chips");
  if (smartFetchQuickDayChips) {
    smartFetchQuickDayChips.querySelectorAll(".btn-quick-day-chip").forEach(chip => {
      chip.addEventListener("click", () => {
        haptic();
        const d = chip.dataset.days;
        if (smartFetchDaysInput) smartFetchDaysInput.value = d;
        updateSmartFetchQuickDayChips(d);
        updateSmartFetchModalCandidates({ preserveDevice: true });
      });
    });
  }

  const smartFetchDeviceChips = document.getElementById("smart-fetch-device-chips");
  if (smartFetchDeviceChips) {
    smartFetchDeviceChips.addEventListener("click", (e) => {
      const chip = e.target.closest(".btn-device-chip");
      if (!chip) return;
      haptic();
      const dev = chip.dataset.device;
      if (dev) updateSmartFetchDeviceUI(dev);
    });
  }

  const btnSmartFetchConfirm = document.getElementById("btn-smart-fetch-confirm");
  if (btnSmartFetchConfirm) {
    btnSmartFetchConfirm.addEventListener("click", () => executeConfirmSmartFetch(false));
  }

  const btnSmartFetchCopyOnly = document.getElementById("btn-smart-fetch-copy-only");
  if (btnSmartFetchCopyOnly) {
    btnSmartFetchCopyOnly.addEventListener("click", () => executeConfirmSmartFetch(true));
  }

  // Sales Script Modal Event Listeners
  const btnOpenSales = document.getElementById("btn-open-sales-modal");
  if (btnOpenSales) {
    btnOpenSales.addEventListener("click", () => openSalesScriptModal());
  }

  const btnCloseSales = document.getElementById("btn-close-sales-modal");
  if (btnCloseSales) {
    btnCloseSales.addEventListener("click", closeSalesScriptModal);
  }

  const btnDismissSales = document.getElementById("btn-dismiss-sales-modal");
  if (btnDismissSales) {
    btnDismissSales.addEventListener("click", closeSalesScriptModal);
  }

  const modalSalesOverlay = document.getElementById("modal-sales-script");
  if (modalSalesOverlay) {
    modalSalesOverlay.addEventListener("click", (e) => {
      if (e.target === modalSalesOverlay) closeSalesScriptModal();
    });
  }

  const salesAppSelect = document.getElementById("sales-modal-app-select");
  if (salesAppSelect) {
    salesAppSelect.addEventListener("change", updateSalesScriptModalPreview);
  }

  const btnSalesModeNormal = document.getElementById("btn-sales-mode-normal");
  if (btnSalesModeNormal) {
    btnSalesModeNormal.addEventListener("click", () => {
      haptic();
      currentSalesModalMode = "normal";
      updateSalesModalModeUI();
      updateSalesScriptModalPreview();
    });
  }

  const btnSalesModeStock = document.getElementById("btn-sales-mode-stock");
  if (btnSalesModeStock) {
    btnSalesModeStock.addEventListener("click", () => {
      haptic();
      currentSalesModalMode = "stock";
      updateSalesModalModeUI();
      updateSalesScriptModalPreview();
    });
  }

  const btnCopySalesFinal = document.getElementById("btn-copy-sales-script-final");
  if (btnCopySalesFinal) {
    btnCopySalesFinal.addEventListener("click", copySalesScriptFromModal);
  }

  // Initialize Disney+ Overlay Wizard Event Listeners
  initDisneyOverlayEventListeners();
}

// ============================================================================
// 🛡️ Smart Semi-Realtime Background Sync Engine (Non-Intrusive & Guaranteed Safe)
// ============================================================================

let isUserActivelyInteracting = false;
let userInteractionTimeout = null;
let currentDataFingerprint = "";
let pendingSilentUpdate = null;
let autoSyncInterval = null;
let isSilentFetchRunning = false;

// 1. Calculate lightweight fingerprint of data to detect changes accurately
function computeDataFingerprint(accounts, bindings) {
  if (!Array.isArray(accounts) || !Array.isArray(bindings)) return "";
  let availAcc = 0;
  let brokenAcc = 0;
  for (let i = 0; i < accounts.length; i++) {
    const st = accounts[i].status;
    if (st === "available") availAcc++;
    else if (st === "broken") brokenAcc++;
  }

  let revertedBind = 0;
  for (let i = 0; i < bindings.length; i++) {
    if (bindings[i].reverted) revertedBind++;
  }

  const latestAccId = accounts.length > 0 ? (accounts[0].id || "") : "";
  const latestBindId = bindings.length > 0 ? (bindings[0].id || "") : "";
  const latestBindCreated = bindings.length > 0 ? (bindings[0].created_at || "") : "";

  return `${accounts.length}:${availAcc}:${brokenAcc}:${bindings.length}:${revertedBind}:${latestAccId}:${latestBindId}:${latestBindCreated}`;
}

// 2. Register user interaction (scrolling, touching, typing)
function registerUserInteraction() {
  isUserActivelyInteracting = true;
  clearTimeout(userInteractionTimeout);
  userInteractionTimeout = setTimeout(() => {
    isUserActivelyInteracting = false;
    // When user finishes interacting, check if there was a pending update waiting
    if (pendingSilentUpdate && !isUserTypingOrInModal()) {
      applySilentUpdate();
    }
  }, 2200);
}

// 3. Input Guard: Is the user currently typing or focused on ANY input/textarea?
function isUserTypingOrFocused() {
  const active = document.activeElement;
  if (!active) return false;
  const tag = active.tagName ? active.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || active.isContentEditable) {
    return true;
  }
  return false;
}

// 4. Modal Guard: Is ANY modal overlay open or is the stock form expanded?
function isAnyModalOrFormOpen() {
  const formPanel = document.getElementById("stock-form-panel");
  if (formPanel && formPanel.classList.contains("expanded")) {
    return true;
  }
  const openModals = document.querySelectorAll(".modal-overlay");
  for (let i = 0; i < openModals.length; i++) {
    const el = openModals[i];
    if (el.style.display && el.style.display !== "none") {
      return true;
    }
  }
  return false;
}

function isUserTypingOrInModal() {
  return isUserTypingOrFocused() || isAnyModalOrFormOpen() || isUserActivelyInteracting;
}

// 5. Floating Sync Banner Controls
function showFloatingSyncBanner() {
  const banner = document.getElementById("floating-sync-banner");
  if (banner) banner.classList.add("visible");
}

function hideFloatingSyncBanner() {
  const banner = document.getElementById("floating-sync-banner");
  if (banner) banner.classList.remove("visible");
}

function pulseSyncIndicator() {
  const refreshBtn = document.getElementById("btn-refresh");
  if (refreshBtn) {
    refreshBtn.classList.add("sync-success-pulse");
    setTimeout(() => refreshBtn.classList.remove("sync-success-pulse"), 1000);
  }
}

// 6. Safe In-Place Silent Apply with Absolute Scroll Preservation
function applySilentUpdate() {
  if (!pendingSilentUpdate) return;

  // Final safety check: if user started typing or opened modal, abort DOM touch!
  if (isUserTypingOrFocused() || isAnyModalOrFormOpen()) {
    showFloatingSyncBanner();
    return;
  }

  const updateData = pendingSilentUpdate;
  pendingSilentUpdate = null;
  hideFloatingSyncBanner();

  // 1. CAPTURE CURRENT SCROLL POSITION EXACTLY
  const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
  const scrollX = window.scrollX || document.documentElement.scrollLeft || 0;

  // 2. Update internal memory state
  allAccountsList = updateData.accounts;
  rawAccounts = allAccountsList.filter(a => a.status === "available");
  rawApps = updateData.apps;
  rawPackages = updateData.pkgs;
  rawBindings = updateData.bindings;
  currentDataFingerprint = updateData.fingerprint;

  updateAccountsMap();
  processData();
  preprocessBindings();
  updateMetrics();
  updateBindingMetrics();
  updateTabBadges();

  // 3. Re-render only active visible view
  if (currentView === "bindings") {
    stockFeedDirty = true;
    renderBindingsFeed();
  } else {
    bindingsFeedDirty = true;
    renderStockFeed();
    renderChips();
  }

  // 4. RESTORE EXACT SCROLL POSITION INSTANTLY (0 pixel shift!)
  window.scrollTo({
    top: scrollY,
    left: scrollX,
    behavior: "instant"
  });

  pulseSyncIndicator();
}

// 7. Silent Background Update Checker
async function silentCheckForUpdates() {
  if (isSilentFetchRunning) return;
  if (isUserTypingOrFocused()) return;

  isSilentFetchRunning = true;
  try {
    let newAccounts = [];
    let newApps = [];
    let newPkgs = [];
    let newBindings = [];

    const headers = {
      "Authorization": `Bearer ${currentShop.key}`,
      "apikey": currentShop.key,
      "Content-Type": "application/json"
    };

    if (currentShop.type === "supabase") {
      const [accRes, appsRes, pkgsRes, bindsData] = await Promise.all([
        fetch(`${currentShop.url}/rest/v1/accounts?select=*`, { headers }),
        fetch(`${currentShop.url}/rest/v1/apps?select=*`, { headers }),
        fetch(`${currentShop.url}/rest/v1/packages?select=*`, { headers }),
        fetchAllSupabaseBindings(headers)
      ]);
      if (!accRes.ok) return;
      newAccounts = await accRes.json();
      newApps = appsRes.ok ? await appsRes.json() : [];
      newPkgs = pkgsRes.ok ? await pkgsRes.json() : [];
      newBindings = bindsData || [];
    } else {
      const [accRes, appsRes, pkgsRes, bindsRes] = await Promise.all([
        fetch(`${currentShop.url}/api/accounts`, { headers }),
        fetch(`${currentShop.url}/api/apps`, { headers }),
        fetch(`${currentShop.url}/api/packages`, { headers }),
        fetch(`${currentShop.url}/api/customer_bindings?order=created_at.desc&limit=10000`, { headers })
      ]);
      if (!accRes.ok) return;
      newAccounts = await accRes.json();
      newApps = appsRes.ok ? await appsRes.json() : [];
      newPkgs = pkgsRes.ok ? await pkgsRes.json() : [];
      newBindings = bindsRes.ok ? await bindsRes.json() : [];
    }

    const newFingerprint = computeDataFingerprint(newAccounts, newBindings);

    // If identical, database has not changed!
    if (newFingerprint === currentDataFingerprint) {
      return;
    }

    // New data detected!
    pendingSilentUpdate = {
      accounts: newAccounts,
      apps: newApps,
      pkgs: newPkgs,
      bindings: newBindings,
      fingerprint: newFingerprint
    };

    // If user is typing, in a modal, or scrolling, do not disrupt:
    if (isUserTypingOrInModal()) {
      showFloatingSyncBanner();
      return;
    }

    // Safe to apply update seamlessly
    applySilentUpdate();

  } catch (err) {
    console.debug("[SmartSync] Silent check error (ignored):", err);
  } finally {
    isSilentFetchRunning = false;
  }
}

// 8. Initialize Smart Sync Listeners
function initSmartSync() {
  // Listen for user interactions to prevent interrupting active work
  window.addEventListener("scroll", registerUserInteraction, { passive: true });
  window.addEventListener("touchmove", registerUserInteraction, { passive: true });
  window.addEventListener("wheel", registerUserInteraction, { passive: true });
  window.addEventListener("keydown", registerUserInteraction, { passive: true });

  // Floating banner click handler
  const banner = document.getElementById("floating-sync-banner");
  if (banner) {
    banner.addEventListener("click", () => {
      haptic();
      applySilentUpdate();
    });
  }

  // 8.1. Window Focus / Tab Switch Back (Semi-Realtime Instant Sync)
  window.addEventListener("focus", () => {
    setTimeout(() => {
      silentCheckForUpdates();
    }, 250);
  });

  // 8.2. Visibility Change
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      setTimeout(() => {
        silentCheckForUpdates();
      }, 250);
    }
  });

  // 8.3. Periodic Heartbeat (Every 25 seconds when tab is active)
  if (autoSyncInterval) clearInterval(autoSyncInterval);
  autoSyncInterval = setInterval(() => {
    if (document.visibilityState === "visible") {
      silentCheckForUpdates();
    }
  }, 25000);
}

// ----------------------------------------------------------------------------
// Data Fetching (Two-Phase Fast Stock Load + Lazy Background Bindings + Last Synced)
// ----------------------------------------------------------------------------
let lastSyncedTimestamp = 0;
let lastSyncedTimerId = null;
let activeBindingsFetchPromise = null;

function setRefreshLoadingState(isLoading) {
  const refreshBtn = document.getElementById("btn-refresh");
  if (refreshBtn) {
    refreshBtn.classList.toggle("is-spinning", Boolean(isLoading));
    refreshBtn.setAttribute("aria-busy", isLoading ? "true" : "false");
  }
  const pill = document.getElementById("last-synced-pill");
  if (pill && isLoading) {
    pill.classList.add("is-syncing");
    pill.classList.remove("is-error");
    const txt = pill.querySelector(".last-synced-text");
    if (txt) txt.textContent = "กำลังซิงก์...";
  }
}

function updateLastSyncedDisplay(isError = false) {
  const pill = document.getElementById("last-synced-pill");
  if (!pill) return;
  pill.classList.remove("is-syncing");
  pill.classList.toggle("is-error", Boolean(isError));
  const txt = pill.querySelector(".last-synced-text");
  if (!txt) return;

  if (isError) {
    txt.textContent = "เชื่อมต่อไม่สำเร็จ";
    return;
  }
  if (!lastSyncedTimestamp) {
    txt.textContent = "รอซิงก์";
    return;
  }
  const diffSec = Math.max(0, Math.floor((Date.now() - lastSyncedTimestamp) / 1000));
  if (diffSec < 10) {
    txt.textContent = "อัปเดตเมื่อสักครู่";
  } else if (diffSec < 60) {
    txt.textContent = `อัปเดต ${diffSec} วิที่แล้ว`;
  } else {
    const mins = Math.floor(diffSec / 60);
    txt.textContent = `อัปเดต ${mins} นาทีที่แล้ว`;
  }
}

function startLastSyncedTicker() {
  if (lastSyncedTimerId) return;
  lastSyncedTimerId = setInterval(() => {
    if (lastSyncedTimestamp) updateLastSyncedDisplay(false);
  }, 15000);
}

async function loadData(force = false) {
  setRefreshLoadingState(true);
  startLastSyncedTicker();

  try {
    const feed = document.getElementById("stock-feed");
    if (!rawAccounts.length && feed) {
      feed.innerHTML = `
        <div class="empty-state stock-loader-state">
          <div class="boss-neon-loader" aria-hidden="true">
            <div class="boss-loader-glow"></div>
            <div class="boss-loader-ring-outer"></div>
            <div class="boss-loader-ring-inner"></div>
            <div class="boss-loader-core">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" fill="currentColor" fill-opacity="0.22"></path>
                <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"></path>
              </svg>
            </div>
          </div>
          <div class="stock-loader-title">กำลังดึงข้อมูลสต็อก...</div>
          <div class="stock-loader-sub">เชื่อมต่อฐานข้อมูลและอัปเดตสถานะจอแบบเรียลไทม์</div>
          <div class="stock-loader-track"><div class="stock-loader-beam"></div></div>
        </div>
      `;
    }

    // Phase 1: Fast Core Stock Load (accounts + apps + packages ONLY — no 10k bindings bottleneck!)
    if (currentShop.type === "supabase") {
      await loadCoreFromSupabase();
    } else {
      await loadCoreFromCloudflare();
    }

    updateAccountsMap();
    processData();
    renderChips();
    renderStockFeed();
    hasRenderedStockFeed = true;
    stockFeedDirty = false;
    updateMetrics();
    populateStockFormApps();
    updateTabBadges();

    lastSyncedTimestamp = Date.now();
    updateLastSyncedDisplay(false);
    setRefreshLoadingState(false);

    // Phase 2: Non-blocking Background Lazy-Load of Customer Bindings
    loadBindingsInBackground();

  } catch (err) {
    console.error("Fetch data error:", err);
    setRefreshLoadingState(false);
    updateLastSyncedDisplay(true);
    showToast("⚠️ โหลดข้อมูลไม่สำเร็จ: " + err.message);

    const feed = document.getElementById("stock-feed");
    if (!rawAccounts.length && feed) {
      feed.innerHTML = `
        <div class="empty-state stock-error-state">
          <div class="stock-error-icon">⚠️</div>
          <div class="stock-loader-title" style="background:none;-webkit-text-fill-color:#fca5a5;">เชื่อมต่อข้อมูลสต็อกไม่สำเร็จ</div>
          <div class="stock-loader-sub">${escapeHtml(err.message || "กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง")}</div>
          <button type="button" id="btn-retry-load-stock" class="prem-btn prem-btn-primary" style="margin-top:6px;padding:9px 20px;">
            🔄 ลองใหม่อีกครั้ง
          </button>
        </div>
      `;
      const retryBtn = document.getElementById("btn-retry-load-stock");
      if (retryBtn) {
        retryBtn.addEventListener("click", () => loadData(true));
      }
    }
  }
}

async function loadBindingsInBackground(retryCount = 0) {
  if (activeBindingsFetchPromise && retryCount === 0) return activeBindingsFetchPromise;

  const shopSnapshotId = currentShop ? currentShop.id : "";
  const job = (async () => {
    try {
      let binds = [];
      if (currentShop.type === "supabase") {
        const headers = {
          "apikey": currentShop.key,
          "Authorization": `Bearer ${currentShop.key}`,
          "Content-Type": "application/json"
        };
        binds = await fetchAllSupabaseBindings(headers);
      } else {
        const headers = {
          "Authorization": `Bearer ${currentShop.key}`,
          "Content-Type": "application/json"
        };
        const bindsRes = await fetch(`${currentShop.url}/api/customer_bindings?order=created_at.desc&limit=10000`, { headers });
        if (!bindsRes.ok) throw new Error("Bindings API Error " + bindsRes.status);
        binds = await bindsRes.json();
      }

      // Guard against shop switch while request was in flight
      if (currentShop && currentShop.id !== shopSnapshotId) return;

      rawBindings = Array.isArray(binds) ? binds : [];
      preprocessBindings();
      renderBindingsFeed();
      hasRenderedBindingsFeed = true;
      bindingsFeedDirty = false;
      updateBindingMetrics();
    renderBindingAppFilterChips();
      updateTabBadges();
      currentDataFingerprint = computeDataFingerprint(allAccountsList, rawBindings);
    } catch (err) {
      console.warn("[Background Bindings] Fetch failed:", err);
      if (retryCount < 1) {
        setTimeout(() => loadBindingsInBackground(retryCount + 1), 2500);
      }
    } finally {
      if (retryCount === 0) activeBindingsFetchPromise = null;
    }
  })();

  if (retryCount === 0) activeBindingsFetchPromise = job;
  return job;
}

async function loadCoreFromSupabase() {
  const headers = {
    "apikey": currentShop.key,
    "Authorization": `Bearer ${currentShop.key}`,
    "Content-Type": "application/json"
  };

  const [accRes, appsRes, pkgsRes] = await Promise.all([
    fetch(`${currentShop.url}/rest/v1/accounts?select=*`, { headers }),
    fetch(`${currentShop.url}/rest/v1/apps?select=*`, { headers }),
    fetch(`${currentShop.url}/rest/v1/packages?select=*`, { headers, cache: "no-store" })
  ]);

  if (!accRes.ok) throw new Error("Accounts API Error " + accRes.status);
  allAccountsList = await accRes.json();
  rawAccounts = allAccountsList.filter(a => a.status === "available");
  rawApps = appsRes.ok ? await appsRes.json() : [];
  rawPackages = pkgsRes.ok ? await pkgsRes.json() : [];
}

async function fetchAllSupabaseBindings(headers) {
  let allBindings = [];
  let offset = 0;
  const pageSize = 1000;
  while (true) {
    try {
      const res = await fetch(`${currentShop.url}/rest/v1/customer_bindings?select=*&order=created_at.desc&limit=${pageSize}&offset=${offset}`, { headers });
      if (!res.ok) break;
      const batch = await res.json();
      if (!batch || batch.length === 0) break;
      allBindings = allBindings.concat(batch);
      if (batch.length < pageSize) break;
      offset += pageSize;
      if (offset >= 25000) break;
    } catch (e) {
      break;
    }
  }
  return allBindings;
}

async function loadCoreFromCloudflare() {
  const headers = {
    "Authorization": `Bearer ${currentShop.key}`,
    "Content-Type": "application/json"
  };

  const [accRes, appsRes, pkgsRes] = await Promise.all([
    fetch(`${currentShop.url}/api/accounts`, { headers }),
    fetch(`${currentShop.url}/api/apps`, { headers }),
    fetch(`${currentShop.url}/api/packages?cache=false`, { headers, cache: "no-store" })
  ]);

  if (!accRes.ok) throw new Error("Accounts API Error " + accRes.status);
  allAccountsList = await accRes.json();
  rawAccounts = allAccountsList.filter(a => a.status === "available");
  rawApps = appsRes.ok ? await appsRes.json() : [];
  rawPackages = pkgsRes.ok ? await pkgsRes.json() : [];
}

// ----------------------------------------------------------------------------
// Data Processing & Filtering (100% Exclude Expired & <24H)
// ----------------------------------------------------------------------------
function processData() {
  const now = new Date();
  const MS_IN_24_HOURS = 24 * 60 * 60 * 1000;

  brokenEmailsSet = new Set(
    (allAccountsList || [])
      .filter(a => a && a.status === "broken" && a.email)
      .map(a => a.email.trim().toLowerCase())
  );

  // 1. Filter accounts: available (exclude <24h) and broken accounts for recovery
  const validAccounts = allAccountsList.filter(a => {
    if (a.status !== "available" && a.status !== "broken") return false;
    if (a.status === "available" && a.expiry_date) {
      const expDate = new Date(a.expiry_date);
      if (!isNaN(expDate.getTime()) && (expDate.getTime() - now.getTime()) <= MS_IN_24_HOURS) {
        return false;
      }
    }
    return true;
  });

  // 2. Group by App and Package
  // - appGroups: sellable available (>24h) + broken (keeps stock metrics & normal browsing clean)
  // - allAppGroups: ALL accounts in allAccountsList (including expired<=24h, used, pending_verify) for instant search lookup
  appGroups = {};
  allAppGroups = {};

  const pushAccountToGroupMap = (targetMap, acc) => {
    const app = rawApps.find(a => a.id === acc.app_id);
    const appName = app ? (app.display_name || app.name) : "อื่นๆ";
    const appId = app ? app.id : (acc.app_id || "other");

    const pkgObj = acc.package_id ? rawPackages.find(p => p.id === acc.package_id) : null;
    const pkgName = (pkgObj ? pkgObj.name : (acc.package_name || "")).trim();

    const groupKey = `${appId}____${pkgName}`;

    if (!targetMap[groupKey]) {
      targetMap[groupKey] = {
        appId: appId,
        appName: appName,
        pkgName: pkgName,
        accountsByEmail: {},
        totalScreens: 0
      };
    }

    const emailKey = (acc.email || "no_email").trim();
    if (!targetMap[groupKey].accountsByEmail[emailKey]) {
      targetMap[groupKey].accountsByEmail[emailKey] = {
        email: acc.email || "-",
        password: acc.password || "-",
        expiry_date: acc.expiry_date,
        screens: [],
        hasBroken: false
      };
    }

    if (acc.status === "available") {
      targetMap[groupKey].totalScreens++;
    } else if (acc.status === "broken") {
      targetMap[groupKey].accountsByEmail[emailKey].hasBroken = true;
    }

    targetMap[groupKey].accountsByEmail[emailKey].screens.push(acc);
  };

  validAccounts.forEach(acc => pushAccountToGroupMap(appGroups, acc));
  (allAccountsList || []).forEach(acc => pushAccountToGroupMap(allAppGroups, acc));
}

function getStockGroupByKey(groupKey, emailKey = null) {
  const g = appGroups[groupKey];
  if (g && (!emailKey || g.accountsByEmail[emailKey])) return g;
  const allG = allAppGroups[groupKey];
  if (allG && (!emailKey || allG.accountsByEmail[emailKey])) return allG;
  return g || allG || null;
}

// ----------------------------------------------------------------------------
// Metrics
// ----------------------------------------------------------------------------
function updateMetrics() {
  let totalScreens = 0;
  let brokenScreens = 0;
  const emailsSet = new Set();
  const appsSet = new Set();

  Object.values(appGroups).forEach(group => {
    totalScreens += (group.totalScreens || 0);
    appsSet.add(group.appId);
    Object.keys(group.accountsByEmail).forEach(e => {
      emailsSet.add(e);
      const acc = group.accountsByEmail[e];
      acc.screens.forEach(s => {
        if (s.status === "broken") brokenScreens++;
      });
    });
  });

  const screenEl = document.getElementById("stat-screens");
  const accEl = document.getElementById("stat-accounts");
  const appEl = document.getElementById("stat-apps");
  const bottomBadge = document.getElementById("bottom-stat-badge");

  if (screenEl) screenEl.textContent = totalScreens;
  if (accEl) accEl.textContent = emailsSet.size;
  if (appEl) appEl.textContent = appsSet.size;
  if (bottomBadge) bottomBadge.textContent = `${totalScreens} จอว่าง | ${emailsSet.size} บัญชี`;

  // Status Filter Badges
  const badgeAvail = document.getElementById("badge-avail-screens");
  const badgeBroken = document.getElementById("badge-broken-screens");
  const badgeAll = document.getElementById("badge-all-screens");

  if (badgeAvail) badgeAvail.textContent = totalScreens;
  if (badgeBroken) badgeBroken.textContent = brokenScreens;
  if (badgeAll) badgeAll.textContent = totalScreens + brokenScreens;
}

// ----------------------------------------------------------------------------
// App Brand Theme & Styling Metadata (with Official App Logos in stock/logos/)
// ----------------------------------------------------------------------------
function cleanAppDisplayName(appName = "") {
  const cleaned = String(appName || "")
    .replace(/[\u2600-\u27BF\uD83C-\uDBFF\uDC00-\uDFFF\uFE0F]/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return cleaned || String(appName || "");
}

function getAppLogoHtml(appName = "", size = "sm", themeObj = null) {
  const t = themeObj || getAppTheme(appName);
  if (t && t.logo) {
    const cleanAlt = escapeHtml(cleanAppDisplayName(appName || t.tag || "App"));
    return `<img src="${t.logo}" alt="${cleanAlt}" class="app-brand-logo app-brand-logo-${size}" loading="lazy" decoding="async">`;
  }
  return `<span>${t ? t.icon : "🎬"}</span>`;
}

function getAppTheme(appName = "", fallbackName = "") {
  const primary = typeof appName === "object" && appName !== null
    ? (appName.display_name || appName.name || "")
    : (appName || "");
  const secondary = typeof appName === "object" && appName !== null
    ? (appName.name || "")
    : (fallbackName || "");
  const norm = `${primary} ${secondary}`.toLowerCase().trim();
  if (norm.includes("netflix")) {
    return {
      color: "#e50914",
      gradient: "linear-gradient(135deg, rgba(229, 9, 20, 0.22) 0%, rgba(20, 2, 4, 0.6) 100%)",
      border: "rgba(229, 9, 20, 0.38)",
      icon: "🍿",
      logo: "logos/netflix.jpg",
      tag: "NETFLIX UHD 4K"
    };
  }
  if (norm.includes("prime") || norm.includes("amazon")) {
    return {
      color: "#00a8e1",
      gradient: "linear-gradient(135deg, rgba(0, 168, 225, 0.22) 0%, rgba(2, 20, 35, 0.6) 100%)",
      border: "rgba(0, 168, 225, 0.38)",
      icon: "📦",
      logo: "logos/prime.jpg",
      tag: "PRIME VIDEO"
    };
  }
  if (norm.includes("disney") || norm.includes("hotstar")) {
    return {
      color: "#00d2ff",
      gradient: "linear-gradient(135deg, rgba(0, 99, 229, 0.25) 0%, rgba(0, 210, 255, 0.15) 100%)",
      border: "rgba(0, 210, 255, 0.38)",
      icon: "🏰",
      logo: "logos/disney.jpg",
      tag: "DISNEY+"
    };
  }
  if (norm.includes("youtube")) {
    return {
      color: "#ff0000",
      gradient: "linear-gradient(135deg, rgba(255, 0, 0, 0.22) 0%, rgba(30, 0, 0, 0.6) 100%)",
      border: "rgba(255, 0, 0, 0.38)",
      icon: "▶️",
      logo: "logos/youtube.jpg",
      tag: "YOUTUBE"
    };
  }
  if (norm.includes("viu")) {
    return {
      color: "#ffbc00",
      gradient: "linear-gradient(135deg, rgba(255, 188, 0, 0.22) 0%, rgba(35, 25, 2, 0.6) 100%)",
      border: "rgba(255, 188, 0, 0.38)",
      icon: "💛",
      logo: "logos/viu.jpg",
      tag: "VIU"
    };
  }
  if (norm.includes("wetv") || norm.includes("we tv")) {
    return {
      color: "#ff8200",
      gradient: "linear-gradient(135deg, rgba(255, 130, 0, 0.22) 0%, rgba(0, 180, 100, 0.15) 100%)",
      border: "rgba(255, 130, 0, 0.38)",
      icon: "🧡",
      logo: "logos/wetv.jpg",
      tag: "WETV VIP"
    };
  }
  if (norm.includes("bilibili") || norm.includes("bili")) {
    return {
      color: "#00a1d6",
      gradient: "linear-gradient(135deg, rgba(0, 161, 214, 0.22) 0%, rgba(251, 114, 153, 0.15) 100%)",
      border: "rgba(0, 161, 214, 0.38)",
      icon: "📺",
      logo: "logos/bilibili.jpg",
      tag: "BILIBILI"
    };
  }
  if (norm.includes("iqiyi") || /\biq\b/.test(norm) || norm.includes("อ้ายฉีอี้")) {
    return {
      color: "#00c234",
      gradient: "linear-gradient(135deg, rgba(0, 194, 52, 0.2) 0%, rgba(2, 30, 10, 0.6) 100%)",
      border: "rgba(0, 194, 52, 0.38)",
      icon: "🥝",
      logo: "logos/iqiyi.jpg",
      tag: "IQIYI"
    };
  }
  if (norm.includes("hbo") || norm.includes("max") && !norm.includes("mono")) {
    return {
      color: "#a855f7",
      gradient: "linear-gradient(135deg, rgba(168, 85, 247, 0.25) 0%, rgba(30, 10, 45, 0.6) 100%)",
      border: "rgba(168, 85, 247, 0.4)",
      icon: "🎬",
      logo: "logos/hbo.jpg",
      tag: "HBO MAX"
    };
  }
  if (norm.includes("canva")) {
    return {
      color: "#00c4cc",
      gradient: "linear-gradient(135deg, rgba(0, 196, 204, 0.25) 0%, rgba(125, 42, 232, 0.2) 100%)",
      border: "rgba(0, 196, 204, 0.38)",
      icon: "🎨",
      logo: "logos/canva.jpg",
      tag: "CANVA PRO"
    };
  }
  if (norm.includes("spotify")) {
    return {
      color: "#1db954",
      gradient: "linear-gradient(135deg, rgba(29, 185, 84, 0.2) 0%, rgba(4, 25, 12, 0.6) 100%)",
      border: "rgba(29, 185, 84, 0.38)",
      icon: "🎧",
      logo: "logos/spotify.jpg",
      tag: "SPOTIFY"
    };
  }
  if (norm.includes("monomax") || norm.includes("mono")) {
    return {
      color: "#ed1c24",
      gradient: "linear-gradient(135deg, rgba(237, 28, 36, 0.22) 0%, rgba(30, 2, 4, 0.6) 100%)",
      border: "rgba(237, 28, 36, 0.38)",
      icon: "🔴",
      logo: "logos/monomax.jpg",
      tag: "MONOMAX"
    };
  }
  if (norm.includes("one d") || norm.includes("oned")) {
    return {
      color: "#ff5c00",
      gradient: "linear-gradient(135deg, rgba(255, 92, 0, 0.22) 0%, rgba(30, 12, 2, 0.6) 100%)",
      border: "rgba(255, 92, 0, 0.38)",
      icon: "📺",
      logo: "logos/oned.jpg",
      tag: "ONE D"
    };
  }
  if (norm.includes("youku")) {
    return {
      color: "#1aa3ff",
      gradient: "linear-gradient(135deg, rgba(26, 163, 255, 0.22) 0%, rgba(255, 70, 120, 0.16) 100%)",
      border: "rgba(26, 163, 255, 0.38)",
      icon: "🎬",
      logo: "logos/youku.jpg",
      tag: "YOUKU"
    };
  }
  if (norm.includes("gaga")) {
    return {
      color: "#f43f5e",
      gradient: "linear-gradient(135deg, rgba(244, 63, 94, 0.22) 0%, rgba(168, 85, 247, 0.16) 100%)",
      border: "rgba(244, 63, 94, 0.38)",
      icon: "🎬",
      logo: "logos/gagaoolala.jpg",
      tag: "GagaOOLala"
    };
  }
  return {
    color: "#38bdf8",
    gradient: "linear-gradient(135deg, rgba(56, 189, 248, 0.15) 0%, rgba(99, 102, 241, 0.1) 100%)",
    border: "rgba(56, 189, 248, 0.25)",
    icon: "🎬",
    logo: null,
    tag: String(primary || secondary || "").toUpperCase()
  };
}

// ----------------------------------------------------------------------------
// 🧠 Smart Chips Preferences (Auto-Sort by Usage + Pin + Quick Action Menu)
// ----------------------------------------------------------------------------
const SMART_CHIP_PREFS_KEY = "boss_stock_chip_prefs_v1";

function loadSmartChipPrefs() {
  try {
    const raw = localStorage.getItem(SMART_CHIP_PREFS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      pinned: Array.isArray(parsed.pinned) ? parsed.pinned.map(String) : [],
      usage: (parsed.usage && typeof parsed.usage === "object") ? parsed.usage : {}
    };
  } catch (e) {
    return { pinned: [], usage: {} };
  }
}

function saveSmartChipPrefs(prefs) {
  try {
    localStorage.setItem(SMART_CHIP_PREFS_KEY, JSON.stringify(prefs));
  } catch (e) {}
}

function recordChipUsage(appId) {
  if (!appId || appId === "all") return;
  const prefs = loadSmartChipPrefs();
  const key = String(appId);
  prefs.usage[key] = (Number(prefs.usage[key]) || 0) + 1;
  saveSmartChipPrefs(prefs);
}

function toggleChipPin(appId) {
  if (!appId || appId === "all") return false;
  const prefs = loadSmartChipPrefs();
  const key = String(appId);
  const idx = prefs.pinned.indexOf(key);
  let isNowPinned = false;
  if (idx >= 0) {
    prefs.pinned.splice(idx, 1);
    isNowPinned = false;
  } else {
    prefs.pinned.unshift(key);
    isNowPinned = true;
  }
  saveSmartChipPrefs(prefs);
  return isNowPinned;
}

function updateChipsEdgeFade(container) {
  if (!container) return;
  const maxScroll = Math.max(0, container.scrollWidth - container.clientWidth);
  container.classList.toggle("fade-left", container.scrollLeft > 8);
  container.classList.toggle("fade-right", maxScroll > 8 && container.scrollLeft < maxScroll - 8);
}

function openAddStockForApp(appId) {
  haptic();
  toggleStockForm(true);
  const appSelect = document.getElementById("acc-app-select");
  if (appSelect && appId) {
    appSelect.value = appId;
    if (typeof syncAccAppCustomSelect === "function") syncAccAppCustomSelect();
    if (typeof updateStockFormPackages === "function") updateStockFormPackages();
  }
  const appObj = (rawApps || []).find(a => String(a.id) === String(appId));
  showToast(`➕ พร้อมเพิ่มสต็อก ${appObj ? (appObj.display_name || appObj.name) : "แอปนี้"} แล้ว!`);
}

function openChipQuickActionMenu(appId, chipEl, clientX = null, clientY = null) {
  document.querySelectorAll(".chip-quick-menu-overlay, .chip-quick-menu-card").forEach(el => el.remove());

  const appObj = (rawApps || []).find(a => String(a.id) === String(appId));
  const appName = appObj ? (appObj.display_name || appObj.name) : appId;
  const theme = getAppTheme(appName);
  const prefs = loadSmartChipPrefs();
  const isPinned = prefs.pinned.includes(String(appId));

  // Count broken screens for this app
  let brokenCnt = 0;
  Object.values(appGroups).forEach(g => {
    if (String(g.appId) !== String(appId)) return;
    Object.values(g.accountsByEmail).forEach(acc => {
      acc.screens.forEach(s => { if (s.status === "broken") brokenCnt++; });
    });
  });

  const overlay = document.createElement("div");
  overlay.className = "chip-quick-menu-overlay";

  const card = document.createElement("div");
  card.className = "chip-quick-menu-card";
  card.innerHTML = `
    <div class="chip-quick-menu-head">
      <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: inline-flex; align-items: center; gap: 6px;">${getAppLogoHtml(appName, "sm", theme)} ${escapeHtml(cleanAppDisplayName(appName))}</span>
      <span style="font-size: 10px; color: #94a3b8;">เมนูด่วน</span>
    </div>
    <button type="button" class="chip-quick-menu-btn" data-chip-act="smart-fetch">
      <span>⚡</span><span>ดึงรหัสอัจฉริยะแอปนี้</span>
    </button>
    <button type="button" class="chip-quick-menu-btn" data-chip-act="sales">
      <span>📢</span><span>คัดลอกบทเสนอขายแอปนี้</span>
    </button>
    <button type="button" class="chip-quick-menu-btn" data-chip-act="add-stock">
      <span>➕</span><span>เพิ่มสต็อกแอปนี้</span>
    </button>
    <button type="button" class="chip-quick-menu-btn" data-chip-act="pin">
      <span>${isPinned ? '📍' : '📌'}</span><span>${isPinned ? 'เลิกปักหมุดแอปนี้' : 'ปักหมุดไว้หน้าสุด'}</span>
    </button>
    ${brokenCnt > 0 ? `
      <button type="button" class="chip-quick-menu-btn warn" data-chip-act="broken">
        <span>⚠️</span><span>ดูจอที่มีปัญหา (${brokenCnt} จอ)</span>
      </button>
    ` : ""}
  `;

  document.body.appendChild(overlay);
  document.body.appendChild(card);

  // Position cleanly near chip or click point, clamped inside viewport
  const rect = chipEl ? chipEl.getBoundingClientRect() : { left: 20, bottom: 180 };
  const x = (clientX !== null && !isNaN(clientX)) ? clientX : rect.left;
  const y = (clientY !== null && !isNaN(clientY)) ? clientY + 8 : rect.bottom + 8;
  const maxX = window.innerWidth - card.offsetWidth - 12;
  const maxY = window.innerHeight - card.offsetHeight - 12;
  card.style.left = `${Math.max(12, Math.min(x, maxX))}px`;
  card.style.top = `${Math.max(12, Math.min(y, maxY))}px`;

  const closeMenu = () => {
    overlay.remove();
    card.remove();
  };

  overlay.addEventListener("click", closeMenu);
  card.addEventListener("click", (e) => {
    const btn = e.target.closest(".chip-quick-menu-btn");
    if (!btn) return;
    const act = btn.dataset.chipAct;
    closeMenu();
    if (act === "smart-fetch") {
      if (typeof openSmartFetchModal === "function") openSmartFetchModal(appId);
    } else if (act === "sales") {
      if (typeof handleQuickCopySalesScript === "function") handleQuickCopySalesScript(appId);
    } else if (act === "add-stock") {
      openAddStockForApp(appId);
    } else if (act === "pin") {
      const pinnedNow = toggleChipPin(appId);
      haptic();
      showToast(pinnedNow ? `📌 ปักหมุด ${appName} ไว้หน้าสุดแล้ว!` : `📍 เลิกปักหมุด ${appName} แล้ว`);
      renderChips();
    } else if (act === "broken") {
      setStockStatusFilter("broken");
      selectChip(appId);
    }
  });
}

// ----------------------------------------------------------------------------
// Render Chips (Smart App Filters with Auto-Sort, Pin, Health & Broken Alerts)
// ----------------------------------------------------------------------------
function renderChips() {
  const container = document.getElementById("chips-container");
  if (!container) return;

  const prefs = loadSmartChipPrefs();
  const pinnedSet = new Set(prefs.pinned);

  // Calculate screens & broken alerts per app
  const appTotals = {};
  const appAvailCounts = {};
  const appBrokenCounts = {};
  let overallScreens = 0;

  Object.values(appGroups).forEach(g => {
    let availInGroup = g.totalScreens || 0;
    let brokenInGroup = 0;
    Object.values(g.accountsByEmail).forEach(acc => {
      acc.screens.forEach(s => {
        if (s.status === "broken") brokenInGroup++;
      });
    });

    appAvailCounts[g.appId] = (appAvailCounts[g.appId] || 0) + availInGroup;
    appBrokenCounts[g.appId] = (appBrokenCounts[g.appId] || 0) + brokenInGroup;

    let screensInGroup = 0;
    if (activeStockStatusFilter === "available") {
      screensInGroup = availInGroup;
    } else if (activeStockStatusFilter === "broken") {
      screensInGroup = brokenInGroup;
    } else {
      screensInGroup = availInGroup + brokenInGroup;
    }

    if (screensInGroup > 0) {
      appTotals[g.appId] = (appTotals[g.appId] || 0) + screensInGroup;
      overallScreens += screensInGroup;
    }
  });

  // If the currently selected chip is no longer in appTotals and not "all", reset to "all"
  if (activeAppFilter !== "all" && !appTotals[activeAppFilter]) {
    activeAppFilter = "all";
  }

  let html = `
    <button type="button" class="chip-btn ${activeAppFilter === 'all' ? 'active' : ''}" data-app-id="all" title="แสดงสต็อกทุกแอป (กดปุ่ม 0)">
      <span>🌐</span>
      <span>ทั้งหมด</span>
      <span class="chip-count">${overallScreens}</span>
    </button>
  `;

  // Smart Sort: Pinned FIRST -> Usage frequency DESC -> Screen count DESC
  const distinctAppIds = Object.keys(appTotals).sort((a, b) => {
    const pinA = pinnedSet.has(String(a)) ? 1 : 0;
    const pinB = pinnedSet.has(String(b)) ? 1 : 0;
    if (pinA !== pinB) return pinB - pinA;
    if (pinA && pinB) {
      return prefs.pinned.indexOf(String(a)) - prefs.pinned.indexOf(String(b));
    }
    const useA = Number(prefs.usage[String(a)]) || 0;
    const useB = Number(prefs.usage[String(b)]) || 0;
    if (useA !== useB) return useB - useA;
    return (appTotals[b] || 0) - (appTotals[a] || 0);
  });

  distinctAppIds.forEach((appId, idx) => {
    const app = rawApps.find(a => a.id === appId);
    const appName = app ? (app.display_name || app.name) : appId;
    const count = appTotals[appId] || 0;
    const brokenCnt = appBrokenCounts[appId] || 0;
    const theme = getAppTheme(appName);
    const isPinned = pinnedSet.has(String(appId));

    const isCurrentActive = activeAppFilter === appId;
    const dynamicStyle = isCurrentActive
      ? `border-color: ${theme.color}; box-shadow: 0 4px 14px ${theme.color}40;`
      : ``;

    const healthClass = activeStockStatusFilter === "available"
      ? (count <= 2 ? "health-low" : (count >= 5 ? "health-ok" : ""))
      : "";

    const brokenBadgeHtml = (activeStockStatusFilter !== "broken" && brokenCnt > 0)
      ? `<span class="chip-broken-badge" title="มี ${brokenCnt} จอติดปัญหา">⚠️${brokenCnt}</span>`
      : "";

    const shortcutHint = idx < 9 ? ` • กดเลข ${idx + 1} • คลิกขวา/กดค้างเพื่อเปิดเมนูด่วน` : " • คลิกขวา/กดค้างเพื่อเปิดเมนูด่วน";

    html += `
      <button type="button" class="chip-btn ${isCurrentActive ? 'active' : ''}" style="${dynamicStyle}" data-app-id="${escapeHtml(appId)}" title="${escapeHtml(cleanAppDisplayName(appName))} (${count} จอ${shortcutHint})">
        ${isPinned ? `<span class="chip-pin-badge" title="ปักหมุดอยู่">📌</span>` : ""}
        ${getAppLogoHtml(appName, "sm", theme)}
        <span>${escapeHtml(cleanAppDisplayName(appName))}</span>
        <span class="chip-count ${healthClass}" style="${isCurrentActive ? `background: ${theme.color}; color: #04101e;` : ''}">${count}</span>
        ${brokenBadgeHtml}
      </button>
    `;
  });

  // Append dimmed Out-of-Stock apps (0 screens) in "available" mode so admin can 1-tap to add stock
  if (activeStockStatusFilter === "available" && Array.isArray(rawApps)) {
    const outOfStockApps = rawApps.filter(a => a && a.id && !appTotals[a.id]);
    outOfStockApps.forEach(app => {
      const appName = app.display_name || app.name;
      const theme = getAppTheme(appName);
      html += `
        <button type="button" class="chip-btn out-of-stock" data-app-id="${escapeHtml(app.id)}" title="${escapeHtml(cleanAppDisplayName(appName))} สต็อกหมด (แตะเพื่อเพิ่มสต็อกทันที)">
          ${getAppLogoHtml(appName, "sm", theme)}
          <span>${escapeHtml(cleanAppDisplayName(appName))}</span>
          <span class="chip-count">0 ➕</span>
        </button>
      `;
    });
  }

  const prevScrollLeft = container.scrollLeft;
  container.innerHTML = html;
  container.scrollLeft = prevScrollLeft;
  updateChipsEdgeFade(container);

  const activeChipEl = container.querySelector(".chip-btn.active");
  if (activeChipEl) {
    smoothCenterHorizontalItem(container, activeChipEl, 380);
    setTimeout(() => updateChipsEdgeFade(container), 400);
  }
}

function smoothCenterHorizontalItem(container, itemEl, duration = 380) {
  if (!container || !itemEl) return;
  const maxScroll = Math.max(0, container.scrollWidth - container.clientWidth);
  if (maxScroll <= 0) return;

  const targetLeft = Math.max(
    0,
    Math.min(
      maxScroll,
      itemEl.offsetLeft - (container.clientWidth / 2) + (itemEl.offsetWidth / 2)
    )
  );

  const startLeft = container.scrollLeft;
  const distance = targetLeft - startLeft;
  if (Math.abs(distance) < 1) return;

  if (container._centerAnimId) {
    cancelAnimationFrame(container._centerAnimId);
  }

  const startTime = performance.now();
  const easeOutQuart = (t) => 1 - Math.pow(1 - t, 4);

  const step = (now) => {
    const elapsed = now - startTime;
    const progress = Math.min(1, elapsed / duration);
    container.scrollLeft = startLeft + distance * easeOutQuart(progress);
    if (progress < 1) {
      container._centerAnimId = requestAnimationFrame(step);
    } else {
      container._centerAnimId = null;
    }
  };

  container._centerAnimId = requestAnimationFrame(step);
}

function enableHorizontalDragScroll(el) {
  if (!el || el._dragScrollBound) return;
  el._dragScrollBound = true;

  let isDown = false;
  let hasDragged = false;
  let suppressClickUntil = 0;
  let startX = 0;
  let startScrollLeft = 0;
  let lastX = 0;
  let lastTime = 0;
  let velocity = 0;
  let momentumId = null;

  const stopMomentum = () => {
    if (momentumId) {
      cancelAnimationFrame(momentumId);
      momentumId = null;
    }
    if (el._centerAnimId) {
      cancelAnimationFrame(el._centerAnimId);
      el._centerAnimId = null;
    }
  };

  el.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    stopMomentum();
    isDown = true;
    hasDragged = false;
    startX = e.pageX;
    lastX = e.pageX;
    lastTime = performance.now();
    velocity = 0;
    startScrollLeft = el.scrollLeft;
  });

  window.addEventListener("mousemove", (e) => {
    if (!isDown) return;
    const dx = e.pageX - startX;
    if (!hasDragged && Math.abs(dx) > 4) {
      hasDragged = true;
      el.classList.add("is-dragging");
    }
    if (hasDragged) {
      e.preventDefault();
      const now = performance.now();
      const dt = Math.max(1, now - lastTime);
      velocity = (e.pageX - lastX) / dt;
      lastX = e.pageX;
      lastTime = now;
      el.scrollLeft = startScrollLeft - dx;
    }
  });

  const endDrag = () => {
    if (!isDown) return;
    isDown = false;
    el.classList.remove("is-dragging");

    if (hasDragged) {
      suppressClickUntil = performance.now() + 80;
      let momentum = velocity * 16;
      const glide = () => {
        if (Math.abs(momentum) < 0.35) {
          momentumId = null;
          return;
        }
        el.scrollLeft -= momentum;
        momentum *= 0.92;
        momentumId = requestAnimationFrame(glide);
      };
      if (Math.abs(momentum) >= 0.6) {
        momentumId = requestAnimationFrame(glide);
      }
    }
  };

  window.addEventListener("mouseup", endDrag);
  window.addEventListener("blur", endDrag);

  // Prevent accidental button click right after dragging
  el.addEventListener("click", (e) => {
    if (performance.now() < suppressClickUntil) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  // Support desktop mouse wheel to scroll horizontally
  el.addEventListener("wheel", (e) => {
    if (el.scrollWidth <= el.clientWidth) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      stopMomentum();
      el.scrollLeft += e.deltaY * 0.9;
    }
  }, { passive: false });
}

window.selectChip = function(appId) {
  haptic();
  activeAppFilter = appId;
  recordChipUsage(appId);
  renderChips();
  renderStockFeed();
};

window.setStockStatusFilter = function(status) {
  haptic();
  activeStockStatusFilter = status;
  document.querySelectorAll(".status-tab-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.statusFilter === status);
  });
  renderChips();
  renderStockFeed();
};

// ----------------------------------------------------------------------------
// Render Stock Feed Cards (Brand Themed + Interactive Capsules)
// ----------------------------------------------------------------------------
// ============================================================================
// 🔍 Smart Multi-Category Search Engine (Shared across Stock & Bindings)
// ============================================================================
const SEARCH_FACET_DEFS = [
  { key: "all", icon: "✨", label: "ทั้งหมด" },
  { key: "id", icon: "🆔", label: "ID จอ" },
  { key: "email", icon: "✉️", label: "อีเมล" },
  { key: "password", icon: "🔑", label: "รหัสผ่าน" },
  { key: "pin", icon: "🔢", label: "PIN" },
  { key: "customer", icon: "👤", label: "ลูกค้า" },
  { key: "app", icon: "🎬", label: "แอป/อื่นๆ" }
];

function buildStockCustomerLookup() {
  const byAccountId = new Map();
  const byEmail = new Map();
  if (Array.isArray(rawBindings)) {
    rawBindings.forEach(b => {
      const cust = (b.customer_name || "").trim().toLowerCase();
      if (!cust) return;
      if (b.account_id) {
        if (!byAccountId.has(b.account_id)) byAccountId.set(b.account_id, []);
        byAccountId.get(b.account_id).push(cust);
      }
      const em = (b._emailLower || "").trim().toLowerCase();
      if (em) {
        if (!byEmail.has(em)) byEmail.set(em, []);
        byEmail.get(em).push(cust);
      }
    });
  }
  return { byAccountId, byEmail };
}

function getStockAccountMatchFlags(group, acc, emailKey, query, custLookup) {
  if (!query) return { all: true, id: false, email: false, password: false, pin: false, customer: false, app: false, any: true };
  const cleanIdQ = query.replace(/^#/, "").trim();
  const screens = acc.screens || [];

  const id = cleanIdQ.length > 0 && screens.some(s => s.display_id && String(s.display_id).toLowerCase().includes(cleanIdQ));
  const email = Boolean((acc.email || emailKey || "").toLowerCase().includes(query));
  const password = Boolean((acc.password || "").toLowerCase().includes(query));
  const pin = screens.some(s => s.pin_code && String(s.pin_code).toLowerCase().includes(query));

  let customer = false;
  if (custLookup) {
    const emailLower = (acc.email || emailKey || "").trim().toLowerCase();
    const emCusts = custLookup.byEmail.get(emailLower);
    if (emCusts && emCusts.some(c => c.includes(query))) {
      customer = true;
    } else {
      customer = screens.some(s => {
        const list = custLookup.byAccountId.get(s.id);
        return list && list.some(c => c.includes(query));
      });
    }
  }

  const app = Boolean(
    (group.appName || "").toLowerCase().includes(query) ||
    (group.pkgName || "").toLowerCase().includes(query) ||
    screens.some(s =>
      (s.profile_name && s.profile_name.toLowerCase().includes(query)) ||
      (s.cookie_data && String(s.cookie_data).toLowerCase().includes(query))
    )
  );

  const any = id || email || password || pin || customer || app;
  return { all: any, id, email, password, pin, customer, app, any };
}

function getBindingMatchFlags(b, query) {
  if (!query) return { all: true, id: false, email: false, password: false, pin: false, customer: false, app: false, any: true };
  const cleanIdQ = query.replace(/^#/, "").trim();

  const id = cleanIdQ.length > 0 && Boolean(b._displayIdLower && b._displayIdLower.includes(cleanIdQ));
  const email = Boolean(b._emailLower && b._emailLower.includes(query));
  const linkedAcc = b.account_id ? accountsByIdMap.get(b.account_id) : null;
  const pwLower = (b._passwordLower || (linkedAcc && linkedAcc.password ? String(linkedAcc.password).toLowerCase() : ""));
  const password = Boolean(pwLower && pwLower.includes(query));
  const pin = Boolean(b._pinLower && b._pinLower.includes(query));
  const customer = Boolean(b._custLower && b._custLower.includes(query));
  const app = Boolean(
    (b.app_name || "").toLowerCase().includes(query) ||
    (b.package_name || "").toLowerCase().includes(query) ||
    (b.raw_account_data || "").toLowerCase().includes(query) ||
    (b._dateSearchStr && b._dateSearchStr.includes(query))
  );

  const any = id || email || password || pin || customer || app;
  return { all: any, id, email, password, pin, customer, app, any };
}

function renderSearchFacetsBar(query, counts) {
  const bar = document.getElementById("search-facets-bar");
  if (!bar) return;

  if (!query) {
    bar.style.display = "none";
    bar.innerHTML = "";
    return;
  }

  bar.style.display = "flex";
  const prevScrollLeft = bar.scrollLeft;

  bar.innerHTML = SEARCH_FACET_DEFS.map(def => {
    const cnt = counts[def.key] || 0;
    const isActive = activeSearchCategory === def.key;
    const hitClass = cnt > 0 ? "has-hits" : "zero-hits";
    return `
      <button type="button" class="search-facet-pill ${hitClass} ${isActive ? 'active' : ''}" data-facet="${def.key}" title="กรองผลลัพธ์เฉพาะ: ${def.label} (${cnt} รายการ)">
        <span>${def.icon}</span>
        <span>${def.label}</span>
        <span class="search-facet-count">${cnt}</span>
      </button>
    `;
  }).join("");

  bar.scrollLeft = prevScrollLeft;
  const activePill = bar.querySelector(".search-facet-pill.active");
  if (activePill) {
    smoothCenterHorizontalItem(bar, activePill, 300);
  }
}

function renderStockFeed() {
  const feed = document.getElementById("stock-feed");
  if (!feed) return;

  hasRenderedStockFeed = true;
  stockFeedDirty = false;

  const now = new Date();
  const q = (searchQuery || "").trim().toLowerCase();
  const custLookup = q ? buildStockCustomerLookup() : null;
  const facetCounts = { all: 0, id: 0, email: 0, password: 0, pin: 0, customer: 0, app: 0 };
  const matchedEmailsByGroupKey = new Map();

  // Helper: check if an account passes status filter
  const passesStatusFilter = (acc, statusFilter) => {
    const hasAvail = acc.screens.some(s => s.status === "available");
    const hasBroken = acc.hasBroken || acc.screens.some(s => s.status === "broken");
    if (statusFilter === "available") return hasAvail;
    if (statusFilter === "broken") return hasBroken;
    return true;
  };

  // Pre-evaluate every group & account for exact per-category counts + filtering
  // When searching under status "all", search across allAppGroups so expired(<=24h), used & pending_verify accounts are always found!
  const sourceGroupsForFeed = (q && activeStockStatusFilter === "all") ? allAppGroups : appGroups;
  const filteredGroups = [];
  let hiddenStatusMatchCount = 0;
  const seenVisibleKeys = new Set();

  Object.entries(sourceGroupsForFeed).forEach(([groupKey, group]) => {
    if (activeAppFilter !== "all" && group.appId !== activeAppFilter) return;

    const emailKeys = Object.keys(group.accountsByEmail);
    const matchingEmails = [];

    emailKeys.forEach(emailKey => {
      const acc = group.accountsByEmail[emailKey];
      const inCurrentStatus = passesStatusFilter(acc, activeStockStatusFilter);

      if (!q) {
        if (inCurrentStatus) matchingEmails.push(emailKey);
        return;
      }

      const flags = getStockAccountMatchFlags(group, acc, emailKey, q, custLookup);
      if (!inCurrentStatus) {
        if (flags[activeSearchCategory]) hiddenStatusMatchCount++;
        return;
      }

      if (flags.any) {
        facetCounts.all++;
        if (flags.id) facetCounts.id++;
        if (flags.email) facetCounts.email++;
        if (flags.password) facetCounts.password++;
        if (flags.pin) facetCounts.pin++;
        if (flags.customer) facetCounts.customer++;
        if (flags.app) facetCounts.app++;
      }

      if (flags[activeSearchCategory]) {
        matchingEmails.push(emailKey);
        seenVisibleKeys.add(`${groupKey}::${emailKey.toLowerCase()}`);
      }
    });

    if (matchingEmails.length > 0) {
      matchedEmailsByGroupKey.set(groupKey, matchingEmails);
      filteredGroups.push([groupKey, group]);
    }
  });

  // When searching under "available" or "broken", also count expired/used/pending_verify matches hidden in allAppGroups
  // so the 1-tap "พบ X รายการในสถานะ ทั้งหมด" button always appears!
  if (q && activeStockStatusFilter !== "all") {
    Object.entries(allAppGroups).forEach(([groupKey, group]) => {
      if (activeAppFilter !== "all" && group.appId !== activeAppFilter) return;
      Object.keys(group.accountsByEmail).forEach(emailKey => {
        const keyLower = `${groupKey}::${emailKey.toLowerCase()}`;
        if (seenVisibleKeys.has(keyLower)) return;
        const alreadyInAppGroups = Boolean(appGroups[groupKey] && appGroups[groupKey].accountsByEmail[emailKey]);
        if (alreadyInAppGroups) return;
        const acc = group.accountsByEmail[emailKey];
        const flags = getStockAccountMatchFlags(group, acc, emailKey, q, custLookup);
        if (flags[activeSearchCategory] || flags.any) {
          hiddenStatusMatchCount++;
        }
      });
    });
  }

  if (currentView === "stock") {
    renderSearchFacetsBar(q, facetCounts);
  }

  if (q) {
    const cleanStockIdQ = q.replace(/^#/, "").trim();
    const getGroupSearchRank = (group) => {
      if (!cleanStockIdQ) return 0;
      const allScreens = Object.values(group.accountsByEmail).flatMap(acc => acc.screens || []);
      if (allScreens.some(s => String(s.display_id || "").toLowerCase() === cleanStockIdQ)) return 1000;
      if (Object.keys(group.accountsByEmail).some(e => e.toLowerCase() === q)) return 800;
      if (allScreens.some(s => String(s.display_id || "").toLowerCase().startsWith(cleanStockIdQ))) return 600;
      if (allScreens.some(s => String(s.pin_code || "").toLowerCase() === cleanStockIdQ)) return 400;
      return 100;
    };
    filteredGroups.sort(([, gA], [, gB]) => getGroupSearchRank(gB) - getGroupSearchRank(gA));
  }

  if (filteredGroups.length === 0) {
    let emptyTitle = q ? `ไม่พบผลลัพธ์สำหรับ "${escapeHtml(q)}"` : "ไม่พบสต็อกพร้อมขาย";
    let emptyDesc = q
      ? "ลองเปลี่ยนประเภทการค้นหาด้านบน หรือล้างคำค้นหา"
      : "ไม่มีบัญชีสถานะว่าง หรือบัญชีกำลังจะหมดอายุใน 24 ชม.";
    let emptyIcon = q ? "🔍" : "📭";
    if (!q && activeStockStatusFilter === "broken") {
      emptyIcon = "🎉";
      emptyTitle = "ไม่พบบัญชีที่มีปัญหา";
      emptyDesc = "ยอดเยี่ยม! ทุกบัญชีในระบบปกติ ไม่มีจอที่ติดสถานะมีปัญหา";
    } else if (!q && activeStockStatusFilter === "available") {
      emptyTitle = "ไม่มีจอว่างพร้อมขายในขณะนี้";
      emptyDesc = "ยังไม่มีจอสถานะ 'ว่าง' หรือกำลังจะหมดอายุใน 24 ชม.";
    }
    const switchAllBtnHtml = (q && activeStockStatusFilter !== "all" && hiddenStatusMatchCount > 0)
      ? `<button type="button" id="btn-search-switch-status-all" style="margin-top: 12px; padding: 8px 16px; border-radius: 999px; border: 1px solid rgba(56, 189, 248, 0.45); background: rgba(56, 189, 248, 0.16); color: #7dd3fc; font-weight: 700; font-size: 12px; cursor: pointer;">🔍 พบ ${hiddenStatusMatchCount} รายการในสถานะ "ทั้งหมด" (แตะเพื่อดู)</button>`
      : "";
    feed.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">${emptyIcon}</div>
        <div class="empty-title">${emptyTitle}</div>
        <p style="font-size:12px; color:var(--text-dim); margin-top:4px;">${emptyDesc}</p>
        ${switchAllBtnHtml}
      </div>
    `;
    const switchAllBtn = document.getElementById("btn-search-switch-status-all");
    if (switchAllBtn) {
      switchAllBtn.addEventListener("click", () => setStockStatusFilter("all"));
    }
    return;
  }

  const allRowsByAppEmail = new Map();
  (allAccountsList || []).forEach(row => {
    if (!row) return;
    const em = String(row.email || "").trim().toLowerCase();
    if (!em) return;
    const mapKey = `${row.app_id || ""}::${em}`;
    if (!allRowsByAppEmail.has(mapKey)) allRowsByAppEmail.set(mapKey, []);
    allRowsByAppEmail.get(mapKey).push(row);
  });

  let html = "";

  filteredGroups.forEach(([groupKey, group]) => {
    const theme = getAppTheme(group.appName);
    const validEmailKeys = matchedEmailsByGroupKey.get(groupKey) || [];

    if (validEmailKeys.length === 0) return;

    const isFlexibleGroup = isFlexibleStockAppObj(group.appName);

    html += `
      <div class="group-card" style="--brand-color: ${theme.color}; --brand-gradient: ${theme.gradient}; --brand-border: ${theme.border};">
        <div class="group-header">
          <div class="group-title-wrap">
            <div class="group-app-name">
              <span class="app-brand-badge">${getAppLogoHtml(group.appName, "md", theme)}</span>
              <span>${escapeHtml(cleanAppDisplayName(group.appName).toUpperCase())}</span>
            </div>
            ${group.pkgName ? 
              `<span class="group-pkg-name btn-open-pkg-picker" data-group-key="${escapeHtml(groupKey)}" data-app-id="${escapeHtml(group.appId)}" title="คลิกเพื่อเปลี่ยนแพ็กเกจ & ปรับจำนวนจอ">[${escapeHtml(group.pkgName)}] <span class="pkg-edit-icon">✏️</span></span>` : 
              (isFlexibleGroup ?
                `<span class="group-pkg-name disney-flex btn-open-pkg-picker" data-group-key="${escapeHtml(groupKey)}" data-app-id="${escapeHtml(group.appId)}" title="แพ็กเกจอิสระ: เลือกประเภทแพ็กเกจได้ตอนส่งมอบจอ">[${theme.icon} แพ็กเกจอิสระ • เลือกตอนส่งมอบ]</span>` :
                `<span class="group-pkg-name unassigned btn-open-pkg-picker" data-group-key="${escapeHtml(groupKey)}" data-app-id="${escapeHtml(group.appId)}" title="คลิกเพื่อเลือกแพ็กเกจ & ปรับจำนวนจอ">[⚠️ ยังไม่กำหนดแพ็กเกจ ▾]</span>`
              )
            }
          </div>
          <div style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap;">
            <button type="button" class="group-smart-fetch-btn" data-app-id="${escapeHtml(group.appId)}" title="⚡ ดึงรหัสอัจฉริยะ (คัดสรรจอว่างและจอแชร์ที่ดีที่สุด)">
              ⚡ ดึงอัจฉริยะ
            </button>
            ${(group.appName || '').toLowerCase().includes("disney") ? `
            <button type="button" class="group-disney-btn" data-app-id="${escapeHtml(group.appId)}" title="เปิดวิซาร์ดผูก Disney+ และส่งรหัส OTP">
              🏰 ผูก Disney+
            </button>
            ` : ""}
            <button type="button" class="group-sales-btn" data-app-id="${escapeHtml(group.appId)}" title="คัดลอกบทเสนอขาย (ปกติ)">
              📢 เสนอขาย
            </button>
            <button type="button" class="group-copy-app-btn" data-app-id="${escapeHtml(group.appId)}" title="คัดลอกสต็อกทั้งแอปนี้">
              📋 คัดลอกทั้งแอป (${group.totalScreens})
            </button>
          </div>
        </div>
    `;

    validEmailKeys.forEach(emailKey => {
      const acc = group.accountsByEmail[emailKey];
      const pwdText = isPasswordHidden ? "••••••••" : acc.password;

      // Expiry calculation & Health Badge
      const expiryInfo = getStockExpiryInfo(acc.expiry_date, now);
      const expiryDisplay = expiryInfo.display;
      const expiryStatusClass = expiryInfo.statusClass;

      // Filter screens based on activeStockStatusFilter
      let screensToDisplay = [...acc.screens];
      if (activeStockStatusFilter === "available") {
        screensToDisplay = screensToDisplay.filter(s => s.status === "available");
      } else if (activeStockStatusFilter === "broken") {
        screensToDisplay = screensToDisplay.filter(s => s.status === "broken");
      }

      // Sort screens
      const sortedScreens = screensToDisplay.sort((a, b) => {
        const nameA = a.profile_name || "";
        const nameB = b.profile_name || "";
        const numMatchA = nameA.match(/\d+/);
        const numMatchB = nameB.match(/\d+/);
        if (numMatchA && numMatchB) {
          const diff = parseInt(numMatchA[0], 10) - parseInt(numMatchB[0], 10);
          if (diff !== 0) return diff;
        }
        return nameA.localeCompare(nameB, "th", { numeric: true, sensitivity: "base" });
      });

      const isAccountBroken = acc.hasBroken || brokenEmailsSet.has(emailKey.toLowerCase());
      const collapseKey = `${groupKey}::${emailKey.toLowerCase()}`;
      const isBrokenExpanded = isAccountBroken && expandedBrokenCardKeys.has(collapseKey);
      const fullGroupRows = allRowsByAppEmail.get(`${group.appId || ""}::${emailKey.toLowerCase()}`) || acc.screens || [];
      const nonUsedGroupRows = fullGroupRows.filter(r => r && r.status !== "used");
      const isAllEligiblePendingVerify = nonUsedGroupRows.length > 0 && nonUsedGroupRows.every(r => r.status === "pending_verify");

      const brokenSummaryHtml = isAccountBroken ? `
          <div class="broken-card-summary" role="button" tabindex="0" aria-expanded="${isBrokenExpanded ? 'true' : 'false'}" title="แตะเพื่อกาง/พับรายละเอียดบัญชีที่มีปัญหา">
            <div class="broken-summary-left">
              <div class="broken-summary-top-row">
                <span class="broken-summary-badge">
                  <span class="broken-pulse-dot"></span>
                  <span>มีปัญหา</span>
                </span>
                <span class="broken-summary-screens-pill">${sortedScreens.length} จอ</span>
                ${expiryInfo.isValid ? `
                  <span class="broken-summary-expiry-pill ${expiryStatusClass}">
                    <span>${expiryStatusClass === 'healthy' ? '🟢' : expiryStatusClass === 'warning' ? '🟡' : '🔴'}</span>
                    <span>${escapeHtml(expiryInfo.shortLabel)}</span>
                  </span>
                ` : ''}
              </div>
              <div class="broken-summary-email-row">
                <span class="broken-summary-email">${escapeHtml(acc.email)}</span>
              </div>
            </div>
            <div class="broken-summary-right">
              <span class="broken-expand-pill">
                <span class="broken-expand-label">${isBrokenExpanded ? 'พับเก็บ' : 'ดูรายละเอียด'}</span>
                <svg class="broken-expand-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="6 9 12 15 18 9"></polyline>
                </svg>
              </span>
            </div>
          </div>
      ` : '';

      const cardInnerBodyHtml = `
          <div class="acc-cred-row">
            <!-- Email row with clean header (label left, pending-verify + broken actions right) + full-width copy capsule -->
            <div class="cred-item cred-item-stacked">
              <div class="cred-item-header">
                <span class="cred-label">🔹 อีเมล</span>
                <div class="cred-header-actions">
                  <button type="button"
                          class="action-icon-btn btn-send-group-pending-verify ${isAllEligiblePendingVerify ? 'active' : ''}"
                          title="${isAllEligiblePendingVerify ? 'บัญชีนี้อยู่ในคิวรอตรวจเช็คอยู่แล้ว' : '⏳ ส่งบัญชีนี้กลับไปที่คิวรอตรวจเช็ค (Pending Verify)'}"
                          data-email="${escapeHtml(acc.email)}"
                          data-app-id="${escapeHtml(group.appId)}"
                          data-group-key="${escapeHtml(groupKey)}"
                          data-email-key="${escapeHtml(emailKey)}">
                    <svg viewBox="0 0 24 24" style="width: 11.5px; height: 11.5px; fill: none; stroke: currentColor; stroke-width: 2.3; stroke-linecap: round; stroke-linejoin: round;" aria-hidden="true"><path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/></svg>
                    <span>${isAllEligiblePendingVerify ? 'รอตรวจเช็คอยู่' : 'ส่งรอตรวจเช็ค'}</span>
                  </button>
                  <button type="button" 
                          class="action-icon-btn btn-toggle-group-broken ${isAccountBroken ? 'active' : ''}" 
                          title="${isAccountBroken ? 'กำลังแก้ไขปัญหา (แตะเพื่อกู้คืนสถานะ / เปลี่ยนข้อมูล)' : '⚠️ ติดสถานะบัญชีมีปัญหา (ทุกจอในกลุ่ม)'}" 
                          data-email="${escapeHtml(acc.email)}" 
                          data-app-id="${escapeHtml(group.appId)}" 
                          data-group-key="${escapeHtml(groupKey)}" 
                          data-email-key="${escapeHtml(emailKey)}">
                    <svg viewBox="0 0 24 24" style="width: 12px; height: 12px; fill: currentColor;"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/></svg>
                    <span>${isAccountBroken ? 'มีปัญหา' : 'แจ้งปัญหา'}</span>
                  </button>
                </div>
              </div>
              <div class="cred-pill-box" data-copy-val="${escapeHtml(acc.email)}" data-copy-label="อีเมล" title="แตะเพื่อคัดลอกอีเมล">
                <span class="cred-val">${escapeHtml(acc.email)}</span>
                <button type="button" class="btn-mini-copy" data-copy-val="${escapeHtml(acc.email)}" data-copy-label="อีเมล">คัดลอก</button>
              </div>
            </div>

            <!-- Password row with clean left-aligned label + full-width copy/edit capsule -->
            <div class="cred-item cred-item-stacked">
              <div class="cred-item-header">
                <span class="cred-label">🔑 รหัสผ่าน</span>
              </div>
              <div class="cred-pill-box" data-copy-val="${escapeHtml(acc.password)}" data-copy-label="รหัสผ่าน" title="แตะเพื่อคัดลอกรหัสผ่าน">
                <span class="cred-val pwd" data-real-pwd="${escapeHtml(acc.password)}" data-hidden="${isPasswordHidden ? 'true' : 'false'}">${escapeHtml(pwdText)}</span>
                <button type="button" class="btn-inline-pwd-toggle" title="ซ่อน/แสดงรหัส">${isPasswordHidden ? '👁️' : '🙈'}</button>
                <button type="button" class="btn-mini-copy" data-copy-val="${escapeHtml(acc.password)}" data-copy-label="รหัสผ่าน">คัดลอก</button>
                <button type="button" class="btn-mini-edit-acc-pw" data-group-key="${escapeHtml(groupKey)}" data-email-key="${escapeHtml(emailKey)}" title="แก้ไขรหัสผ่าน / สุ่มรหัสใหม่">✏️</button>
              </div>
            </div>

            <!-- Expiry row -->
            <div class="acc-expiry-box">
              <span class="cred-label">📅 หมดอายุ:</span>
              <span class="acc-expiry-badge ${expiryStatusClass}">
                <span>${expiryStatusClass === 'healthy' ? '🟢' : expiryStatusClass === 'warning' ? '🟡' : '🔴'}</span>
                <span>${escapeHtml(expiryDisplay)}</span>
              </span>
            </div>
            ${getMasterAccountUpdatedHtml(acc, "margin-top: 2px;")}

            <!-- Package row -->
            <div class="acc-pkg-row">
              <span class="cred-label">📦 แพ็กเกจ:</span>
              <span class="acc-pkg-chip btn-open-pkg-picker ${group.pkgName ? '' : (isFlexibleGroup ? 'disney-flex' : 'unassigned')}" 
                    data-group-key="${escapeHtml(groupKey)}" 
                    data-email="${escapeHtml(acc.email)}" 
                    title="${isFlexibleGroup && !group.pkgName ? 'เลือกประเภทแพ็กเกจได้อย่างอิสระในขั้นตอนการส่งมอบจอ' : 'คลิกเพื่อเปลี่ยนแพ็กเกจเฉพาะบัญชีนี้'}">
                ${group.pkgName ? `<span>${escapeHtml(group.pkgName)}</span> <span>✏️</span>` : (isFlexibleGroup ? `<span>✨ เลือกแพ็กเกจอิสระตอนส่งมอบ</span>` : `<span>⚠️ ยังไม่กำหนดแพ็กเกจ ▾</span>`)}
              </span>
            </div>
          </div>

          <!-- Screens Slot List (Hidden with CTA when package is unassigned, EXCEPT Disney+ & Netflix which use flexible delivery packages) -->
          ${!group.pkgName && !isFlexibleGroup && !isAccountBroken ? `
          <div class="screens-section screens-unassigned-box">
            <div class="unassigned-box-header">
              <span class="unassigned-box-icon">⏳</span>
              <div class="unassigned-box-text">
                <div class="unassigned-box-title">รอกำหนดประเภทแพ็กเกจ</div>
                <div class="unassigned-box-sub">ซ่อนจอและปุ่มส่งจอไว้ชั่วคราว (มี ${sortedScreens.length} จอในระบบ) — เลือกแพ็กเกจเพื่อเปิดขาย</div>
              </div>
            </div>
            <button type="button"
              class="btn-open-pkg-picker btn-assign-pkg-cta"
              data-group-key="${escapeHtml(groupKey)}"
              data-email="${escapeHtml(acc.email)}">
              <span>📦</span>
              <span>เลือกแพ็กเกจเพื่อเปิดใช้งาน</span>
            </button>
          </div>
          ` : `
          <div class="screens-section">
            <div class="screens-title">
              <span class="live-pulse-dot"></span>
              <span>${isAccountBroken ? 'จอในบัญชีที่มีปัญหา' : (sortedScreens.every(s => s.status === 'available' && (!s.expiry_date || (new Date(s.expiry_date).getTime() - now.getTime()) > 24 * 60 * 60 * 1000)) ? 'จอว่างพร้อมส่ง' : 'รายการจอทั้งหมดในบัญชี')} (${sortedScreens.length} จอ)</span>
            </div>
            <div class="screens-grid">
              ${sortedScreens.map(s => {
                const pName = s.profile_name || "จอว่าง";
                const hasPin = Boolean(s.pin_code && s.pin_code !== "-" && s.pin_code.trim() !== "");
                const pinTxt = hasPin ? `🔒 PIN: ${s.pin_code}` : "🔓 ไม่มี PIN";
                const screenId = s.display_id || s.id || "";
                const isBrokenScreen = s.status === "broken";
                const isUsedScreen = s.status === "used";
                const isPendingVerifyScreen = s.status === "pending_verify";
                const sExpMs = s.expiry_date ? new Date(s.expiry_date).getTime() : NaN;
                const isExpiredAvailScreen = s.status === "available" && Number.isFinite(sExpMs) && (sExpMs - now.getTime()) <= (24 * 60 * 60 * 1000);
                const nonSellableTagHtml = isBrokenScreen
                  ? `<button type="button" class="btn-screen-broken-tag" style="background: rgba(245, 158, 11, 0.15); border: 1px solid rgba(245, 158, 11, 0.4); color: #fbbf24; font-size: 11px; padding: 4px 8px; border-radius: 6px; cursor: default;" title="จอนี้ติดสถานะมีปัญหา">⚠️ มีปัญหา</button>`
                  : isUsedScreen
                    ? `<button type="button" class="btn-screen-broken-tag" style="background: rgba(234, 179, 8, 0.14); border: 1px solid rgba(234, 179, 8, 0.4); color: #fde047; font-size: 11px; padding: 4px 8px; border-radius: 6px; cursor: default;" title="จอนี้ถูกใช้งานแล้ว">🟡 ใช้แล้ว</button>`
                    : isPendingVerifyScreen
                      ? `<button type="button" class="btn-screen-broken-tag" style="background: rgba(139, 92, 246, 0.16); border: 1px solid rgba(167, 139, 250, 0.45); color: #c4b5fd; font-size: 11px; padding: 4px 8px; border-radius: 6px; cursor: default;" title="จอนี้รอตรวจสอบในคิว">⏳ รอเช็ก</button>`
                      : isExpiredAvailScreen
                        ? `<button type="button" class="btn-screen-broken-tag" style="background: rgba(239, 68, 68, 0.16); border: 1px solid rgba(248, 113, 113, 0.45); color: #fca5a5; font-size: 11px; padding: 4px 8px; border-radius: 6px; cursor: default;" title="บัญชีนี้หมดอายุแล้วหรือเหลือน้อยกว่า 24 ชม.">⏰ หมดอายุ</button>`
                        : "";
                return `
                  <div class="screen-item ${isBrokenScreen ? 'broken' : ''}">
                    <div class="screen-info-col">
                      <div class="screen-primary-info">
                        <span class="live-pulse-dot" style="${isBrokenScreen ? 'background: #f59e0b;' : (isExpiredAvailScreen ? 'background: #ef4444;' : (isUsedScreen ? 'background: #eab308;' : (isPendingVerifyScreen ? 'background: #a78bfa;' : '')))}"></span>
                        <span class="screen-slot-badge" style="${isBrokenScreen ? 'background: rgba(245, 158, 11, 0.2); border-color: rgba(245, 158, 11, 0.5); color: #fbbf24;' : ''}">
                          ${isBrokenScreen ? '⚠️ ' : ''}${escapeHtml(pName)}
                        </span>
                        ${screenId ? `
                          <span class="screen-id-tag" data-copy-val="${escapeHtml(String(screenId))}" data-copy-label="ID จอ" title="แตะเพื่อคัดลอก ID จอ">
                            🆔 #${escapeHtml(String(screenId))}
                          </span>
                        ` : ''}
                      </div>
                      <span class="screen-pin-tag ${hasPin ? 'has-pin' : ''}">${escapeHtml(pinTxt)}</span>
                    </div>
                    <div style="display: flex; align-items: center; gap: 4px; flex-shrink: 0;">
                      <button type="button" class="btn-screen-edit"
                        data-account-id="${s.id}"
                        data-group-key="${escapeHtml(groupKey)}"
                        data-email-key="${escapeHtml(emailKey)}"
                        title="แก้ไขจอนี้: เปลี่ยน/สุ่ม PIN, แก้ไขรหัสผ่าน, ชื่อจอ, อุปกรณ์">
                        ✏️
                      </button>
                      ${nonSellableTagHtml ? nonSellableTagHtml : `
                      <button type="button" class="btn-screen-send"
                        data-account-id="${s.id}"
                        data-app-name="${escapeHtml(group.appName)}"
                        data-app-id="${escapeHtml(group.appId)}"
                        data-email="${escapeHtml(acc.email)}"
                        data-password="${escapeHtml(acc.password)}"
                        data-screen-name="${escapeHtml(pName)}"
                        data-pin-txt="${escapeHtml(pinTxt)}"
                        data-pin-code="${escapeHtml(s.pin_code || '')}"
                        data-expiry="${escapeHtml(expiryDisplay)}"
                        data-screen-id="${escapeHtml(String(screenId))}"
                        data-group-key="${escapeHtml(groupKey)}"
                        data-pkg-name="${escapeHtml(group.pkgName || '')}"
                        data-device-type="${escapeHtml(s.device_type || '')}">
                        🚀 ส่งจอนี้
                      </button>
                      `}
                    </div>
                  </div>
                `;
              }).join("")}
            </div>
          </div>
          `}

          <!-- Account Action Buttons (Edit Account & Copy Script & Delete Account) -->
          <div class="acc-actions-grid" style="display: grid; grid-template-columns: 1fr 1.2fr auto; gap: 6px; margin-top: 4px;">
            <button type="button" class="btn-edit-account-all" data-group-key="${escapeHtml(groupKey)}" data-email-key="${escapeHtml(emailKey)}" title="แก้ไขข้อมูลบัญชีนี้ และทุกจอ">
              <span>✏️</span>
              <span>แก้ไขบัญชี</span>
            </button>
            <button type="button" class="btn-copy-account-script" data-group-key="${escapeHtml(groupKey)}" data-email-key="${escapeHtml(emailKey)}" style="margin-top: 0;">
              <span>📋</span>
              <span>1-Tap คัดลอก</span>
            </button>
            <button type="button" class="btn-delete-account-group" data-group-key="${escapeHtml(groupKey)}" data-email-key="${escapeHtml(emailKey)}" title="🗑️ ลบบัญชี ${escapeHtml(acc.email)} ออกจากฐานข้อมูล">
              <span>🗑️</span>
              <span>ลบบัญชีนี้</span>
            </button>
          </div>
      `;

      html += `
        <div class="account-card ${isAccountBroken ? `broken-account broken-collapsible${isBrokenExpanded ? ' is-expanded' : ''}` : ''}" data-account-email="${escapeHtml(emailKey.toLowerCase())}" ${isAccountBroken ? `data-collapse-key="${escapeHtml(collapseKey)}"` : ''}>
          ${brokenSummaryHtml}
          ${isAccountBroken ? `
            <div class="broken-card-body-wrap">
              <div class="broken-card-body-inner">
                ${cardInnerBodyHtml}
              </div>
            </div>
          ` : cardInnerBodyHtml}
        </div>
      `;
    });

    html += `</div>`;
  });

  feed.innerHTML = html;
}

// Inline toggle password
window.toggleInlinePwd = function(btnEl) {
  haptic();
  const pwdEl = btnEl.previousElementSibling;
  if (!pwdEl) return;
  const isHidden = pwdEl.dataset.hidden === "true";
  if (isHidden) {
    pwdEl.textContent = pwdEl.dataset.realPwd;
    pwdEl.dataset.hidden = "false";
    btnEl.textContent = "🙈";
  } else {
    pwdEl.textContent = "••••••••";
    pwdEl.dataset.hidden = "true";
    btnEl.textContent = "👁️";
  }
};

// ----------------------------------------------------------------------------
// 1-Tap Copy Logic (Exact User Template Format + Micro-Animations)
// ----------------------------------------------------------------------------

// 1. Copy Account Script (Exact Format)
window.copyAccountScript = async function(groupKey, emailKey, btnEl) {
  haptic();
  const group = getStockGroupByKey(groupKey, emailKey);
  if (!group) return;
  const acc = group.accountsByEmail[emailKey];
  if (!acc) return;

  const now = new Date();
  const expiryStr = getStockExpiryInfo(acc.expiry_date, now).display;

  const sortedScreens = [...acc.screens].sort((a, b) => {
    const nameA = a.profile_name || "";
    const nameB = b.profile_name || "";
    const numMatchA = nameA.match(/\d+/);
    const numMatchB = nameB.match(/\d+/);
    if (numMatchA && numMatchB) {
      const diff = parseInt(numMatchA[0], 10) - parseInt(numMatchB[0], 10);
      if (diff !== 0) return diff;
    }
    return nameA.localeCompare(nameB, "th", { numeric: true, sensitivity: "base" });
  });

  let text = `🎬 *${group.appName.toUpperCase()}*\n`;
  if (group.pkgName && group.pkgName.trim() !== "") {
    text += `[${group.pkgName.trim()}]\n`;
  }
  text += `──────────────────────────\n`;
  text += `🔹 อีเมลล์: ${acc.email}\n`;
  text += `🔑 รหัสผ่าน: ${acc.password}\n`;
  if (expiryStr !== "-") {
    text += `📅 วันหมดอายุ: ${expiryStr}\n`;
  }
  text += `  จอว่างพร้อมส่ง:\n`;
  sortedScreens.forEach(s => {
    const profName = s.profile_name || "จอว่าง";
    const pinStr = (s.pin_code && s.pin_code !== "-") ? `PIN: ${s.pin_code}` : "ไม่มี PIN";
    const screenId = s.display_id || s.id || "";
    const idTxt = screenId ? ` (ID: #${screenId})` : "";
    text += `    • 🟢 ${profName}${idTxt} | ${pinStr}\n`;
  });
  text += `\n━━━━━━━━━━━━━━━━━━━━━━━━━━`;

  await copyToClipboard(text);

  // Micro-interaction animation on the button
  if (btnEl) {
    const originalContent = btnEl.innerHTML;
    btnEl.innerHTML = `<span>✅</span><span>คัดลอกสคริปต์แล้ว!</span>`;
    btnEl.style.background = "linear-gradient(135deg, #059669 0%, #10b981 100%)";
    btnEl.style.color = "#ffffff";
    btnEl.style.borderColor = "#34d399";
    setTimeout(() => {
      btnEl.innerHTML = originalContent;
      btnEl.style.background = "";
      btnEl.style.color = "";
      btnEl.style.borderColor = "";
    }, 1500);
  }

  showToast(`⚡ คัดลอกสคริปต์ ${group.appName} สำเร็จ!`);
};

// 2. Copy Single Screen Handover
window.copySingleScreen = async function(appName, email, password, screenName, pinTxt, expiryDisplay, screenId, btnEl) {
  haptic();

  const cleanId = (screenId && screenId !== "-" && screenId !== "undefined" && screenId !== "null") 
    ? String(screenId).trim().replace(/^#/, '') 
    : "";
  const headerTitle = cleanId 
    ? `🎬 *${(appName || '').toUpperCase()}* #${cleanId}` 
    : `🎬 *${(appName || '').toUpperCase()}*`;

  const cleanScreenName = (screenName || "จอว่าง").trim();
  const formattedProfile = cleanScreenName.startsWith("🟢") 
    ? cleanScreenName 
    : `🟢 ${cleanScreenName}`;

  const cleanPin = (pinTxt || "🔓 ไม่มี PIN").trim().replace(/^🔢\s*/, "");

  let text = `${headerTitle}\n`;
  text += `──────────────────────────\n`;
  text += `🔹 อีเมลล์: ${email}\n`;
  text += `🔑 รหัสผ่าน: ${password}\n`;
  text += `👤 โปรไฟล์: ${formattedProfile}\n`;
  text += `🔢 ${cleanPin}\n`;
  text += `━━━━━━━━━━━━━━━━━━━━━━━━━━\n`;
  text += `🙏 ขอบคุณที่อุดหนุนครับ เข้าใช้งานได้ทันทีเลยครับ ✨`;

  await copyToClipboard(text);

  if (btnEl) {
    const originalText = btnEl.innerHTML;
    btnEl.innerHTML = `<span>✓</span><span>ส่งจอนี้แล้ว</span>`;
    btnEl.style.background = "rgba(16, 185, 129, 0.35)";
    btnEl.style.color = "#34d399";
    setTimeout(() => {
      btnEl.innerHTML = originalText;
      btnEl.style.background = "";
      btnEl.style.color = "";
    }, 1200);
  }

  showToast(`📋 คัดลอกข้อมูล ${screenName} สำเร็จ!`);
};

// 3. Copy Single Value
window.copySingleValue = async function(val, label, btnEl) {
  haptic();
  await copyToClipboard(val);

  if (btnEl) {
    const originalText = btnEl.innerHTML;
    btnEl.innerHTML = `✓ คัดลอกแล้ว`;
    btnEl.style.color = "#34d399";
    btnEl.style.borderColor = "rgba(52, 211, 153, 0.5)";
    setTimeout(() => {
      btnEl.innerHTML = originalText;
      btnEl.style.color = "";
      btnEl.style.borderColor = "";
    }, 1200);
  }

  showToast(`📋 คัดลอก${label}แล้ว: ${val}`);
};

// 4. Copy Entire App Stock Script
window.copyAppStockScript = async function(appId) {
  haptic();
  const targetGroups = Object.values(appGroups).filter(g => g.appId === appId);
  if (targetGroups.length === 0) return;

  const now = new Date();
  let text = "";

  targetGroups.forEach(group => {
    const emailKeys = Object.keys(group.accountsByEmail);
    if (emailKeys.length === 0) return;

    text += `🎬 *${group.appName.toUpperCase()}*\n`;
    if (group.pkgName && group.pkgName.trim() !== "") {
      text += `[${group.pkgName.trim()}]\n`;
    }
    text += `──────────────────────────\n`;

    emailKeys.forEach((emailKey, eIdx) => {
      const acc = group.accountsByEmail[emailKey];
      const expiryStr = getStockExpiryInfo(acc.expiry_date, now).display;

      text += `🔹 อีเมลล์: ${acc.email}\n`;
      text += `🔑 รหัสผ่าน: ${acc.password}\n`;
      if (expiryStr !== "-") {
        text += `📅 วันหมดอายุ: ${expiryStr}\n`;
      }
      text += `  จอว่างพร้อมส่ง:\n`;

      const sortedScreens = [...acc.screens].sort((a, b) => {
        const nameA = a.profile_name || "";
        const nameB = b.profile_name || "";
        const numMatchA = nameA.match(/\d+/);
        const numMatchB = nameB.match(/\d+/);
        if (numMatchA && numMatchB) {
          const diff = parseInt(numMatchA[0], 10) - parseInt(numMatchB[0], 10);
          if (diff !== 0) return diff;
        }
        return nameA.localeCompare(nameB, "th", { numeric: true, sensitivity: "base" });
      });

      sortedScreens.forEach(s => {
        const profName = s.profile_name || "จอว่าง";
        const pinStr = (s.pin_code && s.pin_code !== "-") ? `PIN: ${s.pin_code}` : "ไม่มี PIN";
        const screenId = s.display_id || s.id || "";
        const idTxt = screenId ? ` (ID: #${screenId})` : "";
        text += `    • 🟢 ${profName}${idTxt} | ${pinStr}\n`;
      });

      if (eIdx < emailKeys.length - 1) text += `\n`;
    });

    text += `\n━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
  });

  await copyToClipboard(text.trim());
  showToast(`📋 คัดลอกสต็อก ${targetGroups[0].appName} ทั้งหมดแล้ว!`);
};

// 5. Copy All Available Stock Script (Store Summary)
window.copyAllStockScript = async function() {
  haptic();
  const allAccounts = Array.isArray(allAccountsList) ? allAccountsList : [];
  const allApps = Array.isArray(rawApps) ? rawApps : [];
  const allPkgs = Array.isArray(rawPackages) ? rawPackages : [];

  const now = new Date();
  const thaiDate = now.toLocaleDateString("th-TH", { day: "numeric", month: "long", year: "numeric" });
  const thaiTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')} น.`;

  // Match generateAvailableStockScript("full", "all") in content.js 100%:
  // Filter only available accounts AND exclude expired or <= 24 hours
  const MS_IN_24_HOURS = 24 * 60 * 60 * 1000;
  const availableAccounts = allAccounts.filter(a => {
    if (a.status !== "available") return false;
    if (!a.package_id && !(a.package_name || "").trim() && !isFlexibleStockAccountRecord(a)) return false;
    if (a.expiry_date) {
      const expDate = new Date(a.expiry_date);
      if (!isNaN(expDate.getTime()) && (expDate.getTime() - now.getTime()) <= MS_IN_24_HOURS) {
        return false;
      }
    }
    return true;
  });

  const scriptGroups = {};
  let totalAvailableScreens = 0;
  const uniqueEmailsSet = new Set();

  availableAccounts.forEach(acc => {
    const app = allApps.find(a => a.id === acc.app_id);
    const appName = app ? (app.display_name || app.name) : "อื่นๆ (Unassigned)";
    const appId = app ? app.id : "other";

    const pkgObj = acc.package_id ? allPkgs.find(p => p.id === acc.package_id) : null;
    const pkgName = (pkgObj ? pkgObj.name : (acc.package_name || "")).trim();

    const groupKey = `${appId}____${pkgName}`;

    if (!scriptGroups[groupKey]) {
      scriptGroups[groupKey] = {
        appId: appId,
        name: appName,
        pkgName: pkgName,
        accountsByEmail: {},
        totalScreens: 0
      };
    }

    totalAvailableScreens++;
    uniqueEmailsSet.add((acc.email || "").trim().toLowerCase());

    const emailKey = (acc.email || "no_email").trim();
    if (!scriptGroups[groupKey].accountsByEmail[emailKey]) {
      scriptGroups[groupKey].accountsByEmail[emailKey] = {
        email: acc.email,
        password: acc.password,
        expiry_date: acc.expiry_date,
        package_id: acc.package_id,
        screens: []
      };
    }

    scriptGroups[groupKey].totalScreens++;
    scriptGroups[groupKey].accountsByEmail[emailKey].screens.push(acc);
  });

  if (totalAvailableScreens === 0) {
    showToast("📭 ขณะนี้ไม่มีสินค้าสถานะว่างในระบบ");
    return;
  }

  let text = `✨ ══════════════════════ ✨\n`;
  text += `📦 *สรุปสต็อกสินค้าคงเหลือ (พร้อมขาย)*\n`;
  text += `📅 วันที่: ${thaiDate} (เวลา ${thaiTime})\n`;
  text += `📊 สต็อกว่างรวม: *${uniqueEmailsSet.size} บัญชีหลัก* | *${totalAvailableScreens} จอว่าง*\n`;
  text += `✨ ══════════════════════ ✨\n\n`;

  Object.values(scriptGroups).forEach(group => {
    const emailKeys = Object.keys(group.accountsByEmail);
    if (emailKeys.length === 0) return;

    text += `🎬 *${group.name.toUpperCase()}*\n`;
    if (group.pkgName && group.pkgName.trim() !== "") {
      text += `[${group.pkgName.trim()}]\n`;
    }
    text += `──────────────────────────\n`;

    emailKeys.forEach((emailKey, eIdx) => {
      const accGroup = group.accountsByEmail[emailKey];
      const pwdDisplay = accGroup.password || "-";

      const expiryStr = getStockExpiryInfo(accGroup.expiry_date, now).display;

      text += `🔹 อีเมลล์: ${accGroup.email || "-"}\n`;
      text += `🔑 รหัสผ่าน: ${pwdDisplay}\n`;
      if (expiryStr !== "-") {
        text += `📅 วันหมดอายุ: ${expiryStr}\n`;
      }
      text += `  จอว่างพร้อมส่ง:\n`;

      const sortedScreens = [...accGroup.screens].sort((a, b) => {
        const nameA = a.profile_name || "";
        const nameB = b.profile_name || "";
        const numMatchA = nameA.match(/\d+/);
        const numMatchB = nameB.match(/\d+/);
        if (numMatchA && numMatchB) {
          const diff = parseInt(numMatchA[0], 10) - parseInt(numMatchB[0], 10);
          if (diff !== 0) return diff;
        }
        return nameA.localeCompare(nameB, "th", { numeric: true, sensitivity: "base" });
      });

      sortedScreens.forEach(screen => {
        const profName = screen.profile_name || "จอว่าง";
        const pinStr = (screen.pin_code && screen.pin_code !== "-") ? `PIN: ${screen.pin_code}` : "ไม่มี PIN";
        text += `    • 🟢 ${profName} | ${pinStr}\n`;
      });

      if (eIdx < emailKeys.length - 1) text += `\n`;
    });

    text += `\n━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
  });

  // Summary tail
  const appSummaryTotals = {};
  Object.values(scriptGroups).forEach(group => {
    appSummaryTotals[group.name] = (appSummaryTotals[group.name] || 0) + group.totalScreens;
  });

  text += `📊 *สรุปสต็อกคงเหลือส่งร้าน:*\n`;
  Object.entries(appSummaryTotals).forEach(([appName, screenCount]) => {
    text += `  • ${appName}: ${screenCount} จอ\n`;
  });
  text += `✨ *รวมสต็อกพร้อมขายทั้งหมด: ${totalAvailableScreens} จอ*\n`;
  text += `━━━━━━━━━━━━━━━━━━━━━━━━━━`;

  await copyToClipboard(text);

  const btn = document.getElementById("btn-copy-all-stock");
  if (btn) {
    const originalContent = btn.innerHTML;
    btn.innerHTML = `<span>✅</span><span>คัดลอกสต็อกทั้งหมดสำเร็จ!</span>`;
    btn.style.background = "linear-gradient(135deg, #059669 0%, #10b981 100%)";
    btn.style.color = "#ffffff";
    setTimeout(() => {
      btn.innerHTML = originalContent;
      btn.style.background = "";
      btn.style.color = "";
    }, 1600);
  }

  showToast(`⚡ คัดลอกสรุปสต็อกทั้งหมดสำเร็จ (${totalAvailableScreens} จอ)`);
};

// ----------------------------------------------------------------------------
// Utilities (Clipboard, Haptics, Toast, Modal)
// ----------------------------------------------------------------------------
async function copyToClipboard(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch (e) {}

  // Fallback
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  try {
    document.execCommand("copy");
  } catch (e) {}
  document.body.removeChild(textarea);
}

function haptic() {
  if (navigator.vibrate) {
    try { navigator.vibrate(25); } catch (e) {}
  }
}

function showToast(msg) {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const toast = document.createElement("div");
  toast.className = "toast";
  const strMsg = String(msg || "");
  const hasLeadingIcon = /^[\u2600-\u27BF]|^[\uD83C-\uDBFF][\uDC00-\uDFFF]/.test(strMsg.trim());
  toast.innerHTML = hasLeadingIcon
    ? `<span>${escapeHtml(strMsg)}</span>`
    : `<span>✨</span><span>${escapeHtml(strMsg)}</span>`;
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(-10px)";
    setTimeout(() => toast.remove(), 250);
  }, 2200);
}

function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function isOverlayVisible(el) {
  if (!el) return false;
  if (el.classList && el.classList.contains("recent-msg-modal-overlay")) {
    return el.classList.contains("open");
  }
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden") return false;
  if (parseFloat(style.opacity) === 0 && style.pointerEvents === "none") return false;
  return true;
}

function hasAnyVisibleModal() {
  if (isRecentMessagesModalOpen) return true;
  if (document.querySelector(".thai-datepicker-overlay, .script-studio-overlay, #boss-cleanup-expired-modal, #prem-resolve-broken-modal, .chip-quick-menu-overlay")) {
    return true;
  }
  const overlays = document.querySelectorAll(".modal-overlay, .recent-msg-modal-overlay");
  for (const el of overlays) {
    if (isOverlayVisible(el)) return true;
  }
  return false;
}

function closeTopmostModal() {
  const datepicker = document.querySelector(".thai-datepicker-overlay");
  if (datepicker) {
    datepicker.remove();
    return true;
  }

  const chipMenu = document.querySelector(".chip-quick-menu-overlay");
  if (chipMenu) {
    document.querySelectorAll(".chip-quick-menu-overlay, .chip-quick-menu-card").forEach(el => el.remove());
    return true;
  }

  const cleanupModal = document.getElementById("boss-cleanup-expired-modal");
  if (cleanupModal) {
    cleanupModal.remove();
    return true;
  }

  const studioModal = document.querySelector(".script-studio-overlay");
  if (studioModal) {
    studioModal.remove();
    return true;
  }

  const resolveBrokenModal = document.getElementById("prem-resolve-broken-modal");
  if (resolveBrokenModal) {
    resolveBrokenModal.remove();
    return true;
  }

  if (isOverlayVisible(document.getElementById("modal-customer-profile"))) {
    closeCustomerProfileModal();
    return true;
  }

  if (isRecentMessagesModalOpen || isOverlayVisible(document.getElementById("recent-msg-modal-overlay"))) {
    closeRecentMessagesModal();
    return true;
  }

  const modalCloseMap = [
    ["shop-modal-overlay", () => closeShopModal()],
    ["modal-change-package", () => closeChangePackageModal()],
    ["modal-send-bind-screen", () => closeSendBindModal()],
    ["modal-smart-fetch", () => closeSmartFetchModal()],
    ["modal-sales-script", () => closeSalesScriptModal()],
    ["disney-overlay-panel", () => closeDisneyOverlayWizard()],
    ["modal-swap-account", () => closeSwapModal()],
    ["modal-extend-days", () => closeExtendModal()],
    ["modal-edit-credentials", () => closeEditCredsModal()],
    ["modal-delete-account", () => closeDeleteAccountModal()],
    ["modal-raw-data", () => closeRawDataModal()]
  ];

  for (const [id, closeFn] of modalCloseMap) {
    const el = document.getElementById(id);
    if (isOverlayVisible(el)) {
      closeFn();
      return true;
    }
  }

  return false;
}

// Shop Switcher Modal
function openShopModal() {
  haptic();
  const overlay = document.getElementById("shop-modal-overlay");
  const list = document.getElementById("shop-list-container");
  if (!overlay || !list) return;

  list.innerHTML = PRESET_SHOPS.map(shop => `
    <button type="button" class="shop-item-btn ${shop.id === currentShop.id ? 'active' : ''}" data-shop-id="${shop.id}">
      <div style="display:flex; flex-direction:column; text-align:left;">
        <span style="font-weight:700;">🏪 ${escapeHtml(shop.name)}</span>
        <span style="font-size:10.5px; color:var(--text-dim);">${shop.type === 'supabase' ? 'Supabase REST API' : 'Cloudflare D1 Worker'}</span>
      </div>
      <span>${shop.id === currentShop.id ? '✓' : ''}</span>
    </button>
  `).join("");

  overlay.style.display = "flex";
}

window.closeShopModal = function() {
  const overlay = document.getElementById("shop-modal-overlay");
  if (overlay) overlay.style.display = "none";
};

window.selectShop = function(shopId) {
  haptic();
  const found = PRESET_SHOPS.find(s => s.id === shopId);
  if (found) {
    currentShop = found;
    stockRestockStorageMode = null;
    localStorage.setItem("boss_stock_active_shop_id", shopId);
    updateShopBadgeText();
    closeShopModal();
    showToast(`🔄 สลับเป็น "${currentShop.name}" แล้ว`);
    cachedStudioTemplatesMap = null;
    cachedCentralShopSettings = null;
    loadData(true);
    syncScriptStudioTemplatesFromD1();
    syncCentralShopSettingsFromD1();
  }
};

// ============================================================================
// 📦 Stock Form Panel Functions (div#stock-form-panel.form-panel.prem-card.expanded)
// ============================================================================

function smoothScrollWindowToElement(el, offsetExtra = 10, duration = 460) {
  if (!el) return;
  const header = document.querySelector(".app-header");
  const headerHeight = header ? header.getBoundingClientRect().height : 0;
  const rect = el.getBoundingClientRect();
  const targetY = Math.max(0, window.scrollY + rect.top - headerHeight - offsetExtra);
  const startY = window.scrollY;
  const distance = targetY - startY;

  if (Math.abs(distance) < 2) return;

  if (window._smoothScrollAnimId) {
    cancelAnimationFrame(window._smoothScrollAnimId);
  }

  const startTime = performance.now();
  const easeOutQuart = (t) => 1 - Math.pow(1 - t, 4);

  const step = (now) => {
    const elapsed = now - startTime;
    const progress = Math.min(1, elapsed / duration);
    window.scrollTo(0, startY + distance * easeOutQuart(progress));
    if (progress < 1) {
      window._smoothScrollAnimId = requestAnimationFrame(step);
    } else {
      window._smoothScrollAnimId = null;
    }
  };

  window._smoothScrollAnimId = requestAnimationFrame(step);
}

function toggleStockForm(forceOpen = null) {
  haptic();
  const panel = document.getElementById("stock-form-panel");
  if (!panel) return;
  const isExpanded = panel.classList.contains("expanded");
  const shouldOpen = forceOpen !== null ? forceOpen : (currentView !== "stock" ? true : !isExpanded);

  if (shouldOpen) {
    if (currentView !== "stock") {
      switchView("stock");
    }
    panel.classList.add("expanded");
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        smoothScrollWindowToElement(panel, 10, 440);
      });
    });
  } else {
    panel.classList.remove("expanded");
  }
}

function populateStockFormApps() {
  const appSelect = document.getElementById("acc-app-select");
  if (!appSelect) return;

  const currentVal = appSelect.value;
  appSelect.innerHTML = `<option value="">-- เลือกแอปพลิเคชัน --</option>`;

  rawApps.forEach(app => {
    const opt = document.createElement("option");
    opt.value = app.id;
    opt.textContent = `${app.display_name || app.name}`;
    appSelect.appendChild(opt);
  });

  if (currentVal && rawApps.some(a => a.id === currentVal)) {
    appSelect.value = currentVal;
  } else if (rawApps.length > 0 && !appSelect.value) {
    const netflix = rawApps.find(a => (a.name || "").toLowerCase().includes("netflix"));
    appSelect.value = netflix ? netflix.id : rawApps[0].id;
  }

  syncAccAppCustomSelect();
  updateStockFormPackages();
}

let accAppCustomSelectInitialized = false;

function initAccAppCustomSelect() {
  if (accAppCustomSelectInitialized) return;
  const container = document.getElementById("acc-app-custom-select");
  const trigger = document.getElementById("acc-app-select-trigger");
  const searchInput = document.getElementById("acc-app-select-search");
  const clearBtn = document.getElementById("acc-app-search-clear");
  if (!container || !trigger) return;

  accAppCustomSelectInitialized = true;

  const setOpen = (isOpen) => {
    container.classList.toggle("open", isOpen);
    trigger.setAttribute("aria-expanded", isOpen ? "true" : "false");
    if (isOpen && searchInput) {
      setTimeout(() => searchInput.focus(), 60);
    }
  };

  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    haptic();
    setOpen(!container.classList.contains("open"));
  });

  if (searchInput) {
    searchInput.addEventListener("input", () => {
      if (clearBtn) clearBtn.style.display = searchInput.value ? "flex" : "none";
      renderAccAppCustomOptions(searchInput.value);
    });
    searchInput.addEventListener("click", (e) => e.stopPropagation());
    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.focus();
      }
    });
  }

  if (clearBtn && searchInput) {
    clearBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      searchInput.value = "";
      clearBtn.style.display = "none";
      renderAccAppCustomOptions("");
      searchInput.focus();
    });
  }

  document.addEventListener("click", (e) => {
    if (container.classList.contains("open") && !container.contains(e.target)) {
      setOpen(false);
    }
  });
}

function selectAccAppById(appId) {
  const appSelect = document.getElementById("acc-app-select");
  const container = document.getElementById("acc-app-custom-select");
  const trigger = document.getElementById("acc-app-select-trigger");
  if (!appSelect) return;

  haptic();
  const changed = appSelect.value !== appId;
  appSelect.value = appId;
  syncAccAppCustomSelect();

  if (changed) {
    appSelect.dispatchEvent(new Event("change", { bubbles: true }));
  }

  if (container && container.classList.contains("open")) {
    container.classList.remove("open");
    if (trigger) trigger.setAttribute("aria-expanded", "false");
  }
}

function syncAccAppCustomSelect() {
  const appSelect = document.getElementById("acc-app-select");
  const trigger = document.getElementById("acc-app-select-trigger");
  const triggerContent = document.getElementById("acc-app-trigger-content");
  const searchInput = document.getElementById("acc-app-select-search");
  if (!appSelect || !trigger || !triggerContent) return;

  const selectedId = appSelect.value;
  const selectedApp = rawApps.find(a => a.id === selectedId);

  if (selectedApp) {
    const label = selectedApp.display_name || selectedApp.name || "แอป";
    const theme = getAppTheme(label, selectedApp.name || "");
    const pkgCount = rawPackages.filter(p => p.app_id === selectedApp.id && !isPackageSaleDisabled(p)).length;

    trigger.style.setProperty("--app-color", theme.color);
    trigger.style.setProperty("--app-gradient", theme.gradient);
    trigger.style.setProperty("--app-border", theme.border);

    triggerContent.innerHTML = `
      <span class="acc-app-trigger-badge">${getAppLogoHtml(label, "md", theme)}</span>
      <div class="acc-app-trigger-info">
        <span class="acc-app-trigger-name">${escapeHtml(cleanAppDisplayName(label))}</span>
        <span class="acc-app-trigger-meta">${pkgCount} แพ็กเกจ</span>
      </div>
    `;
  } else {
    trigger.style.removeProperty("--app-color");
    trigger.style.removeProperty("--app-gradient");
    trigger.style.removeProperty("--app-border");
    triggerContent.innerHTML = `<span class="acc-app-trigger-placeholder">-- เลือกแอปพลิเคชัน --</span>`;
  }

  renderAccAppQuickPills();
  renderAccAppCustomOptions(searchInput ? searchInput.value : "");
}

function renderAccAppQuickPills() {
  const pillsWrap = document.getElementById("acc-app-quick-pills");
  const appSelect = document.getElementById("acc-app-select");
  if (!pillsWrap || !appSelect) return;

  const selectedId = appSelect.value;
  if (!rawApps || rawApps.length === 0) {
    pillsWrap.innerHTML = "";
    return;
  }

  pillsWrap.innerHTML = rawApps.map(app => {
    const label = app.display_name || app.name || "แอป";
    const theme = getAppTheme(label, app.name || "");
    const isActive = app.id === selectedId;
    return `
      <button type="button"
        class="acc-app-quick-pill${isActive ? " active" : ""}"
        data-app-id="${escapeHtml(app.id)}"
        style="--app-color:${theme.color};--app-gradient:${theme.gradient};--app-border:${theme.border};"
        title="${escapeHtml(cleanAppDisplayName(label))}">
        <span class="acc-app-quick-pill-icon">${getAppLogoHtml(label, "sm", theme)}</span>
        <span>${escapeHtml(cleanAppDisplayName(label))}</span>
      </button>
    `;
  }).join("");

  pillsWrap.querySelectorAll(".acc-app-quick-pill").forEach(btn => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      selectAccAppById(btn.getAttribute("data-app-id") || "");
    });
  });

  const activePill = pillsWrap.querySelector(".acc-app-quick-pill.active");
  if (activePill && typeof activePill.scrollIntoView === "function") {
    activePill.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
  }
}

function renderAccAppCustomOptions(filterText = "") {
  const grid = document.getElementById("acc-app-options-grid");
  const countEl = document.getElementById("acc-app-select-count");
  const appSelect = document.getElementById("acc-app-select");
  if (!grid || !appSelect) return;

  const selectedId = appSelect.value;
  const query = (filterText || "").trim().toLowerCase();

  const filtered = rawApps.filter(app => {
    if (!query) return true;
    const name = (app.name || "").toLowerCase();
    const display = (app.display_name || "").toLowerCase();
    const theme = getAppTheme(app.display_name || app.name || "", app.name || "");
    return name.includes(query) || display.includes(query) || (theme.tag || "").toLowerCase().includes(query);
  });

  if (countEl) {
    countEl.textContent = `${filtered.length} แอป`;
  }

  if (filtered.length === 0) {
    grid.innerHTML = `<div class="acc-app-options-empty">ไม่พบแอปที่ตรงกับ "${escapeHtml(filterText)}"</div>`;
    return;
  }

  grid.innerHTML = filtered.map(app => {
    const label = app.display_name || app.name || "แอป";
    const theme = getAppTheme(label, app.name || "");
    const pkgCount = rawPackages.filter(p => p.app_id === app.id && !isPackageSaleDisabled(p)).length;
    const isSelected = app.id === selectedId;

    return `
      <button type="button"
        class="acc-app-option-card${isSelected ? " selected" : ""}"
        role="option"
        aria-selected="${isSelected ? "true" : "false"}"
        data-app-id="${escapeHtml(app.id)}"
        style="--app-color:${theme.color};--app-gradient:${theme.gradient};--app-border:${theme.border};">
        <span class="acc-app-option-icon">${getAppLogoHtml(label, "md", theme)}</span>
        <span class="acc-app-option-body">
          <span class="acc-app-option-name">${escapeHtml(cleanAppDisplayName(label))}</span>
          <span class="acc-app-option-sub">${pkgCount} แพ็กเกจ</span>
        </span>
        ${isSelected ? `<span class="acc-app-option-check">✓</span>` : ""}
      </button>
    `;
  }).join("");

  grid.querySelectorAll(".acc-app-option-card").forEach(card => {
    card.addEventListener("click", (e) => {
      e.stopPropagation();
      selectAccAppById(card.getAttribute("data-app-id") || "");
    });
  });
}

function updateStockFormPackages() {
  const appSelect = document.getElementById("acc-app-select");
  const pkgSelect = document.getElementById("acc-package-select");
  const pkgGroup = document.getElementById("acc-package-group");
  const disneyFlexBanner = document.getElementById("acc-disney-flex-pkg-banner");
  if (!pkgSelect) return;

  const appId = appSelect ? appSelect.value : "";
  pkgSelect.innerHTML = `<option value="">-- ยังไม่กำหนดแพ็กเกจ --</option>`;

  // Toggle Disney Phone wrapper & Flexible Package Banner (Disney+ & Netflix)
  const appObj = rawApps.find(a => a.id === appId);
  const appNameLower = ((appObj?.name || "") + " " + (appObj?.display_name || "")).toLowerCase();
  const isDisney = isDisneyAppObj(appObj);
  const isNetflix = isNetflixAppObj(appObj);
  const isFlexible = isFlexibleStockAppObj(appObj);
  const phoneWrapper = document.getElementById("acc-phone-wrapper");
  if (phoneWrapper) phoneWrapper.style.display = isDisney ? "block" : "none";

  // Auto-check "Send to Extension Verification Queue" for Netflix, Prime, Disney+, HBO/Max
  const verifyQueueCb = document.getElementById("acc-send-to-verify-queue");
  if (verifyQueueCb) {
    const needsVerifyDefault = /netflix|prime|amazon|disney|hbo|\bmax\b/i.test(appNameLower);
    verifyQueueCb.checked = needsVerifyDefault;
  }
  if (pkgGroup) pkgGroup.style.display = isFlexible ? "none" : "block";
  if (disneyFlexBanner) {
    disneyFlexBanner.style.display = isFlexible ? "flex" : "none";
    if (isFlexible) {
      const iconEl = disneyFlexBanner.querySelector(".disney-flex-icon");
      const titleEl = disneyFlexBanner.querySelector(".disney-flex-title");
      if (iconEl) iconEl.textContent = isNetflix ? "🍿" : "🏰";
      if (titleEl) {
        const appTitle = isNetflix ? "Netflix" : "Disney+";
        titleEl.textContent = isNetflix
          ? `Netflix แพ็กเกจ & อุปกรณ์อิสระ (ทุกจอขายได้ทุกอุปกรณ์ — กำหนดตอนผูกสิทธิ์)`
          : `${appTitle} แพ็กเกจอิสระ (ไม่ต้องเลือกแพ็กเกจตอนเพิ่มสต็อก)`;
      }
      disneyFlexBanner.classList.toggle("netflix-theme", isNetflix);
    }
  }

  if (!appId) {
    pkgSelect.disabled = true;
    renderScreensInputs(1);
    setDefaultExpiry(30);
    return;
  }

  pkgSelect.disabled = false;
  const filteredPkgs = rawPackages.filter(p => p.app_id === appId && !isPackageSaleDisabled(p));

  filteredPkgs.forEach(pkg => {
    const opt = document.createElement("option");
    opt.value = pkg.id;
    opt.textContent = `${pkg.name} (${pkg.price}฿ • ${pkg.screens || 1} จอ • ${pkg.days || 30} วัน)`;
    pkgSelect.appendChild(opt);
  });

  // Disney+ & Netflix skip package selection at Add Stock & default to 5 screens with auto PINs (1111-5555)
  if (isFlexible) {
    pkgSelect.value = "";
    onStockFormPackageSelected(null);
    return;
  }

  // Default to unassigned package ("-- ยังไม่กำหนดแพ็กเกจ --")
  pkgSelect.value = "";
  onStockFormPackageSelected(null);
}

function getDefaultScreensForSelectedApp() {
  const appId = document.getElementById("acc-app-select")?.value;
  const appObj = rawApps.find(a => a.id === appId);
  return isFlexibleStockAppObj(appObj) ? 5 : 1;
}

function onStockFormPackageSelected(pkg) {
  const appId = document.getElementById("acc-app-select")?.value;
  const appObj = rawApps.find(a => a.id === appId);
  const isFlexible = isFlexibleStockAppObj(appObj);

  if (!pkg && !isFlexible) {
    const pkgId = document.getElementById("acc-package-select")?.value;
    pkg = rawPackages.find(p => p.id === pkgId);
  }
  const effectivePkg = isFlexible ? null : pkg;
  const screensCount = effectivePkg ? (effectivePkg.screens || 1) : getDefaultScreensForSelectedApp();
  const screensInput = document.getElementById("pkg-screens");
  if (screensInput) screensInput.value = screensCount;

  const days = effectivePkg ? (effectivePkg.days || getPackageDays(effectivePkg.name, effectivePkg.app_id)) : 30;
  setDefaultExpiry(days);
  renderScreensInputs(screensCount);
}

function renderScreensInputs(count) {
  const container = document.getElementById("acc-screens-container");
  if (!container) return;

  const appId = document.getElementById("acc-app-select")?.value || "";
  const appObj = rawApps.find(a => a.id === appId);
  const isNetflix = isNetflixAppObj(appObj);
  const isFlexible = isFlexibleStockAppObj(appObj);

  count = Math.max(1, Math.min(10, parseInt(count, 10) || 1));

  // Preserve current screen edits if resizing within the same app
  const sameApp = container.dataset.lastAppId === String(appId);
  const existingRows = sameApp ? Array.from(container.querySelectorAll(".prem-screen-card")).map(card => ({
    enabled: card.querySelector(".acc-screen-enable-checkbox")?.checked !== false,
    device: card.querySelector(".acc-device-type-select")?.value || "",
    name: card.querySelector(".acc-profile-input")?.value ?? null,
    pin: card.querySelector(".acc-pin-input")?.value ?? null
  })) : [];
  container.dataset.lastAppId = String(appId);

  container.innerHTML = "";
  for (let i = 1; i <= count; i++) {
    const prev = existingRows[i - 1] || null;
    const isTv = isNetflix ? false : (prev && prev.device ? (prev.device === "tv") : false);
    const isChecked = prev ? prev.enabled : true;
    const profNameVal = (prev && prev.name !== null) ? prev.name : `จอ ${i}`;
    const autoSeqPin = generateScreenNumberPin(i, profNameVal);
    const pinVal = (prev && prev.pin !== null) ? prev.pin : ((!isNetflix && isFlexible) ? autoSeqPin : "");

    const deviceControlHtml = isNetflix
      ? `<select class="acc-device-type-select" style="display: none;"><option value="" selected>🌐 ทุกอุปกรณ์</option></select><span class="compact-device-any-badge" title="ทุกจอ Netflix ขายได้ทุกอุปกรณ์ — กำหนดอุปกรณ์ตอนผูกสิทธิ์" style="display: inline-flex; align-items: center; justify-content: center; padding: 3px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; color: #38bdf8; background: rgba(56, 189, 248, 0.12); border: 1px solid rgba(56, 189, 248, 0.3); white-space: nowrap;">🌐 ทุกอุปกรณ์</span>`
      : `<select class="acc-device-type-select prem-select-mini compact-device-select">
          <option value="mobile" ${isTv ? '' : 'selected'}>📱 มือถือ/PC</option>
          <option value="tv" ${isTv ? 'selected' : ''}>📺 ทีวี</option>
        </select>`;

    const div = document.createElement("div");
    div.className = "prem-screen-card compact-screen-row";
    div.innerHTML = `
      <div class="compact-screen-top">
        <label class="compact-screen-check-wrap" title="เปิด/ปิด จอนี้">
          <input type="checkbox" class="acc-screen-enable-checkbox" ${isChecked ? 'checked' : ''}>
          <span class="screen-row-badge">จอ ${i}</span>
        </label>
        <input type="text" class="acc-profile-input prem-input-mini compact-profile-input" placeholder="ชื่อจอ ${i}" value="${escapeHtml(profNameVal)}">
        ${deviceControlHtml}
      </div>
      <div class="compact-screen-pin-row">
        <input type="text" class="acc-pin-input prem-input-mini" placeholder="PIN (ถ้ามี)" value="${escapeHtml(pinVal)}">
        <button type="button" class="btn-seq-pin-mini prem-btn-icon" data-screen-idx="${i}" title="ตั้ง PIN ตามเลขจอ (${autoSeqPin})">🔢</button>
        <button type="button" class="btn-random-pin-mini prem-btn-icon" title="สุ่ม PIN">🎲</button>
      </div>
    `;
    container.appendChild(div);
  }

  updateAccScreensCompactSummary();
  if (typeof checkSingleAccountDuplicate === "function") {
    checkSingleAccountDuplicate();
  }
}

function updateAccScreensCompactSummary() {
  const container = document.getElementById("acc-screens-container");
  const chipsEl = document.getElementById("acc-screens-summary-chips");
  const countBadge = document.getElementById("acc-screens-summary-count");
  if (!container || !chipsEl) return;

  const cards = Array.from(container.querySelectorAll(".prem-screen-card"));
  let activeCount = 0;
  const chipsHtml = cards.map((card, idx) => {
    const enabled = card.querySelector(".acc-screen-enable-checkbox")?.checked !== false;
    const name = (card.querySelector(".acc-profile-input")?.value || `จอ ${idx + 1}`).trim();
    const device = card.querySelector(".acc-device-type-select")?.value || "";
    const pin = (card.querySelector(".acc-pin-input")?.value || "").trim();
    if (enabled) activeCount++;
    return `<span class="acc-screen-mini-chip${enabled ? "" : " is-off"}${pin ? " has-pin" : ""}">${escapeHtml(name)}${device === "tv" ? " · TV" : ""}${pin ? ` · ${escapeHtml(pin)}` : ""}</span>`;
  }).join("");

  chipsEl.innerHTML = chipsHtml || `<span class="acc-screen-mini-chip is-off">ยังไม่มีจอ</span>`;
  if (countBadge) {
    countBadge.textContent = `${activeCount}/${cards.length} จอ`;
  }
}

(function bindAccScreensCollapsible() {
  const attach = () => {
    const toggleBtn = document.getElementById("acc-screens-summary-bar");
    const box = document.getElementById("acc-screens-collapsible-box");
    const container = document.getElementById("acc-screens-container");
    if (toggleBtn && box && !toggleBtn.dataset.bound) {
      toggleBtn.dataset.bound = "1";
      toggleBtn.addEventListener("click", () => {
        haptic();
        const expanded = box.classList.toggle("is-expanded");
        toggleBtn.setAttribute("aria-expanded", expanded ? "true" : "false");
        const lbl = toggleBtn.querySelector(".acc-screens-toggle-label");
        if (lbl) lbl.textContent = expanded ? "พับเก็บ" : "แก้ไขรายจอ";
      });
    }
    if (container && !container.dataset.summaryBound) {
      container.dataset.summaryBound = "1";
      container.addEventListener("input", updateAccScreensCompactSummary);
      container.addEventListener("change", updateAccScreensCompactSummary);
      container.addEventListener("click", () => setTimeout(updateAccScreensCompactSummary, 30));
    }
    ["btn-seq-pin-all-form", "btn-random-pin-all-form", "btn-clear-pin-all-form"].forEach(id => {
      const b = document.getElementById(id);
      if (b && !b.dataset.summaryBound) {
        b.dataset.summaryBound = "1";
        b.addEventListener("click", () => setTimeout(updateAccScreensCompactSummary, 40));
      }
    });
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", attach);
  } else {
    attach();
  }
})();

function getPackageDays(pkgName, appId = null) {
  const name = (pkgName || "").trim();
  if (!name) return 30;

  let match = name.match(/(\d+)\/(\d+)\s*day/i);
  if (match) return parseInt(match[1], 10);
  match = name.match(/(\d+)\s*วัน/);
  if (match) return parseInt(match[1], 10);
  match = name.match(/(\d+)\s*day/i);
  if (match) return parseInt(match[1], 10);
  match = name.match(/(\d+)\s*ปี/);
  if (match) return parseInt(match[1], 10) * 365;
  if (name.includes("รายปี")) return 365;
  if (name.includes("รายเดือน")) return 30;
  if (name.includes("รายสัปดาห์")) return 7;

  if (rawPackages && rawPackages.length > 0) {
    const found = rawPackages.find(p => p.name === name && (!appId || p.app_id === appId)) || rawPackages.find(p => p.name === name);
    if (found && found.days && parseInt(found.days, 10) > 0) {
      return parseInt(found.days, 10);
    }
  }

  return 30;
}

function setDefaultExpiry(days) {
  const date = new Date();
  const daysToAdd = Math.max(0, days - 1);
  date.setDate(date.getDate() + daysToAdd);
  date.setHours(23, 59, 0, 0);
  const pad = n => String(n).padStart(2, '0');
  const str = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T23:59`;
  const expInput = document.getElementById("acc-expiry");
  if (expInput) {
    expInput.value = str;
    expInput.dispatchEvent(new Event("change", { bubbles: true }));
    expInput.dispatchEvent(new Event("input", { bubbles: true }));
  }
  updateExpiryText(date);
  highlightQuickDateBtn(days);
}

function highlightQuickDateBtn(days) {
  document.querySelectorAll(".quick-date-btn").forEach(btn => {
    const d = parseInt(btn.dataset.days, 10);
    if (d === days) {
      btn.classList.add("active");
    } else {
      btn.classList.remove("active");
    }
  });
}

function clearQuickDateActive() {
  document.querySelectorAll(".quick-date-btn").forEach(btn => btn.classList.remove("active"));
}

function formatThaiDateTime(dateOrStr) {
  if (!dateOrStr) return "📅 คลิกเลือกวันเวลา...";
  const d = typeof dateOrStr === "string" ? new Date(dateOrStr) : dateOrStr;
  if (!d || isNaN(d.getTime())) return "📅 คลิกเลือกวันเวลา...";
  const thaiMonths = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  const pad = n => String(n).padStart(2, '0');
  const day = d.getDate();
  const m = thaiMonths[d.getMonth()];
  const y = d.getFullYear() + 543;
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `📅 ${day} ${m} ${y} เวลา ${time} น.`;
}

function getMasterAccountUpdatedText(acc) {
  if (!acc) return "";
  const ts = acc.updated_at || acc.created_at;
  if (!ts) return "";
  const d = typeof ts === "string" ? new Date(ts) : ts;
  if (!d || isNaN(d.getTime())) return "";
  const thaiMonths = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  const pad = n => String(n).padStart(2, '0');
  const day = d.getDate();
  const m = thaiMonths[d.getMonth()];
  const y = d.getFullYear() + 543;
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const prefix = acc.updated_at ? "แก้ไขล่าสุด" : "สร้างเมื่อ";
  return `🕒 ${prefix}: ${day} ${m} ${y} (${time} น.)`;
}

function getMasterAccountUpdatedHtml(acc, extraStyle = "") {
  const label = getMasterAccountUpdatedText(acc);
  if (!label) return "";
  return `<div class="prem-master-updated-meta" style="font-size: 10px; color: #94a3b8; opacity: 0.9; line-height: 1.3; ${extraStyle}">${escapeHtml(label)}</div>`;
}

function updateExpiryText(dateObj) {
  const textEl = document.getElementById("acc-expiry-text");
  if (!textEl) return;
  textEl.textContent = formatThaiDateTime(dateObj);
}

// ============================================================================
// 📅 Custom Thai Buddhist Era Datepicker (Mobile-first UX)
// ============================================================================
function openThaiDatePicker(options = {}) {
  haptic();
  const {
    inputEl = null,
    textEl = null,
    initialDate = null,
    onConfirm = null,
    title = "📆 เลือกวันหมดอายุ (พ.ศ.)"
  } = options;

  // Resolve starting date
  let startD = new Date();
  if (initialDate instanceof Date && !isNaN(initialDate.getTime())) {
    startD = new Date(initialDate.getTime());
  } else if (typeof initialDate === "string" && initialDate.trim()) {
    const parsed = new Date(initialDate);
    if (!isNaN(parsed.getTime())) startD = parsed;
  } else if (inputEl && inputEl.value) {
    const parsed = new Date(inputEl.value);
    if (!isNaN(parsed.getTime())) startD = parsed;
  }

  let tempYear = startD.getFullYear();
  let tempMonth = startD.getMonth();
  let tempDay = startD.getDate();
  let tempHour = startD.getHours();
  let tempMinute = startD.getMinutes();

  // Subscription expiry default time is 23:59 if midnight
  if (tempHour === 0 && tempMinute === 0) {
    tempHour = 23;
    tempMinute = 59;
  }

  let baseMode = "today"; // "today" | "selected"
  let includeStartDay = true; // true = นับวันเริ่มเป็นวันแรก (days - 1)
  let customDaysValue = "";

  const thaiShortMonths = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  function formatShortThaiBE(d) {
    const yy = String(d.getFullYear() + 543).slice(-2);
    return `${d.getDate()} ${thaiShortMonths[d.getMonth()]} ${yy}`;
  }

  // Close any existing datepicker modals
  document.querySelectorAll(".thai-datepicker-modal").forEach(m => m.remove());

  const modal = document.createElement("div");
  modal.className = "thai-datepicker-modal";
  document.body.appendChild(modal);

  const thaiMonths = [
    "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
    "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"
  ];

  function render() {
    const daysInMonth = new Date(tempYear, tempMonth + 1, 0).getDate();
    const firstDayIndex = new Date(tempYear, tempMonth, 1).getDay();
    const prevMonthDays = new Date(tempYear, tempMonth, 0).getDate();

    const currentYear = new Date().getFullYear();
    let yearOptionsHtml = "";
    for (let y = currentYear - 2; y <= currentYear + 10; y++) {
      const beYear = y + 543;
      const selected = y === tempYear ? "selected" : "";
      yearOptionsHtml += `<option value="${y}" ${selected}>${beYear} (${y})</option>`;
    }

    let monthOptionsHtml = thaiMonths.map((m, idx) => {
      const selected = idx === tempMonth ? "selected" : "";
      return `<option value="${idx}" ${selected}>${m}</option>`;
    }).join("");

    let hourOptionsHtml = "";
    for (let h = 0; h < 24; h++) {
      const hStr = String(h).padStart(2, '0');
      const selected = h === tempHour ? "selected" : "";
      hourOptionsHtml += `<option value="${h}" ${selected}>${hStr}</option>`;
    }

    let minuteOptionsHtml = "";
    for (let m = 0; m < 60; m++) {
      const mStr = String(m).padStart(2, '0');
      const selected = m === tempMinute ? "selected" : "";
      minuteOptionsHtml += `<option value="${m}" ${selected}>${mStr}</option>`;
    }

    let daysHtml = "";
    for (let x = firstDayIndex; x > 0; x--) {
      const d = prevMonthDays - x + 1;
      daysHtml += `<div class="thai-datepicker-day inactive empty" data-day="${d}">${d}</div>`;
    }

    const todayDate = new Date();
    for (let i = 1; i <= daysInMonth; i++) {
      const isToday = i === todayDate.getDate() && tempMonth === todayDate.getMonth() && tempYear === todayDate.getFullYear();
      const isSelected = i === tempDay;
      daysHtml += `
        <div class="thai-datepicker-day current-month-day ${isToday ? 'today' : ''} ${isSelected ? 'selected' : ''}" data-day="${i}">
          ${i}
        </div>
      `;
    }

    const totalCells = firstDayIndex + daysInMonth;
    const nextMonthPadding = (totalCells % 7 === 0) ? 0 : 7 - (totalCells % 7);
    for (let i = 1; i <= nextMonthPadding; i++) {
      daysHtml += `<div class="thai-datepicker-day inactive empty" data-day="${i}">${i}</div>`;
    }

    const selectedShortLabel = formatShortThaiBE(new Date(tempYear, tempMonth, tempDay));
    const isSelectedMode = baseMode === "selected";

    modal.innerHTML = `
      <div class="thai-datepicker-backdrop"></div>
      <div class="thai-datepicker-content" style="max-height: 92vh; overflow-y: auto;">
        <div class="thai-datepicker-header">
          <span class="thai-datepicker-title">
            <span>📅</span>
            <span>${escapeHtml(title)}</span>
          </span>
          <button class="thai-datepicker-close-btn" type="button" title="ปิด">&times;</button>
        </div>
        
        <div class="thai-datepicker-nav">
          <button class="thai-datepicker-nav-btn prev-month" type="button" title="เดือนก่อนหน้า">&lsaquo;</button>
          <div class="thai-datepicker-selectors">
            <select class="thai-datepicker-month-select">
              ${monthOptionsHtml}
            </select>
            <select class="thai-datepicker-year-select">
              ${yearOptionsHtml}
            </select>
          </div>
          <button class="thai-datepicker-nav-btn next-month" type="button" title="เดือนถัดไป">&rsaquo;</button>
        </div>

        <div class="thai-datepicker-calendar">
          <div class="thai-datepicker-weekdays">
            <div>อา</div><div>จ</div><div>อ</div><div>พ</div><div>พฤ</div><div>ศ</div><div>ส</div>
          </div>
          <div class="thai-datepicker-days">
            ${daysHtml}
          </div>
        </div>

        <div class="thai-datepicker-time-section">
          <span class="time-label">🕒 เวลา:</span>
          <div class="time-picker-controls">
            <select class="thai-datepicker-hour-select">
              ${hourOptionsHtml}
            </select>
            <span style="color: #94a3b8; font-weight: bold;">:</span>
            <select class="thai-datepicker-minute-select">
              ${minuteOptionsHtml}
            </select>
          </div>
          <button class="thai-datepicker-quick-time-btn" type="button" title="ตั้งเวลา 23:59 น.">23:59</button>
        </div>

        <div class="thai-datepicker-duration-info"></div>

        <!-- Base-date mode & Custom days calculator -->
        <div class="thai-datepicker-calc-box" style="display: flex; flex-direction: column; gap: 6px; padding: 7px 8px; border-radius: 8px; background: rgba(15, 23, 42, 0.55); border: 1px solid rgba(56, 189, 248, 0.22);">
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 5px;">
            <button type="button" class="dp-base-mode-btn" data-mode="today" style="height: 26px; font-size: 10.5px; font-weight: 700; border-radius: 6px; cursor: pointer; padding: 0 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; transition: all 0.15s; ${!isSelectedMode ? 'background: rgba(16, 185, 129, 0.22); border: 1px solid rgba(52, 211, 153, 0.65); color: #6ee7b7;' : 'background: rgba(255, 255, 255, 0.04); border: 1px solid rgba(255, 255, 255, 0.1); color: #94a3b8;'}">
              📌 บวกจากวันนี้
            </button>
            <button type="button" class="dp-base-mode-btn dp-base-selected-btn" data-mode="selected" title="บวกจำนวนวันต่อจากวันที่ที่คลิกเลือกบนปฏิทิน" style="height: 26px; font-size: 10.5px; font-weight: 700; border-radius: 6px; cursor: pointer; padding: 0 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; transition: all 0.15s; ${isSelectedMode ? 'background: rgba(56, 189, 248, 0.22); border: 1px solid rgba(56, 189, 248, 0.7); color: #7dd3fc;' : 'background: rgba(255, 255, 255, 0.04); border: 1px solid rgba(255, 255, 255, 0.1); color: #94a3b8;'}">
              📅 บวกจาก ${selectedShortLabel}
            </button>
          </div>
          <div style="display: flex; align-items: center; gap: 5px;">
            <input type="number" class="dp-custom-days-input" inputmode="numeric" min="1" max="3650" placeholder="จำนวนวัน (เช่น 90)" value="${escapeHtml(customDaysValue)}" style="flex: 1; min-width: 0; height: 27px; padding: 0 8px; border-radius: 6px; border: 1px solid rgba(255, 255, 255, 0.14); background: rgba(15, 23, 42, 0.9); color: #fff; font-size: 11px; outline: none;">
            <button type="button" class="dp-apply-custom-days-btn" style="height: 27px; padding: 0 10px; border-radius: 6px; border: 1px solid rgba(56, 189, 248, 0.55); background: rgba(56, 189, 248, 0.22); color: #7dd3fc; font-size: 10.5px; font-weight: 700; cursor: pointer; white-space: nowrap;">
              + คำนวณ
            </button>
            <label title="นับวันเริ่มต้นเป็นวันที่ 1 (เช่น 2 พ.ย. + 90 วัน = 30 ม.ค.)" style="display: inline-flex; align-items: center; gap: 3px; font-size: 10px; color: #cbd5e1; cursor: pointer; white-space: nowrap; user-select: none;">
              <input type="checkbox" class="dp-include-start-day" ${includeStartDay ? 'checked' : ''} style="accent-color: #10b981; margin: 0; cursor: pointer;">
              <span>นับวันแรก</span>
            </label>
          </div>
        </div>

        <div class="thai-datepicker-presets">
          <button type="button" class="preset-btn" data-days="0">วันนี้ (Today)</button>
          <button type="button" class="preset-btn" data-days="7">+7 วัน</button>
          <button type="button" class="preset-btn" data-days="30">+30 วัน</button>
          <button type="button" class="preset-btn" data-days="90">+90 วัน</button>
          <button type="button" class="preset-btn" data-days="365">+1 ปี</button>
          <button type="button" class="preset-btn btn-clear-date" style="background: rgba(239, 68, 68, 0.12); border-color: rgba(239, 68, 68, 0.3); color: #f87171;">ล้างค่า (Clear)</button>
        </div>

        <div class="thai-datepicker-footer">
          <button class="thai-datepicker-btn btn-cancel" type="button">ยกเลิก</button>
          <button class="thai-datepicker-btn btn-confirm" type="button">ตกลง</button>
        </div>
      </div>
    `;

    modal.querySelector(".thai-datepicker-close-btn").addEventListener("click", closeModal);
    modal.querySelector(".thai-datepicker-backdrop").addEventListener("click", closeModal);
    modal.querySelector(".thai-datepicker-btn.btn-cancel").addEventListener("click", closeModal);
    modal.querySelector(".thai-datepicker-btn.btn-confirm").addEventListener("click", confirmSelection);

    modal.querySelector(".prev-month").addEventListener("click", () => {
      haptic();
      tempMonth--;
      if (tempMonth < 0) {
        tempMonth = 11;
        tempYear--;
      }
      adjustTempDayLimit();
      render();
    });

    modal.querySelector(".next-month").addEventListener("click", () => {
      haptic();
      tempMonth++;
      if (tempMonth > 11) {
        tempMonth = 0;
        tempYear++;
      }
      adjustTempDayLimit();
      render();
    });

    modal.querySelector(".thai-datepicker-month-select").addEventListener("change", (e) => {
      tempMonth = parseInt(e.target.value, 10);
      adjustTempDayLimit();
      render();
    });

    modal.querySelector(".thai-datepicker-year-select").addEventListener("change", (e) => {
      tempYear = parseInt(e.target.value, 10);
      adjustTempDayLimit();
      render();
    });

    modal.querySelector(".thai-datepicker-hour-select").addEventListener("change", (e) => {
      tempHour = parseInt(e.target.value, 10);
      updateDurationInfo();
    });

    modal.querySelector(".thai-datepicker-minute-select").addEventListener("change", (e) => {
      tempMinute = parseInt(e.target.value, 10);
      updateDurationInfo();
    });

    const syncBaseModeButtons = () => {
      const selBtn = modal.querySelector(".dp-base-selected-btn");
      const todayBtn = modal.querySelector('.dp-base-mode-btn[data-mode="today"]');
      if (selBtn) {
        selBtn.textContent = `📅 บวกจาก ${formatShortThaiBE(new Date(tempYear, tempMonth, tempDay))}`;
        selBtn.style.background = baseMode === "selected" ? "rgba(56, 189, 248, 0.22)" : "rgba(255, 255, 255, 0.04)";
        selBtn.style.borderColor = baseMode === "selected" ? "rgba(56, 189, 248, 0.7)" : "rgba(255, 255, 255, 0.1)";
        selBtn.style.color = baseMode === "selected" ? "#7dd3fc" : "#94a3b8";
      }
      if (todayBtn) {
        todayBtn.style.background = baseMode === "today" ? "rgba(16, 185, 129, 0.22)" : "rgba(255, 255, 255, 0.04)";
        todayBtn.style.borderColor = baseMode === "today" ? "rgba(52, 211, 153, 0.65)" : "rgba(255, 255, 255, 0.1)";
        todayBtn.style.color = baseMode === "today" ? "#6ee7b7" : "#94a3b8";
      }
    };

    const applyDaysFromBase = (daysToAdd) => {
      if (!daysToAdd || isNaN(daysToAdd) || daysToAdd < 1) {
        showToast("⚠️ กรุณาระบุจำนวนวันที่มากกว่า 0");
        return;
      }
      const baseD = baseMode === "selected"
        ? new Date(tempYear, tempMonth, tempDay, 23, 59, 0, 0)
        : new Date();
      const baseLabel = baseMode === "selected" ? formatShortThaiBE(baseD) : "วันนี้";
      const offsetDays = includeStartDay ? Math.max(0, daysToAdd - 1) : daysToAdd;
      const targetD = new Date(baseD.getFullYear(), baseD.getMonth(), baseD.getDate() + offsetDays, 23, 59, 0, 0);

      tempYear = targetD.getFullYear();
      tempMonth = targetD.getMonth();
      tempDay = targetD.getDate();
      tempHour = 23;
      tempMinute = 59;

      render();
      showToast(`🟢 ${baseLabel} + ${daysToAdd} วัน${includeStartDay ? " (นับวันแรก)" : ""} → ${formatShortThaiBE(targetD)} (23:59)`);
    };

    modal.querySelectorAll(".dp-base-mode-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        haptic();
        baseMode = btn.getAttribute("data-mode") === "selected" ? "selected" : "today";
        syncBaseModeButtons();
      });
    });

    const includeStartCb = modal.querySelector(".dp-include-start-day");
    if (includeStartCb) {
      includeStartCb.addEventListener("change", (e) => {
        includeStartDay = Boolean(e.target.checked);
      });
    }

    const customDaysInput = modal.querySelector(".dp-custom-days-input");
    const applyCustomBtn = modal.querySelector(".dp-apply-custom-days-btn");
    if (customDaysInput) {
      customDaysInput.addEventListener("input", (e) => {
        customDaysValue = e.target.value;
      });
      customDaysInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          haptic();
          applyDaysFromBase(parseInt(customDaysInput.value, 10));
        }
      });
    }
    if (applyCustomBtn && customDaysInput) {
      applyCustomBtn.addEventListener("click", () => {
        haptic();
        applyDaysFromBase(parseInt(customDaysInput.value, 10));
      });
    }

    modal.querySelectorAll(".current-month-day").forEach(el => {
      el.addEventListener("click", () => {
        haptic();
        tempDay = parseInt(el.getAttribute("data-day"), 10);
        modal.querySelectorAll(".current-month-day").forEach(dEl => dEl.classList.remove("selected"));
        el.classList.add("selected");
        const nowCheck = new Date();
        const clickedIsToday = tempYear === nowCheck.getFullYear() && tempMonth === nowCheck.getMonth() && tempDay === nowCheck.getDate();
        baseMode = clickedIsToday ? "today" : "selected";
        syncBaseModeButtons();
        updateDurationInfo();
      });
    });

    modal.querySelector(".thai-datepicker-quick-time-btn").addEventListener("click", () => {
      haptic();
      tempHour = 23;
      tempMinute = 59;
      const hSelect = modal.querySelector(".thai-datepicker-hour-select");
      const mSelect = modal.querySelector(".thai-datepicker-minute-select");
      if (hSelect) hSelect.value = "23";
      if (mSelect) mSelect.value = "59";
      updateDurationInfo();
      showToast("🕒 ตั้งเวลาเสร็จสิ้น (23:59)");
    });

    modal.querySelectorAll(".thai-datepicker-presets .preset-btn").forEach(btn => {
      if (btn.classList.contains("btn-clear-date")) return;
      btn.addEventListener("click", () => {
        haptic();
        const daysToAdd = parseInt(btn.getAttribute("data-days"), 10);
        if (daysToAdd === 0) {
          const today = new Date();
          tempYear = today.getFullYear();
          tempMonth = today.getMonth();
          tempDay = today.getDate();
          tempHour = today.getHours();
          tempMinute = today.getMinutes();
          baseMode = "today";
          render();
          showToast("🟢 ปรับเวลาเป็นวันนี้สำเร็จ");
          return;
        }
        applyDaysFromBase(daysToAdd);
      });
    });

    const btnClearDate = modal.querySelector(".btn-clear-date");
    if (btnClearDate) {
      btnClearDate.addEventListener("click", () => {
        haptic();
        if (inputEl) {
          inputEl.value = "";
          inputEl.dispatchEvent(new Event("input", { bubbles: true }));
          inputEl.dispatchEvent(new Event("change", { bubbles: true }));
        }
        if (textEl) {
          textEl.textContent = "📅 คลิกเลือกวันเวลา...";
        }
        clearQuickDateActive();
        closeModal();
        showToast("🟢 ล้างค่าวันหมดอายุเรียบร้อยแล้ว");
        if (typeof onConfirm === "function") {
          onConfirm("", null);
        }
      });
    }

    updateDurationInfo();
  }

  function adjustTempDayLimit() {
    const maxDays = new Date(tempYear, tempMonth + 1, 0).getDate();
    if (tempDay > maxDays) {
      tempDay = maxDays;
    }
  }

  function closeModal() {
    modal.remove();
  }

  function updateDurationInfo() {
    const infoEl = modal.querySelector(".thai-datepicker-duration-info");
    if (!infoEl) return;

    const selectedD = new Date(tempYear, tempMonth, tempDay, tempHour, tempMinute, 0);
    const nowD = new Date();

    const diffMs = selectedD.getTime() - nowD.getTime();
    const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

    if (diffMs > 0) {
      const diffHrs = Math.floor(diffMs / (1000 * 60 * 60));
      if (diffHrs < 24) {
        infoEl.style.color = "#34d399";
        infoEl.style.backgroundColor = "rgba(16, 185, 129, 0.08)";
        infoEl.style.borderColor = "rgba(52, 211, 153, 0.25)";
        infoEl.textContent = `⏳ เหลืออีกประมาณ ${diffHrs} ชั่วโมง`;
      } else {
        infoEl.style.color = "#34d399";
        infoEl.style.backgroundColor = "rgba(16, 185, 129, 0.08)";
        infoEl.style.borderColor = "rgba(52, 211, 153, 0.25)";
        infoEl.textContent = `🟢 เหลือเวลาอีก ${diffDays} วัน`;
      }
    } else {
      const absDays = Math.abs(Math.floor(diffMs / (1000 * 60 * 60 * 24)));
      infoEl.style.color = "#f87171";
      infoEl.style.backgroundColor = "rgba(239, 68, 68, 0.08)";
      infoEl.style.borderColor = "rgba(239, 68, 68, 0.25)";
      if (absDays === 0) {
        const absHrs = Math.abs(Math.floor(diffMs / (1000 * 60 * 60)));
        infoEl.textContent = `⚠️ หมดอายุมาแล้ว ${absHrs} ชั่วโมง`;
      } else {
        infoEl.textContent = `🔴 หมดอายุมาแล้ว ${absDays} วัน`;
      }
    }
  }

  function confirmSelection() {
    haptic();
    const finalDate = new Date(tempYear, tempMonth, tempDay, tempHour, tempMinute, 0);
    if (isNaN(finalDate.getTime())) {
      showToast("❌ เลือกวันที่ไม่ถูกต้อง");
      return;
    }

    const pad = (n) => String(n).padStart(2, '0');
    const valStr = `${finalDate.getFullYear()}-${pad(finalDate.getMonth() + 1)}-${pad(finalDate.getDate())}T${pad(finalDate.getHours())}:${pad(finalDate.getMinutes())}`;

    if (inputEl) {
      inputEl.value = valStr;
      inputEl.dispatchEvent(new Event("input", { bubbles: true }));
      inputEl.dispatchEvent(new Event("change", { bubbles: true }));
    }

    if (textEl) {
      textEl.textContent = formatThaiDateTime(finalDate);
    }

    clearQuickDateActive();
    closeModal();
    showToast(`📅 ตั้งวันหมดอายุ: ${tempDay} ${thaiMonths[tempMonth]} ${tempYear + 543} สำเร็จ!`);

    if (typeof onConfirm === "function") {
      onConfirm(valStr, finalDate);
    }
  }

  render();
}

function generateRandomPassword() {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%";
  let pw = "";
  for (let i = 0; i < 10; i++) {
    pw += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return pw;
}

function generateRandomPin() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

// ----------------------------------------------------------------------------
// 📋 Quick Paste Parser
// ----------------------------------------------------------------------------
function handleQuickPaste() {
  const input = document.getElementById("acc-quick-paste");
  const batchInfo = document.getElementById("acc-quick-paste-batch-info");
  if (!input) return;

  const text = (input.value || "").trim();
  if (!text) {
    if (batchInfo) {
      batchInfo.style.display = "none";
      batchInfo.textContent = "";
    }
    return;
  }

  // 1. Auto-detect and select App if mentioned in text
  const lowerText = text.toLowerCase();
  for (const app of rawApps) {
    const appName = (app.name || "").toLowerCase();
    const appDisplay = (app.display_name || "").toLowerCase();
    if (lowerText.includes(appName) || (appDisplay && lowerText.includes(appDisplay))) {
      const appSelect = document.getElementById("acc-app-select");
      if (appSelect && appSelect.value !== app.id) {
        appSelect.value = app.id;
        syncAccAppCustomSelect();
        updateStockFormPackages();
      }
      break;
    }
  }

  // 2. Check if Disney format
  const currentApp = rawApps.find(a => a.id === document.getElementById("acc-app-select")?.value);
  const isDisney = currentApp && (currentApp.name || "").toLowerCase().includes("disney");
  const isDisneyMaster = isDisney && (text.includes("พินจอ") || text.includes("พินเมล") || (text.match(/Mail:/i) && text.includes("เบอร์")));

  if (isDisneyMaster) {
    const disney = parseDisneyMasterAccountText(text);
    if (disney.email) document.getElementById("acc-email").value = disney.email;
    if (disney.password) document.getElementById("acc-password").value = disney.password;
    if (disney.phone) {
      const phoneInput = document.getElementById("acc-phone");
      if (phoneInput) phoneInput.value = disney.phone;
    }

    if (disney.profiles && disney.profiles.length > 0) {
      const screensInput = document.getElementById("pkg-screens");
      if (screensInput) screensInput.value = disney.profiles.length;
      renderScreensInputs(disney.profiles.length);

      const profileInputs = document.querySelectorAll(".acc-profile-input");
      const pinInputs = document.querySelectorAll(".acc-pin-input");
      const deviceSelects = document.querySelectorAll(".acc-device-type-select");

      disney.profiles.forEach((prof, idx) => {
        if (profileInputs[idx]) profileInputs[idx].value = prof.name;
        if (pinInputs[idx]) pinInputs[idx].value = prof.pin;
        if (deviceSelects[idx]) deviceSelects[idx].value = prof.device_type === "สมาร์ททีวี" ? "tv" : "mobile";
      });
    }

    flashParserSuccess(input);
    const dupDisney = checkSingleAccountDuplicate({ showToastOnDup: true });
    if (!dupDisney || !dupDisney.hasDuplicate) {
      showToast("✨ ดึงข้อมูล Master Disney+ เรียบร้อย!");
    }
    return;
  }

  // 3. Multi-account detection
  const multi = parseMultiAccountText(text);
  if (multi.length > 1) {
    const currentAppId = document.getElementById("acc-app-select")?.value;
    const selectedApp = currentAppId ? rawApps.find(a => a.id === currentAppId) : null;
    const isNetflix = isNetflixAppObj(selectedApp);
    const isDisneyMulti = isDisneyAppObj(selectedApp);
    const isFlexibleMulti = isFlexibleStockAppObj(selectedApp);
    const defaultPkgId = "";
    const defaultScreensCount = isFlexibleMulti ? 5 : 1;

    const defaultDate = new Date();
    defaultDate.setDate(defaultDate.getDate() + 30);
    defaultDate.setHours(23, 59, 0, 0);
    const pad = (n) => String(n).padStart(2, '0');
    const defaultExpiryVal = `${defaultDate.getFullYear()}-${pad(defaultDate.getMonth() + 1)}-${pad(defaultDate.getDate())}T23:59`;

    multiAccountEditMode = 'batch';
    batchMasterConfig.package_id = defaultPkgId;
    batchMasterConfig.expiry_date = defaultExpiryVal;
    batchMasterConfig.status = "available";
    batchMasterConfig.screens_count = defaultScreensCount;
    batchMasterConfig.profiles = [];
    for (let i = 1; i <= defaultScreensCount; i++) {
      const defaultDevice = isNetflix ? '' : (isDisneyMulti ? 'mobile' : (i <= 3 ? 'mobile' : 'tv'));
      const defaultPin = isDisneyMulti ? generateScreenNumberPin(i, `จอ ${i}`) : "";
      batchMasterConfig.profiles.push({ name: `จอ ${i}`, pin: defaultPin, device_type: defaultDevice });
    }

    parsedBatchAccounts = multi.map(acc => {
      const profiles = [];
      for (let i = 1; i <= defaultScreensCount; i++) {
        const defaultDevice = isNetflix ? '' : (isDisneyMulti ? 'mobile' : (i <= 3 ? 'mobile' : 'tv'));
        const defaultPin = isDisneyMulti ? generateScreenNumberPin(i, `จอ ${i}`) : "";
        profiles.push({ name: `จอ ${i}`, pin: defaultPin, device_type: defaultDevice });
      }
      return {
        email: acc.email,
        password: acc.password,
        package_id: defaultPkgId,
        expiry_date: acc.expiry_date || defaultExpiryVal,
        status: "available",
        profiles: profiles,
        otp_url: acc.otp_url || null,
        raw_line: acc.raw_line || null
      };
    });

    renderMultiAccountEditor();
    flashParserSuccess(input);
    showToast(`✨ ตรวจพบ ${multi.length} บัญชี พร้อมสกัดข้อมูลเรียบร้อย!`);
    return;
  } else {
    parsedBatchAccounts = [];
    renderMultiAccountEditor();
  }

  // 4. Single-account parsing
  const single = parseRawAccountText(text);
  if (single.emailOrPhone) {
    document.getElementById("acc-email").value = single.emailOrPhone;
  }
  if (single.password) {
    document.getElementById("acc-password").value = single.password;
  }
  if (single.expiryDateStr) {
    const expInput = document.getElementById("acc-expiry");
    if (expInput) {
      expInput.value = single.expiryDateStr;
      updateExpiryText(new Date(single.expiryDateStr));
      clearQuickDateActive();
    }
  }
  if (single.otpUrl) {
    const otpInput = document.getElementById("acc-otp-link");
    if (otpInput) otpInput.value = single.otpUrl;
  }

  // If specific screen / Netflix profile found
  if (single.netflixProfile) {
    const profInputs = document.querySelectorAll(".acc-profile-input");
    const pinInputs = document.querySelectorAll(".acc-pin-input");
    if (single.netflixProfile.screenNum && profInputs[0]) {
      profInputs[0].value = `จอ ${single.netflixProfile.screenNum}`;
    }
    if (single.netflixProfile.pin && pinInputs[0]) {
      pinInputs[0].value = single.netflixProfile.pin;
    }
  }

  if (single.emailOrPhone || single.password) {
    flashParserSuccess(input);
    const dupRes = checkSingleAccountDuplicate({ showToastOnDup: true });
    if (!dupRes || !dupRes.hasDuplicate || dupRes.status === "add_screens") {
      showToast("🟢 แยกข้อมูลบัญชีและรหัสผ่านอัตโนมัติสำเร็จ!");
    }
  } else {
    checkSingleAccountDuplicate();
  }
}

function flashParserSuccess(el) {
  el.classList.remove("parser-success-flash");
  void el.offsetWidth;
  el.classList.add("parser-success-flash");
}

// ----------------------------------------------------------------------------
// 🎛️ Multi-Account Mode State & Batch Master Config
// ----------------------------------------------------------------------------
let multiAccountEditMode = 'batch'; // 'batch' (แบบรวม) | 'individual' (แบบแยก)
let batchMasterConfig = {
  package_id: "",
  expiry_date: '',
  status: 'available',
  screens_count: 1,
  profiles: []
};

function formatExpiryShort(dateStr) {
  if (!dateStr) return "-";
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear() + 543}`;
  } catch (e) {
    return dateStr;
  }
}

function syncBatchMasterToAllAccounts() {
  if (!parsedBatchAccounts || parsedBatchAccounts.length === 0) return;
  parsedBatchAccounts.forEach(acc => {
    if (!acc._individualUnlocked) {
      acc.package_id = batchMasterConfig.package_id;
      acc.expiry_date = batchMasterConfig.expiry_date;
      acc.status = batchMasterConfig.status;
      acc.profiles = JSON.parse(JSON.stringify(batchMasterConfig.profiles));
    }
  });
}

function renderMasterBatchPanelUI(activeAppPackages, isNetflix, isFlexible = false) {
  const panel = document.getElementById("multi-acc-batch-panel");
  if (!panel) return;

  const syncCountEl = document.getElementById("batch-accounts-sync-count");
  if (syncCountEl) {
    const syncCount = parsedBatchAccounts.filter(a => !a._individualUnlocked).length;
    syncCountEl.textContent = `${syncCount} จาก ${parsedBatchAccounts.length} บัญชี`;
  }

  // 1. Package Select vs Flexible Package Pill (Disney+ & Netflix)
  const pkgGroup = document.getElementById("batch-master-package-group");
  const disneyPkgInfo = document.getElementById("batch-master-disney-pkg-info");
  if (pkgGroup) pkgGroup.style.display = isFlexible ? "none" : "block";
  if (disneyPkgInfo) {
    disneyPkgInfo.style.display = isFlexible ? "flex" : "none";
    if (isFlexible) {
      disneyPkgInfo.innerHTML = `
        <span style="font-size: 13px;">${isNetflix ? "🍿" : "🏰"}</span>
        <div style="line-height: 1.25;">
          <div style="font-weight: 700; color: ${isNetflix ? "#fda4af" : "#38bdf8"}; font-size: 10.5px;">${isNetflix ? "แพ็กเกจ & อุปกรณ์อิสระ (Netflix)" : "แพ็กเกจอิสระ (Disney+)"}</div>
          <div style="font-size: 9.5px; color: #94a3b8;">${isNetflix ? "เลือกแพ็กเกจและอุปกรณ์ตอนผูกสิทธิ์" : "เลือกแพ็กเกจตอนส่งมอบจอ"}</div>
        </div>
      `;
    }
  }

  const pkgSelect = document.getElementById("batch-master-package");
  if (pkgSelect) {
    let pkgOptions = `<option value="" ${!batchMasterConfig.package_id ? 'selected' : ''}>-- ยังไม่กำหนดแพ็กเกจ --</option>`;
    activeAppPackages.forEach(pkg => {
      pkgOptions += `<option value="${pkg.id}" ${batchMasterConfig.package_id === pkg.id ? 'selected' : ''}>${escapeHtml(pkg.name)} (${pkg.price} บาท • ${pkg.screens || 1} จอ)</option>`;
    });
    pkgSelect.innerHTML = pkgOptions;
    if (isFlexible) {
      pkgSelect.value = "";
      batchMasterConfig.package_id = "";
    } else {
      pkgSelect.value = batchMasterConfig.package_id || "";
    }

    pkgSelect.onchange = (e) => {
      const newPkgId = e.target.value;
      batchMasterConfig.package_id = newPkgId;
      const foundPkg = rawPackages.find(p => p.id === newPkgId);
      const newScreensCount = foundPkg ? (foundPkg.screens || 1) : (isFlexible ? 5 : 1);
      batchMasterConfig.screens_count = newScreensCount;

      const newProfiles = [];
      for (let i = 1; i <= newScreensCount; i++) {
        const defaultDevice = isNetflix ? '' : ((!isNetflix && isFlexible) ? 'mobile' : (i <= 3 ? 'mobile' : 'tv'));
        const oldProf = batchMasterConfig.profiles[i - 1];
        newProfiles.push({
          name: oldProf?.name || `จอ ${i}`,
          pin: oldProf?.pin || ((!isNetflix && isFlexible) ? generateScreenNumberPin(i, `จอ ${i}`) : ""),
          device_type: isNetflix ? '' : (oldProf?.device_type || defaultDevice)
        });
      }
      batchMasterConfig.profiles = newProfiles;

      syncBatchMasterToAllAccounts();
      renderMasterBatchProfilesUI(isNetflix);
      renderMultiAccountCardsOnly();
      showToast("📦 ซิงค์แพ็กเกจไปยังทุกบัญชีเรียบร้อย!");
    };
  }

  // 2. Status Select
  const statusSelect = document.getElementById("batch-master-status");
  if (statusSelect) {
    statusSelect.value = batchMasterConfig.status || "available";
    statusSelect.onchange = (e) => {
      batchMasterConfig.status = e.target.value;
      syncBatchMasterToAllAccounts();
      renderMultiAccountCardsOnly();
      showToast("🟢 ซิงค์สถานะไปยังทุกบัญชีเรียบร้อย!");
    };
  }

  // 3. Expiry Date & Quick Buttons
  const expiryInput = document.getElementById("batch-master-expiry");
  const expiryTrigger = document.getElementById("batch-master-expiry-trigger");
  const expiryText = document.getElementById("batch-master-expiry-text");
  const expiryHint = document.getElementById("batch-master-expiry-hint");
  if (expiryInput) {
    expiryInput.value = batchMasterConfig.expiry_date || "";
    if (expiryText) {
      expiryText.textContent = batchMasterConfig.expiry_date ? formatThaiDateTime(batchMasterConfig.expiry_date) : "📅 วันหมดอายุจะแสดงที่นี่...";
    }
    if (expiryHint && batchMasterConfig.expiry_date) {
      expiryHint.textContent = `(${formatExpiryShort(batchMasterConfig.expiry_date)})`;
    }

    if (expiryTrigger) {
      expiryTrigger.onclick = (e) => {
        e.preventDefault();
        openThaiDatePicker({
          inputEl: expiryInput,
          textEl: expiryText,
          initialDate: batchMasterConfig.expiry_date || new Date(),
          title: "📆 เลือกวันหมดอายุรวมทุกบัญชี (พ.ศ.)",
          onConfirm: (valStr, finalDate) => {
            batchMasterConfig.expiry_date = valStr;
            if (expiryText) expiryText.textContent = formatThaiDateTime(finalDate);
            if (expiryHint) expiryHint.textContent = `(${formatExpiryShort(valStr)})`;
            syncBatchMasterToAllAccounts();
            renderMultiAccountCardsOnly();
            showToast("📅 ซิงค์วันหมดอายุไปยังทุกบัญชีแล้ว!");
          }
        });
      };
    }

    expiryInput.oninput = (e) => {
      batchMasterConfig.expiry_date = e.target.value;
      if (expiryText) expiryText.textContent = formatThaiDateTime(e.target.value);
      if (expiryHint) expiryHint.textContent = `(${formatExpiryShort(e.target.value)})`;
      syncBatchMasterToAllAccounts();
      renderMultiAccountCardsOnly();
    };

    panel.querySelectorAll(".batch-master-quick-date").forEach(btn => {
      btn.onclick = (e) => {
        e.preventDefault();
        panel.querySelectorAll(".batch-master-quick-date").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        const days = parseInt(btn.getAttribute("data-days"), 10) || 30;
        const targetDate = new Date();
        targetDate.setDate(targetDate.getDate() + days - 1);
        targetDate.setHours(23, 59, 0, 0);
        const pad = (n) => String(n).padStart(2, '0');
        const localString = `${targetDate.getFullYear()}-${pad(targetDate.getMonth() + 1)}-${pad(targetDate.getDate())}T23:59`;
        batchMasterConfig.expiry_date = localString;
        expiryInput.value = localString;
        if (expiryText) expiryText.textContent = formatThaiDateTime(targetDate);
        if (expiryHint) expiryHint.textContent = `(${formatExpiryShort(localString)})`;
        syncBatchMasterToAllAccounts();
        renderMultiAccountCardsOnly();
        showToast(`📅 ซิงค์วันหมดอายุ +${days} วัน ไปยังทุกบัญชี!`);
      };
    });
  }

  // 4. Profiles
  renderMasterBatchProfilesUI(isNetflix);

  // 5. Sequential Screen-Number PINs & Random PINs buttons
  const seqPinBtn = document.getElementById("btn-batch-seq-pins");
  if (seqPinBtn) {
    seqPinBtn.onclick = (e) => {
      e.preventDefault();
      haptic();
      batchMasterConfig.profiles.forEach((p, idx) => {
        p.pin = generateScreenNumberPin(idx + 1, p.name);
      });
      syncBatchMasterToAllAccounts();
      renderMasterBatchProfilesUI(isNetflix);
      renderMultiAccountCardsOnly();
      showToast("🔢 ตั้ง PIN ประจำจอ 4 หลัก (1111, 2222, ...) ให้ทุกจอทุกบัญชีเรียบร้อย!");
    };
  }

  const randomPinBtn = document.getElementById("btn-batch-random-pins");
  if (randomPinBtn) {
    randomPinBtn.onclick = (e) => {
      e.preventDefault();
      batchMasterConfig.profiles.forEach(p => {
        p.pin = generateRandomPin();
      });
      syncBatchMasterToAllAccounts();
      renderMasterBatchProfilesUI(isNetflix);
      renderMultiAccountCardsOnly();
      showToast("🎲 สุ่มรหัส PIN 4 หลักให้ทุกจอทุกบัญชีเรียบร้อย!");
    };
  }
}

function renderMasterBatchProfilesUI(isNetflix) {
  const container = document.getElementById("batch-master-profiles-container");
  if (!container || !batchMasterConfig.profiles) return;

  container.innerHTML = batchMasterConfig.profiles.map((prof, pIdx) => {
    const defaultDevice = isNetflix ? '' : (prof.device_type || (pIdx >= 4 ? 'tv' : 'mobile'));
    if (isNetflix) prof.device_type = '';
    const deviceEl = isNetflix
      ? `<span style="display: inline-flex; align-items: center; justify-content: center; height: 24px; padding: 0 6px; border-radius: 5px; font-size: 10px; font-weight: 700; color: #38bdf8; background: rgba(56, 189, 248, 0.12); border: 1px solid rgba(56, 189, 248, 0.3); white-space: nowrap;">🌐 ทุกอุปกรณ์</span>`
      : `<select class="prem-select master-prof-device" data-prof-idx="${pIdx}" style="margin-bottom:0; font-size: 10px; padding: 2px 4px; height: 24px; border-radius: 5px;">
          <option value="mobile" ${defaultDevice === 'mobile' ? 'selected' : ''}>📱 มือถือ/PC</option>
          <option value="tv" ${defaultDevice === 'tv' ? 'selected' : ''}>📺 ทีวี</option>
        </select>`;
    return `
      <div style="display: grid; grid-template-columns: 1.2fr 1fr 1fr; gap: 6px; align-items: center; background: rgba(0, 0, 0, 0.28); padding: 4px 6px; border-radius: 6px; border: 1px solid rgba(16, 185, 129, 0.2);">
        <input type="text" class="prem-input master-prof-name" data-prof-idx="${pIdx}" placeholder="ชื่อจอ (เช่น จอ ${pIdx + 1})" value="${escapeHtml(prof.name || '')}" style="margin-bottom:0; font-size: 10px; padding: 3px 6px; height: 24px; border-radius: 5px;">
        <input type="text" class="prem-input master-prof-pin" data-prof-idx="${pIdx}" placeholder="PIN" value="${escapeHtml(prof.pin || '')}" style="margin-bottom:0; font-size: 10px; padding: 3px 6px; height: 24px; border-radius: 5px;">
        ${deviceEl}
      </div>
    `;
  }).join('');

  container.querySelectorAll(".master-prof-name").forEach(input => {
    input.oninput = (e) => {
      const pIdx = parseInt(input.getAttribute("data-prof-idx"), 10);
      batchMasterConfig.profiles[pIdx].name = e.target.value.trim();
      syncBatchMasterToAllAccounts();
      renderMultiAccountCardsOnly();
    };
  });

  container.querySelectorAll(".master-prof-pin").forEach(input => {
    input.oninput = (e) => {
      const pIdx = parseInt(input.getAttribute("data-prof-idx"), 10);
      batchMasterConfig.profiles[pIdx].pin = e.target.value.trim();
      syncBatchMasterToAllAccounts();
      renderMultiAccountCardsOnly();
    };
  });

  container.querySelectorAll(".master-prof-device").forEach(select => {
    select.onchange = (e) => {
      const pIdx = parseInt(select.getAttribute("data-prof-idx"), 10);
      batchMasterConfig.profiles[pIdx].device_type = e.target.value;
      syncBatchMasterToAllAccounts();
      renderMultiAccountCardsOnly();
    };
  });
}

function renderMultiAccountEditor() {
  const multiWrapper = document.getElementById("acc-multi-inputs-wrapper");
  const singleWrapper = document.getElementById("acc-single-inputs-wrapper");
  const container = document.getElementById("multi-acc-rows-container");
  const batchInfo = document.getElementById("acc-quick-paste-batch-info");
  const countText = document.getElementById("multi-acc-count-text");
  const submitBtn = document.getElementById("btn-submit-account");

  if (!multiWrapper || !singleWrapper || !container) return;

  if (!parsedBatchAccounts || parsedBatchAccounts.length <= 1) {
    multiWrapper.style.display = "none";
    singleWrapper.style.display = "block";
    if (batchInfo) {
      batchInfo.style.display = "none";
      batchInfo.textContent = "";
    }
    if (submitBtn) {
      submitBtn.innerText = "💾 บันทึกสต็อกเข้าคลัง";
    }
    if (parsedBatchAccounts && parsedBatchAccounts.length === 1) {
      if (document.getElementById("acc-email")) document.getElementById("acc-email").value = parsedBatchAccounts[0].email || "";
      if (document.getElementById("acc-password")) document.getElementById("acc-password").value = parsedBatchAccounts[0].password || "";
    }
    if (typeof checkSingleAccountDuplicate === "function") {
      checkSingleAccountDuplicate();
    }
    return;
  }

  multiWrapper.style.display = "flex";
  singleWrapper.style.display = "none";
  if (typeof checkSingleAccountDuplicate === "function") {
    checkSingleAccountDuplicate();
  }

  if (batchInfo) {
    batchInfo.style.display = "block";
    batchInfo.innerHTML = `✨ ตรวจพบ <b>${parsedBatchAccounts.length} บัญชี</b> ในชุดข้อความ! (พร้อมสกัดข้อมูลและตรวจสอบคลัง)`;
  }
  if (countText) {
    countText.textContent = `(ตรวจพบ ${parsedBatchAccounts.length} บัญชี)`;
  }
  if (submitBtn) {
    submitBtn.innerText = `💾 บันทึกทุกบัญชีเข้าคลัง (${parsedBatchAccounts.length} บัญชี)`;
  }

  const currentAppId = document.getElementById("acc-app-select")?.value;
  const activeAppPackages = currentAppId
    ? rawPackages.filter(p => p.app_id === currentAppId && !isPackageSaleDisabled(p))
    : getSaleablePackages(rawPackages);
  const selectedApp = currentAppId ? rawApps.find(a => a.id === currentAppId) : null;
  const isNetflix = isNetflixAppObj(selectedApp);
  const isDisney = isDisneyAppObj(selectedApp);
  const isFlexible = isFlexibleStockAppObj(selectedApp);

  // Mode Switcher Controls
  const btnBatch = document.getElementById("btn-multi-mode-batch");
  const btnIndiv = document.getElementById("btn-multi-mode-indiv");
  const batchPanel = document.getElementById("multi-acc-batch-panel");

  if (btnBatch && btnIndiv) {
    if (multiAccountEditMode === "batch") {
      btnBatch.classList.add("active");
      btnIndiv.classList.remove("active");
      if (batchPanel) batchPanel.style.display = "flex";
    } else {
      btnIndiv.classList.add("active");
      btnBatch.classList.remove("active");
      if (batchPanel) batchPanel.style.display = "none";
    }

    btnBatch.onclick = (e) => {
      e.preventDefault();
      multiAccountEditMode = "batch";
      btnBatch.classList.add("active");
      btnIndiv.classList.remove("active");
      if (batchPanel) batchPanel.style.display = "flex";
      syncBatchMasterToAllAccounts();
      renderMultiAccountCardsOnly();
      showToast("⚡ เปิดโหมดปรับพร้อมกันทุกบัญชี (แบบรวม)");
    };

    btnIndiv.onclick = (e) => {
      e.preventDefault();
      multiAccountEditMode = "individual";
      btnIndiv.classList.add("active");
      btnBatch.classList.remove("active");
      if (batchPanel) batchPanel.style.display = "none";
      renderMultiAccountCardsOnly();
      showToast("🎛️ เปิดโหมดแยกปรับทีละบัญชี (แบบแยก)");
    };
  }

  // Initialize batchMasterConfig if uninitialized or adjust for Disney+ / Netflix (default unassigned package)
  if (isFlexible || batchMasterConfig.package_id === undefined) {
    batchMasterConfig.package_id = "";
  }
  if (!batchMasterConfig.expiry_date) {
    const defaultDate = new Date();
    defaultDate.setDate(defaultDate.getDate() + 30);
    defaultDate.setHours(23, 59, 0, 0);
    const pad = (n) => String(n).padStart(2, '0');
    batchMasterConfig.expiry_date = `${defaultDate.getFullYear()}-${pad(defaultDate.getMonth() + 1)}-${pad(defaultDate.getDate())}T23:59`;
  }
  if (!batchMasterConfig.status) {
    batchMasterConfig.status = "available";
  }
  if (!batchMasterConfig.profiles || batchMasterConfig.profiles.length === 0) {
    const currentPkg = (!isFlexible && batchMasterConfig.package_id) ? rawPackages.find(p => p.id === batchMasterConfig.package_id) : null;
    const screensCount = isFlexible ? 5 : (currentPkg ? (currentPkg.screens || 1) : 1);
    batchMasterConfig.screens_count = screensCount;
    batchMasterConfig.profiles = [];
    for (let i = 1; i <= screensCount; i++) {
      const defaultDevice = isNetflix ? '' : (isDisney ? 'mobile' : (i <= 3 ? 'mobile' : 'tv'));
      const defaultPin = isDisney ? generateScreenNumberPin(i, `จอ ${i}`) : "";
      batchMasterConfig.profiles.push({ name: `จอ ${i}`, pin: defaultPin, device_type: defaultDevice });
    }
  }

  if (multiAccountEditMode === "batch") {
    renderMasterBatchPanelUI(activeAppPackages, isNetflix, isFlexible);
    syncBatchMasterToAllAccounts();
  }

  renderMultiAccountCardsOnly();
}

function renderMultiAccountCardsOnly() {
  const container = document.getElementById("multi-acc-rows-container");
  if (!container) return;
  container.innerHTML = "";

  const currentAppId = document.getElementById("acc-app-select")?.value;
  const activeAppPackages = currentAppId
    ? rawPackages.filter(p => p.app_id === currentAppId && !isPackageSaleDisabled(p))
    : getSaleablePackages(rawPackages);
  const selectedApp = currentAppId ? rawApps.find(a => a.id === currentAppId) : null;
  const isNetflix = isNetflixAppObj(selectedApp);
  const isDisney = isDisneyAppObj(selectedApp);
  const isFlexible = isFlexibleStockAppObj(selectedApp);

  const dbSourceList = (allAccountsList && allAccountsList.length > 0) ? allAccountsList : (rawAccounts || []);
  const seenEmailsInBatch = new Set();
  let batchDupInDbCount = 0;
  let batchRecycledCount = 0;
  let batchDupSelfCount = 0;

  parsedBatchAccounts.forEach((acc, idx) => {
    if (isFlexible) {
      acc.package_id = "";
    } else if (acc.package_id === undefined) {
      acc.package_id = batchMasterConfig.package_id || "";
    }
    if (!acc.expiry_date) {
      acc.expiry_date = batchMasterConfig.expiry_date;
    }
    if (!acc.status) {
      acc.status = batchMasterConfig.status || "available";
    }
    if (!acc.profiles) {
      acc.profiles = JSON.parse(JSON.stringify(batchMasterConfig.profiles || []));
    }

    const accEmailTrimmed = (acc.email || "").trim().toLowerCase();
    const existingDbMatches = accEmailTrimmed
      ? dbSourceList.filter(a => (a.email || "").trim().toLowerCase() === accEmailTrimmed)
      : [];
    const sameAppDbMatches = currentAppId
      ? existingDbMatches.filter(a => String(a.app_id) === String(currentAppId))
      : existingDbMatches;
    const otherAppDbMatches = currentAppId
      ? existingDbMatches.filter(a => String(a.app_id) !== String(currentAppId))
      : [];
    const recycleInfo = (sameAppDbMatches.length > 0 && otherAppDbMatches.length === 0)
      ? analyzeExpiredRecycledAccounts(sameAppDbMatches)
      : { canSafeRecycle: false, allExpired: false, expiredMatches: [] };
    const isRecycledExpired = Boolean(recycleInfo.canSafeRecycle);
    const existingDbAcc = sameAppDbMatches[0] || existingDbMatches[0] || null;
    const isAlreadyInDb = Boolean(existingDbAcc && !isRecycledExpired);
    const isDupInBatch = Boolean(accEmailTrimmed && seenEmailsInBatch.has(accEmailTrimmed));
    if (accEmailTrimmed) seenEmailsInBatch.add(accEmailTrimmed);
    if (isAlreadyInDb) batchDupInDbCount++;
    else if (isRecycledExpired) batchRecycledCount++;
    if (isDupInBatch && !isAlreadyInDb) batchDupSelfCount++;

    const currentPkg = acc.package_id ? rawPackages.find(p => p.id === acc.package_id) : null;
    const pkgName = currentPkg ? currentPkg.name : (isFlexible ? `${isNetflix ? "🍿" : "🏰"} แพ็กเกจอิสระ (เลือกตอนส่งมอบ)` : "-- ยังไม่กำหนดแพ็กเกจ --");
    const statusMap = { available: "🟢 ว่าง", pending_verify: "⏳ รอเช็ก", used: "🟡 ใช้แล้ว", broken: "🔴 มีปัญหา" };
    const statusText = statusMap[acc.status] || acc.status;

    let currentPkgOptions = `<option value="" ${!acc.package_id ? 'selected' : ''}>-- ยังไม่กำหนดแพ็กเกจ --</option>`;
    activeAppPackages.forEach(pkg => {
      currentPkgOptions += `<option value="${pkg.id}" ${acc.package_id === pkg.id ? 'selected' : ''}>${escapeHtml(pkg.name)} (${pkg.price} บาท)</option>`;
    });

    const isBatchMode = multiAccountEditMode === "batch" && !acc._individualUnlocked;
    const isFlaggedDup = isAlreadyInDb || isDupInBatch;

    const row = document.createElement("div");
    row.className = "multi-acc-row";
    if (isFlaggedDup) {
      row.style.background = isAlreadyInDb ? "rgba(239, 68, 68, 0.06)" : "rgba(245, 158, 11, 0.05)";
      row.style.borderColor = isAlreadyInDb ? "rgba(239, 68, 68, 0.42)" : "rgba(245, 158, 11, 0.4)";
    } else if (isRecycledExpired) {
      row.style.background = "rgba(14, 165, 233, 0.07)";
      row.style.borderColor = "rgba(56, 189, 248, 0.42)";
    }

    const existingAppObj = existingDbAcc ? rawApps.find(a => String(a.id) === String(existingDbAcc.app_id)) : null;
    const existingAppLabel = existingAppObj ? cleanAppDisplayName(existingAppObj.display_name || existingAppObj.name) : "";
    const dupBadgeLabel = isAlreadyInDb
      ? `⚠️ มีในคลังแล้ว (${existingDbMatches.length} จอ${existingAppLabel ? ' • ' + existingAppLabel : ''})`
      : (isDupInBatch
        ? `⚠️ ซ้ำกันในชุดนี้`
        : (isRecycledExpired
          ? `♻️ รอบเก่าหมดอายุ (${sameAppDbMatches.length} จอ • ล้างเก่าเพิ่มใหม่)`
          : '✨ บัญชีใหม่'));

    row.innerHTML = `
      <div class="multi-acc-row-header">
        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
          <span class="multi-acc-index-label">📦 บัญชีที่ ${idx + 1}</span>
          <span class="multi-acc-inventory-badge ${isFlaggedDup ? 'in-db' : (isRecycledExpired ? 'recycled' : 'new')}">
            ${escapeHtml(dupBadgeLabel)}
          </span>
          ${multiAccountEditMode === 'individual' ? `
            <button type="button" class="btn-card-copy-all" data-idx="${idx}" title="⚡ นำค่าแพ็กเกจ, วันหมดอายุ และจอของบัญชีนี้ไปใช้กับทุกบัญชี">
              <span>⚡ คัดลอกไปทุกบัญชี</span>
            </button>
          ` : ''}
        </div>
        <div style="display: flex; align-items: center; gap: 6px;">
          <button type="button" class="multi-acc-save-db-btn" title="💾 บันทึกเฉพาะบัญชีนี้ลงคลัง" style="display: ${isAlreadyInDb ? 'none' : 'inline-flex'};">
            <span>💾 บันทึกลงคลัง</span>
          </button>
          <button type="button" class="multi-acc-remove-btn" title="ลบรายการนี้">✕</button>
        </div>
      </div>

      <!-- Email & Password Inputs -->
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 4px;">
        <div>
          <div class="multi-acc-field-label"><span>✉️ อีเมล / เบอร์โทร</span></div>
          <input type="text" class="prem-input multi-acc-email" placeholder="อีเมล / บัญชีผู้ใช้" value="${escapeHtml(acc.email || '')}" ${isAlreadyInDb ? 'disabled' : ''} style="margin-bottom:0; width: 100%; font-size: 11px; ${isAlreadyInDb ? 'background: rgba(245, 158, 11, 0.08); color: #fbbf24; cursor: not-allowed;' : ''}">
        </div>
        <div>
          <div class="multi-acc-field-label">
            <span>🔑 รหัสผ่าน</span>
            ${!isAlreadyInDb ? `<button type="button" class="btn-random-pw-multi" title="🎲 สุ่มรหัสผ่าน 6 ตัว">🎲 สุ่ม PW</button>` : ''}
          </div>
          <input type="text" class="prem-input multi-acc-password" placeholder="รหัสผ่าน" value="${escapeHtml(acc.password || '')}" ${isAlreadyInDb ? 'disabled' : ''} style="margin-bottom:0; width: 100%; font-size: 11px; ${isAlreadyInDb ? 'background: rgba(255, 255, 255, 0.03); color: #94a3b8; cursor: not-allowed;' : ''}">
        </div>
      </div>

      ${isBatchMode ? `
        <!-- Synced Summary Banner for Batch Mode -->
        <div class="multi-acc-sync-summary">
          <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
            <span style="font-size: 11px;">🔗</span>
            <span style="font-weight: 700; color: #38bdf8;">${escapeHtml(pkgName)}</span>
            <span>•</span>
            <span style="color: #cbd5e1;">${acc.profiles?.length || 1} จอ</span>
            <span>•</span>
            <span style="color: #fcd34d;">📅 ${formatExpiryShort(acc.expiry_date)}</span>
            <span>•</span>
            <span style="color: #4ade80;">${statusText}</span>
          </div>
          <button type="button" class="btn-card-unlock" data-idx="${idx}" title="ปรับแต่งแพ็กเกจ/วันหมดอายุ/จอเฉพาะบัญชีนี้แยก">
            <span>✏️ ปรับแยก</span>
          </button>
        </div>
      ` : `
        <!-- Individual Controls (Expanded) -->
        ${multiAccountEditMode === 'batch' && acc._individualUnlocked ? `
          <div style="display: flex; justify-content: space-between; align-items: center; background: rgba(56, 189, 248, 0.08); border: 1px solid rgba(56, 189, 248, 0.25); padding: 3px 8px; border-radius: 6px; margin-top: 4px; font-size: 10px;">
            <span style="color: #38bdf8; font-weight: 700;">🎛️ ปรับแต่งเฉพาะบัญชีนี้แยกต่างหาก</span>
            <button type="button" class="btn-card-relock" data-idx="${idx}" style="background:none; border:none; color:#34d399; font-weight:700; cursor:pointer; font-size:10px;">🔗 กลับไปซิงค์รวม</button>
          </div>
        ` : ''}

        <!-- Package & Expiry Date Inputs -->
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 4px;">
          <div>
            <div class="multi-acc-field-label"><span>📦 แพ็กเกจ</span></div>
            ${isFlexible ? `
              <div class="disney-flex-pkg-pill" style="min-height: 32px;">
                <span style="font-size: 12px;">${isNetflix ? "🍿" : "🏰"}</span>
                <span style="font-size: 10px; font-weight: 700; color: ${isNetflix ? "#fda4af" : "#7dd3fc"};">เลือกอิสระตอนส่งมอบจอ</span>
              </div>
            ` : `
              <select class="prem-select multi-acc-package" ${isAlreadyInDb ? 'disabled' : ''} style="margin-bottom:0; width: 100%; font-size: 11px; ${isAlreadyInDb ? 'opacity: 0.6; cursor: not-allowed;' : ''}">
                ${currentPkgOptions}
              </select>
            `}
          </div>
          <div>
            <div class="multi-acc-field-label"><span>📅 วันหมดอายุ</span></div>
            <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 3px; margin-bottom: 4px;">
              <button type="button" class="multi-quick-date-btn" data-days="7" ${isAlreadyInDb ? 'disabled' : ''}>7ว</button>
              <button type="button" class="multi-quick-date-btn" data-days="30" ${isAlreadyInDb ? 'disabled' : ''}>30ว</button>
              <button type="button" class="multi-quick-date-btn" data-days="90" ${isAlreadyInDb ? 'disabled' : ''}>90ว</button>
              <button type="button" class="multi-quick-date-btn" data-days="365" ${isAlreadyInDb ? 'disabled' : ''}>1ปี</button>
            </div>
            <div style="position: relative;" class="acc-expiry-input-wrapper">
              <div class="prem-input multi-acc-expiry-trigger" data-idx="${idx}" style="display: flex; align-items: center; justify-content: space-between; cursor: ${isAlreadyInDb ? 'not-allowed' : 'pointer'}; margin-bottom: 0; min-height: 32px; padding: 3px 8px; ${isAlreadyInDb ? 'opacity: 0.6;' : ''}">
                <span class="multi-acc-expiry-text" style="color: #38bdf8; font-weight: 600; font-size: 10px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${formatThaiDateTime(acc.expiry_date)}</span>
                <span class="expiry-cal-btn" style="display: inline-flex; align-items: center; gap: 4px; font-size: 10px; padding: 2px 6px; background: rgba(56, 189, 248, 0.15); border: 1px solid rgba(56, 189, 248, 0.35); border-radius: 6px; color: #38bdf8; flex-shrink: 0; margin-left: 4px;">
                  <span>📅</span>
                  <span>เลือกวัน</span>
                </span>
              </div>
              <input type="datetime-local" class="prem-input multi-acc-expiry" value="${acc.expiry_date || ''}" ${isAlreadyInDb ? 'disabled' : ''} style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; opacity: 0; pointer-events: none; z-index: -1;">
            </div>
          </div>
        </div>

        <!-- Status selection -->
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 4px;">
          <div>
            <div class="multi-acc-field-label"><span>🟢 สถานะบัญชี</span></div>
            <select class="prem-select multi-acc-status" ${isAlreadyInDb ? 'disabled' : ''} style="margin-bottom:0; width: 100%; font-size: 11px; ${isAlreadyInDb ? 'opacity: 0.6; cursor: not-allowed;' : ''}">
              <option value="available" ${acc.status === 'available' ? 'selected' : ''}>🟢 ว่าง (Available)</option>
              <option value="used" ${acc.status === 'used' ? 'selected' : ''}>🟡 ใช้แล้ว (Used)</option>
              <option value="broken" ${acc.status === 'broken' ? 'selected' : ''}>🔴 มีปัญหา (Broken)</option>
            </select>
          </div>
          <div></div>
        </div>

        <!-- Profiles / Screens list -->
        <div class="multi-acc-profiles-container" style="border-top: 1px dashed rgba(255,255,255,0.08); padding-top: 6px; margin-top: 4px;">
          <!-- Dynamically rendered profiles -->
        </div>
      `}
    `;

    // Event Listeners for row elements
    const emailInput = row.querySelector(".multi-acc-email");
    const passwordInput = row.querySelector(".multi-acc-password");
    const randomPwBtn = row.querySelector(".btn-random-pw-multi");
    const removeBtn = row.querySelector(".multi-acc-remove-btn");
    const saveDbBtn = row.querySelector(".multi-acc-save-db-btn");
    const unlockBtn = row.querySelector(".btn-card-unlock");
    const relockBtn = row.querySelector(".btn-card-relock");
    const copyAllBtn = row.querySelector(".btn-card-copy-all");

    if (randomPwBtn) {
      randomPwBtn.addEventListener("click", (e) => {
        e.preventDefault();
        const newPw = generateRandomPassword();
        passwordInput.value = newPw;
        parsedBatchAccounts[idx].password = newPw;
        showToast(`🎲 สุ่มรหัสผ่าน: ${newPw}`);
      });
    }

    emailInput.addEventListener("input", (e) => {
      parsedBatchAccounts[idx].email = e.target.value.trim();
    });

    passwordInput.addEventListener("input", (e) => {
      parsedBatchAccounts[idx].password = e.target.value.trim();
    });

    removeBtn.addEventListener("click", () => {
      parsedBatchAccounts.splice(idx, 1);
      renderMultiAccountEditor();
      showToast("🗑️ ลบรายการออกแล้ว");
    });

    if (saveDbBtn) {
      saveDbBtn.addEventListener("click", async () => {
        await saveSingleBatchAccount(idx, saveDbBtn);
      });
    }

    if (unlockBtn) {
      unlockBtn.addEventListener("click", (e) => {
        e.preventDefault();
        parsedBatchAccounts[idx]._individualUnlocked = true;
        renderMultiAccountCardsOnly();
        showToast(`🎛️ ปลดล็อกให้แก้ไขบัญชีที่ ${idx + 1} แยกอิสระ`);
      });
    }

    if (relockBtn) {
      relockBtn.addEventListener("click", (e) => {
        e.preventDefault();
        delete parsedBatchAccounts[idx]._individualUnlocked;
        syncBatchMasterToAllAccounts();
        renderMultiAccountCardsOnly();
        showToast(`🔗 บัญชีที่ ${idx + 1} กลับไปซิงค์กับส่วนกลางแล้ว`);
      });
    }

    if (copyAllBtn) {
      copyAllBtn.addEventListener("click", (e) => {
        e.preventDefault();
        batchMasterConfig.package_id = acc.package_id;
        batchMasterConfig.expiry_date = acc.expiry_date;
        batchMasterConfig.status = acc.status;
        batchMasterConfig.screens_count = acc.profiles ? acc.profiles.length : 1;
        batchMasterConfig.profiles = JSON.parse(JSON.stringify(acc.profiles || []));

        parsedBatchAccounts.forEach((otherAcc, oIdx) => {
          if (oIdx !== idx) {
            otherAcc.package_id = acc.package_id;
            otherAcc.expiry_date = acc.expiry_date;
            otherAcc.status = acc.status;
            otherAcc.profiles = JSON.parse(JSON.stringify(acc.profiles || []));
          }
        });

        // Also update master expiry inputs if present
        const masterExpInput = document.getElementById("batch-master-expiry");
        const masterExpText = document.getElementById("batch-master-expiry-text");
        const masterExpHint = document.getElementById("batch-master-expiry-hint");
        if (masterExpInput) masterExpInput.value = acc.expiry_date || "";
        if (masterExpText) masterExpText.textContent = formatThaiDateTime(acc.expiry_date);
        if (masterExpHint) masterExpHint.textContent = `(${formatExpiryShort(acc.expiry_date)})`;

        renderMultiAccountCardsOnly();
        showToast(`⚡ นำค่าจากบัญชีที่ ${idx + 1} ไปใช้กับทุกบัญชีเรียบร้อย!`);
      });
    }

    // Individual mode specific listeners
    if (!isBatchMode) {
      const packageSelect = row.querySelector(".multi-acc-package");
      const expiryTrigger = row.querySelector(".multi-acc-expiry-trigger");
      const expiryInput = row.querySelector(".multi-acc-expiry");
      const expiryText = row.querySelector(".multi-acc-expiry-text");
      const statusSelect = row.querySelector(".multi-acc-status");
      const profilesSubContainer = row.querySelector(".multi-acc-profiles-container");

      if (packageSelect) {
        packageSelect.addEventListener("change", (e) => {
          const pkgId = e.target.value;
          parsedBatchAccounts[idx].package_id = pkgId;
          const selectedPkg = rawPackages.find(p => p.id === pkgId);
          const screensCount = selectedPkg ? (selectedPkg.screens || 1) : 1;
          const newProfiles = [];
          for (let i = 1; i <= screensCount; i++) {
            const defaultDevice = isNetflix ? '' : (i <= 3 ? 'mobile' : 'tv');
            newProfiles.push({ name: `จอ ${i}`, pin: "", device_type: defaultDevice });
          }
          parsedBatchAccounts[idx].profiles = newProfiles;
          renderCardProfilesWebapp(profilesSubContainer, parsedBatchAccounts[idx], idx, isNetflix);
        });
      }

      if (expiryTrigger && !isAlreadyInDb) {
        expiryTrigger.addEventListener("click", (e) => {
          e.preventDefault();
          openThaiDatePicker({
            inputEl: expiryInput,
            textEl: expiryText,
            initialDate: parsedBatchAccounts[idx].expiry_date || new Date(),
            title: `📆 เลือกวันหมดอายุบัญชีที่ ${idx + 1} (พ.ศ.)`,
            onConfirm: (valStr, finalDate) => {
              parsedBatchAccounts[idx].expiry_date = valStr;
              if (expiryText) expiryText.textContent = formatThaiDateTime(finalDate);
            }
          });
        });
      }

      if (expiryInput) {
        expiryInput.addEventListener("input", (e) => {
          parsedBatchAccounts[idx].expiry_date = e.target.value;
          if (expiryText) expiryText.textContent = formatThaiDateTime(e.target.value);
        });
        expiryInput.addEventListener("change", (e) => {
          parsedBatchAccounts[idx].expiry_date = e.target.value;
          if (expiryText) expiryText.textContent = formatThaiDateTime(e.target.value);
        });
      }

      row.querySelectorAll(".multi-quick-date-btn").forEach(btn => {
        btn.addEventListener("click", (e) => {
          e.preventDefault();
          if (isAlreadyInDb) return;
          const days = parseInt(btn.getAttribute("data-days"), 10) || 30;
          const targetDate = new Date();
          targetDate.setDate(targetDate.getDate() + days - 1);
          targetDate.setHours(23, 59, 0, 0);
          const pad = (n) => String(n).padStart(2, '0');
          const localString = `${targetDate.getFullYear()}-${pad(targetDate.getMonth() + 1)}-${pad(targetDate.getDate())}T23:59`;
          if (expiryInput) expiryInput.value = localString;
          if (expiryText) expiryText.textContent = formatThaiDateTime(targetDate);
          parsedBatchAccounts[idx].expiry_date = localString;
        });
      });

      if (statusSelect) {
        statusSelect.addEventListener("change", (e) => {
          parsedBatchAccounts[idx].status = e.target.value;
        });
      }

      if (profilesSubContainer) {
        renderCardProfilesWebapp(profilesSubContainer, parsedBatchAccounts[idx], idx, isNetflix);
      }
    }

    container.appendChild(row);
  });

  // Update batch duplicate warning summary banner above editor
  const batchInfoEl = document.getElementById("acc-quick-paste-batch-info");
  if (batchInfoEl && parsedBatchAccounts.length > 0) {
    const totalDup = batchDupInDbCount + batchDupSelfCount;
    if (totalDup > 0) {
      const parts = [];
      if (batchDupInDbCount > 0) parts.push(`ซ้ำกับคลัง ${batchDupInDbCount} บัญชี`);
      if (batchDupSelfCount > 0) parts.push(`ซ้ำกันเองในชุด ${batchDupSelfCount} บัญชี`);
      batchInfoEl.style.display = "block";
      batchInfoEl.style.background = "rgba(239, 68, 68, 0.14)";
      batchInfoEl.style.borderColor = "rgba(239, 68, 68, 0.45)";
      batchInfoEl.style.color = "#fecaca";
      batchInfoEl.innerHTML = `
        <div class="batch-dup-summary-bar">
          <span>⚠️ แจ้งเตือนบัญชีซ้ำ: พบ ${escapeHtml(parts.join(" • "))} จากทั้งหมด ${parsedBatchAccounts.length} บัญชี</span>
          <button type="button" id="btn-remove-batch-duplicates" class="btn-remove-batch-dups">🗑️ ลบรายการซ้ำออก (${totalDup})</button>
        </div>
      `;
      const removeDupsBtn = batchInfoEl.querySelector("#btn-remove-batch-duplicates");
      if (removeDupsBtn) {
        removeDupsBtn.addEventListener("click", () => {
          haptic();
          const seen = new Set();
          const kept = [];
          parsedBatchAccounts.forEach(item => {
            const em = (item.email || "").trim().toLowerCase();
            const dInfo = em ? findExistingAccountsByEmail(em, currentAppId) : { allMatches: [], sameAppMatches: [], otherAppMatches: [] };
            const isSafeRecycled = dInfo.sameAppMatches.length > 0 && dInfo.otherAppMatches.length === 0 && analyzeExpiredRecycledAccounts(dInfo.sameAppMatches).canSafeRecycle;
            const inDbBlocking = dInfo.allMatches.length > 0 && !isSafeRecycled;
            if (inDbBlocking || (em && seen.has(em))) return;
            if (em) seen.add(em);
            kept.push(item);
          });
          parsedBatchAccounts = kept;
          if (kept.length === 0) {
            const emEl = document.getElementById("acc-email");
            const pwEl = document.getElementById("acc-password");
            if (emEl) emEl.value = "";
            if (pwEl) pwEl.value = "";
          }
          renderMultiAccountEditor();
          showToast(`🧹 ลบรายการซ้ำออก ${totalDup} บัญชี เหลือพร้อมบันทึก ${kept.length} บัญชี`);
        });
      }
    } else if (batchRecycledCount > 0) {
      batchInfoEl.style.display = "block";
      batchInfoEl.style.background = "rgba(14, 165, 233, 0.14)";
      batchInfoEl.style.borderColor = "rgba(56, 189, 248, 0.42)";
      batchInfoEl.style.color = "#7dd3fc";
      batchInfoEl.textContent = `♻️ ตรวจพบ ${parsedBatchAccounts.length} บัญชี (มีบัญชีรอบเก่าหมดอายุ ${batchRecycledCount} บัญชี — ระบบจะล้างสต็อกรอบเก่าและเพิ่มเป็นบัญชีใหม่ให้อัตโนมัติ)`;
    } else {
      batchInfoEl.style.display = "block";
      batchInfoEl.style.background = "rgba(16, 185, 129, 0.12)";
      batchInfoEl.style.borderColor = "rgba(16, 185, 129, 0.3)";
      batchInfoEl.style.color = "#34d399";
      batchInfoEl.textContent = `✨ ตรวจพบ ${parsedBatchAccounts.length} บัญชีใหม่ (ไม่มีบัญชีซ้ำในคลัง)`;
    }
  }
}

function renderCardProfilesWebapp(containerEl, acc, cardIdx, isNetflix) {
  if (!containerEl || !acc.profiles) return;
  containerEl.innerHTML = `
    <div style="font-size: 10px; font-weight: 700; color: #94a3b8; margin-bottom: 4px; display: flex; justify-content: space-between; align-items: center; gap: 4px; flex-wrap: wrap;">
      <span>👥 โปรไฟล์ / จอ (${acc.profiles.length} จอ)</span>
      <div style="display: flex; gap: 4px;">
        <button type="button" class="btn-seq-pin-multi btn-card-seq-pins" title="ตั้ง PIN ตามเลขจอ (1111, 2222, ...)">🔢 PIN ตามจอ</button>
        <button type="button" class="btn-random-pw-multi btn-card-rand-pins" title="สุ่ม PIN 4 หลักให้ทุกจอในบัญชีนี้">🎲 สุ่ม PIN</button>
      </div>
    </div>
    <div style="display: flex; flex-direction: column; gap: 4px;">
      ${acc.profiles.map((prof, profIdx) => {
        const defaultDevice = isNetflix ? '' : (prof.device_type || 'mobile');
        if (isNetflix) prof.device_type = '';
        const deviceEl = isNetflix
          ? `<span style="display: inline-flex; align-items: center; justify-content: center; height: 24px; padding: 0 6px; border-radius: 5px; font-size: 10px; font-weight: 700; color: #38bdf8; background: rgba(56, 189, 248, 0.12); border: 1px solid rgba(56, 189, 248, 0.3); white-space: nowrap;">🌐 ทุกอุปกรณ์</span>`
          : `<select class="prem-select card-profile-device" data-card-idx="${cardIdx}" data-prof-idx="${profIdx}" style="margin-bottom:0; font-size: 10px; padding: 2px 4px; height: 24px; border-radius: 5px;">
              <option value="mobile" ${defaultDevice === 'mobile' ? 'selected' : ''}>📱 มือถือ/PC</option>
              <option value="tv" ${defaultDevice === 'tv' ? 'selected' : ''}>📺 ทีวี</option>
            </select>`;
        return `
          <div style="display: grid; grid-template-columns: 1.2fr 1fr 1fr; gap: 6px; align-items: center; background: rgba(0, 0, 0, 0.25); padding: 4px 6px; border-radius: 6px; border: 1px solid rgba(255, 255, 255, 0.05);">
            <input type="text" class="prem-input card-profile-name" data-card-idx="${cardIdx}" data-prof-idx="${profIdx}" placeholder="ชื่อจอ (เช่น จอ ${profIdx + 1})" value="${escapeHtml(prof.name || '')}" style="margin-bottom:0; font-size: 10px; padding: 3px 6px; height: 24px; border-radius: 5px;">
            <input type="text" class="prem-input card-profile-pin" data-card-idx="${cardIdx}" data-prof-idx="${profIdx}" placeholder="PIN" value="${escapeHtml(prof.pin || '')}" style="margin-bottom:0; font-size: 10px; padding: 3px 6px; height: 24px; border-radius: 5px;">
            ${deviceEl}
          </div>
        `;
      }).join('')}
    </div>
  `;

  const seqPinsBtn = containerEl.querySelector(".btn-card-seq-pins");
  if (seqPinsBtn) {
    seqPinsBtn.addEventListener("click", (e) => {
      e.preventDefault();
      haptic();
      acc.profiles.forEach((p, idx) => {
        p.pin = generateScreenNumberPin(idx + 1, p.name);
      });
      renderCardProfilesWebapp(containerEl, acc, cardIdx, isNetflix);
      showToast(`🔢 ตั้ง PIN ประจำจอให้บัญชีที่ ${cardIdx + 1} เรียบร้อย!`);
    });
  }

  const randPinsBtn = containerEl.querySelector(".btn-card-rand-pins");
  if (randPinsBtn) {
    randPinsBtn.addEventListener("click", (e) => {
      e.preventDefault();
      haptic();
      acc.profiles.forEach(p => {
        p.pin = generateRandomPin();
      });
      renderCardProfilesWebapp(containerEl, acc, cardIdx, isNetflix);
      showToast(`🎲 สุ่ม PIN ให้บัญชีที่ ${cardIdx + 1} เรียบร้อย!`);
    });
  }

  containerEl.querySelectorAll(".card-profile-name").forEach(input => {
    input.addEventListener("input", (e) => {
      const pIdx = parseInt(input.getAttribute("data-prof-idx"), 10);
      acc.profiles[pIdx].name = e.target.value.trim();
    });
  });

  containerEl.querySelectorAll(".card-profile-pin").forEach(input => {
    input.addEventListener("input", (e) => {
      const pIdx = parseInt(input.getAttribute("data-prof-idx"), 10);
      acc.profiles[pIdx].pin = e.target.value.trim();
    });
  });

  containerEl.querySelectorAll(".card-profile-device").forEach(select => {
    select.addEventListener("change", (e) => {
      const pIdx = parseInt(select.getAttribute("data-prof-idx"), 10);
      acc.profiles[pIdx].device_type = e.target.value;
    });
  });
}

function addNewMultiAccountRow() {
  const currentAppId = document.getElementById("acc-app-select")?.value;
  const selectedApp = currentAppId ? rawApps.find(a => a.id === currentAppId) : null;
  const isNetflix = isNetflixAppObj(selectedApp);
  const isDisney = isDisneyAppObj(selectedApp);
  const isFlexible = isFlexibleStockAppObj(selectedApp);
  const defaultPkgId = isFlexible ? "" : (batchMasterConfig.package_id || "");
  const defaultPkg = (!isFlexible && defaultPkgId) ? rawPackages.find(p => p.id === defaultPkgId) : null;
  const defaultScreensCount = isFlexible ? 5 : (defaultPkg ? (defaultPkg.screens || 1) : (batchMasterConfig.screens_count || 1));

  const defaultExpiryVal = batchMasterConfig.expiry_date || (() => {
    const defaultDate = new Date();
    defaultDate.setDate(defaultDate.getDate() + 30);
    defaultDate.setHours(23, 59, 0, 0);
    const pad = (n) => String(n).padStart(2, '0');
    return `${defaultDate.getFullYear()}-${pad(defaultDate.getMonth() + 1)}-${pad(defaultDate.getDate())}T23:59`;
  })();

  const profiles = [];
  if (batchMasterConfig.profiles && batchMasterConfig.profiles.length > 0) {
    profiles.push(...JSON.parse(JSON.stringify(batchMasterConfig.profiles)));
  } else {
    for (let i = 1; i <= defaultScreensCount; i++) {
      const defaultDevice = isNetflix ? '' : (isDisney ? 'mobile' : (i <= 3 ? 'mobile' : 'tv'));
      const defaultPin = isDisney ? generateScreenNumberPin(i, `จอ ${i}`) : "";
      profiles.push({ name: `จอ ${i}`, pin: defaultPin, device_type: defaultDevice });
    }
  }

  parsedBatchAccounts.push({
    email: "",
    password: generateRandomPassword(),
    package_id: defaultPkgId,
    expiry_date: defaultExpiryVal,
    status: batchMasterConfig.status || "available",
    profiles: profiles,
    otp_url: null
  });

  renderMultiAccountEditor();
  showToast("➕ เพิ่มบัญชีใหม่ในตารางเรียบร้อย");
}

async function saveSingleBatchAccount(idx, btnEl) {
  const acc = parsedBatchAccounts[idx];
  if (!acc) return;
  if (!acc.email || !acc.password) {
    showToast("❌ กรุณากรอกอีเมลและรหัสผ่านของบัญชีนี้ก่อน!", "error");
    return;
  }

  const currentAppId = document.getElementById("acc-app-select")?.value;
  if (!currentAppId) {
    showToast("❌ กรุณาเลือกแอปพลิเคชันก่อน!", "error");
    return;
  }

  const dupInfo = findExistingAccountsByEmail(acc.email, currentAppId);
  let expiredToArchiveSingle = [];
  if (dupInfo.allMatches.length > 0) {
    const recycleInfo = (dupInfo.sameAppMatches.length > 0 && dupInfo.otherAppMatches.length === 0)
      ? analyzeExpiredRecycledAccounts(dupInfo.sameAppMatches)
      : { canSafeRecycle: false, expiredMatches: [] };

    if (recycleInfo.canSafeRecycle) {
      expiredToArchiveSingle = recycleInfo.expiredMatches;
    } else {
      const summary = summarizeExistingAccountStatuses(dupInfo.allMatches);
      const okDup = confirm(`⚠️ แจ้งเตือนบัญชีซ้ำ!\n\nอีเมล: ${acc.email.trim()}\nพบอยู่ในคลังแล้ว ${dupInfo.allMatches.length} จอ (${summary.summaryText})\n\nต้องการยืนยันบันทึกซ้ำลงคลังหรือไม่?`);
      if (!okDup) {
        showToast("🛡️ ยกเลิกการบันทึกบัญชีซ้ำแล้ว");
        return;
      }
    }
  }

  if (btnEl) {
    btnEl.disabled = true;
    btnEl.innerText = expiredToArchiveSingle.length > 0 ? "♻️ ล้างเก่า & บันทึก..." : "⏳ บันทึก...";
  }

  if (expiredToArchiveSingle.length > 0) {
    await archiveExpiredAccountsForRecycle(expiredToArchiveSingle);
  }

  const records = [];
  const expiryISO = acc.expiry_date ? new Date(acc.expiry_date).toISOString() : null;
  const selectedAppSingle = rawApps.find(a => a.id === currentAppId);
  const isNetflixSingle = isNetflixAppObj(selectedAppSingle);

  if (acc.profiles && acc.profiles.length > 0) {
    acc.profiles.forEach((prof, profIdx) => {
      records.push({
        app_id: currentAppId,
        package_id: acc.package_id || null,
        email: acc.email.trim(),
        password: acc.password.trim(),
        profile_name: prof.name.trim() || `จอ ${profIdx + 1}`,
        pin_code: prof.pin ? prof.pin.trim() : null,
        device_type: isNetflixSingle ? null : (prof.device_type || "mobile"),
        expiry_date: expiryISO,
        status: acc.status || "available",
        supplier_url: acc.otp_url || null,
        cookie_data: acc.otp_url || null
      });
    });
  } else {
    records.push({
      app_id: currentAppId,
      package_id: acc.package_id || null,
      email: acc.email.trim(),
      password: acc.password.trim(),
      profile_name: "จอ 1",
      pin_code: null,
      device_type: isNetflixSingle ? null : "mobile",
      expiry_date: expiryISO,
      status: acc.status || "available",
      supplier_url: acc.otp_url || null,
      cookie_data: acc.otp_url || null
    });
  }

  try {
    let saveRes;
    if (currentShop.type === "supabase") {
      saveRes = await fetch(`${currentShop.url}/rest/v1/accounts`, {
        method: "POST",
        headers: {
          "apikey": currentShop.key,
          "Authorization": `Bearer ${currentShop.key}`,
          "Content-Type": "application/json",
          "Prefer": "return=representation"
        },
        body: JSON.stringify(records)
      });
    } else {
      saveRes = await fetch(`${currentShop.url}/api/accounts`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${currentShop.key}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(records)
      });
    }

    if (!saveRes.ok) {
      const err = await saveRes.text();
      throw new Error(err || `HTTP Error ${saveRes.status}`);
    }

    showToast(`✅ บันทึกบัญชี ${acc.email} (${records.length} จอ) เรียบร้อย!`);
    await loadData(true);
    renderMultiAccountEditor();
  } catch (e) {
    console.error("Save single batch acc failed:", e);
    showToast(`❌ บันทึกล้มเหลว: ${e.message}`, "error");
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.innerText = "💾 บันทึกลงคลัง";
    }
  }
}

// ----------------------------------------------------------------------------
// 🔑 Smart Labeled Password Extractor (ignores instructional phrases like "รหัส 6 หลัก")
// ----------------------------------------------------------------------------
function extractLabeledPassword(text, options = {}) {
  if (!text) return "";
  const stopBeforeMeta = Boolean(options.stopBeforeMeta);
  const valPattern = stopBeforeMeta
    ? "([a-zA-Z0-9_!@#$%^&*.\\-]+?)(?=(?:จอ|โปรไฟล์|pin|exp|หมด|♡|✬|\\s|$))"
    : "([^\\s\\n\\r|/]+)";

  const isInvalidPasswordToken = (val, trailingText, isGenericCodeLabel) => {
    if (!val) return true;
    const trimmed = val.trim();
    if (!trimmed || trimmed === "-" || trimmed === "ไม่มี") return true;
    if (/^https?:\/\//i.test(trimmed) || /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(trimmed)) return true;
    // Reject code-length phrases like "รหัส 6 หลัก", "รหัส 4 หลัก", "รหัส 6 ตัว", "รหัส 8 digits"
    if (/^\d{1,2}$/.test(trimmed) && /^\s*(?:หลัก|ตัว|digit)/i.test(trailingText || "")) return true;
    // Reject overly short tokens (e.g. single digit "6") or pure Thai descriptive words
    if (trimmed.length < 3) return true;
    if (isGenericCodeLabel && trimmed.length < 4) return true;
    if (/^[ก-๙]+$/.test(trimmed)) return true;
    if (/^(?:otp|code|pin|mail|email|after|login|household|verification|screen|profile|exp|date|http|https|ผ่าน|ยืนยัน|ครัวเรือน|ชั่วคราว|เข้าสู่ระบบ|เข้าเว็บ|เมล|เมลล์|จอ|โปรไฟล์|คำสั่งซื้อ|ออเดอร์|อ้างอิง|สินค้า|แบบใช้ครั้งเดียว)$/i.test(trimmed)) {
      return true;
    }
    return false;
  };

  // Pass 1: Explicit password labels (higher confidence)
  const explicitPrefix = stopBeforeMeta
    ? "(?:พาสเวิร์ด|พาส|password|รหัสผ่าน|พินเมล|pin\\s*mail|pinmail|(?:^|[\\s\\r\\n\\(\\[\\{>]|(?<![-a-zA-Z0-9_]))(?:pass|pw))"
    : "(?:^|[\\s\\r\\n\\(\\[\\{>]|(?<![-a-zA-Z0-9_]))(?:พาสเวิร์ด|พาส|password|pass|pw|รหัสผ่าน|พินเมล|pin\\s*mail|pinmail)";
  const explicitRe = new RegExp(
    explicitPrefix + "(?:\\s*[:=\\t\\-|]+\\s*|\\s+)" + valPattern,
    "gi"
  );
  let m;
  while ((m = explicitRe.exec(text)) !== null) {
    const candidate = (m[1] || "").trim();
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 24);
    if (!isInvalidPasswordToken(candidate, after, false)) {
      return candidate;
    }
  }

  // Pass 2: Generic "รหัส" / "พิน" / "pin" / "key" label (strictly filtered against instructional phrases)
  const genericRe = new RegExp(
    "(?:^|[\\s\\r\\n\\(\\[\\{>]|(?<![-a-zA-Z0-9_]))(?:รหัส(?!ผ่าน|ยืนยัน|ครัวเรือน|ชั่วคราว|คำสั่งซื้อ|ออเดอร์|อ้างอิง|สินค้า|เข้าเว็บ|เข้าสู่ระบบ|เมล)|พิน(?!จอ)|pin(?!จอ)|key)(?:\\s*[:=\\t\\-|]+\\s*|\\s+)" + valPattern,
    "gi"
  );
  while ((m = genericRe.exec(text)) !== null) {
    const candidate = (m[1] || "").trim();
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 24);
    if (!isInvalidPasswordToken(candidate, after, true)) {
      return candidate;
    }
  }

  return "";
}

// ----------------------------------------------------------------------------
// 📋 Parse multi-line / batch accounts pasted in text (same-line & 2-line sequential)
// ----------------------------------------------------------------------------
function parseMultiAccountText(text) {
  const accounts = [];
  if (!text || !text.trim()) return accounts;

  const rawLines = text.split(/\r?\n/).map(l => l.replace(/\u00A0/g, ' ').trim()).filter(Boolean);

  // Helper to extract clean email/phone from string
  const extractEmail = (str) => {
    if (!str) return "";
    const emailMatch = str.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    if (emailMatch) return emailMatch[0].trim();
    const phoneMatch = str.match(/\b(0[689]\d{8})\b/);
    if (phoneMatch) return phoneMatch[0].trim();
    return "";
  };

  // Helper to extract clean password from string
  const extractPassword = (str) => {
    if (!str) return "";
    const labeledPw = extractLabeledPassword(str);
    if (labeledPw) return labeledPw;
    // Ignore OTP portal / instruction lines when looking for an unlabeled standalone password
    if (/https?:\/\//i.test(str) || /verification\s*code|household|ยืนยันครัวเรือน|เข้าระบบยืนยัน|รหัส\s*\d+\s*(?:หลัก|ตัว)/i.test(str)) {
      return "";
    }
    let cleaned = str.replace(/^(?:\d+[\.\)]\s*|[-*•|:\s\t\-=/,;]+)+/i, "").trim();
    cleaned = cleaned.replace(/[|:\s\t\-=/,;]+$/i, "").trim();
    if (!cleaned || cleaned.length < 3 || (/\s/.test(cleaned) && /[ก-๙]/.test(cleaned))) return "";
    return cleaned;
  };

  // Helper to extract date from string
  const extractExpiry = (str) => {
    if (!str) return null;
    const dateMatch = str.match(/\b(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})\b/) || str.match(/\b(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})\b/);
    if (dateMatch) {
      let day, month, year;
      if (dateMatch[1].length === 4) {
        year = parseInt(dateMatch[1], 10);
        month = parseInt(dateMatch[2], 10);
        day = parseInt(dateMatch[3], 10);
      } else {
        day = parseInt(dateMatch[1], 10);
        month = parseInt(dateMatch[2], 10);
        year = parseInt(dateMatch[3], 10);
      }
      if (year > 2400) year -= 543;
      const pad = (n) => String(n).padStart(2, '0');
      return `${year}-${pad(month)}-${pad(day)}T23:59`;
    }
    return null;
  };

  // Helper to extract OTP portal link, gate PIN, and inbox code
  const extractOtpDetails = (str) => {
    let otpUrl = null;
    let gatePin = null;
    let inboxPin = null;

    const urlMatch = str.match(/(https?:\/\/(?:code\.varinzxify\.com|abeslife\.com|[\w.-]+\.[a-z]{2,})(?:\/[^\s\n\r"'<>]*)?)/i);
    if (urlMatch) {
      otpUrl = urlMatch[1].replace(/[),.;!]+$/, "").replace(/[\/,\s]+$/, "").trim();
    } else {
      const bareMatch = str.match(/\b((?:code\.varinzxify\.com|abeslife\.com|www\.[\w.-]+\.[a-z]{2,})(?:\/[^\s\n\r"'<>]*)?)/i);
      if (bareMatch) {
        otpUrl = `https://${bareMatch[1].replace(/[),.;!]+$/, "").replace(/[\/,\s]+$/, "").trim()}`;
      }
    }

    const gateMatch = str.match(/(?:กรอกรหัส|รหัส\s*gate|gate\s*pin|security\s*(?:pin|otp)|รหัสยืนยัน|รหัสเข้าเว็บ|รหัสผ่านเกต|รหัส\s*เข้า)\s*[:\s\t\-=]*\s*(\d{4,6})/i) ||
      str.match(/(?:\/\/\s*กรอกรหัส\s*(\d{4,6}))/i);
    if (gateMatch) {
      gatePin = (gateMatch[2] || gateMatch[1]).trim();
    }

    const inboxMatch = str.match(/(?:ใส่เมลล์\s*(?:และ|&)?\s*รหัส|และ\s*รหัส|รหัส\s*inbox|inbox\s*pin|subject\s*code|รหัส\s*เมล|รหัสเมล)\s*[:\s\t\-=]*\s*(\d{4,6})/i);
    if (inboxMatch) {
      inboxPin = inboxMatch[1].trim();
    }

    return { otpUrl, gatePin, inboxPin };
  };

  // Clustered & Sequential Group Parsing
  const clusteredAccounts = [];
  let pendingEmails = [];

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const foundEmail = extractEmail(line);
    const lineExpiry = extractExpiry(line);
    const otpDetails = extractOtpDetails(line);

    if (foundEmail) {
      // Check if password is on the same line after email
      const emailIdx = line.indexOf(foundEmail);
      const remainder = line.slice(emailIdx + foundEmail.length).trim();
      let sameLinePw = "";
      if (remainder) {
        sameLinePw = extractPassword(remainder);
      }

      if (sameLinePw) {
        clusteredAccounts.push({
          email: foundEmail,
          password: sameLinePw,
          expiry_date: lineExpiry,
          otp_url: otpDetails.otpUrl,
          gate_pin: otpDetails.gatePin,
          inbox_pin: otpDetails.inboxPin,
          raw_line: line
        });
      } else {
        pendingEmails.push({
          email: foundEmail,
          expiry_date: lineExpiry,
          otp_url: otpDetails.otpUrl,
          gate_pin: otpDetails.gatePin,
          inbox_pin: otpDetails.inboxPin,
          raw_line: line
        });
      }
    } else {
      // Non-email line: could be a password line for pending emails
      const foundPw = extractPassword(line);
      if (foundPw && pendingEmails.length > 0) {
        pendingEmails.forEach(item => {
          clusteredAccounts.push({
            email: item.email,
            password: foundPw,
            expiry_date: item.expiry_date || lineExpiry,
            otp_url: item.otp_url || otpDetails.otpUrl,
            gate_pin: item.gate_pin || otpDetails.gatePin,
            inbox_pin: item.inbox_pin || otpDetails.inboxPin,
            raw_line: item.raw_line || line
          });
        });
        pendingEmails = [];
      }
    }
  }

  // If there are still pending emails left (no trailing password found)
  if (pendingEmails.length > 0) {
    pendingEmails.forEach(item => {
      clusteredAccounts.push({
        email: item.email,
        password: "-",
        expiry_date: item.expiry_date,
        otp_url: item.otp_url,
        gate_pin: item.gate_pin,
        inbox_pin: item.inbox_pin,
        raw_line: item.raw_line
      });
    });
  }

  if (clusteredAccounts.length > 0) {
    // If only one password was found across all accounts (e.g. at the bottom of list), apply to all
    const withPass = clusteredAccounts.filter(a => a.password && a.password !== "-");
    if (withPass.length === 1 && clusteredAccounts.length > 1) {
      const sharedPw = withPass[0].password;
      clusteredAccounts.forEach(a => {
        if (!a.password || a.password === "-") a.password = sharedPw;
      });
    }
    // If OTP URL appears on a shared/separate line in the pasted block, apply it to accounts missing one
    const globalOtpDetails = extractOtpDetails(text);
    if (globalOtpDetails.otpUrl) {
      clusteredAccounts.forEach(a => {
        if (!a.otp_url) a.otp_url = globalOtpDetails.otpUrl;
        if (!a.gate_pin && globalOtpDetails.gatePin) a.gate_pin = globalOtpDetails.gatePin;
        if (!a.inbox_pin && globalOtpDetails.inboxPin) a.inbox_pin = globalOtpDetails.inboxPin;
      });
    }
    return clusteredAccounts;
  }

  return accounts;
}

function parseRawAccountText(cleanText) {
  let emailOrPhone = "";
  let password = "";
  let expiryDateStr = "";
  let otpUrl = "";
  let netflixProfile = null;

  if (!cleanText || !cleanText.trim()) {
    return { emailOrPhone, password, expiryDateStr, otpUrl, netflixProfile };
  }

  const rawText = cleanText.replace(/\u00A0/g, ' ').trim();
  const lines = rawText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

  // 1. Extract OTP link if present (supports with or without trailing slash, plus bare known OTP portals)
  const otpMatch = rawText.match(/(https?:\/\/(?:code\.varinzxify\.com|abeslife\.com|[\w.-]+\.[a-z]{2,})(?:\/[^\s\n\r"'<>]*)?)/i);
  if (otpMatch) {
    otpUrl = otpMatch[1].replace(/[),.;!]+$/, "").trim();
  } else {
    const bareOtpMatch = rawText.match(/\b((?:code\.varinzxify\.com|abeslife\.com|www\.[\w.-]+\.[a-z]{2,})(?:\/[^\s\n\r"'<>]*)?)/i);
    if (bareOtpMatch) {
      otpUrl = `https://${bareOtpMatch[1].replace(/[),.;!]+$/, "").trim()}`;
    }
  }

  // 2. Extract Netflix profile / screen / pin
  const screenMatch = rawText.match(/(?:จอ|โปรไฟล์)\s*[:\s\t\-=]*\s*(\d+)/i);
  const screenNum = screenMatch ? parseInt(screenMatch[1], 10) : null;
  const pinMatch = rawText.match(/(?:Pin|PIN|พิน|พินเมล|รหัส PIN)\s*[:\s\t\-=]*\s*(\d{4,6})/i);
  const pinCode = pinMatch ? pinMatch[1].trim() : "";
  if (screenNum !== null && !isNaN(screenNum)) {
    netflixProfile = { screenNum, pin: pinCode };
  }

  // 3. Extract Expiry Date
  // 3.1 Standard Full Date: DD/MM/YYYY or YYYY-MM-DD or DD/MM/YY
  const fullDateMatch = rawText.match(/\b(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})\b/) ||
                        rawText.match(/\b(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})\b/);
  if (fullDateMatch) {
    let day, month, year;
    if (fullDateMatch[1].length === 4) {
      year = parseInt(fullDateMatch[1], 10);
      month = parseInt(fullDateMatch[2], 10);
      day = parseInt(fullDateMatch[3], 10);
    } else {
      day = parseInt(fullDateMatch[1], 10);
      month = parseInt(fullDateMatch[2], 10);
      year = parseInt(fullDateMatch[3], 10);
      if (year < 100) {
        if (year >= 60 && year <= 99) year += (2500 - 543); // Thai BE (e.g. 69 -> 2026)
        else year += 2000; // CE (e.g. 26 -> 2026)
      }
    }
    if (year > 2400) year -= 543; // Thai Buddhist Era to CE
    const parsedDate = new Date(year, month - 1, day, 23, 59, 0);
    if (!isNaN(parsedDate.getTime())) {
      const pad = n => String(n).padStart(2, '0');
      expiryDateStr = `${parsedDate.getFullYear()}-${pad(parsedDate.getMonth() + 1)}-${pad(parsedDate.getDate())}T23:59`;
    }
  }

  // 3.2 Short Date: Exp DDMM (e.g. Exp 1611 -> 16 Nov)
  if (!expiryDateStr) {
    const exp4DigitsMatch = rawText.match(/(?:exp|หมดอายุ|หมด|date)[:\s\t\-=]*\s*(\d{2})(\d{2})\b/i);
    if (exp4DigitsMatch) {
      const day = parseInt(exp4DigitsMatch[1], 10);
      const month = parseInt(exp4DigitsMatch[2], 10);
      if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
        const now = new Date();
        let year = now.getFullYear();
        const currentMonth = now.getMonth() + 1;
        if (month < currentMonth || (month === currentMonth && day < now.getDate() - 3)) {
          year += 1;
        }
        const pad = n => String(n).padStart(2, '0');
        expiryDateStr = `${year}-${pad(month)}-${pad(day)}T23:59`;
      }
    }
  }

  // 3.3 Short Date with Separator: Exp DD/MM or Exp DD-MM
  if (!expiryDateStr) {
    const expShortMatch = rawText.match(/(?:exp|หมดอายุ|หมด|date)[:\s\t\-=]*\s*(\d{1,2})[\/\-\.](\d{1,2})\b/i);
    if (expShortMatch) {
      const day = parseInt(expShortMatch[1], 10);
      const month = parseInt(expShortMatch[2], 10);
      if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
        const now = new Date();
        let year = now.getFullYear();
        const currentMonth = now.getMonth() + 1;
        if (month < currentMonth || (month === currentMonth && day < now.getDate() - 3)) {
          year += 1;
        }
        const pad = n => String(n).padStart(2, '0');
        expiryDateStr = `${year}-${pad(month)}-${pad(day)}T23:59`;
      }
    }
  }

  // 3.4 Relative days: e.g. 30 วัน, 30 days
  if (!expiryDateStr) {
    const relDaysMatch = rawText.match(/\b(\d+)\s*(?:วัน|day|days)\b/i);
    if (relDaysMatch) {
      const d = parseInt(relDaysMatch[1], 10);
      if (d > 0 && d <= 1000) {
        const targetDate = new Date();
        targetDate.setDate(targetDate.getDate() + Math.max(0, d - 1));
        targetDate.setHours(23, 59, 0, 0);
        const pad = n => String(n).padStart(2, '0');
        expiryDateStr = `${targetDate.getFullYear()}-${pad(targetDate.getMonth() + 1)}-${pad(targetDate.getDate())}T23:59`;
      }
    }
  }

  // 4. Extract Email or Phone or Username
  // 4.1 Explicit labels first (e.g. อีเมล: ... หรือ เบอร์: ...)
  const emailLabelMatch = rawText.match(/(?:^|[\s\r\n\(\[\{>]|(?<![-a-zA-Z0-9_]))(?:อีเมล|เมล|email|mail|user|username|บัญชี|ไอดี|id)(?:[:=]\s*|\s*-\s+|\s+)([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);
  if (emailLabelMatch) {
    emailOrPhone = emailLabelMatch[1].trim();
  }

  const phoneLabelMatch = rawText.match(/(?:^|[\s\r\n\(\[\{>]|(?<![-a-zA-Z0-9_]))(?:เบอร์|โทร|tel|phone|mobile)(?:[:=]\s*|\s*-\s+|\s+)([0-9\-]{9,12})/i);
  if (phoneLabelMatch) {
    emailOrPhone = phoneLabelMatch[1].replace(/[^0-9]/g, '').trim();
  }

  // 4.2 Explicit Password label (ignores instructional phrases like "รหัส 6 หลัก")
  const labeledPw = extractLabeledPassword(rawText);
  if (labeledPw) {
    password = labeledPw;
  }

  // 5. Line-by-line Separator / Delimiter parsing (Space, Tab, Colon, Pipe)
  // Handles "0829923194  Lz86409823", "0829923194:Lz86409823", "user@gmail.com pass123"
  for (const line of lines) {
    // Skip lines starting with exp, date, http, or labeled lines
    if (/^(?:exp|หมดอายุ|หมด|date|http)/i.test(line)) continue;

    // Remove standalone / or - delimiters between tokens
    const tokens = line.split(/[\s|:\t]+/).map(t => t.trim()).filter(t => t && t !== "/" && t !== "-");
    if (tokens.length >= 2) {
      const first = tokens[0];
      const second = tokens[1];

      const cleanPhone = first.replace(/[^0-9]/g, '');
      const isEmail = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(first);
      const isPhone = /^(?:0[689]\d{8}|0\d{8,9})$/.test(cleanPhone);
      const isAlphanumericUser = /^[a-zA-Z0-9._\-]{4,}$/.test(first) && !/^(exp|date|pass|password|user|username|email|tel|phone|line|fb|pin|web|app|จอ|โปรไฟล์)$/i.test(first);

      const isSecondValidPw = second.length >= 4 && !/^(?:exp|date|pin|screen|จอ|โปรไฟล์)$/i.test(second);

      if ((isEmail || isPhone || isAlphanumericUser) && isSecondValidPw) {
        if (!emailOrPhone) emailOrPhone = isPhone ? cleanPhone : first;
        if (!password) password = second;
        break;
      }
    }
  }

  // 6. Fallback extraction if either emailOrPhone or password is still empty
  if (!emailOrPhone) {
    const rawEmail = rawText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/i);
    if (rawEmail) {
      emailOrPhone = rawEmail[0].trim();
    } else {
      const rawPhone = rawText.match(/\b(0[689]\d{8})\b/) || rawText.match(/\b(0\d{8,9})\b/);
      if (rawPhone) {
        emailOrPhone = rawPhone[0].trim();
      }
    }
  }

  if (!password && emailOrPhone) {
    // Try finding password next to email/phone in text
    const escaped = emailOrPhone.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
    const regex = new RegExp(escaped + '\\s*[:|\\s\\t\\-=]+\\s*([^\\s\\n\\r|:]+)', 'i');
    const match = rawText.match(regex);
    if (match && match[1] && match[1].trim().length >= 3 && !/^(?:exp|date|pin|http|[ก-๙𓈒♡])/i.test(match[1].trim())) {
      password = match[1].trim();
    } else {
      // Look at the line immediately following emailOrPhone
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].includes(emailOrPhone) && i + 1 < lines.length) {
          const candidate = lines[i + 1].trim();
          if (!candidate.startsWith("http") && !/^(?:exp|หมดอายุ|date)/i.test(candidate)) {
            const cleanCand = candidate.replace(/^(?:พาสเวิร์ด|พาส|Password|pass(?:word)?|รหัสผ่าน|รหัส)[:\s\t\-=]+/i, '').trim();
            if (cleanCand.length >= 3 && !/^[ก-๙𓈒♡]/.test(cleanCand)) {
              password = cleanCand.split(/\s+/)[0];
              break;
            }
          }
        }
      }
    }
  }

  return { emailOrPhone, password, expiryDateStr, otpUrl, netflixProfile };
}


function parseDisneyMasterAccountText(rawText) {
  const text = rawText.replace(/\u00A0/g, ' ');
  let email = "";
  const emailMatch = text.match(/(?:^|[\s\r\n\(\[\{>]|(?<![-a-zA-Z0-9_]))(?:Mail|เมล|email)(?:[:=]\s*|\s*-\s+|\s+)([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i) ||
    text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  if (emailMatch) email = (emailMatch[1] || emailMatch[0]).trim();

  let phone = "";
  const phoneMatch = text.match(/(?:^|[\s\r\n\(\[\{>]|(?<![-a-zA-Z0-9_]))(?:เบอร์|tel|phone)(?:[:=]\s*|\s*-\s+|\s+)*(\d{9,10})/i) ||
    text.match(/\b(0[689]\d{8})\b/);
  if (phoneMatch) phone = (phoneMatch[1] || phoneMatch[0]).trim();

  let password = "";
  const pinMailMatch = text.match(/(?:^|[\s\r\n\(\[\{>]|(?<![-a-zA-Z0-9_]))(?:พินเมล|พินเมลล์|pin\s*mail|pinmail)(?:[:=]\s*|\s*-\s+|\s+)([^\s\n\r]+)/i) ||
    text.match(/(?:^|[\s\r\n\(\[\{>]|(?<![-a-zA-Z0-9_]))(?:รหัสผ่าน|พาส|พาสเวิร์ด|password|pass)(?:[:=]\s*|\s*-\s+|\s+)([^\s\n\r]+)/i);
  if (pinMailMatch) password = (pinMailMatch[1] || pinMailMatch[0]).trim();

  const profiles = [];
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const l = line.trim();
    if (!l) continue;

    const tvMatch = l.match(/(?:TV|ทีวี)\s*(\d*)[:\s\t\-]+(\d{4,6})/i);
    if (tvMatch) {
      const tvName = tvMatch[1] ? ("TV" + tvMatch[1]) : "TV";
      profiles.push({ name: tvName, pin: tvMatch[2].trim(), device_type: "สมาร์ททีวี" });
      continue;
    }

    const screenMatches = l.match(/(?:จอ|โปรไฟล์)\s*(\d+)[:\s\t\-]+(\d{4,6})/i);
    if (screenMatches) {
      profiles.push({ name: `จอ ${screenMatches[1]}`, pin: screenMatches[2].trim(), device_type: "มือถือ" });
    }
  }

  return { email, phone, password, profiles };
}

// ----------------------------------------------------------------------------
// ⚠️ Live Duplicate Account Detection & Quick Resolution (Add Stock Form)
// ----------------------------------------------------------------------------
function getNextScreenNumberForAccounts(accList = []) {
  const usedNums = new Set();
  (accList || []).forEach(a => {
    const m = String(a.profile_name || "").match(/\d+/);
    if (m) usedNums.add(parseInt(m[0], 10));
  });
  let next = 1;
  while (usedNums.has(next)) next++;
  return next;
}

function findExistingAccountsByEmail(email, targetAppId = null) {
  const emailLower = (email || "").trim().toLowerCase();
  if (!emailLower) {
    return { allMatches: [], sameAppMatches: [], otherAppMatches: [] };
  }
  const source = (allAccountsList && allAccountsList.length > 0) ? allAccountsList : (rawAccounts || []);
  const allMatches = source.filter(a => (a.email || "").trim().toLowerCase() === emailLower);
  const sameAppMatches = targetAppId
    ? allMatches.filter(a => String(a.app_id) === String(targetAppId))
    : allMatches;
  const otherAppMatches = targetAppId
    ? allMatches.filter(a => String(a.app_id) !== String(targetAppId))
    : [];
  return { allMatches, sameAppMatches, otherAppMatches };
}

// Check if all existing accounts for this email+app are EXPIRED (safe supplier recycle into a fresh account cycle!)
function analyzeExpiredRecycledAccounts(sameAppMatches = []) {
  if (!Array.isArray(sameAppMatches) || sameAppMatches.length === 0) {
    return { allExpired: false, activeBindingsOnOld: [], canSafeRecycle: false, expiredMatches: [] };
  }
  const nowMs = Date.now();
  const isAccExpired = (a) => {
    if (!a || !a.expiry_date) return false;
    const expMs = new Date(a.expiry_date).getTime();
    return Number.isFinite(expMs) && expMs <= nowMs;
  };
  const allExpired = sameAppMatches.every(isAccExpired);
  if (!allExpired) {
    return { allExpired: false, activeBindingsOnOld: [], canSafeRecycle: false, expiredMatches: [] };
  }

  const oldIds = new Set(sameAppMatches.map(a => String(a.id)));
  const activeBindingsOnOld = (rawBindings || []).filter(b => {
    if (!b || b._isReverted || b.reverted) return false;
    if (!b.account_id || !oldIds.has(String(b.account_id))) return false;
    if (!b.expiry_date) return true;
    const bExpMs = new Date(b.expiry_date).getTime();
    return Number.isFinite(bExpMs) && bExpMs > nowMs;
  });

  return {
    allExpired: true,
    activeBindingsOnOld,
    canSafeRecycle: activeBindingsOnOld.length === 0,
    expiredMatches: sameAppMatches
  };
}

// Safely archive expired old account rows (unlinks customer_bindings via account_id=null preserving 100% customer history, then removes dead stock rows)
async function archiveExpiredAccountsForRecycle(expiredMatches = []) {
  if (!Array.isArray(expiredMatches) || expiredMatches.length === 0) return 0;
  let archivedCount = 0;
  const uniqueIds = Array.from(new Set(expiredMatches.map(a => a && a.id).filter(Boolean)));
  for (const oldId of uniqueIds) {
    try {
      await deleteAccountRecord(oldId);
      archivedCount++;
    } catch (err) {
      console.warn("[RecycleArchive] Failed to archive expired account id:", oldId, err);
    }
  }
  return archivedCount;
}

function summarizeExistingAccountStatuses(accList = []) {
  const counts = { available: 0, used: 0, pending_verify: 0, broken: 0 };
  (accList || []).forEach(a => {
    const st = a.status || "available";
    if (st === "available") counts.available++;
    else if (st === "used") counts.used++;
    else if (st === "pending_verify") counts.pending_verify++;
    else if (st === "broken") counts.broken++;
  });
  const textParts = [];
  const chips = [];
  if (counts.available > 0) {
    textParts.push(`ว่าง ${counts.available}`);
    chips.push(`<span class="acc-dup-meta-chip st-avail">🟢 ว่าง ${counts.available}</span>`);
  }
  if (counts.used > 0) {
    textParts.push(`ขายแล้ว ${counts.used}`);
    chips.push(`<span class="acc-dup-meta-chip st-used">🟡 ขายแล้ว ${counts.used}</span>`);
  }
  if (counts.pending_verify > 0) {
    textParts.push(`รอเช็ก ${counts.pending_verify}`);
    chips.push(`<span class="acc-dup-meta-chip st-verify">⏳ รอเช็ก ${counts.pending_verify}</span>`);
  }
  if (counts.broken > 0) {
    textParts.push(`มีปัญหา ${counts.broken}`);
    chips.push(`<span class="acc-dup-meta-chip st-broken">🔴 มีปัญหา ${counts.broken}</span>`);
  }
  return { counts, summaryText: textParts.join(" • ") || `${accList.length} จอ`, chips };
}

function checkSingleAccountDuplicate(options = {}) {
  const emailInput = document.getElementById("acc-email");
  const dupWarning = document.getElementById("acc-email-dup-warning");
  const dupIcon = document.getElementById("acc-email-dup-icon");
  const dupTitle = document.getElementById("acc-email-dup-title");
  const dupBadge = document.getElementById("acc-email-dup-badge");
  const dupDetail = document.getElementById("acc-email-dup-detail");
  const dupMeta = document.getElementById("acc-email-dup-meta");
  const dupActions = document.getElementById("acc-email-dup-actions");
  const btnViewExisting = document.getElementById("btn-dup-view-existing");
  const btnAddProf = document.getElementById("btn-quick-add-dup-profile");
  const btnAddProfText = document.getElementById("btn-quick-add-dup-profile-text");
  const btnUpdatePw = document.getElementById("btn-quick-update-dup-password");
  const btnUpdatePwText = document.getElementById("btn-quick-update-dup-pw-text");
  const submitBtn = document.getElementById("btn-submit-account");

  const clearAlert = () => {
    if (dupWarning) {
      dupWarning.style.display = "none";
      dupWarning.classList.remove("is-warning", "is-info", "dup-shake");
    }
    if (dupActions) dupActions.style.display = "none";
    if (emailInput) emailInput.classList.remove("is-dup-danger", "is-dup-warning", "is-dup-info");
    if (submitBtn && !submitBtn.disabled) {
      submitBtn.classList.remove("is-dup-warn", "is-dup-recycle");
      submitBtn.textContent = "💾 บันทึกสต็อกเข้าคลัง";
    }
  };

  if (!emailInput || !dupWarning) {
    return { hasDuplicate: false, status: "ok" };
  }

  // If in multi-batch mode, single-account alert stays hidden
  if (parsedBatchAccounts && parsedBatchAccounts.length > 1) {
    clearAlert();
    return { hasDuplicate: false, status: "batch" };
  }

  const email = (emailInput.value || "").trim();
  if (!email) {
    clearAlert();
    return { hasDuplicate: false, status: "ok" };
  }

  const targetAppId = document.getElementById("acc-app-select")?.value || null;
  const targetAppObj = targetAppId ? rawApps.find(a => String(a.id) === String(targetAppId)) : null;
  const isNetflixApp = isNetflixAppObj(targetAppObj);

  const { allMatches, sameAppMatches, otherAppMatches } = findExistingAccountsByEmail(email, targetAppId);
  if (allMatches.length === 0) {
    clearAlert();
    return { hasDuplicate: false, status: "ok" };
  }

  const primaryMatches = sameAppMatches.length > 0 ? sameAppMatches : allMatches;
  const baseAcc = primaryMatches[0];
  const matchedAppObj = rawApps.find(a => String(a.id) === String(baseAcc.app_id)) || targetAppObj;
  const matchedAppName = matchedAppObj ? cleanAppDisplayName(matchedAppObj.display_name || matchedAppObj.name) : "คลังสต็อก";
  const displayIdInfo = baseAcc.display_id ? `#${baseAcc.display_id}` : "";
  const statusInfo = summarizeExistingAccountStatuses(primaryMatches);
  const expiryInfo = getStockExpiryInfo(baseAcc.expiry_date);

  const metaChips = [...statusInfo.chips];
  if (expiryInfo.isValid) {
    metaChips.push(`<span class="acc-dup-meta-chip">📅 ${escapeHtml(expiryInfo.dateText)} (${escapeHtml(expiryInfo.shortLabel)})</span>`);
  }
  if (baseAcc.password) {
    metaChips.push(`<span class="acc-dup-meta-chip st-pwd">🔑 เดิม: ${escapeHtml(baseAcc.password)}</span>`);
  }

  // Collect enabled screen profile names in the form
  const profileInputs = document.querySelectorAll(".acc-profile-input");
  const checkboxes = document.querySelectorAll(".acc-screen-enable-checkbox");
  const newProfiles = [];
  for (let i = 0; i < profileInputs.length; i++) {
    const isChecked = checkboxes[i] ? checkboxes[i].checked : true;
    if (isChecked) {
      newProfiles.push((profileInputs[i].value || "").trim() || `จอ ${i + 1}`);
    }
  }
  const normProf = s => (s || "").trim().toLowerCase().replace(/\s+/g, " ");
  const existingProfileNames = sameAppMatches.map(a => (a.profile_name || "").trim());

  let status = "conflict";
  let alertVariant = "danger"; // "danger" | "warning" | "info"
  let icon = "⚠️";
  let title = "อีเมลนี้มีอยู่ในคลังแล้ว!";
  let badgeText = `${matchedAppName} • ${primaryMatches.length} จอ`;
  let detail = "";
  let canAddProfile = false;
  let canUpdatePassword = true;
  let isExpiredRecycled = false;
  let expiredMatchesToArchive = [];

  if (sameAppMatches.length > 0) {
    const recycleInfo = analyzeExpiredRecycledAccounts(sameAppMatches);

    if (recycleInfo.canSafeRecycle) {
      status = "expired_recycled";
      isExpiredRecycled = true;
      expiredMatchesToArchive = recycleInfo.expiredMatches;
      alertVariant = "info";
      icon = "♻️";
      title = "บัญชีเดิมหมดอายุแล้ว — พร้อมเพิ่มเป็นบัญชีใหม่รอบใหม่";
      badgeText = `${matchedAppName} • เดิม ${sameAppMatches.length} จอ (หมดอายุแล้ว)`;
      detail = `พบ [${matchedAppName}] ${displayIdInfo} หมดอายุไปแล้วและไม่มีลูกค้าใช้งานค้างอยู่ — กดบันทึกได้เลย ระบบจะล้างสต็อกรอบเก่าออกและเพิ่มเป็นบัญชีใหม่แยกขาดจากของเดิม (ประวัติลูกค้าเก่าไม่หาย)`;
      metaChips.push(`<span class="acc-dup-meta-chip st-avail">✅ ไม่มีลูกค้าค้างอยู่</span>`);
      canAddProfile = false;
      canUpdatePassword = false;
    } else if (recycleInfo.allExpired && recycleInfo.activeBindingsOnOld.length > 0) {
      status = "conflict";
      alertVariant = "warning";
      icon = "⚠️";
      title = `บัญชีเดิมหมดอายุแล้ว แต่ยังมีลูกค้ายังไม่หมดอายุ ${recycleInfo.activeBindingsOnOld.length} คนผูกอยู่`;
      detail = `พบ [${matchedAppName}] ${displayIdInfo} หมดอายุแล้ว แต่มีลูกค้าที่ยังไม่หมดอายุผูกอยู่กับบัญชีเดิม แนะนำกดดูบัญชีเดิมหรือตรวจสอบสิทธิ์ลูกค้าก่อนบันทึก`;
      canAddProfile = false;
      canUpdatePassword = true;
    } else if (isNetflixApp && sameAppMatches.length >= 5) {
      status = "conflict";
      title = "บัญชีนี้มีอยู่ในคลังแล้ว (โควตาเต็ม 5/5 จอ)";
      detail = `พบ [${matchedAppName}] ${displayIdInfo} มีครบ 5 โปรไฟล์ในระบบแล้ว ไม่ควรบันทึกซ้ำ`;
      canAddProfile = false;
    } else if (isNetflixApp && (sameAppMatches.length + newProfiles.length) > 5) {
      const maxCanAdd = Math.max(0, 5 - sameAppMatches.length);
      status = "conflict";
      title = `อีเมลนี้มีในคลังแล้ว (รวมเกิน 5 จอ)`;
      detail = `พบ [${matchedAppName}] ${displayIdInfo} มีเดิม ${sameAppMatches.length} จอ + ที่กำลังจะเพิ่ม ${newProfiles.length} จอ (เพิ่มได้อีกสูงสุด ${maxCanAdd} จอ)`;
      canAddProfile = maxCanAdd > 0;
    } else {
      const conflictingProfile = newProfiles.find(name => name && existingProfileNames.some(ex => normProf(ex) === normProf(name)));
      const seenForm = new Set();
      let dupInForm = null;
      for (const p of newProfiles) {
        const np = normProf(p);
        if (np && seenForm.has(np)) {
          dupInForm = p;
          break;
        }
        if (np) seenForm.add(np);
      }

      if (conflictingProfile || newProfiles.length === 0) {
        status = "conflict";
        title = "อีเมลนี้มีอยู่ในคลังแล้ว!";
        detail = `พบ [${matchedAppName}] ${displayIdInfo} มีอยู่แล้ว ${sameAppMatches.length} จอ${conflictingProfile ? ` (โปรไฟล์ "${conflictingProfile}" ซ้ำกับจอเดิม)` : ""}`;
        canAddProfile = !(isNetflixApp && sameAppMatches.length >= 5);
      } else if (dupInForm) {
        status = "conflict";
        title = "ชื่อโปรไฟล์ซ้ำกันในแบบฟอร์ม";
        detail = `พบชื่อโปรไฟล์ "${dupInForm}" ซ้ำกันเองในฟอร์ม และบัญชีนี้มีอยู่แล้ว ${sameAppMatches.length} จอ`;
        canAddProfile = !(isNetflixApp && sameAppMatches.length >= 5);
      } else {
        status = "add_screens";
        alertVariant = "info";
        icon = "✨";
        title = `พบบัญชีเดิมในคลัง (${sameAppMatches.length} จอ) — พร้อมเพิ่มจอใหม่`;
        detail = `สามารถเพิ่ม ${newProfiles.join(", ")} ต่อใน [${matchedAppName}] ${displayIdInfo} ได้โดยไม่ซ้ำโปรไฟล์เดิม`;
        canAddProfile = false;
        canUpdatePassword = false;
      }
    }
  } else {
    // Exists in another app
    status = "cross_app";
    alertVariant = "warning";
    icon = "⚠️";
    title = `พบอีเมลนี้ในแอปอื่นแล้ว (${matchedAppName})`;
    badgeText = `${matchedAppName} • ${otherAppMatches.length} จอ`;
    detail = `อีเมลนี้มีอยู่ในคลังของ [${matchedAppName}] ${displayIdInfo} จำนวน ${otherAppMatches.length} จอ กรุณาตรวจสอบก่อนบันทึกเพื่อป้องกันการลงซ้ำ`;
    canAddProfile = false;
    canUpdatePassword = false;
  }

  // Render alert UI
  dupWarning.style.display = "flex";
  dupWarning.classList.remove("is-warning", "is-info");
  if (alertVariant === "warning") dupWarning.classList.add("is-warning");
  else if (alertVariant === "info") dupWarning.classList.add("is-info");

  if (dupIcon) dupIcon.textContent = icon;
  if (dupTitle) dupTitle.textContent = title;
  if (dupBadge) dupBadge.textContent = badgeText;
  if (dupDetail) dupDetail.textContent = detail;
  if (dupMeta) dupMeta.innerHTML = metaChips.join("");

  emailInput.classList.remove("is-dup-danger", "is-dup-warning", "is-dup-info");
  emailInput.classList.add(alertVariant === "info" ? "is-dup-info" : (alertVariant === "warning" ? "is-dup-warning" : "is-dup-danger"));

  if (dupActions) {
    const showAnyAction = status === "conflict" || status === "cross_app" || status === "expired_recycled";
    dupActions.style.display = showAnyAction ? "flex" : "none";
    if (btnViewExisting) btnViewExisting.style.display = showAnyAction ? "inline-flex" : "none";
    if (btnAddProf) {
      btnAddProf.style.display = canAddProfile ? "inline-flex" : "none";
      if (canAddProfile && btnAddProfText) {
        const nextNum = getNextScreenNumberForAccounts(sameAppMatches);
        btnAddProfText.textContent = `เพิ่มต่ออีก 1 จอ (จอ ${nextNum})`;
      }
    }
    if (btnUpdatePw) {
      btnUpdatePw.style.display = canUpdatePassword ? "inline-flex" : "none";
      if (canUpdatePassword && btnUpdatePwText) {
        btnUpdatePwText.textContent = `อัปเดตรหัสผ่านทับ ${primaryMatches.length} จอ`;
      }
    }
  }

  if (submitBtn && !submitBtn.disabled) {
    submitBtn.classList.remove("is-dup-warn", "is-dup-recycle");
    if (status === "conflict" || status === "cross_app") {
      submitBtn.classList.add("is-dup-warn");
      submitBtn.textContent = "⚠️ บันทึกซ้ำลงคลัง (พบอีเมลซ้ำ)";
    } else if (status === "expired_recycled") {
      submitBtn.classList.add("is-dup-recycle");
      submitBtn.textContent = "♻️ ล้างรอบเก่า & เพิ่มเป็นบัญชีใหม่";
    } else {
      submitBtn.textContent = "💾 บันทึกสต็อกเข้าคลัง";
    }
  }

  if (options.showToastOnDup) {
    if (status === "conflict" || status === "cross_app") {
      showToast(`⚠️ แจ้งเตือนบัญชีซ้ำ! ${email} มีอยู่ในคลังแล้ว (${matchedAppName} • ${primaryMatches.length} จอ)`);
    } else if (status === "expired_recycled") {
      showToast(`♻️ บัญชีเดิม ${email} หมดอายุแล้ว — กดบันทึกเพื่อล้างรอบเก่าและเพิ่มเป็นบัญชีใหม่ได้เลย`);
    }
  }

  return {
    hasDuplicate: status === "conflict" || status === "cross_app",
    isExpiredRecycled,
    expiredMatchesToArchive,
    status,
    title,
    detail,
    email,
    appName: matchedAppName,
    statusSummary: statusInfo.summaryText,
    allMatches,
    sameAppMatches,
    otherAppMatches
  };
}

function viewExistingDuplicateAccountInStock() {
  haptic();
  const email = (document.getElementById("acc-email")?.value || "").trim();
  if (!email) return;

  const targetAppId = document.getElementById("acc-app-select")?.value || null;
  const { allMatches, sameAppMatches } = findExistingAccountsByEmail(email, targetAppId);
  const targetMatches = sameAppMatches.length > 0 ? sameAppMatches : allMatches;

  toggleStockForm(false);
  if (currentView !== "stock") switchView("stock");

  const nowMs = Date.now();
  const MS_IN_24_HOURS = 24 * 60 * 60 * 1000;
  const isSellableAvailable = (a) => {
    if (!a || a.status !== "available") return false;
    if (!a.expiry_date) return true;
    const expMs = new Date(a.expiry_date).getTime();
    return Number.isNaN(expMs) || (expMs - nowMs) > MS_IN_24_HOURS;
  };

  const allSellableAvailable = targetMatches.length > 0 && targetMatches.every(isSellableAvailable);
  const allBroken = targetMatches.length > 0 && targetMatches.every(a => a.status === "broken");
  const hasAnyBroken = targetMatches.some(a => a.status === "broken");

  // Auto-select the exact status filter guaranteed to display the matched account(s):
  // - Only sellable available (>24h) -> "available"
  // - Only broken -> "broken"
  // - Expired (<=24h), used, pending_verify, or mixed -> "all" (searches complete allAppGroups!)
  const desiredStatus = allSellableAvailable
    ? "available"
    : (allBroken ? "broken" : "all");

  // Auto-expand collapsed broken cards for this email so details appear immediately
  if (hasAnyBroken) {
    const emailLower = email.toLowerCase();
    Object.entries(allAppGroups).forEach(([gKey, grp]) => {
      if (Object.keys(grp.accountsByEmail || {}).some(ek => ek.toLowerCase() === emailLower)) {
        expandedBrokenCardKeys.add(`${gKey}::${emailLower}`);
      }
    });
  }

  // Configure search category strictly to "email", reset app filter, set search query BEFORE rendering
  activeSearchCategory = "email";
  activeAppFilter = "all";

  const searchInput = document.getElementById("search-input");
  const searchClear = document.getElementById("search-clear");
  if (searchInput) {
    searchInput.value = email;
    searchQuery = email;
    if (searchClear) searchClear.style.display = "block";
  }

  setStockStatusFilter(desiredStatus);

  setTimeout(() => {
    const feedEl = document.getElementById("stock-feed");
    if (!feedEl) return;
    const cards = Array.from(feedEl.querySelectorAll(".account-card[data-account-email]"));
    const matchCard = cards.find(c => (c.dataset.accountEmail || "").toLowerCase() === email.toLowerCase());
    if (matchCard) {
      smoothScrollWindowToElement(matchCard, 14, 480);
      matchCard.classList.remove("newly-added-card-highlight");
      void matchCard.offsetWidth;
      matchCard.classList.add("newly-added-card-highlight");
      setTimeout(() => matchCard.classList.remove("newly-added-card-highlight"), 2800);
    }
  }, 220);

  const statusLabelMap = { available: "เฉพาะจอว่าง", broken: "มีปัญหา", all: "ทั้งหมด" };
  showToast(`🔍 พบบัญชีเดิม: ${email} (ประเภท: อีเมล • สถานะ: ${statusLabelMap[desiredStatus] || "ทั้งหมด"})`);
}

async function quickUpdateDuplicateAccountPassword() {
  haptic();
  const email = (document.getElementById("acc-email")?.value || "").trim();
  const password = (document.getElementById("acc-password")?.value || "").trim();
  if (!email) {
    showToast("❌ ไม่พบอีเมลที่จะอัปเดต");
    return;
  }
  if (!password) {
    showToast("⚠️ กรุณากรอกหรือสุ่มรหัสผ่านใหม่ก่อนอัปเดต!");
    document.getElementById("acc-password")?.focus();
    return;
  }

  const targetAppId = document.getElementById("acc-app-select")?.value || null;
  const { allMatches, sameAppMatches } = findExistingAccountsByEmail(email, targetAppId);
  const matchingAccounts = sameAppMatches.length > 0 ? sameAppMatches : allMatches;
  if (matchingAccounts.length === 0) {
    showToast("❌ ไม่พบบัญชีนี้ในฐานข้อมูล");
    return;
  }

  const matchedIds = new Set(matchingAccounts.map(a => String(a.id)));
  const activeBindings = (rawBindings || []).filter(b => !b.reverted && !b._isReverted && b.account_id && matchedIds.has(String(b.account_id)));
  const matchedAppObj = rawApps.find(a => String(a.id) === String(matchingAccounts[0].app_id));
  const appName = matchedAppObj ? cleanAppDisplayName(matchedAppObj.display_name || matchedAppObj.name) : "แอป";

  let confirmMsg = `ยืนยันอัปเดตรหัสผ่านใหม่ "${password}" ให้บัญชี ${email} [${appName}] ทั้งหมด ${matchingAccounts.length} จอใช่หรือไม่?`;
  if (activeBindings.length > 0) {
    const names = activeBindings.map(b => b.customer_name).filter(Boolean).slice(0, 3).join(", ");
    const more = activeBindings.length > 3 ? ` และอีก ${activeBindings.length - 3} ท่าน` : "";
    confirmMsg = `⚠️ อีเมลนี้มีลูกค้าใช้งานอยู่ ${activeBindings.length} ท่าน (${names}${more})\n\nยืนยันอัปเดตรหัสผ่านใหม่ "${password}" ทับทั้ง ${matchingAccounts.length} จอใน [${appName}] และซิงค์ข้อมูลบิลลูกค้าทั้งหมดใช่หรือไม่?`;
  }
  if (!confirm(confirmMsg)) return;

  const btn = document.getElementById("btn-quick-update-dup-password");
  const prevHtml = btn ? btn.innerHTML : "";
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<span>⏳ กำลังอัปเดต ${matchingAccounts.length} จอ...</span>`;
  }

  try {
    await Promise.all(matchingAccounts.map(acc => patchDatabase("accounts", acc.id, { password })));

    if (activeBindings.length > 0) {
      await Promise.all(activeBindings.map(bind => {
        const acc = matchingAccounts.find(a => String(a.id) === String(bind.account_id));
        let newRaw = `อีเมล: ${email}\nรหัสผ่าน: ${password}`;
        if (acc && acc.profile_name) newRaw += `\nโปรไฟล์: ${acc.profile_name}`;
        if (acc && acc.pin_code) newRaw += `\nรหัส PIN: ${acc.pin_code}`;
        const borrowMatch = (bind.raw_account_data || "").match(/\[(?:ยืมจอ|ยีมฌอ)มาจาก:\s*([^\]]+)\]/);
        if (borrowMatch) newRaw += `\n[ยืมจอมาจาก: ${borrowMatch[1]}]`;
        return patchDatabase("customer_bindings", bind.id, { raw_account_data: newRaw });
      }));
    }

    showToast(`🟢 อัปเดตรหัสผ่านใหม่ให้ ${matchingAccounts.length} จอเรียบร้อยแล้ว!`);
    toggleStockForm(false);
    resetStockForm();
    await loadData(true);
  } catch (err) {
    console.error("Quick update dup password error:", err);
    showToast("❌ อัปเดตรหัสผ่านไม่สำเร็จ: " + (err.message || err));
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = prevHtml;
    }
  }
}

async function quickAddDuplicateProfile() {
  haptic();
  const email = (document.getElementById("acc-email")?.value || "").trim();
  if (!email) {
    showToast("❌ ไม่พบอีเมล!");
    return;
  }

  const targetAppId = document.getElementById("acc-app-select")?.value || null;
  const { allMatches, sameAppMatches } = findExistingAccountsByEmail(email, targetAppId);
  const targetMatches = sameAppMatches.length > 0 ? sameAppMatches : allMatches;
  if (targetMatches.length === 0) {
    showToast("❌ ไม่พบบัญชีเดิมในฐานข้อมูล");
    return;
  }

  const baseAcc = targetMatches[0];
  const appId = baseAcc.app_id || targetAppId;
  const selectedAppObj = rawApps.find(a => String(a.id) === String(appId));
  const appName = selectedAppObj ? cleanAppDisplayName(selectedAppObj.display_name || selectedAppObj.name) : "แอป";

  if (isNetflixAppObj(selectedAppObj) && targetMatches.length >= 5) {
    showToast("❌ บัญชี Netflix นี้มีครบ 5 จอแล้ว ไม่สามารถเพิ่มได้อีก");
    return;
  }

  const formPw = (document.getElementById("acc-password")?.value || "").trim();
  const effectivePassword = baseAcc.password || formPw;
  if (!effectivePassword) {
    showToast("⚠️ กรุณาระบุรหัสผ่านก่อนเพิ่มโปรไฟล์");
    document.getElementById("acc-password")?.focus();
    return;
  }

  const nextNum = getNextScreenNumberForAccounts(targetMatches);
  const nextProfileName = `จอ ${nextNum}`;
  const isFlexibleSelected = isFlexibleStockAppObj(selectedAppObj);
  const formPkgId = document.getElementById("acc-package-select")?.value || null;
  const targetPkgId = isFlexibleSelected ? null : (baseAcc.package_id || formPkgId || null);
  const formExpiryRaw = document.getElementById("acc-expiry")?.value;
  const targetExpiry = baseAcc.expiry_date || (formExpiryRaw ? new Date(formExpiryRaw).toISOString() : null);
  const rawStatus = document.getElementById("acc-status")?.value || "available";
  const sendToVerifyQueue = Boolean(document.getElementById("acc-send-to-verify-queue")?.checked);
  const effectiveStatus = (sendToVerifyQueue && rawStatus === "available") ? "pending_verify" : rawStatus;
  const otpUrl = document.getElementById("acc-otp-link")?.value.trim() || baseAcc.supplier_url || null;
  const defaultDevice = isNetflixAppObj(selectedAppObj) ? null : "mobile";

  if (!confirm(`➕ ยืนยันเพิ่ม "${nextProfileName}" ต่อจากบัญชีเดิม?\n\nแอป: ${appName}\nอีเมล: ${email}\nรหัสผ่าน: ${effectivePassword}`)) {
    return;
  }

  const btn = document.getElementById("btn-quick-add-dup-profile");
  const prevHtml = btn ? btn.innerHTML : "";
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<span>⏳ กำลังเพิ่ม ${nextProfileName}...</span>`;
  }

  try {
    await insertDatabase("accounts", [{
      app_id: appId,
      package_id: targetPkgId,
      email: email,
      password: effectivePassword,
      profile_name: nextProfileName,
      pin_code: null,
      device_type: defaultDevice,
      expiry_date: targetExpiry,
      status: effectiveStatus,
      supplier_url: otpUrl,
      cookie_data: otpUrl || baseAcc.cookie_data || null
    }]);

    showToast(`🟢 เพิ่ม "${nextProfileName}" ให้บัญชี ${email} เรียบร้อยแล้ว! ✨`);
    toggleStockForm(false);
    resetStockForm();
    await loadData(true);
    if (appId) selectChip(appId);
  } catch (err) {
    console.error("Quick add dup profile error:", err);
    showToast("❌ เพิ่มโปรไฟล์ไม่สำเร็จ: " + (err.message || err));
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = prevHtml;
    }
  }
}

// ----------------------------------------------------------------------------
// 💾 Save / Submit Stock Form
// ----------------------------------------------------------------------------
async function submitAccountForm() {
  haptic();
  const emailInput = document.getElementById("acc-email");
  const passwordInput = document.getElementById("acc-password");
  const email = emailInput ? emailInput.value.trim() : "";
  const password = passwordInput ? passwordInput.value.trim() : "";
  const appId = document.getElementById("acc-app-select")?.value;
  const selectedAppObj = rawApps.find(a => a.id === appId);
  const isNetflixSelected = isNetflixAppObj(selectedAppObj);
  const isFlexibleSelected = isFlexibleStockAppObj(selectedAppObj);
  const packageId = isFlexibleSelected ? null : (document.getElementById("acc-package-select")?.value || null);
  const status = document.getElementById("acc-status")?.value || "available";
  const sendToVerifyQueue = Boolean(document.getElementById("acc-send-to-verify-queue")?.checked);
  const resolveEffectiveStatus = (rawStatus) => {
    const st = rawStatus || status || "available";
    if (sendToVerifyQueue && st === "available") return "pending_verify";
    return st;
  };
  const expiryRaw = document.getElementById("acc-expiry")?.value;
  const otpUrl = document.getElementById("acc-otp-link")?.value.trim() || null;
  const phoneVal = document.getElementById("acc-phone")?.value.trim() || null;

  if (!appId) {
    showToast("❌ กรุณาเลือกแอปพลิเคชันก่อน!");
    return;
  }

  const isMultiBatch = parsedBatchAccounts && parsedBatchAccounts.length > 1;
  let batchAccountsToSave = parsedBatchAccounts;
  let skippedBatchDupCount = 0;
  let expiredAccountsToArchiveBeforeSave = [];

  if (isMultiBatch) {
    let allFilled = true;
    for (const acc of parsedBatchAccounts) {
      if (!acc.email || !acc.password) {
        allFilled = false;
        break;
      }
    }
    if (!allFilled || parsedBatchAccounts.length === 0) {
      showToast("❌ กรุณากรอกอีเมลและรหัสผ่านให้ครบทุกบัญชีก่อนบันทึก!", "error");
      return;
    }

    // Check duplicates in DB & within the same batch before saving
    // Expired old accounts with 0 active customers are treated as safe recycled new accounts!
    const seenEmails = new Set();
    const newOnly = [];
    const dupEmails = [];
    const recycledExpiredRows = [];
    parsedBatchAccounts.forEach(acc => {
      const em = (acc.email || "").trim().toLowerCase();
      const dInfo = findExistingAccountsByEmail(em, appId);
      const recycleInfo = (dInfo.sameAppMatches.length > 0 && dInfo.otherAppMatches.length === 0)
        ? analyzeExpiredRecycledAccounts(dInfo.sameAppMatches)
        : { canSafeRecycle: false, expiredMatches: [] };
      const isBlockingDbDup = dInfo.allMatches.length > 0 && !recycleInfo.canSafeRecycle;

      if (isBlockingDbDup || (em && seenEmails.has(em))) {
        dupEmails.push(acc.email.trim());
      } else {
        if (em) seenEmails.add(em);
        if (recycleInfo.canSafeRecycle) {
          recycledExpiredRows.push(...recycleInfo.expiredMatches);
        }
        newOnly.push(acc);
      }
    });

    if (dupEmails.length > 0) {
      const sampleList = dupEmails.slice(0, 4).join("\n• ");
      const moreTxt = dupEmails.length > 4 ? `\n...และอีก ${dupEmails.length - 4} บัญชี` : "";
      if (newOnly.length === 0) {
        const forceAll = confirm(
          `⚠️ แจ้งเตือนบัญชีซ้ำทั้งหมด!\n\nทุกบัญชีในชุดนี้ (${dupEmails.length} บัญชี) มีอยู่ในคลังแล้ว:\n• ${sampleList}${moreTxt}\n\nกด "ยกเลิก" เพื่อไม่บันทึกซ้ำ หรือกด "ตกลง" หากต้องการบังคับบันทึกซ้ำทั้งหมด`
        );
        if (!forceAll) {
          showToast("🛡️ ยกเลิกการบันทึกบัญชีซ้ำแล้ว");
          return;
        }
      } else {
        const skipAndSave = confirm(
          `⚠️ แจ้งเตือนพบบัญชีซ้ำ ${dupEmails.length} บัญชี:\n• ${sampleList}${moreTxt}\n\nกด "ตกลง" เพื่อข้ามบัญชีซ้ำ และบันทึกเฉพาะบัญชีใหม่ ${newOnly.length} บัญชี`
        );
        if (!skipAndSave) {
          showToast("🛡️ ยกเลิกการบันทึกแล้ว");
          return;
        }
        batchAccountsToSave = newOnly;
        skippedBatchDupCount = dupEmails.length;
      }
    }
    expiredAccountsToArchiveBeforeSave = recycledExpiredRows;
  } else {
    if (!email) {
      showToast("❌ กรุณากรอกอีเมลหรือบัญชีผู้ใช้!");
      emailInput?.focus();
      return;
    }
    if (!password) {
      showToast("❌ กรุณากรอกรหัสผ่าน!");
      passwordInput?.focus();
      return;
    }

    // Single-account duplicate safeguard (expired recycled accounts proceed cleanly as fresh new accounts!)
    const dupCheck = checkSingleAccountDuplicate();
    if (dupCheck.isExpiredRecycled && dupCheck.expiredMatchesToArchive && dupCheck.expiredMatchesToArchive.length > 0) {
      expiredAccountsToArchiveBeforeSave = dupCheck.expiredMatchesToArchive;
    } else if (dupCheck.hasDuplicate) {
      const dupBox = document.getElementById("acc-email-dup-warning");
      if (dupBox) {
        dupBox.classList.remove("dup-shake");
        void dupBox.offsetWidth;
        dupBox.classList.add("dup-shake");
        smoothScrollWindowToElement(dupBox, 20, 320);
      }
      const confirmDup = confirm(
        `⚠️ แจ้งเตือนบัญชีซ้ำ!\n\nอีเมล: ${email}\n${dupCheck.title}\n${dupCheck.detail}\nสถานะเดิม: ${dupCheck.statusSummary}\n\nต้องการยืนยันบันทึกซ้ำลงคลังต่อไปหรือไม่? (แนะนำให้กด "ยกเลิก" แล้วใช้ปุ่มจัดการด้านใต้ช่องอีเมล)`
      );
      if (!confirmDup) {
        showToast("🛡️ ยกเลิกการบันทึกบัญชีซ้ำแล้ว");
        return;
      }
    }
  }

  const submitBtn = document.getElementById("btn-submit-account");
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerText = expiredAccountsToArchiveBeforeSave.length > 0
      ? "♻️ กำลังล้างรอบเก่า & บันทึกบัญชีใหม่..."
      : "⏳ กำลังบันทึกสต็อก...";
  }

  let archivedOldScreensCount = 0;
  if (expiredAccountsToArchiveBeforeSave.length > 0) {
    archivedOldScreensCount = await archiveExpiredAccountsForRecycle(expiredAccountsToArchiveBeforeSave);
  }

  const expiryISO = expiryRaw ? new Date(expiryRaw).toISOString() : null;
  const profileInputs = document.querySelectorAll(".acc-profile-input");
  const pinInputs = document.querySelectorAll(".acc-pin-input");
  const checkboxes = document.querySelectorAll(".acc-screen-enable-checkbox");
  const deviceSelects = document.querySelectorAll(".acc-device-type-select");

  const records = [];

  if (isMultiBatch) {
    // Save multiple accounts from batchAccountsToSave (duplicates skipped when confirmed)
    batchAccountsToSave.forEach(acc => {
      const accExpiryISO = acc.expiry_date ? new Date(acc.expiry_date).toISOString() : expiryISO;
      const accPkgId = isFlexibleSelected ? null : ((acc.package_id && acc.package_id !== "") ? acc.package_id : null);
      if (acc.profiles && acc.profiles.length > 0) {
        acc.profiles.forEach((prof, profIdx) => {
          records.push({
            app_id: appId,
            package_id: accPkgId,
            email: acc.email.trim(),
            password: acc.password.trim(),
            profile_name: prof.name.trim() || `จอ ${profIdx + 1}`,
            pin_code: prof.pin ? prof.pin.trim() : null,
            device_type: isNetflixSelected ? null : (prof.device_type || "mobile"),
            expiry_date: accExpiryISO,
            status: resolveEffectiveStatus(acc.status || status),
            supplier_url: acc.otp_url || otpUrl,
            cookie_data: acc.otp_url || otpUrl || null
          });
        });
      } else {
        records.push({
          app_id: appId,
          package_id: accPkgId,
          email: acc.email.trim(),
          password: acc.password.trim(),
          profile_name: "จอ 1",
          pin_code: null,
          device_type: isNetflixSelected ? null : "mobile",
          expiry_date: accExpiryISO,
          status: resolveEffectiveStatus(acc.status || status),
          supplier_url: acc.otp_url || otpUrl,
          cookie_data: acc.otp_url || otpUrl || null
        });
      }
    });
  } else {
    // Single account with configured screens
    for (let i = 0; i < profileInputs.length; i++) {
      const isEnabled = checkboxes[i] ? checkboxes[i].checked : true;
      const profName = (profileInputs[i].value || "").trim() || `จอ ${i + 1}`;
      const pin = pinInputs[i] ? pinInputs[i].value.trim() : null;
      const dev = isNetflixSelected ? null : (deviceSelects[i] ? (deviceSelects[i].value || null) : "mobile");

      records.push({
        app_id: appId,
        package_id: packageId,
        email: email,
        password: password,
        profile_name: profName,
        pin_code: pin || null,
        device_type: dev,
        expiry_date: expiryISO,
        status: isEnabled ? resolveEffectiveStatus(status) : "broken",
        supplier_url: otpUrl,
        cookie_data: otpUrl || phoneVal || null
      });
    }

    if (records.length === 0) {
      records.push({
        app_id: appId,
        package_id: packageId,
        email: email,
        password: password,
        profile_name: "จอ 1",
        pin_code: null,
        device_type: isNetflixSelected ? null : "mobile",
        expiry_date: expiryISO,
        status: resolveEffectiveStatus(status),
        supplier_url: otpUrl,
        cookie_data: otpUrl || phoneVal || null
      });
    }
  }

  try {
    let saveRes;
    if (currentShop.type === "supabase") {
      saveRes = await fetch(`${currentShop.url}/rest/v1/accounts`, {
        method: "POST",
        headers: {
          "apikey": currentShop.key,
          "Authorization": `Bearer ${currentShop.key}`,
          "Content-Type": "application/json",
          "Prefer": "return=representation"
        },
        body: JSON.stringify(records)
      });
    } else {
      saveRes = await fetch(`${currentShop.url}/api/accounts`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${currentShop.key}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(records)
      });
    }

    if (!saveRes.ok) {
      const errTxt = await saveRes.text();
      throw new Error(errTxt || `HTTP Error ${saveRes.status}`);
    }

    const savedEmails = isMultiBatch
      ? batchAccountsToSave.map(a => (a.email || "").trim().toLowerCase()).filter(Boolean)
      : [email.trim().toLowerCase()].filter(Boolean);

    const skippedMsg = skippedBatchDupCount > 0 ? ` • ข้ามบัญชีซ้ำ ${skippedBatchDupCount} บัญชี` : "";
    const recycledMsg = archivedOldScreensCount > 0 ? `♻️ ล้างสต็อกเก่าที่หมดอายุ (${archivedOldScreensCount} จอ) และ` : "🟢 ";
    showToast(`${recycledMsg}เพิ่มสต็อกสำเร็จ ${isMultiBatch ? `(${batchAccountsToSave.length} บัญชี, รวม ${records.length} จอ${skippedMsg})` : `(สร้าง ${records.length} หน้าจอใหม่)`}! ✨`);
    toggleStockForm(false);
    resetStockForm();
    await loadData(true);

    // Ensure status filter displays the newly added account
    if (status === "broken" && activeStockStatusFilter === "available") {
      setStockStatusFilter("broken");
    } else if (status === "used" && activeStockStatusFilter !== "all") {
      setStockStatusFilter("all");
    }

    selectChip(appId);

    // Smoothly scroll to newly added account card after form collapses
    if (savedEmails.length > 0) {
      setTimeout(() => {
        const feedEl = document.getElementById("stock-feed");
        if (!feedEl) return;
        const allCards = Array.from(feedEl.querySelectorAll(".account-card[data-account-email]"));
        const matchedCards = allCards.filter(c => savedEmails.includes((c.dataset.accountEmail || "").toLowerCase()));
        if (matchedCards.length > 0) {
          smoothScrollWindowToElement(matchedCards[0], 14, 520);
          matchedCards.forEach(card => {
            card.classList.remove("newly-added-card-highlight");
            void card.offsetWidth; // trigger reflow for replay
            card.classList.add("newly-added-card-highlight");
            setTimeout(() => card.classList.remove("newly-added-card-highlight"), 2800);
          });
        }
      }, 360);
    }
  } catch (err) {
    console.error("Save account error:", err);
    showToast("❌ บันทึกสต็อกไม่สำเร็จ: " + err.message);
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerText = "💾 บันทึกสต็อกเข้าคลัง";
    }
  }
}

function resetStockForm() {
  const quickPaste = document.getElementById("acc-quick-paste");
  if (quickPaste) quickPaste.value = "";
  const batchInfo = document.getElementById("acc-quick-paste-batch-info");
  if (batchInfo) {
    batchInfo.style.display = "none";
    batchInfo.textContent = "";
  }
  parsedBatchAccounts = [];
  batchMasterConfig.package_id = "";
  batchMasterConfig.profiles = [];
  renderMultiAccountEditor();
  const emailInput = document.getElementById("acc-email");
  if (emailInput) emailInput.value = "";
  const passwordInput = document.getElementById("acc-password");
  if (passwordInput) passwordInput.value = "";
  const otpInput = document.getElementById("acc-otp-link");
  if (otpInput) otpInput.value = "";
  const phoneInput = document.getElementById("acc-phone");
  if (phoneInput) phoneInput.value = "";

  const screensContainer = document.getElementById("acc-screens-container");
  if (screensContainer) delete screensContainer.dataset.lastAppId;
  updateStockFormPackages();
  checkSingleAccountDuplicate();
}

function initStockFormEventListeners() {
  // Quick paste input event
  const quickPaste = document.getElementById("acc-quick-paste");
  if (quickPaste) {
    quickPaste.addEventListener("input", handleQuickPaste);
    quickPaste.addEventListener("paste", () => setTimeout(handleQuickPaste, 50));
    quickPaste.addEventListener("change", handleQuickPaste);
  }

  // App select change & custom select init
  initAccAppCustomSelect();
  const appSelect = document.getElementById("acc-app-select");
  if (appSelect) {
    appSelect.addEventListener("change", () => {
      syncAccAppCustomSelect();
      updateStockFormPackages();
      checkSingleAccountDuplicate();
      if (parsedBatchAccounts && parsedBatchAccounts.length > 0) {
        const newAppObj = rawApps.find(a => a.id === appSelect.value);
        const isDisneyNew = isDisneyAppObj(newAppObj);
        const isNetflixNew = isNetflixAppObj(newAppObj);
        const isFlexibleNew = isFlexibleStockAppObj(newAppObj);
        const nextPkgId = "";
        const nextCount = isFlexibleNew ? 5 : 1;

        batchMasterConfig.package_id = nextPkgId;
        batchMasterConfig.screens_count = nextCount;
        batchMasterConfig.profiles = [];
        for (let i = 1; i <= nextCount; i++) {
          const defDev = isNetflixNew ? "" : (isDisneyNew ? "mobile" : (i <= 3 ? "mobile" : "tv"));
          const defPin = isDisneyNew ? generateScreenNumberPin(i, `จอ ${i}`) : "";
          batchMasterConfig.profiles.push({ name: `จอ ${i}`, pin: defPin, device_type: defDev });
        }
        parsedBatchAccounts.forEach(acc => {
          acc.package_id = nextPkgId;
          acc.profiles = JSON.parse(JSON.stringify(batchMasterConfig.profiles));
        });
        renderMultiAccountEditor();
      }
    });
  }

  // Button to add multi-account row manually
  const btnAddMulti = document.getElementById("btn-add-multi-row");
  if (btnAddMulti) {
    btnAddMulti.addEventListener("click", () => {
      haptic();
      addNewMultiAccountRow();
    });
  }

  // Package select change
  const pkgSelect = document.getElementById("acc-package-select");
  if (pkgSelect) {
    pkgSelect.addEventListener("change", () => {
      onStockFormPackageSelected(null);
    });
  }

  // Screens count input change
  const screensInput = document.getElementById("pkg-screens");
  if (screensInput) {
    screensInput.addEventListener("input", (e) => {
      renderScreensInputs(e.target.value);
    });
  }

  // Expiry datetime change & Custom Thai Datepicker trigger
  const expInput = document.getElementById("acc-expiry");
  const expTrigger = document.getElementById("acc-expiry-trigger");
  const expText = document.getElementById("acc-expiry-text");
  const autoCalcBtn = document.getElementById("expiry-auto-badge");

  if (expTrigger) {
    expTrigger.addEventListener("click", (e) => {
      e.preventDefault();
      openThaiDatePicker({
        inputEl: expInput,
        textEl: expText,
        title: "📆 เลือกวันหมดอายุบัญชี (พ.ศ.)"
      });
    });
  }

  if (expInput) {
    expInput.addEventListener("change", (e) => {
      if (e.target.value) {
        updateExpiryText(new Date(e.target.value));
        clearQuickDateActive();
      }
    });
    expInput.addEventListener("input", (e) => {
      if (e.target.value) {
        updateExpiryText(new Date(e.target.value));
        clearQuickDateActive();
      }
    });
  }

  // Quick date buttons
  document.querySelectorAll(".quick-date-btn").forEach(btn => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      haptic();
      const days = parseInt(btn.dataset.days, 10);
      if (!isNaN(days)) {
        setDefaultExpiry(days);
        showToast(`📅 ตั้งวันหมดอายุ: +${days} วัน เรียบร้อยแล้ว`);
      }
    });
  });

  // Auto calculate expiry button
  if (autoCalcBtn) {
    autoCalcBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      haptic();
      const pkgSelect = document.getElementById("acc-package-select");
      const pkgId = pkgSelect ? pkgSelect.value : "";
      const pkg = rawPackages.find(p => p.id === pkgId);
      const days = pkg ? (pkg.days || getPackageDays(pkg.name, pkg.app_id)) : 30;
      setDefaultExpiry(days);
      showToast(`⚡ คำนวณวันหมดอายุอัตโนมัติ: +${days} วัน เรียบร้อยแล้ว`);
    });
  }

  // Live Duplicate Email Check & Quick Actions (Single Account Mode)
  const accEmailInput = document.getElementById("acc-email");
  if (accEmailInput) {
    accEmailInput.addEventListener("input", () => checkSingleAccountDuplicate());
    accEmailInput.addEventListener("change", () => checkSingleAccountDuplicate());
    accEmailInput.addEventListener("paste", () => setTimeout(() => checkSingleAccountDuplicate({ showToastOnDup: true }), 40));
  }
  const accPasswordInput = document.getElementById("acc-password");
  if (accPasswordInput) {
    accPasswordInput.addEventListener("input", () => checkSingleAccountDuplicate());
    accPasswordInput.addEventListener("change", () => checkSingleAccountDuplicate());
  }
  const accScreensContainerEl = document.getElementById("acc-screens-container");
  if (accScreensContainerEl) {
    accScreensContainerEl.addEventListener("input", () => checkSingleAccountDuplicate());
    accScreensContainerEl.addEventListener("change", () => checkSingleAccountDuplicate());
  }
  const btnDupViewExisting = document.getElementById("btn-dup-view-existing");
  if (btnDupViewExisting) {
    btnDupViewExisting.addEventListener("click", viewExistingDuplicateAccountInStock);
  }
  const btnQuickUpdateDupPw = document.getElementById("btn-quick-update-dup-password");
  if (btnQuickUpdateDupPw) {
    btnQuickUpdateDupPw.addEventListener("click", quickUpdateDuplicateAccountPassword);
  }
  const btnQuickAddDupProf = document.getElementById("btn-quick-add-dup-profile");
  if (btnQuickAddDupProf) {
    btnQuickAddDupProf.addEventListener("click", quickAddDuplicateProfile);
  }

  // Random password button
  const randomPwBtn = document.getElementById("btn-random-password-form");
  if (randomPwBtn) {
    randomPwBtn.addEventListener("click", () => {
      haptic();
      const pw = generateRandomPassword();
      const pwInput = document.getElementById("acc-password");
      if (pwInput) pwInput.value = pw;
      navigator.clipboard.writeText(pw).catch(() => {});
      showToast(`🎲 สุ่มรหัสใหม่ (${pw}) และคัดลอกแล้ว!`);
    });
  }

  // Copy email & password buttons
  const copyEmailBtn = document.getElementById("btn-copy-acc-email");
  if (copyEmailBtn) {
    copyEmailBtn.addEventListener("click", () => {
      const email = document.getElementById("acc-email")?.value;
      if (email) {
        navigator.clipboard.writeText(email).catch(() => {});
        showToast("📋 คัดลอกอีเมลแล้ว!");
      }
    });
  }
  const copyPwBtn = document.getElementById("btn-copy-acc-password");
  if (copyPwBtn) {
    copyPwBtn.addEventListener("click", () => {
      const pw = document.getElementById("acc-password")?.value;
      if (pw) {
        navigator.clipboard.writeText(pw).catch(() => {});
        showToast("📋 คัดลอกรหัสผ่านแล้ว!");
      }
    });
  }

  // OTP chips
  document.querySelectorAll(".otp-chip-btn").forEach(chip => {
    chip.addEventListener("click", () => {
      haptic();
      const url = chip.dataset.url;
      const otpInput = document.getElementById("acc-otp-link");
      if (otpInput && url) {
        otpInput.value = url;
        showToast(`🌐 เลือกลิงก์ OTP: ${url}`);
      }
    });
  });

  // Quick PIN buttons above screens container (Single-Account Mode)
  const btnSeqPinAllForm = document.getElementById("btn-seq-pin-all-form");
  if (btnSeqPinAllForm) {
    btnSeqPinAllForm.addEventListener("click", () => {
      haptic();
      const cards = document.querySelectorAll("#acc-screens-container .prem-screen-card");
      if (!cards.length) return;
      const samplePins = [];
      cards.forEach((card, idx) => {
        const profName = card.querySelector(".acc-profile-input")?.value || `จอ ${idx + 1}`;
        const pinInput = card.querySelector(".acc-pin-input");
        const seqPin = generateScreenNumberPin(idx + 1, profName);
        if (pinInput) pinInput.value = seqPin;
        if (samplePins.length < 3) samplePins.push(seqPin);
      });
      showToast(`🔢 สร้าง PIN ประจำจออัตโนมัติ (${samplePins.join(", ")}${cards.length > 3 ? ", ..." : ""}) เรียบร้อย!`);
    });
  }

  const btnRandomPinAllForm = document.getElementById("btn-random-pin-all-form");
  if (btnRandomPinAllForm) {
    btnRandomPinAllForm.addEventListener("click", () => {
      haptic();
      const pinInputs = document.querySelectorAll("#acc-screens-container .acc-pin-input");
      if (!pinInputs.length) return;
      pinInputs.forEach(inp => { inp.value = generateRandomPin(); });
      showToast(`🎲 สุ่มรหัส PIN 4 หลักให้ทั้ง ${pinInputs.length} จอเรียบร้อย!`);
    });
  }

  const btnClearPinAllForm = document.getElementById("btn-clear-pin-all-form");
  if (btnClearPinAllForm) {
    btnClearPinAllForm.addEventListener("click", () => {
      haptic();
      const pinInputs = document.querySelectorAll("#acc-screens-container .acc-pin-input");
      pinInputs.forEach(inp => { inp.value = ""; });
      showToast("🧹 ล้างรหัส PIN ทุกจอเรียบร้อย");
    });
  }

  // Event delegation for per-screen sequential PIN & random PIN inside screens container
  const screensContainer = document.getElementById("acc-screens-container");
  if (screensContainer) {
    screensContainer.addEventListener("click", (e) => {
      const seqBtn = e.target.closest(".btn-seq-pin-mini");
      if (seqBtn) {
        haptic();
        const card = seqBtn.closest(".prem-screen-card");
        const pinInput = card?.querySelector(".acc-pin-input");
        const profInput = card?.querySelector(".acc-profile-input");
        const screenIdx = parseInt(seqBtn.dataset.screenIdx, 10) || 1;
        if (pinInput) {
          const seqPin = generateScreenNumberPin(screenIdx, profInput?.value || "");
          pinInput.value = seqPin;
          showToast(`🔢 ตั้ง PIN ประจำจอ: ${seqPin}`);
        }
        return;
      }

      const pinBtn = e.target.closest(".btn-random-pin-mini");
      if (pinBtn) {
        haptic();
        const pinInput = pinBtn.closest(".prem-screen-card")?.querySelector(".acc-pin-input");
        if (pinInput) {
          const newPin = generateRandomPin();
          pinInput.value = newPin;
          showToast(`🎲 สุ่ม PIN: ${newPin}`);
        }
      }
    });
  }

  // Submit button
  const submitBtn = document.getElementById("btn-submit-account");
  if (submitBtn) {
    submitBtn.addEventListener("click", submitAccountForm);
  }
}

// ============================================================================
// 🔍 View Mode Switcher (Stock Feed vs Customer Bindings & Troubleshooting)
// ============================================================================

function switchView(viewName) {
  haptic();
  currentView = viewName;

  const tabStock = document.getElementById("tab-btn-stock");
  const tabBindings = document.getElementById("tab-btn-bindings");
  const secStock = document.getElementById("section-stock-view");
  const secBindings = document.getElementById("section-bindings-view");
  const searchInput = document.getElementById("search-input");
  const searchClear = document.getElementById("search-clear");

  if (viewName === "bindings") {
    if (tabStock) tabStock.classList.remove("active");
    if (tabBindings) tabBindings.classList.add("active");
    if (secStock) secStock.style.display = "none";
    if (secBindings) secBindings.style.display = "block";

    if (searchInput) {
      searchInput.placeholder = "ค้นหาชื่อลูกค้า, #ID จอ, อีเมล, แอป, รหัส...";
      searchInput.value = bindingSearchQuery;
      if (searchClear) searchClear.style.display = bindingSearchQuery ? "block" : "none";
    }

    // Only render if not already rendered or if data was changed (dirty)
    if (!hasRenderedBindingsFeed || bindingsFeedDirty || bindingSearchQuery) {
      renderBindingsFeed();
      hasRenderedBindingsFeed = true;
      bindingsFeedDirty = false;
    } else {
      renderSearchFacetsBar("", {});
    }
    updateBindingMetrics();
    renderBindingAppFilterChips();
  } else {
    if (tabStock) tabStock.classList.add("active");
    if (tabBindings) tabBindings.classList.remove("active");
    if (secStock) secStock.style.display = "block";
    if (secBindings) secBindings.style.display = "none";

    if (searchInput) {
      searchInput.placeholder = "ค้นหา #ID จอ, อีเมล, รหัส, PIN, แอป...";
      searchInput.value = searchQuery;
      if (searchClear) searchClear.style.display = searchQuery ? "block" : "none";
    }

    // Only render if not already rendered or if data was changed (dirty)
    if (!hasRenderedStockFeed || stockFeedDirty || searchQuery) {
      renderStockFeed();
      hasRenderedStockFeed = true;
      stockFeedDirty = false;
    } else {
      renderSearchFacetsBar("", {});
    }
    updateMetrics();
  }

  const scrollTopBtn = document.getElementById("btn-scroll-to-top");
  if (scrollTopBtn) {
    scrollTopBtn.classList.toggle("in-bindings-view", viewName === "bindings");
  }

  updateTabBadges();
}

function updateTabBadges(totalScreens = null) {
  if (totalScreens === null) {
    totalScreens = 0;
    Object.values(appGroups).forEach(g => {
      totalScreens += g.totalScreens;
    });
  }

  const stockBadge = document.getElementById("tab-badge-stock");
  if (stockBadge) stockBadge.textContent = `${totalScreens.toLocaleString()} จอ`;

  const bindBadge = document.getElementById("tab-badge-bindings");
  if (bindBadge) bindBadge.textContent = `${rawBindings.length.toLocaleString()} สิทธิ์`;
}

function resolveCanonicalAppKey(primaryName = "", fallbackName = "") {
  const rawLower = `${primaryName || ""} ${fallbackName || ""}`.toLowerCase();
  const s = rawLower.replace(/[^a-z0-9]/g, "");
  if (!s && !rawLower.trim()) return "other";
  if (s.includes("netflix")) return "netflix";
  if (s.includes("mono")) return "monomax";
  if (s.includes("hbo") || s.includes("max")) return "hbo";
  if (s.includes("bilibili") || s.includes("bili")) return "bilibili";
  if (s.includes("wetv")) return "wetv";
  if (s.includes("iqiyi") || /\biq\b/.test(rawLower) || rawLower.includes("อ้ายฉีอี้")) return "iqiyi";
  if (s.includes("canva")) return "canva";
  if (s.includes("youku")) return "youku";
  if (s.includes("oned")) return "oned";
  if (s.includes("gaga")) return "gagaoolala";
  if (s.includes("disney") || s.includes("hotstar")) return "disney";
  if (s.includes("prime") || s.includes("amazon")) return "prime";
  if (s.includes("viu")) return "viu";
  if (s.includes("youtube")) return "youtube";
  if (s.includes("spotify")) return "spotify";
  return s || rawLower.trim();
}

function getCanonicalAppDisplayLabel(appKey, fallbackLabel = "") {
  const dbMatch = (rawApps || []).find(a => resolveCanonicalAppKey(a.display_name, a.name) === appKey);
  if (dbMatch) return cleanAppDisplayName(dbMatch.display_name || dbMatch.name);
  const presetLabels = {
    netflix: "Netflix UHD 4K",
    disney: "Disney+ Hotstar",
    wetv: "WeTV VIP",
    iqiyi: "IQIYI",
    prime: "Prime Video",
    hbo: "HBO Go / MAX",
    viu: "Viu",
    bilibili: "Bilibili",
    canva: "Canva Pro",
    youku: "YOUKU",
    monomax: "MonoMax",
    oned: "ONE D",
    gagaoolala: "GagaOOLala",
    youtube: "YouTube",
    spotify: "Spotify",
    other: "อื่นๆ"
  };
  return presetLabels[appKey] || cleanAppDisplayName(fallbackLabel || appKey || "อื่นๆ");
}

function doesBindingMatchStatusFilter(b, filterKey, now) {
  const expDate = b.expiry_date ? new Date(b.expiry_date) : null;
  const diff = expDate ? (expDate.getTime() - now.getTime()) : null;

  if (filterKey === "active") {
    return !(b._isReverted || (diff !== null && diff <= 0));
  } else if (filterKey === "expired") {
    return !(b._isReverted || diff === null || diff > 0 || isCustExpiredMasterActive(b, now));
  } else if (filterKey === "cust-expired-master-active") {
    return !b._isReverted && isCustExpiredMasterActive(b, now);
  } else if (filterKey === "master-expiring-before-cust") {
    return !b._isReverted && isMasterExpiringBeforeCust(b);
  } else if (filterKey === "today") {
    if (b._isReverted || !expDate) return false;
    const isSameDay = expDate.getFullYear() === now.getFullYear() &&
      expDate.getMonth() === now.getMonth() &&
      expDate.getDate() === now.getDate();
    return isSameDay || (diff > 0 && diff <= 24 * 60 * 60 * 1000);
  } else if (filterKey === "expiring") {
    return !(b._isReverted || diff === null || diff <= 0 || diff > 3 * 24 * 60 * 60 * 1000);
  } else if (filterKey === "reverted") {
    return Boolean(b._isReverted);
  }
  return true;
}

function toLocalDateKey(dateOrStr) {
  if (!dateOrStr) return "";
  const d = typeof dateOrStr === "string" ? new Date(dateOrStr) : dateOrStr;
  if (!d || isNaN(d.getTime())) return "";
  const pad = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function buildDateSearchTokens(dateOrStr) {
  if (!dateOrStr) return "";
  const d = typeof dateOrStr === "string" ? new Date(dateOrStr) : dateOrStr;
  if (!d || isNaN(d.getTime())) return "";
  const shortMonths = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  const fullMonths = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
  const day = d.getDate();
  const dd = String(day).padStart(2, "0");
  const monthNum = d.getMonth() + 1;
  const mm = String(monthNum).padStart(2, "0");
  const ce = d.getFullYear();
  const be = ce + 543;
  const sm = shortMonths[d.getMonth()];
  const fm = fullMonths[d.getMonth()];
  return [
    `${day} ${sm} ${be}`,
    `${dd} ${sm} ${be}`,
    `${day} ${fm} ${be}`,
    `${day}/${monthNum}/${be}`,
    `${dd}/${mm}/${be}`,
    `${day}/${monthNum}/${ce}`,
    `${dd}/${mm}/${ce}`,
    `${day}/${monthNum}`,
    `${dd}/${mm}`,
    `${ce}-${mm}-${dd}`
  ].join(" ").toLowerCase();
}

function formatDateKeyThaiShort(dateKey) {
  if (!dateKey) return "";
  const parts = String(dateKey).split("-").map(Number);
  if (parts.length !== 3) return dateKey;
  return formatDateThaiShort(new Date(parts[0], parts[1] - 1, parts[2]));
}

function doesBindingMatchDateFilter(b, now = new Date()) {
  if (bindingDateMode === "none") return true;
  const key = bindingDateTarget === "master" ? b._masterExpiryKey : b._custExpiryKey;
  if (!key) return false;

  if (bindingDateMode === "exact") {
    return key === bindingDateExactKey;
  }

  const todayKey = toLocalDateKey(now);
  if (bindingDateMode === "today") {
    return key === todayKey;
  }
  if (bindingDateMode === "tomorrow") {
    const tm = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    return key === toLocalDateKey(tm);
  }
  if (bindingDateMode === "3days" || bindingDateMode === "7days") {
    const span = bindingDateMode === "3days" ? 3 : 7;
    const endDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + span);
    const endKey = toLocalDateKey(endDate);
    return key >= todayKey && key <= endKey;
  }
  return true;
}

function syncBindingDateFilterUI() {
  const seg = document.getElementById("binding-date-target-seg");
  if (seg) {
    seg.querySelectorAll(".bind-date-target-btn").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.dateTarget === bindingDateTarget);
    });
  }

  const presetsEl = document.getElementById("binding-date-presets");
  if (presetsEl) {
    presetsEl.querySelectorAll(".bind-date-preset-btn").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.datePreset === bindingDateMode);
    });
  }

  const pickBtn = document.getElementById("btn-binding-date-pick");
  const pickLabel = document.getElementById("binding-date-pick-label");
  const clearBtn = document.getElementById("btn-binding-date-clear");
  const isActive = bindingDateMode !== "none";

  if (pickBtn) pickBtn.classList.toggle("active", isActive);
  if (clearBtn) clearBtn.style.display = isActive ? "inline-flex" : "none";

  if (pickLabel) {
    if (bindingDateMode === "exact" && bindingDateExactKey) {
      pickLabel.textContent = formatDateKeyThaiShort(bindingDateExactKey);
    } else if (bindingDateMode === "today") {
      pickLabel.textContent = `วันนี้ (${formatDateThaiShort(new Date())})`;
    } else if (bindingDateMode === "tomorrow") {
      const tm = new Date();
      tm.setDate(tm.getDate() + 1);
      pickLabel.textContent = `พรุ่งนี้ (${formatDateThaiShort(tm)})`;
    } else if (bindingDateMode === "3days") {
      pickLabel.textContent = "ภายใน 3 วัน";
    } else if (bindingDateMode === "7days") {
      pickLabel.textContent = "ภายใน 7 วัน";
    } else {
      pickLabel.textContent = "เลือกวันที่หมดอายุ...";
    }
  }
}

function setBindingDateTarget(target) {
  bindingDateTarget = target === "customer" ? "customer" : "master";
  bindingsRenderLimit = 50;
  syncBindingDateFilterUI();
  renderBindingAppFilterChips();
  renderBindingsFeed();
}

function setBindingDateFilter(mode, exactKey = "") {
  bindingDateMode = mode || "none";
  bindingDateExactKey = mode === "exact" ? (exactKey || "") : "";
  bindingsRenderLimit = 50;
  syncBindingDateFilterUI();
  renderBindingAppFilterChips();
  renderBindingsFeed();
}

function setBindingAppFilter(appKey) {
  bindingAppFilter = appKey || "all";
  bindingsRenderLimit = 50;
  updateBindingMetrics();
  renderBindingAppFilterChips();
  renderBindingsFeed();
}

function renderBindingAppFilterChips() {
  const container = document.getElementById("binding-app-filter-chips");
  const resetBtn = document.getElementById("btn-reset-binding-app-filter");
  if (!container) return;

  if (resetBtn) {
    resetBtn.style.display = bindingAppFilter !== "all" ? "inline-flex" : "none";
  }

  const now = new Date();
  const appStatsMap = new Map();
  let statusTotalCount = 0;

  (rawBindings || []).forEach(b => {
    const key = b._appKey || resolveCanonicalAppKey(b.app_name || "");
    if (!appStatsMap.has(key)) {
      appStatsMap.set(key, {
        key,
        label: b._appLabel || getCanonicalAppDisplayLabel(key, b.app_name || ""),
        totalCount: 0,
        statusCount: 0
      });
    }
    const stat = appStatsMap.get(key);
    stat.totalCount++;
    if (doesBindingMatchStatusFilter(b, bindingFilter, now) && doesBindingMatchDateFilter(b, now)) {
      stat.statusCount++;
      statusTotalCount++;
    }
  });

  // Also ensure any known app from rawApps with 0 bindings isn't cluttering unless it has bindings
  const appItems = Array.from(appStatsMap.values()).sort((a, b) => {
    if (b.statusCount !== a.statusCount) return b.statusCount - a.statusCount;
    if (b.totalCount !== a.totalCount) return b.totalCount - a.totalCount;
    return a.label.localeCompare(b.label, "th");
  });

  // Reset to "all" if selected key no longer exists in loaded data
  if (bindingAppFilter !== "all" && !appStatsMap.has(bindingAppFilter)) {
    bindingAppFilter = "all";
    if (resetBtn) resetBtn.style.display = "none";
  }

  let html = `
    <button type="button" class="bind-app-chip ${bindingAppFilter === 'all' ? 'active' : ''}" data-app-key="all">
      <span>🌐</span>
      <span>ทุกแอป</span>
      <span class="bind-app-chip-count">${statusTotalCount.toLocaleString()}</span>
    </button>
  `;

  appItems.forEach(item => {
    const isActive = bindingAppFilter === item.key;
    const theme = getAppTheme(item.label, item.key);
    html += `
      <button type="button"
        class="bind-app-chip ${isActive ? 'active' : ''} ${item.statusCount === 0 ? 'is-empty' : ''}"
        data-app-key="${escapeHtml(item.key)}"
        style="--bind-app-color: ${theme.color}; --bind-app-grad: ${theme.gradient};"
        title="กรองสิทธิ์เฉพาะ ${escapeHtml(item.label)} (${item.statusCount.toLocaleString()} รายการในตัวกรองปัจจุบัน / ทั้งหมด ${item.totalCount.toLocaleString()} รายการ)">
        ${getAppLogoHtml(item.label, "sm", theme)}
        <span>${escapeHtml(item.label)}</span>
        <span class="bind-app-chip-count">${item.statusCount.toLocaleString()}</span>
      </button>
    `;
  });

  container.innerHTML = html;
}

function setBindingFilter(filterKey) {
  bindingFilter = filterKey;
  bindingsRenderLimit = 50;

  // Sync interactive metric cards
  const metricCards = document.querySelectorAll(".interactive-metric");
  metricCards.forEach(c => {
    c.classList.toggle("active", c.dataset.filter === filterKey);
  });

  // Sync filter chips
  const chips = document.querySelectorAll(".bind-filter-chip");
  chips.forEach(c => {
    c.classList.toggle("active", c.dataset.filter === filterKey);
  });

  renderBindingAppFilterChips();
  renderBindingsFeed();
}

function updateBindingMetrics() {
  const totalEl = document.getElementById("stat-bind-total");
  const activeEl = document.getElementById("stat-bind-active");
  const expEl = document.getElementById("stat-bind-expiring");
  const revEl = document.getElementById("stat-bind-reverted");

  let total = 0;
  let active = 0;
  let expiring = 0;
  let reverted = 0;

  if (bindingAppFilter === "all") {
    total = cachedBindingMetrics.total || (rawBindings ? rawBindings.length : 0);
    active = cachedBindingMetrics.active || 0;
    expiring = cachedBindingMetrics.expiring || 0;
    reverted = cachedBindingMetrics.reverted || 0;
  } else {
    (rawBindings || []).forEach(b => {
      if (b._appKey !== bindingAppFilter) return;
      total++;
      if (b._isReverted) {
        reverted++;
      } else if (!b._isExpired) {
        active++;
        if (b._isExpiringSoon) expiring++;
      }
    });
  }

  if (totalEl) totalEl.textContent = total.toLocaleString();
  if (activeEl) activeEl.textContent = active.toLocaleString();
  if (expEl) expEl.textContent = expiring.toLocaleString();
  if (revEl) revEl.textContent = reverted.toLocaleString();

  const searchBadge = document.getElementById("binding-search-badge");
  if (searchBadge) {
    if (bindingAppFilter === "all") {
      searchBadge.textContent = `⚡ สด • ${total.toLocaleString()} สิทธิ์`;
    } else {
      const appLabel = getCanonicalAppDisplayLabel(bindingAppFilter);
      searchBadge.textContent = `🎬 ${appLabel} • ${total.toLocaleString()} สิทธิ์`;
    }
  }
}

// ----------------------------------------------------------------------------
// 📋 Data Extractor: Combines Linked Account & Raw Account Data (Memoized)
// ----------------------------------------------------------------------------
function extractBindingDetails(b, linkedAccount) {
  if (!linkedAccount && b && b.account_id) {
    linkedAccount = accountsByIdMap.get(b.account_id) || null;
  }

  if (b && b._details && (!linkedAccount || b._linkedAccRef === linkedAccount)) {
    return b._details;
  }

  let email = linkedAccount ? (linkedAccount.email || "") : "";
  let password = linkedAccount ? (linkedAccount.password || "") : "";
  let profileName = linkedAccount ? (linkedAccount.profile_name || "") : "";
  let pinCode = linkedAccount ? (linkedAccount.pin_code || "") : "";
  let displayId = linkedAccount ? (linkedAccount.display_id || "") : "";
  let deviceType = (b && b.device_type) ? b.device_type : (linkedAccount ? linkedAccount.device_type : "สมาร์ททีวี / มือถือ");

  const raw = (b && b.raw_account_data) ? b.raw_account_data : "";

  if (!email && raw) {
    const m = raw.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/i) ||
      raw.match(/(?:Mail|เมล|email|เบอร์)[:\s\t\-]+([^\s\n\r]+)/i);
    if (m) email = (m[1] || m[0]).trim();
  }

  if (!password && raw) {
    const m = raw.match(/(?:รหัสผ่าน|พาส|พาสเวิร์ด|password|pass|พินเมล)[:\s\t\-]+([^\s\n\r]+)/i);
    if (m) password = m[1].trim();
  }

  if (!profileName && raw) {
    const m = raw.match(/(?:โปรไฟล์|เข้า\s*จอ|จอหมายเลข|จอ)[:\s\t\-]*([^\s\n\r]+)/i);
    if (m) {
      const val = m[1].trim();
      profileName = val.startsWith("จอ") ? val : `จอ ${val}`;
    }
  }

  if (!pinCode && raw) {
    const m = raw.match(/(?:PIN|พิน|รหัส PIN)[:\s\t\-]+(\d{4,6})/i);
    if (m) pinCode = m[1].trim();
  }

  if (!displayId && raw) {
    const m = raw.match(/(?:ID\s*(?:จอ|ฌอ)|ID)[:\s\t\-]*#?(\d+)/i);
    if (m) displayId = m[1].trim();
  }

  // OTP Link
  let otpUrl = (b && b.supplier_url) ? b.supplier_url : (linkedAccount ? linkedAccount.supplier_url : null);
  if (!otpUrl && raw) {
    const m = raw.match(/(https?:\/\/(?:code\.varinzxify\.com|abeslife\.com|[\w.-]+\.[a-z]{2,})(?:\/[^\s\n\r"'<>]*)?)/i);
    if (m) otpUrl = m[1].replace(/[),.;!]+$/, "").trim();
  }

  const details = { email, password, profileName, pinCode, displayId, deviceType, otpUrl };
  if (b) {
    b._details = details;
    b._linkedAccRef = linkedAccount;
  }
  return details;
}

// ----------------------------------------------------------------------------
// ⚡ High-Performance Preprocessor for Bindings (Pre-index + Cache)
// ----------------------------------------------------------------------------
function preprocessBindings() {
  if (!Array.isArray(rawBindings)) return;

  const now = new Date();
  const nowMs = now.getTime();
  let activeCount = 0;
  let expiringCount = 0;
  let revertedCount = 0;

  // 1. Process each binding
  rawBindings.forEach(b => {
    const linkedAcc = b.account_id ? accountsByIdMap.get(b.account_id) : null;
    const details = extractBindingDetails(b, linkedAcc);
    b._details = details;

    const isReverted = !!b.reverted;
    const expMs = b.expiry_date ? new Date(b.expiry_date).getTime() : 0;
    const isExpired = expMs ? (expMs <= nowMs) : false;
    const isExpiringSoon = !isReverted && !isExpired && expMs && ((expMs - nowMs) <= 3 * 24 * 3600 * 1000);
    const isActive = !isReverted && !isExpired;

    b._isReverted = isReverted;
    b._isExpired = isExpired;
    b._isExpiringSoon = isExpiringSoon;
    b._isActive = isActive;

    if (isReverted) {
      revertedCount++;
    } else if (isExpired) {
      // expired
    } else {
      activeCount++;
      if (isExpiringSoon) {
        expiringCount++;
      }
    }

    // Fast search string (precomputed lowercase)
    b._searchStr = [
      b.customer_name || "",
      b.app_name || "",
      b.package_name || "",
      b.raw_account_data || "",
      details.email || "",
      details.password || "",
      details.profileName || "",
      details.pinCode || "",
      details.displayId ? `#${details.displayId}` : "",
      details.displayId || ""
    ].join(" ").toLowerCase();

    // Group key for feed clustering & O(1) search/app-filter fields
    const app = (b.app_name || "").trim().toLowerCase();
    const linkedAppObj = linkedAcc && linkedAcc.app_id
      ? (rawApps || []).find(a => String(a.id) === String(linkedAcc.app_id))
      : null;
    const canonicalAppKey = resolveCanonicalAppKey(
      b.app_name || (linkedAppObj ? (linkedAppObj.display_name || linkedAppObj.name) : ""),
      linkedAppObj ? (linkedAppObj.name || linkedAppObj.display_name || "") : ""
    );
    b._appKey = canonicalAppKey;
    b._appLabel = getCanonicalAppDisplayLabel(canonicalAppKey, b.app_name || (linkedAppObj ? (linkedAppObj.display_name || linkedAppObj.name) : ""));

    // Pre-index Customer & Master Account expiry date keys and searchable Thai/numeric date tokens
    const masterAccForIdx = linkedAcc || getMasterAccountForBinding(b);
    b._custExpiryKey = toLocalDateKey(b.expiry_date);
    b._masterExpiryKey = toLocalDateKey(masterAccForIdx && masterAccForIdx.expiry_date);
    b._masterEmailKey = ((masterAccForIdx && masterAccForIdx.email) || details.email || "").trim().toLowerCase();
    b._dateSearchStr = [
      buildDateSearchTokens(b.expiry_date),
      buildDateSearchTokens(masterAccForIdx && masterAccForIdx.expiry_date)
    ].filter(Boolean).join(" ");

    const accId = b.account_id || "";
    const displayId = details.displayId ? String(details.displayId).trim().toLowerCase() : "";
    const profileName = details.profileName ? String(details.profileName).trim().toLowerCase() : "";
    const email = details.email ? String(details.email).trim().toLowerCase() : "";
    const pinLower = details.pinCode ? String(details.pinCode).trim().toLowerCase() : "";
    const custLower = (b.customer_name || "").trim().toLowerCase();

    b._displayIdLower = displayId;
    b._emailLower = email;
    b._passwordLower = (details.password || "").trim().toLowerCase();
    b._pinLower = pinLower;
    b._custLower = custLower;

    if (accId) {
      b._groupKey = `${app}:::acc_${accId}:::${profileName || displayId || 'single'}`;
    } else if (displayId) {
      b._groupKey = `${app}:::disp_${displayId}:::${profileName || 'single'}`;
    } else if (email && email !== '-') {
      b._groupKey = `${app}:::email_${email}:::${profileName || 'single'}`;
    } else {
      b._groupKey = `single_${b.id}`;
    }
  });

  cachedBindingMetrics = {
    total: rawBindings.length,
    active: activeCount,
    expiring: expiringCount,
    reverted: revertedCount
  };

  // 2. Pre-index co-sharers in DB for active/non-reverted bindings in O(M)
  bindingCoSharersMap.clear();

  const accGroupMap = new Map();
  const dispGroupMap = new Map();
  const emailProfileGroupMap = new Map();

  const activeBindings = rawBindings.filter(b => !b._isReverted);

  activeBindings.forEach(b => {
    const d = b._details;
    const bDisplayId = d.displayId ? String(d.displayId).toLowerCase().trim() : "";
    const bProfile = (d.profileName || "").toLowerCase().trim();
    const bEmail = (d.email || "").toLowerCase().trim();

    if (b.account_id) {
      const k = `${b.account_id}:::${bDisplayId || bProfile || 'all'}`;
      if (!accGroupMap.has(k)) accGroupMap.set(k, []);
      accGroupMap.get(k).push(b);
    }

    if (bDisplayId) {
      const k = `disp:::${bDisplayId}`;
      if (!dispGroupMap.has(k)) dispGroupMap.set(k, []);
      dispGroupMap.get(k).push(b);
    }

    if (bEmail && bEmail !== "-") {
      const k = `email:::${bEmail}:::${bProfile}`;
      if (!emailProfileGroupMap.has(k)) emailProfileGroupMap.set(k, []);
      emailProfileGroupMap.get(k).push(b);
    }
  });

  // Build co-sharers array for each active binding in O(1)
  activeBindings.forEach(b => {
    const d = b._details;
    const bDisplayId = d.displayId ? String(d.displayId).toLowerCase().trim() : "";
    const bProfile = (d.profileName || "").toLowerCase().trim();
    const bEmail = (d.email || "").toLowerCase().trim();

    const coSharersMap = new Map();

    if (b.account_id) {
      const k = `${b.account_id}:::${bDisplayId || bProfile || 'all'}`;
      const matches = accGroupMap.get(k);
      if (matches) {
        for (let i = 0; i < matches.length; i++) {
          if (matches[i].id !== b.id) coSharersMap.set(matches[i].id, matches[i]);
        }
      }
    }

    if (bDisplayId) {
      const k = `disp:::${bDisplayId}`;
      const matches = dispGroupMap.get(k);
      if (matches) {
        for (let i = 0; i < matches.length; i++) {
          if (matches[i].id !== b.id) coSharersMap.set(matches[i].id, matches[i]);
        }
      }
    }

    if (bEmail && bEmail !== "-") {
      const k = `email:::${bEmail}:::${bProfile}`;
      const matches = emailProfileGroupMap.get(k);
      if (matches) {
        const bIsLiveLinked = Boolean(b.account_id) && (!b.expiry_date || new Date(b.expiry_date).getTime() > Date.now());
        for (let i = 0; i < matches.length; i++) {
          const other = matches[i];
          if (other.id === b.id) continue;
          // Cycle isolation: never pair a live linked binding with an archived/unlinked expired binding from an older supplier cycle!
          const otherIsArchivedExpired = !other.account_id && Boolean(other.expiry_date && new Date(other.expiry_date).getTime() <= Date.now());
          const bIsArchivedExpired = !b.account_id && Boolean(b.expiry_date && new Date(b.expiry_date).getTime() <= Date.now());
          const otherIsLiveLinked = Boolean(other.account_id) && (!other.expiry_date || new Date(other.expiry_date).getTime() > Date.now());
          if ((bIsLiveLinked && otherIsArchivedExpired) || (bIsArchivedExpired && otherIsLiveLinked)) continue;
          coSharersMap.set(other.id, other);
        }
      }
    }

    if (coSharersMap.size > 0) {
      bindingCoSharersMap.set(b.id, Array.from(coSharersMap.values()));
    }
  });

  renderBindingAppFilterChips();
}

// ----------------------------------------------------------------------------
// 🎲 Random Customer Selector
// ----------------------------------------------------------------------------
function pickRandomCustomer() {
  haptic();
  if (!rawBindings || rawBindings.length === 0) {
    showToast("⚠️ ยังไม่มีข้อมูลการผูกสิทธิ์ในระบบ");
    return;
  }

  // Respect active app filter in Tab 2 when picking a random customer
  const appFilteredBase = bindingAppFilter !== "all"
    ? rawBindings.filter(b => b._appKey === bindingAppFilter)
    : rawBindings;

  // Prioritize active bindings with non-empty customer_name
  const activePool = appFilteredBase.filter(b => !b.reverted && b.customer_name && b.customer_name.trim() !== "");
  const pool = activePool.length > 0 ? activePool : appFilteredBase.filter(b => b.customer_name && b.customer_name.trim() !== "");

  if (pool.length === 0) {
    showToast(bindingAppFilter !== "all"
      ? `⚠️ ไม่พบชื่อลูกค้าในแอป ${getCanonicalAppDisplayLabel(bindingAppFilter)}`
      : "⚠️ ไม่พบชื่อลูกค้าในรายการผูกสิทธิ์");
    return;
  }

  const randomBinding = pool[Math.floor(Math.random() * pool.length)];
  const name = randomBinding.customer_name.trim();

  bindingSearchQuery = name.toLowerCase();

  const topSearch = document.getElementById("search-input");
  const topClear = document.getElementById("search-clear");
  if (topSearch) {
    topSearch.value = name;
    if (topClear) topClear.style.display = "block";
    topSearch.classList.add("parser-success-flash");
    setTimeout(() => topSearch.classList.remove("parser-success-flash"), 800);
  }

  renderBindingsFeed();
  showToast(`🎲 สุ่มลูกค้า: คุณ ${name} (${randomBinding.app_name || ''})`);

  // Scroll smoothly to feed
  const feed = document.getElementById("bindings-feed");
  if (feed) {
    feed.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

// ----------------------------------------------------------------------------
// 👥 Co-Sharing Profile Detection & Helpers
// ----------------------------------------------------------------------------

function getBindingProfileGroupKey(b) {
  if (b && b._groupKey) return b._groupKey;
  const linkedAcc = b.account_id ? (accountsByIdMap.get(b.account_id) || null) : null;
  const details = extractBindingDetails(b, linkedAcc);
  const app = (b.app_name || "").trim().toLowerCase();
  const accId = b.account_id || "";
  const displayId = details.displayId ? String(details.displayId).trim().toLowerCase() : "";
  const profileName = details.profileName ? String(details.profileName).trim().toLowerCase() : "";
  const email = details.email ? String(details.email).trim().toLowerCase() : "";

  let key;
  if (accId) {
    key = `${app}:::acc_${accId}:::${profileName || displayId || 'single'}`;
  } else if (displayId) {
    key = `${app}:::disp_${displayId}:::${profileName || 'single'}`;
  } else if (email && email !== '-') {
    key = `${app}:::email_${email}:::${profileName || 'single'}`;
  } else {
    key = `single_${b.id}`;
  }
  if (b) b._groupKey = key;
  return key;
}

function getBindingCoSharersInDb(b) {
  if (!b || b.reverted || !rawBindings) return [];
  return bindingCoSharersMap.get(b.id) || [];
}

// ----------------------------------------------------------------------------
// ⏰ Expiry Tracker & Master Account Relationship Helpers
// ----------------------------------------------------------------------------

function getMasterAccountForBinding(bindObj) {
  if (!bindObj) return null;
  if (bindObj.account_id && accountsByIdMap.has(bindObj.account_id)) {
    return accountsByIdMap.get(bindObj.account_id);
  }
  const details = bindObj._details || extractBindingDetails(bindObj);
  const emailVal = (details.email || "").toLowerCase().trim();
  const appNameLower = (bindObj.app_name || "").toLowerCase().trim();
  if (emailVal && emailVal !== "-" && emailVal.includes("@")) {
    const bindExpMs = bindObj.expiry_date ? new Date(bindObj.expiry_date).getTime() : NaN;
    const found = allAccountsList.find(a => {
      const aEmail = (a.email || "").toLowerCase().trim();
      const aApp = (a.app_name || "").toLowerCase().trim();
      if (aEmail !== emailVal || (appNameLower && aApp !== appNameLower)) return false;
      // Cycle isolation: never link an old expired binding to a brand-new recycled account created AFTER that binding expired!
      if (!bindObj.account_id && Number.isFinite(bindExpMs) && a.created_at) {
        const accCreatedMs = new Date(a.created_at).getTime();
        if (Number.isFinite(accCreatedMs) && accCreatedMs > bindExpMs) return false;
      }
      return true;
    });
    if (found) return found;
  }
  return null;
}

function isCustExpiredMasterActive(bindObj, now = new Date()) {
  if (!bindObj || !bindObj.expiry_date) return false;
  const custExp = new Date(bindObj.expiry_date);
  if (isNaN(custExp.getTime())) return false;
  if (custExp - now > 0) return false; // Customer has not expired yet

  const masterAcc = getMasterAccountForBinding(bindObj);
  if (!masterAcc || !masterAcc.expiry_date) return false;

  const masterExp = new Date(masterAcc.expiry_date);
  if (isNaN(masterExp.getTime())) return false;
  if (masterExp <= now) return false; // Master Account must still be active

  // Same calendar day check
  const isSameDay = masterExp.getFullYear() === custExp.getFullYear() &&
    masterExp.getMonth() === custExp.getMonth() &&
    masterExp.getDate() === custExp.getDate();
  if (isSameDay) return false;

  const diffDays = Math.round((masterExp.getTime() - custExp.getTime()) / (1000 * 60 * 60 * 24));
  return diffDays > 2;
}

function isMasterExpiringBeforeCust(bindObj) {
  if (!bindObj || !bindObj.expiry_date) return false;
  const masterAcc = getMasterAccountForBinding(bindObj);
  if (masterAcc && masterAcc.expiry_date) {
    const masterExp = new Date(masterAcc.expiry_date);
    const custExp = new Date(bindObj.expiry_date);
    if (!isNaN(masterExp.getTime()) && !isNaN(custExp.getTime())) {
      return masterExp < custExp;
    }
  }
  return false;
}

function getExpiryDiffMs(bindObj) {
  const masterAcc = getMasterAccountForBinding(bindObj);
  if (!masterAcc || !masterAcc.expiry_date || !bindObj.expiry_date) return -1;
  const masterExp = new Date(masterAcc.expiry_date).getTime();
  const custExp = new Date(bindObj.expiry_date).getTime();
  if (isNaN(masterExp) || isNaN(custExp)) return -1;
  return Math.abs(masterExp - custExp);
}

function createBindingCardElement(b, now, memberIndex = -1, totalMembers = 1, coSharersInDb = []) {
  const linkedAcc = b.account_id ? (accountsByIdMap.get(b.account_id) || null) : null;
  const details = extractBindingDetails(b, linkedAcc);
  const appTheme = getAppTheme(b.app_name || "");

  // Expiry calculation
  let expiryDisplay = "ไม่ระบุวันหมดอายุ";
  let countdownHtml = "";
  let statusClass = "active";
  let statusLabel = "🟢 กำลังใช้งาน";
  let statusColor = "#3ecf8e";

  if (b.reverted) {
    statusClass = "reverted";
    statusLabel = "⚪ ดีดคืนสต็อกแล้ว";
    statusColor = "#94a3b8";
  } else if (b.expiry_date) {
    const expDate = new Date(b.expiry_date);
    if (!isNaN(expDate.getTime())) {
      const diffMs = expDate.getTime() - now.getTime();
      const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
      const diffHours = Math.ceil(diffMs / (1000 * 60 * 60));

      expiryDisplay = formatDateThai(expDate);

      if (diffMs <= 0) {
        const expiredDays = Math.floor(Math.abs(diffMs) / (1000 * 60 * 60 * 24));
        statusClass = "expired";
        statusLabel = "🔴 หมดอายุแล้ว";
        statusColor = "#f87171";
        countdownHtml = expiredDays > 0
          ? `<span class="binding-countdown danger">🔴 หมดอายุแล้ว (${expiredDays} วันที่แล้ว)</span>`
          : `<span class="binding-countdown danger">🔴 หมดอายุแล้ว</span>`;
      } else if (diffHours <= 72) {
        statusClass = "expired";
        statusLabel = `⏰ เหลืออีก ${diffHours} ชม.`;
        statusColor = "#fb923c";
        countdownHtml = `<span class="binding-countdown warning">⚠️ เหลืออีก ${diffHours} ชม.</span>`;
      } else {
        statusClass = "active";
        statusLabel = `🟢 เหลือ ${diffDays} วัน`;
        statusColor = "#3ecf8e";
        countdownHtml = `<span class="binding-countdown safe">⏳ เหลืออีก ${diffDays} วัน</span>`;
      }
    }
  }

  const createdDisplay = b.created_at ? formatDateThai(new Date(b.created_at)) : "-";
  const customerInitial = (b.customer_name || "C").trim().charAt(0).toUpperCase();
  const customerWebappUrl = `https://rangoo-liff-app.vercel.app/c/?c=${encodeURIComponent(b.customer_name || '')}`;

  // Master Account Expiry Comparison & Separate Editor
  const masterAcc = getMasterAccountForBinding(b);
  let masterExpiryComparisonHtml = "";
  if (masterAcc) {
    const hasMasterExp = !!masterAcc.expiry_date;
    const masterExpDate = hasMasterExp ? new Date(masterAcc.expiry_date) : null;
    const isMasterExpValid = masterExpDate && !isNaN(masterExpDate.getTime());
    const custExpDate = b.expiry_date ? new Date(b.expiry_date) : null;

    let masterRemainingText = "";
    let masterRemainingColor = "#34d399";
    let masterExpDisplay = isMasterExpValid ? formatDateThai(masterExpDate) : "(ยังไม่กำหนด)";

    if (isMasterExpValid) {
      const diffMs = masterExpDate.getTime() - now.getTime();
      const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
      if (diffDays > 0) {
        masterRemainingText = `(เหลือ ${diffDays} วัน)`;
        if (diffDays <= 3) masterRemainingColor = "#f87171";
        else if (diffDays <= 7) masterRemainingColor = "#fbbf24";
      } else {
        masterRemainingText = `(หมดอายุแล้ว)`;
        masterRemainingColor = "#f87171";
      }
    }

    let diffCalloutHtml = "";
    if (custExpDate && !isNaN(custExpDate.getTime()) && isMasterExpValid) {
      const diffCustMs = masterExpDate.getTime() - custExpDate.getTime();
      const diffCustDays = Math.round(Math.abs(diffCustMs) / (1000 * 60 * 60 * 24));
      if (masterExpDate < custExpDate) {
        diffCalloutHtml = `
          <div class="prem-expiry-diff-callout callout-warning" title="บัญชีหลักจะหมดก่อนลูกค้า ${diffCustDays} วัน">
            <span>⚠️</span><span>บัญชีหลักจะหมดก่อนลูกค้า <b>(${diffCustDays} วัน)</b></span>
          </div>
        `;
      } else if (diffCustDays > 2) {
        diffCalloutHtml = `
          <div class="prem-expiry-diff-callout callout-purple" title="บัญชีหลักมีวันหมดอายุมากกว่าลูกค้า (ต่างกัน ${diffCustDays} วัน)">
            <span>🟣</span><span>บัญชีหลักเหลือมากกว่าลูกค้า <b>(ต่างกัน ${diffCustDays} วัน)</b></span>
          </div>
        `;
      }
    }

    masterExpiryComparisonHtml = `
      <div class="binding-master-expiry-strip">
        <div class="binding-timeline-row" style="background: rgba(168, 85, 247, 0.05); border: 1px solid rgba(168, 85, 247, 0.18);">
          <span class="binding-timeline-label" style="color: #d8b4fe;">🔑 หมดอายุบัญชีหลัก:</span>
          <div class="binding-timeline-val-group">
            <span class="binding-timeline-val binding-master-expiry-text" style="color: #f8fafc;">${masterExpDisplay}</span>
            ${masterRemainingText ? `<span class="binding-countdown" style="color: ${masterRemainingColor}; background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(255, 255, 255, 0.12);">${masterRemainingText}</span>` : ''}
            <button type="button" class="binding-mini-btn btn-edit-master-expiry" data-binding-id="${b.id}" data-account-id="${masterAcc.id || ''}" title="คลิกเพื่อแก้ไขวันหมดอายุบัญชีหลัก (ปฏิทิน พ.ศ.)" style="color: #d8b4fe; border-color: rgba(168, 85, 247, 0.4); background: rgba(168, 85, 247, 0.12);">
              <span>✏️</span><span>แก้ไข</span>
            </button>
          </div>
        </div>
        ${getMasterAccountUpdatedHtml(masterAcc, "margin-top: 3px; padding-left: 4px;")}
        ${diffCalloutHtml}
      </div>
    `;
  }

  // Detect if the linked account / master account is currently marked as "broken" (มีปัญหา)
  const detailsEmailLower = (details.email || "").trim().toLowerCase();
  const isAccountBroken = Boolean(
    !b.reverted && (
      (linkedAcc && linkedAcc.status === "broken") ||
      (masterAcc && masterAcc.status === "broken") ||
      (detailsEmailLower && detailsEmailLower !== "-" && typeof brokenEmailsSet !== "undefined" && brokenEmailsSet.has(detailsEmailLower))
    )
  );

  const isClusterMember = memberIndex >= 0 && totalMembers > 1;
  const isClusterExpanded = isClusterMember && expandedSharedBindingIds.has(String(b.id));

  const card = document.createElement("div");
  card.className = `binding-card ${b.reverted ? 'reverted-card' : ''} ${isAccountBroken ? 'broken-account-card' : ''} ${isClusterMember ? `binding-shared-member-card ${isClusterExpanded ? 'is-expanded' : 'is-collapsed'}` : ''}`;
  card.dataset.bindingId = b.id;
  if (isClusterMember) {
    card.style.borderLeft = `4px solid ${isAccountBroken ? '#ef4444' : statusColor}`;
  }

  let brokenNoticeHtml = "";
  if (isAccountBroken) {
    brokenNoticeHtml = `
      <div class="binding-broken-alert-banner" role="alert">
        <span class="binding-broken-alert-icon">🚨</span>
        <div class="binding-broken-alert-text">
          <span class="binding-broken-alert-title">⚠️ บัญชีนี้ติดสถานะ "มีปัญหา"</span>
          <span class="binding-broken-alert-sub">กรุณาตรวจสอบ แก้ไข หรือกดเคลมจอเปลี่ยนบัญชีใหม่ให้ลูกค้า</span>
        </div>
        <button type="button" class="binding-broken-quick-claim btn-action-swap" data-binding-id="${b.id}" title="เคลมจอเปลี่ยนบัญชีใหม่ให้ลูกค้าทันที">
          <span>🛠️</span><span>เคลมจอ</span>
        </button>
      </div>
    `;
  }

  const cleanCustUpper = (b.customer_name || "").trim().toUpperCase();
  const cachedCrmProfile = cleanCustUpper && typeof stockCustomerCrmCache !== "undefined"
    ? (stockCustomerCrmCache.get(cleanCustUpper)?.profile || null)
    : null;
  const hasValidBindingChatUrl = typeof isValidCustomerChatUrl === "function"
    ? isValidCustomerChatUrl(b.chat_url)
    : Boolean(b.chat_url && String(b.chat_url).trim().length > 25);
  const crmTierMiniHtml = cachedCrmProfile?.tier === "vip"
    ? `<span class="binding-mini-tier-pill tier-vip" title="ลูกค้า VIP">👑 VIP</span>`
    : (cachedCrmProfile?.tier === "regular"
      ? `<span class="binding-mini-tier-pill tier-regular" title="ลูกค้าประจำ">💎 ประจำ</span>`
      : "");

  let topNoticeHtml = "";
  if (isClusterMember) {
    topNoticeHtml = `
      <button type="button" class="binding-member-compact-bar" data-binding-id="${escapeHtml(b.id)}" aria-expanded="${isClusterExpanded ? 'true' : 'false'}" title="${isClusterExpanded ? 'แตะเพื่อพับเก็บรายละเอียดการ์ดนี้' : 'แตะที่ชื่อเพื่อกางดูรายละเอียดการผูกสิทธิ์'}">
        <span class="binding-compact-left">
          <span class="binding-compact-seq">${memberIndex + 1}</span>
          <span class="binding-compact-avatar">${escapeHtml(customerInitial)}</span>
          <span class="binding-compact-name">คุณ ${escapeHtml(b.customer_name || 'ลูกค้า')}</span>
          ${crmTierMiniHtml}
        </span>
        <span class="binding-compact-right">
          ${isAccountBroken ? `<span class="binding-compact-broken-dot" title="บัญชีนี้ติดสถานะมีปัญหา">🚨</span>` : ''}
          <span class="binding-status-pill binding-compact-status ${statusClass}">${statusLabel}</span>
          <span class="binding-compact-chevron">
            <span class="binding-compact-chevron-label">${isClusterExpanded ? 'พับ' : 'ดู'}</span>
            <span class="binding-compact-chevron-icon">▾</span>
          </span>
        </span>
      </button>
    `;
  } else if (coSharersInDb && coSharersInDb.length > 0) {
    topNoticeHtml = `
      <div class="binding-co-sharers-notice-banner" data-screen-id="${details.displayId || ''}" title="คลิกเพื่อดูเพื่อนร่วมจอนี้ทั้งหมด">
        <span style="font-size: 14px;">👥</span>
        <span style="flex: 1;">โปรไฟล์นี้มีลูกค้าแชร์ร่วมอีก <b>${coSharersInDb.length} ท่าน</b> (${coSharersInDb.map(c => escapeHtml(c.customer_name || 'ลูกค้า')).join(', ')})</span>
        ${details.displayId ? `<span class="btn-search-this-screen" style="margin-left: auto; background: rgba(168, 85, 247, 0.25); border: 1px solid rgba(168, 85, 247, 0.5); color: #e9d5ff; padding: 2px 8px; border-radius: 5px; font-size: 10px; cursor: pointer; font-weight: 700;">🔍 ดูทุกคน (#${details.displayId})</span>` : ''}
      </div>
    `;
  }

  const cardDetailsHtml = `
    ${brokenNoticeHtml}
    ${isClusterMember ? '' : topNoticeHtml}

    <!-- Header: Customer Info & Status -->
    <div class="binding-card-header">
      <div class="binding-customer-title">
        ${isClusterMember ? `<span class="binding-compact-seq binding-expanded-seq" title="ลูกค้าท่านที่ ${memberIndex + 1} จากทั้งหมด ${totalMembers} ท่าน">#${memberIndex + 1}</span>` : ''}
        <div class="binding-avatar btn-copy-cred" data-copy="${escapeHtml(b.customer_name || '')}" data-label="ชื่อลูกค้า" title="คลิกหรือแตะเพื่อคัดลอกชื่อลูกค้า: ${escapeHtml(b.customer_name || '')}" style="cursor: pointer;">${escapeHtml(customerInitial)}</div>
        <div class="binding-cust-names">
          <span class="binding-name-text">
            <span class="binding-customer-name-click btn-copy-cred" data-copy="${escapeHtml(b.customer_name || '')}" data-label="ชื่อลูกค้า" title="คลิกหรือกดเพื่อคัดลอกชื่อลูกค้า: ${escapeHtml(b.customer_name || '')}" style="cursor: pointer;">👤 คุณ ${escapeHtml(b.customer_name || 'ลูกค้า')}</span>
            ${b.customer_name ? `<button type="button" class="binding-mini-btn btn-copy-cred" data-copy="${escapeHtml(b.customer_name)}" data-label="ชื่อลูกค้า" title="คัดลอกชื่อลูกค้า">📋</button>` : ''}
            ${crmTierMiniHtml}
          </span>
          <div class="binding-sub-meta-row">
            <span class="binding-sub-id btn-copy-cred" data-copy="${escapeHtml(b.id || '')}" data-label="ID สิทธิ์" title="แตะเพื่อคัดลอก ID สิทธิ์เต็ม" style="cursor: pointer;">ID: ${escapeHtml((b.id || '').substring(0, 8))}... 📋</span>
            <button type="button" class="binding-url-chip ${hasValidBindingChatUrl ? 'is-linked' : 'is-missing'} btn-open-customer-profile" data-binding-id="${b.id}" data-focus-url="true" title="${hasValidBindingChatUrl ? 'มีลิงก์แชท LINE OA แล้ว — คลิกเพื่อแก้ไขโปรไฟล์หรือลิงก์ URL' : 'ยังไม่มีลิงก์แชท LINE OA — คลิกเพื่อเพิ่มลิงก์ URL ลูกค้าทันที'}">
              <span>🔗</span>
              <span>${hasValidBindingChatUrl ? 'ลิงก์แชทแล้ว' : 'เพิ่มลิงก์ URL'}</span>
            </button>
          </div>
        </div>
      </div>
      <div class="binding-header-right-badges">
        <div class="binding-header-top-row">
          <span class="binding-screen-tag">
            <span>📺</span>
            <span>${details.displayId ? '#' + escapeHtml(details.displayId) : 'จอสต็อก'}</span>
          </span>
          <button type="button" class="binding-profile-settings-btn btn-open-customer-profile ${hasValidBindingChatUrl ? '' : 'needs-url'}" data-binding-id="${b.id}" title="ตั้งค่า & แก้ไขโปรไฟล์ลูกค้า (ลิงก์ URL แชท, ชื่อลูกค้า, แท็ก, อุปกรณ์, โน้ต)">
            <span>⚙️</span>
            <span>โปรไฟล์</span>
            ${hasValidBindingChatUrl ? '' : '<span class="profile-alert-dot" aria-hidden="true"></span>'}
          </button>
          ${isClusterMember ? `
            <button type="button" class="btn-collapse-shared-card" data-binding-id="${escapeHtml(b.id)}" title="พับเก็บการ์ดรายละเอียดลูกค้าท่านนี้">
              <span>พับ</span><span>▴</span>
            </button>
          ` : ''}
        </div>
        <div class="binding-header-status-row">
          ${isAccountBroken ? `<span class="binding-status-pill broken">🚨 บัญชีมีปัญหา</span>` : ''}
          <span class="binding-status-pill ${statusClass}">${statusLabel}</span>
        </div>
      </div>
    </div>

    <!-- App & Package Banner -->
    <div class="binding-app-banner">
      <div class="binding-app-left">
        <span class="binding-app-badge" style="background:${appTheme.gradient}; border-color:${appTheme.border};">
          ${getAppLogoHtml(b.app_name || '', "sm", appTheme)} ${escapeHtml(cleanAppDisplayName(b.app_name || 'แอปพรีเมียม'))}
        </span>
        <span class="binding-pkg-title">${escapeHtml(b.package_name || 'แพ็กเกจ')}</span>
      </div>
      <div>
        <span class="binding-price-badge">${b.price_paid ? b.price_paid + '฿' : 'ฟรี'} • ${b.days || 30} วัน</span>
      </div>
    </div>

    <!-- Credentials Box -->
    <div class="binding-creds-box">
      <div class="binding-cred-row">
        <span class="binding-cred-label">✉️ อีเมล / บัญชี:</span>
        <div class="binding-cred-val-group">
          <span class="binding-email-text" style="color: #38bdf8;">${escapeHtml(details.email || '-')}</span>
          ${details.email ? `<button type="button" class="binding-mini-btn btn-copy-cred" data-copy="${escapeHtml(details.email)}" data-label="อีเมล" title="คัดลอกอีเมล">📋</button>` : ''}
        </div>
      </div>

      <div class="binding-cred-row">
        <span class="binding-cred-label">🔑 รหัสผ่าน:</span>
        <div class="binding-cred-val-group">
          <span class="binding-pwd-text" data-password="${escapeHtml(details.password || '')}">${isPasswordHidden ? '••••••••' : escapeHtml(details.password || '-')}</span>
          ${details.password ? `
            <button type="button" class="binding-mini-btn btn-toggle-card-pwd" title="ซ่อน/แสดงรหัส">👁️</button>
            <button type="button" class="binding-mini-btn btn-copy-cred" data-copy="${escapeHtml(details.password)}" data-label="รหัสผ่าน" title="คัดลอกรหัสผ่าน">📋</button>
          ` : ''}
          <button type="button" class="binding-mini-btn btn-action-edit-creds" data-binding-id="${b.id}" title="แก้ไขรหัสผ่าน / สุ่มใหม่">✏️</button>
        </div>
      </div>

      <div class="binding-cred-row">
        <span class="binding-cred-label">👤 จอ / โปรไฟล์:</span>
        <div class="binding-cred-val-group">
          <span>${escapeHtml(details.profileName || 'จอ 1')}</span>
          ${details.pinCode ? `
            <span style="color: #a855f7; margin-left: 4px;">[PIN: ${escapeHtml(details.pinCode)}]</span>
            <button type="button" class="binding-mini-btn btn-copy-cred" data-copy="${escapeHtml(details.pinCode)}" data-label="PIN" title="คัดลอก PIN">📋</button>
          ` : '<span style="color: var(--text-dim); font-size:10px;">(ไม่มี PIN)</span>'}
          <button type="button" class="binding-mini-btn btn-action-edit-creds" data-binding-id="${b.id}" title="แก้ไขข้อมูล / เปลี่ยน / สุ่ม PIN">✏️</button>
        </div>
      </div>

      <div class="binding-cred-row">
        <span class="binding-cred-label">📱 อุปกรณ์:</span>
        <span style="color: var(--text-muted); font-size: 11px;">${escapeHtml(details.deviceType || 'มือถือ / PC')}</span>
      </div>

      ${details.otpUrl ? `
        <div class="binding-cred-row" style="margin-top: 2px;">
          <span class="binding-cred-label">🌐 เว็บรับ OTP:</span>
          <a href="${escapeHtml(details.otpUrl)}" target="_blank" rel="noopener noreferrer" class="binding-mini-btn btn-open-otp-copy-email" data-email="${escapeHtml(details.email || '')}" style="color: #34d399; border-color: rgba(52, 211, 153, 0.4); text-decoration: none;" title="คลิกเพื่อคัดลอกอีเมลบัญชีหลักและเปิดเว็บรับ OTP">
            เปิดเว็บ OTP ↗
          </a>
        </div>
      ` : ''}
    </div>

    <!-- Timeline & Expiry Box -->
    <div class="binding-timeline-box">
      <!-- 1. Start Date & Remaining Countdown Row -->
      <div class="binding-timeline-row">
        <span class="binding-timeline-label">📅 เริ่ม:</span>
        <div class="binding-timeline-val-group">
          <span class="binding-timeline-val" style="color: #94a3b8;">${createdDisplay}</span>
          ${countdownHtml ? `<div>${countdownHtml}</div>` : ''}
        </div>
      </div>

      <!-- 2. Customer Expiry Row -->
      <div class="binding-timeline-row">
        <span class="binding-timeline-label">⏰ หมดอายุลูกค้า:</span>
        <div class="binding-timeline-val-group">
          <span class="binding-timeline-val binding-expiry-text" style="color: #38bdf8; font-weight: 700;">${expiryDisplay}</span>
          <button type="button" class="binding-mini-btn btn-edit-binding-expiry" data-binding-id="${b.id}" title="คลิกเพื่อแก้ไขวันหมดอายุลูกค้า (ปฏิทิน พ.ศ.)" style="color: #38bdf8; border-color: rgba(56, 189, 248, 0.4); background: rgba(56, 189, 248, 0.12);">
            <span>✏️</span><span>แก้ไข</span>
          </button>
        </div>
      </div>

      <!-- 3. Master Account Expiry Section -->
      ${masterExpiryComparisonHtml}
    </div>

    <!-- Customer Communication Links -->
    <div class="binding-links-row">
      ${hasValidBindingChatUrl ? `
        <a href="${escapeHtml(b.chat_url)}" target="_blank" rel="noopener noreferrer" class="binding-link-btn chat" title="เปิดห้องแชท LINE OA ของลูกค้านี้">
          <span>💬</span><span>แชท LINE</span>
        </a>
      ` : `
        <button type="button" class="binding-link-btn chat is-missing-chat btn-open-customer-profile" data-binding-id="${b.id}" data-focus-url="true" title="ยังไม่มีลิงก์แชท LINE OA — คลิกเพื่อตั้งค่าเพิ่มลิงก์ URL ลูกค้าทันที">
          <span>🔗</span><span>เพิ่มแชท LINE</span>
        </button>
      `}
      <a href="${customerWebappUrl}" target="_blank" class="binding-link-btn webapp" title="เปิดดูหน้าเว็บแอปลูกค้า">
        <span>📱</span><span>WebApp</span>
      </a>
      <button type="button" class="binding-link-btn copy-script btn-copy-handover" data-binding-id="${b.id}" title="คัดลอกสคริปต์ส่งมอบข้อมูลสิทธิ์ให้ลูกค้า">
        <span>📋</span><span>1-Tap ส่งมอบ</span>
      </button>
    </div>

    <!-- Troubleshooting & Management Action Bar (Balanced 4x2 Grid) -->
    <div class="binding-troubleshoot-bar">
      <button type="button" class="binding-action-btn upsell btn-action-upsell" data-binding-id="${b.id}" title="คัดลอกสคริปต์ทักเตือนต่ออายุ (พร้อมเปิดแชท LINE OA)">
        <span>💬</span><span>เตือนต่ออายุ</span>
      </button>
      <button type="button" class="binding-action-btn swap btn-action-swap" data-binding-id="${b.id}" title="เคลมจอ หรือย้ายไปใช้บัญชีอื่นจากคลัง">
        <span>🔄</span><span>เคลมจอ</span>
      </button>
      <button type="button" class="binding-action-btn edit btn-action-edit-creds" data-binding-id="${b.id}" title="แก้ไขข้อมูล: สุ่ม PIN, เปลี่ยนรหัสผ่าน, จอ, อุปกรณ์">
        <span>✏️</span><span>แก้ไข</span>
      </button>
      <button type="button" class="binding-action-btn extend btn-action-extend" data-binding-id="${b.id}" title="ต่ออายุสิทธิ์ +วัน">
        <span>➕</span><span>ต่ออายุ</span>
      </button>
      <button type="button" class="binding-action-btn revert btn-action-revert" data-binding-id="${b.id}" title="ดีดคืนสต็อก / ปลดสิทธิ์ออกจากลูกค้า">
        <span>↩️</span><span>ดีดคืนคลัง</span>
      </button>
      <button type="button" class="binding-action-btn broken btn-action-broken ${isAccountBroken ? 'is-broken-active' : ''}" data-binding-id="${b.id}" title="${isAccountBroken ? 'บัญชีนี้ติดสถานะมีปัญหาอยู่แล้ว' : 'ทำเครื่องหมายว่าจอมีปัญหา'}">
        <span>${isAccountBroken ? '🚨' : '⚠️'}</span><span>${isAccountBroken ? 'ติดสถานะเสีย' : 'แจ้งเสีย'}</span>
      </button>
      <button type="button" class="binding-action-btn add-bind btn-action-add-bind" data-binding-id="${b.id}" title="ผูกสิทธิ์ลูกค้าเพิ่มเติมเข้ากับจอ/บัญชีนี้ (แชร์จอเดียวกันโดยไม่ลบสิทธิ์เดิม)">
        <span>👥</span><span>ผูกสิทธิ์เพิ่ม</span>
      </button>
    </div>
  `;

  card.innerHTML = isClusterMember
    ? `${topNoticeHtml}<div class="binding-card-collapsible-body">${cardDetailsHtml}</div>`
    : cardDetailsHtml;

  return card;
}

// ----------------------------------------------------------------------------
// 🖥️ Render Bindings Feed
// ----------------------------------------------------------------------------
function renderBindingsFeed() {
  const feed = document.getElementById("bindings-feed");
  if (!feed) return;

  hasRenderedBindingsFeed = true;
  bindingsFeedDirty = false;

  const now = new Date();
  const query = bindingSearchQuery.trim().toLowerCase();
  const bindingFacetCounts = { all: 0, id: 0, email: 0, password: 0, pin: 0, customer: 0, app: 0 };

  const filtered = rawBindings.filter(b => {
    // 0. App Filter
    if (bindingAppFilter !== "all" && b._appKey !== bindingAppFilter) {
      return false;
    }

    // 1. Status Filter (Enhanced Expiry Tracker)
    if (!doesBindingMatchStatusFilter(b, bindingFilter, now)) {
      return false;
    }

    // 1.5 Expiry Date Filter (Master Account / Customer Expiry)
    if (!doesBindingMatchDateFilter(b, now)) {
      return false;
    }

    // 2. Categorized Query Search (supports ID จอ, อีเมล, รหัสผ่าน, PIN, ลูกค้า, แอป/อื่นๆ)
    if (!query) return true;
    const flags = getBindingMatchFlags(b, query);
    if (flags.any) {
      bindingFacetCounts.all++;
      if (flags.id) bindingFacetCounts.id++;
      if (flags.email) bindingFacetCounts.email++;
      if (flags.password) bindingFacetCounts.password++;
      if (flags.pin) bindingFacetCounts.pin++;
      if (flags.customer) bindingFacetCounts.customer++;
      if (flags.app) bindingFacetCounts.app++;
    }
    return Boolean(flags[activeSearchCategory]);
  });

  if (currentView === "bindings") {
    renderSearchFacetsBar(query, bindingFacetCounts);
  }

  // Update date filter live result summary pill (bindings + unique master accounts)
  const dateResultPill = document.getElementById("binding-date-result-pill");
  if (dateResultPill) {
    if (bindingDateMode !== "none") {
      const uniqueMasters = new Set();
      filtered.forEach(b => {
        const mk = b._masterEmailKey || (b.account_id ? `acc_${b.account_id}` : `b_${b.id}`);
        if (mk) uniqueMasters.add(mk);
      });
      dateResultPill.style.display = "inline-flex";
      dateResultPill.textContent = `พบ ${filtered.length.toLocaleString()} สิทธิ์ • ${uniqueMasters.size.toLocaleString()} บัญชีหลัก`;
    } else {
      dateResultPill.style.display = "none";
      dateResultPill.textContent = "";
    }
  }

  const cleanSearchId = query ? query.replace(/^#/, "").trim() : "";
  const getBindingSearchRelevance = (b) => {
    if (!query) return 0;
    const disp = b._displayIdLower || "";
    const cust = b._custLower || "";
    const em = b._emailLower || "";
    const pin = b._pinLower || "";

    if (cleanSearchId && disp === cleanSearchId) return 1000;
    if (cust === query || em === query) return 850;
    if (cleanSearchId && disp && disp.startsWith(cleanSearchId)) return 650;
    if (cleanSearchId && pin === cleanSearchId) return 450;
    if (cust.startsWith(query) || em.startsWith(query)) return 250;
    return 100;
  };

  // Sort logic: Search Relevance Priority FIRST (exact #display_id at #1), then Expiry Tracker / Created Date
  if (query && filtered.length > 1) {
    filtered.sort((a, b) => {
      const scoreDiff = getBindingSearchRelevance(b) - getBindingSearchRelevance(a);
      if (scoreDiff !== 0) return scoreDiff;
      if (bindingFilter === "cust-expired-master-active" || bindingFilter === "master-expiring-before-cust") {
        const diffA = getExpiryDiffMs(a);
        const diffB = getExpiryDiffMs(b);
        if (diffB !== diffA) return diffB - diffA;
        return new Date(a.expiry_date || 0) - new Date(b.expiry_date || 0);
      }
      if (bindingFilter === "expired" || bindingFilter === "today" || bindingFilter === "expiring") {
        return new Date(a.expiry_date || 0) - new Date(b.expiry_date || 0);
      }
      const aTime = a.created_at ? new Date(a.created_at).getTime() : 0;
      const bTime = b.created_at ? new Date(b.created_at).getTime() : 0;
      return bTime - aTime;
    });
  } else if (bindingFilter === "cust-expired-master-active" || bindingFilter === "master-expiring-before-cust") {
    filtered.sort((a, b) => {
      const diffA = getExpiryDiffMs(a);
      const diffB = getExpiryDiffMs(b);
      if (diffB !== diffA) return diffB - diffA;
      return new Date(a.expiry_date || 0) - new Date(b.expiry_date || 0);
    });
  } else if (bindingFilter === "expired" || bindingFilter === "today" || bindingFilter === "expiring") {
    filtered.sort((a, b) => new Date(a.expiry_date || 0) - new Date(b.expiry_date || 0));
  }

  // 1-Click Batch Unlink Banner Management
  const batchBanner = document.getElementById("batch-unlink-expired-banner");
  const batchTitle = document.getElementById("batch-unlink-title");
  const batchCount = document.getElementById("batch-unlink-count");
  const batchIcon = document.getElementById("batch-unlink-icon");
  const batchBtn = document.getElementById("btn-batch-unlink-expired");

  const isBatchEligible = (bindingFilter === "expired" || bindingFilter === "cust-expired-master-active") && filtered.length > 0;

  if (batchBanner) {
    if (isBatchEligible) {
      batchBanner.style.display = "flex";
      const isCustExpiredActive = bindingFilter === "cust-expired-master-active";
      batchBanner.className = `prem-expiry-batch-hero ${isCustExpiredActive ? 'variant-purple' : 'variant-red'}`;
      if (batchTitle) batchTitle.textContent = isCustExpiredActive ? "ปลดลิ้งก์ลูกค้าหมดอายุ (หลักยังเหลือ) ทั้งหมด" : "ปลดลิ้งก์หมดอายุทั้งหมด";
      if (batchCount) batchCount.textContent = `${filtered.length} รายการ`;
      if (batchIcon) batchIcon.textContent = isCustExpiredActive ? "🟣" : "⚡";
      if (batchBtn) {
        batchBtn.className = `prem-expiry-batch-btn ${isCustExpiredActive ? 'btn-batch-purple' : 'btn-batch-red'}`;
        batchBtn.innerHTML = `<span>⚡ ปลดลิ้งก์ทั้งหมด (${filtered.length})</span>`;
        batchBtn.onclick = () => batchRevertExpiredBindings(filtered);
      }
    } else {
      batchBanner.style.display = "none";
    }
  }

  if (filtered.length === 0) {
    const activeAppLbl = bindingAppFilter !== "all" ? getCanonicalAppDisplayLabel(bindingAppFilter) : "";
    const activeDateLbl = bindingDateMode !== "none"
      ? `${bindingDateTarget === "master" ? "บัญชีหลักหมดอายุ" : "ลูกค้าหมดอายุ"} ${bindingDateMode === "exact" ? formatDateKeyThaiShort(bindingDateExactKey) : (document.getElementById("binding-date-pick-label")?.textContent || "")}`
      : "";
    feed.innerHTML = `
      <div class="empty-state" style="padding: 40px 16px;">
        <div class="empty-icon">🔍</div>
        <div class="empty-title">ไม่พบข้อมูลการผูกสิทธิ์${activeAppLbl ? ` ของ ${escapeHtml(activeAppLbl)}` : ''}${activeDateLbl ? ` (${escapeHtml(activeDateLbl)})` : ''}</div>
        <div style="font-size: 11px; color: var(--text-dim); margin-top: 6px;">
          ลองเปลี่ยนตัวกรองด้านบน หรือค้นหาด้วยชื่อลูกค้า, ID จอ เช่น #153, อีเมล หรือวันที่ เช่น 5 ธ.ค.
        </div>
        <div style="display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; margin-top: 12px;">
          ${bindingDateMode !== "none" ? `<button type="button" id="btn-empty-reset-bind-date" class="prem-btn prem-btn-secondary" style="width: auto; padding: 6px 14px; font-size: 11.5px;">📅 ล้างตัวกรองวันที่</button>` : ''}
          ${bindingAppFilter !== "all" ? `<button type="button" id="btn-empty-reset-bind-app" class="prem-btn prem-btn-secondary" style="width: auto; padding: 6px 14px; font-size: 11.5px;">🌐 แสดงสิทธิ์ทุกแอป</button>` : ''}
        </div>
      </div>
    `;
    const emptyResetDateBtn = feed.querySelector("#btn-empty-reset-bind-date");
    if (emptyResetDateBtn) {
      emptyResetDateBtn.addEventListener("click", () => {
        haptic();
        setBindingDateFilter("none", "");
      });
    }
    const emptyResetBtn = feed.querySelector("#btn-empty-reset-bind-app");
    if (emptyResetBtn) {
      emptyResetBtn.addEventListener("click", () => {
        haptic();
        setBindingAppFilter("all");
      });
    }
    return;
  }

  feed.innerHTML = "";

  const displayedItems = filtered.slice(0, bindingsRenderLimit);

  // Group displayed items by shared profile key
  const groups = [];
  const groupMap = new Map();

  displayedItems.forEach(b => {
    const key = b._groupKey || getBindingProfileGroupKey(b);
    if (!groupMap.has(key)) {
      const g = { key, items: [] };
      groupMap.set(key, g);
      groups.push(g);
    }
    groupMap.get(key).items.push(b);
  });

  const fragment = document.createDocumentFragment();

  groups.forEach(g => {
    if (g.items.length > 1) {
      // 👥 Multiple customers sharing the exact same profile in this feed view
      const firstB = g.items[0];
      const linkedAcc = firstB.account_id ? (accountsByIdMap.get(firstB.account_id) || null) : null;
      const details = extractBindingDetails(firstB, linkedAcc);
      const clusterEmailLower = (details.email || "").trim().toLowerCase();
      const isClusterBroken = Boolean(
        (linkedAcc && linkedAcc.status === "broken") ||
        (clusterEmailLower && clusterEmailLower !== "-" && typeof brokenEmailsSet !== "undefined" && brokenEmailsSet.has(clusterEmailLower))
      );

      const cluster = document.createElement("div");
      cluster.className = `binding-shared-group-container ${isClusterBroken ? 'broken-cluster' : ''}`;
      const allClusterExpanded = g.items.every(it => expandedSharedBindingIds.has(String(it.id)));

      cluster.innerHTML = `
        <div class="binding-shared-group-header">
          <div class="binding-shared-header-left">
            <div class="binding-shared-icon-pulse">
              <span>${isClusterBroken ? '🚨' : '👥'}</span>
            </div>
            <div class="binding-shared-title-wrap">
              <div class="binding-shared-main-title">
                <span>ลูกค้าแชร์โปรไฟล์เดียวกัน</span>
                <span class="binding-shared-count-pill">${g.items.length} ท่าน</span>
                ${isClusterBroken ? `<span class="binding-status-pill broken">🚨 บัญชีมีปัญหา</span>` : `<span class="binding-shared-warning-pill">👆 แตะชื่อลูกค้าเพื่อดูรายละเอียด</span>`}
              </div>
              <div class="binding-shared-sub-info">
                <span class="binding-shared-info-chip">📺 จอ ${details.displayId ? '#' + escapeHtml(details.displayId) : 'สต็อก'}</span>
                ${details.profileName ? `<span class="binding-shared-info-chip">👤 ${escapeHtml(details.profileName)}</span>` : ''}
                ${details.email ? `<span class="binding-shared-info-chip" style="color: #38bdf8;">✉️ ${escapeHtml(details.email)}</span>` : ''}
                ${details.pinCode ? `<span class="binding-shared-info-chip" style="color: #c084fc;">🔑 PIN: ${escapeHtml(details.pinCode)}</span>` : ''}
              </div>
            </div>
          </div>
          <div class="binding-shared-header-right">
            <button type="button" class="btn-toggle-all-shared-cluster" data-cluster-expanded="${allClusterExpanded ? '1' : '0'}" title="กางหรือพับการ์ดลูกค้าทั้งหมดในโปรไฟล์นี้">
              <span>${allClusterExpanded ? '📁' : '📂'}</span>
              <span>${allClusterExpanded ? 'พับทั้งหมด' : `กางทั้งหมด (${g.items.length})`}</span>
            </button>
          </div>
        </div>
        <div class="binding-shared-members-list"></div>
      `;

      const membersList = cluster.querySelector(".binding-shared-members-list");
      const sortedClusterItems = [...g.items].sort((a, b) => {
        const aActive = (!a._isReverted && !a._isExpired) ? 1 : 0;
        const bActive = (!b._isReverted && !b._isExpired) ? 1 : 0;
        if (bActive !== aActive) return bActive - aActive;
        const aTime = a.created_at ? new Date(a.created_at).getTime() : 0;
        const bTime = b.created_at ? new Date(b.created_at).getTime() : 0;
        return bTime - aTime;
      });
      sortedClusterItems.forEach((item, idx) => {
        const card = createBindingCardElement(item, now, idx, sortedClusterItems.length, []);
        membersList.appendChild(card);
      });

      fragment.appendChild(cluster);
    } else {
      // Single customer card
      const b = g.items[0];
      const coSharersInDb = getBindingCoSharersInDb(b);
      const card = createBindingCardElement(b, now, -1, 1, coSharersInDb);
      fragment.appendChild(card);
    }
  });

  // Load More Button if more items exist
  if (filtered.length > displayedItems.length) {
    const loadMoreDiv = document.createElement("div");
    loadMoreDiv.className = "load-more-bindings-wrap";
    loadMoreDiv.style.cssText = "text-align: center; padding: 14px 0 28px 0;";
    loadMoreDiv.innerHTML = `
      <div style="font-size: 11.5px; color: var(--text-dim); margin-bottom: 8px;">
        แสดง ${displayedItems.length} จากทั้งหมด ${filtered.length.toLocaleString()} สิทธิ์
      </div>
      <button type="button" id="btn-load-more-bindings" class="prem-btn prem-btn-secondary" style="width: auto; padding: 8px 24px; font-weight: 700; margin: 0 auto; display: inline-flex; align-items: center; gap: 6px; cursor: pointer;">
        <span>⬇️</span><span>โหลดสิทธิ์เพิ่มอีก 50 รายการ</span>
      </button>
    `;
    fragment.appendChild(loadMoreDiv);
  }

  feed.appendChild(fragment);

  const loadMoreBtn = document.getElementById("btn-load-more-bindings");
  if (loadMoreBtn) {
    loadMoreBtn.addEventListener("click", () => {
      haptic();
      bindingsRenderLimit += 50;
      renderBindingsFeed();
    });
  }
}

// ----------------------------------------------------------------------------
// 🛠️ Troubleshooting & Support Actions
// ----------------------------------------------------------------------------

function initTroubleshootingModalListeners() {
  // Feed Event Delegation for Binding Card buttons
  const syncSharedClusterToggleBtn = (clusterEl) => {
    if (!clusterEl) return;
    const cards = Array.from(clusterEl.querySelectorAll(".binding-shared-member-card"));
    const toggleBtn = clusterEl.querySelector(".btn-toggle-all-shared-cluster");
    if (!toggleBtn || cards.length === 0) return;
    const allExpanded = cards.every(c => c.classList.contains("is-expanded"));
    toggleBtn.dataset.clusterExpanded = allExpanded ? "1" : "0";
    toggleBtn.innerHTML = allExpanded
      ? `<span>📁</span><span>พับทั้งหมด</span>`
      : `<span>📂</span><span>กางทั้งหมด (${cards.length})</span>`;
  };

  const applySharedCardExpandState = (cardEl, shouldExpand) => {
    if (!cardEl) return;
    const bId = String(cardEl.dataset.bindingId || "");
    if (bId) {
      if (shouldExpand) expandedSharedBindingIds.add(bId);
      else expandedSharedBindingIds.delete(bId);
    }
    cardEl.classList.toggle("is-expanded", shouldExpand);
    cardEl.classList.toggle("is-collapsed", !shouldExpand);
    const barBtn = cardEl.querySelector(".binding-member-compact-bar");
    if (barBtn) {
      barBtn.setAttribute("aria-expanded", shouldExpand ? "true" : "false");
      barBtn.title = shouldExpand
        ? "แตะเพื่อพับเก็บรายละเอียดการ์ดนี้"
        : "แตะที่ชื่อเพื่อกางดูรายละเอียดการผูกสิทธิ์";
      const lbl = barBtn.querySelector(".binding-compact-chevron-label");
      if (lbl) lbl.textContent = shouldExpand ? "พับ" : "ดู";
    }
  };

  const bindingsFeed = document.getElementById("bindings-feed");
  if (bindingsFeed) {
    bindingsFeed.addEventListener("click", (e) => {
      // -2. Expand/Collapse ALL cards inside a shared-profile cluster
      const toggleAllClusterBtn = e.target.closest(".btn-toggle-all-shared-cluster");
      if (toggleAllClusterBtn) {
        e.stopPropagation();
        haptic();
        const clusterEl = toggleAllClusterBtn.closest(".binding-shared-group-container");
        if (clusterEl) {
          const cards = Array.from(clusterEl.querySelectorAll(".binding-shared-member-card"));
          const currentlyAllExpanded = toggleAllClusterBtn.dataset.clusterExpanded === "1";
          const nextExpand = !currentlyAllExpanded;
          cards.forEach(c => applySharedCardExpandState(c, nextExpand));
          syncSharedClusterToggleBtn(clusterEl);
        }
        return;
      }

      // -1. Toggle single shared-profile customer card by tapping customer name row or collapse button
      const collapseSharedBtn = e.target.closest(".btn-collapse-shared-card");
      if (collapseSharedBtn) {
        e.stopPropagation();
        haptic();
        const cardEl = collapseSharedBtn.closest(".binding-shared-member-card");
        if (cardEl) {
          applySharedCardExpandState(cardEl, false);
          syncSharedClusterToggleBtn(cardEl.closest(".binding-shared-group-container"));
        }
        return;
      }

      const compactBar = e.target.closest(".binding-member-compact-bar");
      if (compactBar) {
        e.stopPropagation();
        haptic();
        const cardEl = compactBar.closest(".binding-shared-member-card");
        if (cardEl) {
          const shouldExpand = cardEl.classList.contains("is-collapsed");
          applySharedCardExpandState(cardEl, shouldExpand);
          syncSharedClusterToggleBtn(cardEl.closest(".binding-shared-group-container"));
        }
        return;
      }

      // 0. Open OTP Web & Auto-copy ONLY master account email (not the URL)
      const otpOpenBtn = e.target.closest(".btn-open-otp-copy-email");
      if (otpOpenBtn) {
        e.stopPropagation();
        const masterEmail = (otpOpenBtn.dataset.email || "").trim();
        if (masterEmail && masterEmail !== "-") {
          haptic();
          copyToClipboard(masterEmail);
          showToast(`📋 คัดลอกอีเมล ${masterEmail} แล้ว! กำลังเปิดเว็บรับ OTP...`);
        }
        return;
      }

      // 1. Copy Credential mini button or customer name
      const copyBtn = e.target.closest(".btn-copy-cred");
      if (copyBtn) {
        e.stopPropagation();
        const text = copyBtn.dataset.copy;
        const label = copyBtn.dataset.label || "ข้อมูล";
        if (text) {
          if (copyBtn.classList.contains("binding-customer-name-click") || copyBtn.classList.contains("binding-avatar")) {
            haptic();
            copyToClipboard(text);
            const targetColorEl = copyBtn.classList.contains("binding-customer-name-click") ? copyBtn : copyBtn.closest(".binding-customer-title")?.querySelector(".binding-customer-name-click");
            if (targetColorEl) {
              const originalColor = targetColorEl.style.color;
              targetColorEl.style.color = "#34d399";
              setTimeout(() => {
                targetColorEl.style.color = originalColor;
              }, 1000);
            }
            showToast(`📋 คัดลอกชื่อลูกค้า "${text}" เรียบร้อยแล้ว!`);
          } else {
            copySingleValue(text, label, copyBtn);
          }
        }
        return;
      }

      // 1.2. Copy OTP Portal URL on a.binding-mini-btn click
      const otpLink = e.target.closest("a.binding-mini-btn");
      if (otpLink) {
        const linkUrl = otpLink.getAttribute("href");
        if (linkUrl && linkUrl !== "#" && !linkUrl.startsWith("javascript:")) {
          haptic();
          copyToClipboard(linkUrl);
          showToast(`📋 คัดลอกลิงก์เว็บรับ OTP เรียบร้อยแล้ว!`);
        }
      }

      // 1.5. Edit Customer Expiry Date directly via Thai Datepicker (div.binding-timeline-box)
      const editExpBtn = e.target.closest(".btn-edit-binding-expiry");
      if (editExpBtn) {
        e.stopPropagation();
        const bId = editExpBtn.dataset.bindingId;
        if (bId) handleEditBindingExpiry(bId);
        return;
      }

      // 1.5b. Edit Master Account Expiry Date directly via Thai Datepicker (div.binding-timeline-box)
      const editMasterExpBtn = e.target.closest(".btn-edit-master-expiry");
      if (editMasterExpBtn) {
        e.stopPropagation();
        const bId = editMasterExpBtn.dataset.bindingId;
        const accId = editMasterExpBtn.dataset.accountId;
        if (bId || accId) handleEditMasterExpiry(bId, accId);
        return;
      }

      // 1.6. Search Screen Shortcut from Co-Sharers Notice
      const noticeBanner = e.target.closest(".binding-co-sharers-notice-banner, .btn-search-this-screen");
      if (noticeBanner) {
        e.stopPropagation();
        const targetScreenId = noticeBanner.closest("[data-screen-id]")?.dataset.screenId || noticeBanner.dataset.screenId;
        if (targetScreenId) {
          const topSearch = document.getElementById("search-input");
          const topClear = document.getElementById("search-clear");
          if (topSearch) {
            topSearch.value = "#" + targetScreenId;
            bindingSearchQuery = "#" + targetScreenId;
            if (topClear) topClear.style.display = "block";
            renderBindingsFeed();
            showToast(`🔍 ค้นหาจอ #${targetScreenId} เพื่อแสดงลูกค้าที่แชร์ร่วมกันทั้งหมด`);
          }
        }
        return;
      }

      // 2. Toggle card password mask
      const togglePwdBtn = e.target.closest(".btn-toggle-card-pwd");
      if (togglePwdBtn) {
        e.stopPropagation();
        const pwdSpan = togglePwdBtn.closest(".binding-cred-val-group")?.querySelector(".binding-pwd-text");
        if (pwdSpan) {
          const rawPwd = pwdSpan.dataset.password || "";
          const isMasked = pwdSpan.textContent.includes("•");
          pwdSpan.textContent = isMasked ? rawPwd : "••••••••";
          togglePwdBtn.textContent = isMasked ? "🙈" : "👁️";
        }
        return;
      }

      // 3. 1-Tap Handover Script
      const handoverBtn = e.target.closest(".btn-copy-handover");
      if (handoverBtn) {
        e.stopPropagation();
        copyBindingHandoverScript(handoverBtn.dataset.bindingId, handoverBtn);
        return;
      }

      // 3.1 1-Tap Upsell / Renewal Reminder Script
      const upsellBtn = e.target.closest(".btn-action-upsell");
      if (upsellBtn) {
        e.stopPropagation();
        handleRenewalReminder(upsellBtn.dataset.bindingId, upsellBtn);
        return;
      }

      // 4. Action: Swap / Claim
      const swapBtn = e.target.closest(".btn-action-swap");
      if (swapBtn) {
        e.stopPropagation();
        openSwapModal(swapBtn.dataset.bindingId);
        return;
      }

      // 5. Action: Revert
      const revertBtn = e.target.closest(".btn-action-revert");
      if (revertBtn) {
        e.stopPropagation();
        executeRevertBinding(revertBtn.dataset.bindingId);
        return;
      }

      // 6. Action: Extend
      const extendBtn = e.target.closest(".btn-action-extend");
      if (extendBtn) {
        e.stopPropagation();
        openExtendModal(extendBtn.dataset.bindingId);
        return;
      }

      // 7. Action: Mark Broken
      const brokenBtn = e.target.closest(".btn-action-broken");
      if (brokenBtn) {
        e.stopPropagation();
        executeMarkBroken(brokenBtn.dataset.bindingId);
        return;
      }

      // 8. Action: Edit Credentials & Details (PIN, Password, Profile, Device, OTP, etc.)
      const editBtn = e.target.closest(".btn-action-edit-creds");
      if (editBtn) {
        e.stopPropagation();
        openEditCredsModal(editBtn.dataset.bindingId);
        return;
      }

      // 9. Action: Add Additional Customer Binding (Co-Share on this Screen / Account)
      const addBindBtn = e.target.closest(".btn-action-add-bind");
      if (addBindBtn) {
        e.stopPropagation();
        openAddCoShareBindFromBinding(addBindBtn.dataset.bindingId, addBindBtn);
        return;
      }

      // 10. Action: Open Customer Profile 360° Settings Modal (from div.binding-card-header / missing chat CTA)
      const profileSettingsBtn = e.target.closest(".btn-open-customer-profile");
      if (profileSettingsBtn) {
        e.stopPropagation();
        openCustomerProfileModal(profileSettingsBtn.dataset.bindingId, {
          focusUrl: profileSettingsBtn.dataset.focusUrl === "true"
        });
        return;
      }
    });
  }

  // Swap Modal close and confirm
  const closeSwapBtn = document.getElementById("btn-close-swap-modal");
  if (closeSwapBtn) closeSwapBtn.addEventListener("click", closeSwapModal);
  const confirmSwapBtn = document.getElementById("btn-confirm-swap");
  if (confirmSwapBtn) confirmSwapBtn.addEventListener("click", executeConfirmSwap);

  // Extend Modal close, quick days and confirm
  const closeExtendBtn = document.getElementById("btn-close-extend-modal");
  if (closeExtendBtn) closeExtendBtn.addEventListener("click", closeExtendModal);
  const confirmExtendBtn = document.getElementById("btn-confirm-extend");
  if (confirmExtendBtn) confirmExtendBtn.addEventListener("click", executeConfirmExtend);

  document.querySelectorAll(".btn-quick-extend").forEach(btn => {
    btn.addEventListener("click", () => {
      haptic();
      const input = document.getElementById("input-extend-custom-days");
      if (input && btn.dataset.days) input.value = btn.dataset.days;
    });
  });

  // Edit Creds Modal close and confirm
  const closeEditCredsBtn = document.getElementById("btn-close-edit-creds-modal");
  if (closeEditCredsBtn) closeEditCredsBtn.addEventListener("click", closeEditCredsModal);
  const confirmEditCredsBtn = document.getElementById("btn-confirm-edit-creds");
  if (confirmEditCredsBtn) confirmEditCredsBtn.addEventListener("click", executeConfirmEditCreds);

  // Delete Account Modal close and confirm
  const closeDeleteAccBtn = document.getElementById("btn-close-delete-acc-modal");
  if (closeDeleteAccBtn) closeDeleteAccBtn.addEventListener("click", closeDeleteAccountModal);
  const cancelDeleteAccBtn = document.getElementById("btn-cancel-delete-acc");
  if (cancelDeleteAccBtn) cancelDeleteAccBtn.addEventListener("click", closeDeleteAccountModal);
  const confirmDeleteAccBtn = document.getElementById("btn-confirm-delete-acc");
  if (confirmDeleteAccBtn) confirmDeleteAccBtn.addEventListener("click", executeConfirmDeleteAccount);

  const editExpTrigger = document.getElementById("edit-creds-expiry-trigger");
  if (editExpTrigger) {
    editExpTrigger.addEventListener("click", () => {
      const expInput = document.getElementById("edit-creds-expiry");
      const expText = document.getElementById("edit-creds-expiry-text");
      openThaiDatePicker({
        inputEl: expInput,
        textEl: expText,
        title: "📆 แก้ไขวันหมดอายุ (พ.ศ.)"
      });
    });
  }

  const editRandomPwBtn = document.getElementById("btn-edit-random-pw");
  if (editRandomPwBtn) {
    editRandomPwBtn.addEventListener("click", () => {
      const input = document.getElementById("edit-creds-password");
      if (input) input.value = generateRandomPassword();
    });
  }
  const editSeqPinBtn = document.getElementById("btn-edit-seq-pin");
  if (editSeqPinBtn) {
    editSeqPinBtn.addEventListener("click", () => {
      haptic();
      const input = document.getElementById("edit-creds-pin");
      const profInput = document.getElementById("edit-creds-profile");
      let fallbackIdx = 1;
      if (editCredsContext.mode === "stock" && editCredsContext.screens?.length) {
        const foundIdx = editCredsContext.screens.findIndex(s => s.id === editCredsContext.selectedScreenId);
        if (foundIdx >= 0) fallbackIdx = foundIdx + 1;
      }
      const seqPin = generateScreenNumberPin(fallbackIdx, profInput?.value || "");
      if (input) input.value = seqPin;
      showToast(`🔢 ตั้ง PIN ตามเลขจอ: ${seqPin}`);
    });
  }
  const editRandomPinBtn = document.getElementById("btn-edit-random-pin");
  if (editRandomPinBtn) {
    editRandomPinBtn.addEventListener("click", () => {
      const input = document.getElementById("edit-creds-pin");
      if (input) input.value = generateRandomPin();
    });
  }
  const editClearPinBtn = document.getElementById("btn-edit-clear-pin");
  if (editClearPinBtn) {
    editClearPinBtn.addEventListener("click", () => {
      const input = document.getElementById("edit-creds-pin");
      if (input) input.value = "";
    });
  }

  const seqAllPinsBtn = document.getElementById("btn-edit-seq-all-pins");
  if (seqAllPinsBtn) {
    seqAllPinsBtn.addEventListener("click", () => {
      haptic();
      if (!editCredsContext.screens || editCredsContext.screens.length === 0) return;
      editCredsContext.screens.forEach((s, idx) => {
        const pName = editCredsContext.screenEdits[s.id]?.profileName || s.profile_name || `จอ ${idx + 1}`;
        const seqP = generateScreenNumberPin(idx + 1, pName);
        editCredsContext.randomizedPinsMap[s.id] = seqP;
        if (!editCredsContext.screenEdits[s.id]) editCredsContext.screenEdits[s.id] = {};
        editCredsContext.screenEdits[s.id].pinCode = seqP;
      });
      const activeScreenId = editCredsContext.selectedScreenId;
      const currentPinInput = document.getElementById("edit-creds-pin");
      if (currentPinInput && activeScreenId && editCredsContext.randomizedPinsMap[activeScreenId]) {
        currentPinInput.value = editCredsContext.randomizedPinsMap[activeScreenId];
      }
      renderScreenSelectOptions(editCredsContext.screens, activeScreenId);
      showToast(`🔢 ตั้ง PIN ประจำจอ (1111, 2222, ...) ให้ทุกจอ (${editCredsContext.screens.length} จอ) เรียบร้อย!`);
    });
  }

  const randomAllPinsBtn = document.getElementById("btn-edit-random-all-pins");
  if (randomAllPinsBtn) {
    randomAllPinsBtn.addEventListener("click", () => {
      haptic();
      if (!editCredsContext.screens || editCredsContext.screens.length === 0) return;
      editCredsContext.screens.forEach(s => {
        const newP = generateRandomPin();
        editCredsContext.randomizedPinsMap[s.id] = newP;
        if (!editCredsContext.screenEdits[s.id]) editCredsContext.screenEdits[s.id] = {};
        editCredsContext.screenEdits[s.id].pinCode = newP;
      });
      const activeScreenId = editCredsContext.selectedScreenId;
      const currentPinInput = document.getElementById("edit-creds-pin");
      if (currentPinInput && activeScreenId && editCredsContext.randomizedPinsMap[activeScreenId]) {
        currentPinInput.value = editCredsContext.randomizedPinsMap[activeScreenId];
      }
      renderScreenSelectOptions(editCredsContext.screens, activeScreenId);
      showToast(`🎲 สุ่ม PIN ใหม่ให้ทุกจอ (${editCredsContext.screens.length} จอ) เรียบร้อย!`);
    });
  }

  const screenSelect = document.getElementById("edit-creds-screen-select");
  if (screenSelect) {
    screenSelect.addEventListener("change", (e) => {
      saveCurrentScreenInputsToMemory();
      const newScreenId = e.target.value;
      editCredsContext.selectedScreenId = newScreenId;
      const screenObj = editCredsContext.screens.find(s => s.id === newScreenId);
      if (screenObj) populateScreenFields(screenObj);
    });
  }

  // Cancel buttons inside sheets
  document.querySelectorAll(".modal-cancel-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      closeSwapModal();
      closeExtendModal();
      closeEditCredsModal();
    });
  });

  // Raw modal close & copy
  const closeRawBtn = document.getElementById("btn-close-raw-modal");
  if (closeRawBtn) closeRawBtn.addEventListener("click", closeRawDataModal);
  const copyRawBtn = document.getElementById("btn-copy-raw-modal");
  if (copyRawBtn) {
    copyRawBtn.addEventListener("click", () => {
      const txt = document.getElementById("modal-raw-text-content")?.value;
      if (txt) {
        copyToClipboard(txt);
        showToast("📋 คัดลอกข้อความดิบเรียบร้อยแล้ว");
      }
    });
  }
}

// 1. Swap / Claim Modal (Custom Rich Screen Picker)
let swapCandidateItems = [];
let swapCustomSelectInitialized = false;
let swapOccupancyFilter = "all"; // "all" | "free" | "occupied"
let swapExactOrPlusOneFilter = false; // true = only master expiry == claim expiry or +1 day (custDiffDays 0 or 1)
let swapOldScreenStatus = "broken"; // "broken" | "available"

function isSwapItemExactOrPlusOneDay(item) {
  return Boolean(
    item &&
    item.custDiffDays !== null &&
    item.custDiffDays !== undefined &&
    (item.custDiffDays === 0 || item.custDiffDays === 1)
  );
}

function updateSwapFilterCounts() {
  const baseForOcc = swapExactOrPlusOneFilter
    ? swapCandidateItems.filter(isSwapItemExactOrPlusOneDay)
    : swapCandidateItems;
  const freeCount = baseForOcc.filter(x => !x.isOccupied).length;
  const occCount = baseForOcc.length - freeCount;
  const exactOrPlusOneCount = swapCandidateItems.filter(isSwapItemExactOrPlusOneDay).length;

  const cntAllEl = document.getElementById("swap-cnt-all");
  const cntFreeEl = document.getElementById("swap-cnt-free");
  const cntOccEl = document.getElementById("swap-cnt-occupied");
  const cntExactEl = document.getElementById("swap-cnt-exact-exp");
  if (cntAllEl) cntAllEl.textContent = String(baseForOcc.length);
  if (cntFreeEl) cntFreeEl.textContent = String(freeCount);
  if (cntOccEl) cntOccEl.textContent = String(occCount);
  if (cntExactEl) cntExactEl.textContent = String(exactOrPlusOneCount);
}

function updateSwapOldStatusUI() {
  const toggleEl = document.getElementById("swap-old-status-toggle");
  if (toggleEl) {
    toggleEl.querySelectorAll(".swap-old-status-btn").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.oldStatus === swapOldScreenStatus);
    });
  }
  const noteEl = document.getElementById("swap-modal-note");
  if (noteEl) {
    if (swapOldScreenStatus === "available") {
      noteEl.innerHTML = `💡 <strong>หมายเหตุ:</strong> ระบบจะ<strong>คืนจอเดิมเข้าคลัง (ว่างพร้อมขาย)</strong> หากไม่มีลูกค้าอื่นแชร์อยู่ และผูกสิทธิ์จอใหม่ให้ลูกค้าคนนี้ พร้อมคัดลอกสคริปต์ลง Clipboard ทันที`;
    } else {
      noteEl.innerHTML = `💡 <strong>หมายเหตุ:</strong> ระบบจะทำเครื่องหมายจอเดิมเป็น <em>"มีปัญหา"</em> และผูกสิทธิ์จอใหม่ให้กับลูกค้าคนนี้ พร้อมสร้างสคริปต์ส่งมอบและคัดลอกลง Clipboard ให้อัตโนมัติทันที`;
    }
  }
}

function initSwapCustomSelectListeners() {
  if (swapCustomSelectInitialized) return;
  swapCustomSelectInitialized = true;

  const container = document.getElementById("swap-custom-select-container");
  const trigger = document.getElementById("swap-custom-select-trigger");
  const searchInput = document.getElementById("swap-select-search");
  const filterBar = document.getElementById("swap-occupancy-filter-bar");
  const oldStatusToggle = document.getElementById("swap-old-status-toggle");

  if (oldStatusToggle) {
    oldStatusToggle.addEventListener("click", (e) => {
      const btn = e.target.closest(".swap-old-status-btn");
      if (!btn) return;
      haptic();
      swapOldScreenStatus = btn.dataset.oldStatus === "available" ? "available" : "broken";
      updateSwapOldStatusUI();
    });
  }

  if (trigger && container) {
    trigger.addEventListener("click", (e) => {
      e.stopPropagation();
      haptic();
      const isOpen = container.classList.toggle("open");
      trigger.setAttribute("aria-expanded", isOpen ? "true" : "false");
      if (isOpen && searchInput) {
        setTimeout(() => searchInput.focus(), 60);
      }
    });
  }

  if (searchInput) {
    searchInput.addEventListener("input", () => {
      renderSwapCustomOptions(searchInput.value);
    });
    searchInput.addEventListener("click", (e) => e.stopPropagation());
  }

  if (filterBar) {
    filterBar.addEventListener("click", (e) => {
      e.stopPropagation();
      const chip = e.target.closest(".swap-filter-chip");
      if (!chip) return;
      haptic();
      if (chip.dataset.expFilter === "exact_or_plus1") {
        swapExactOrPlusOneFilter = !swapExactOrPlusOneFilter;
        chip.classList.toggle("active", swapExactOrPlusOneFilter);
        chip.setAttribute("aria-pressed", swapExactOrPlusOneFilter ? "true" : "false");
        updateSwapFilterCounts();
        renderSwapCustomOptions(searchInput ? searchInput.value : "");
        return;
      }
      swapOccupancyFilter = chip.dataset.occFilter || "all";
      filterBar.querySelectorAll(".swap-filter-chip[data-occ-filter]").forEach(btn => {
        btn.classList.toggle("active", btn === chip);
      });
      renderSwapCustomOptions(searchInput ? searchInput.value : "");
    });
  }

  document.addEventListener("click", (e) => {
    if (container && container.classList.contains("open") && !container.contains(e.target)) {
      container.classList.remove("open");
      if (trigger) trigger.setAttribute("aria-expanded", "false");
    }
  });
}

function buildSwapMasterCustomerCountMap(accountsList = [], bindingsList = [], currentBinding = null) {
  const nowMs = Date.now();
  const activeBindingsByAccId = new Map();
  const skipBindingId = currentBinding ? currentBinding.id : null;
  (bindingsList || []).forEach(rb => {
    if (!rb || rb.reverted || rb._isReverted || !rb.account_id) return;
    if (skipBindingId && rb.id === skipBindingId) return;
    if (!activeBindingsByAccId.has(rb.account_id)) activeBindingsByAccId.set(rb.account_id, []);
    activeBindingsByAccId.get(rb.account_id).push(rb);
  });

  const masterTotalCustomersByKey = new Map();
  const masterTotalScreensByKey = new Map();

  (accountsList || []).forEach(a => {
    if (!a) return;
    const st = String(a.status || "").trim().toLowerCase();
    if (a.hasBroken || SWAP_PROBLEM_STATUS_SET.has(st)) return;
    if (a.expiry_date) {
      const expMs = new Date(a.expiry_date).getTime();
      if (!isNaN(expMs) && expMs <= nowMs) return;
    }
    const em = String(a.email || "").trim().toLowerCase();
    if (!em) return;
    const key = `${a.app_id || ""}::${em}`;
    const binds = activeBindingsByAccId.get(a.id) || [];
    const screenCustomers = binds.length > 0 ? binds.length : (st === "used" ? 1 : 0);
    masterTotalCustomersByKey.set(key, (masterTotalCustomersByKey.get(key) || 0) + screenCustomers);
    masterTotalScreensByKey.set(key, (masterTotalScreensByKey.get(key) || 0) + 1);
  });

  return { activeBindingsByAccId, masterTotalCustomersByKey, masterTotalScreensByKey };
}

function buildSwapAccountMeta(acc, b, masterStats = null) {
  const appObj = rawApps.find(ap => ap.id === acc.app_id);
  const appName = appObj ? (appObj.display_name || appObj.name) : (acc.app_name || "แอป");
  const pkgObj = acc.package_id ? rawPackages.find(p => p.id === acc.package_id) : null;
  const pkgName = (pkgObj ? pkgObj.name : (acc.package_name || "")).trim();

  const targetAppLower = (b.app_name || "").toLowerCase().trim();
  const accAppLower = (appObj ? (appObj.name || appObj.display_name || "") : (acc.app_name || "")).toLowerCase().trim();
  const accAppDisplayLower = (appObj ? (appObj.display_name || appObj.name || "") : (acc.app_name || "")).toLowerCase().trim();
  const isSameApp = Boolean(
    (b.app_id && acc.app_id && String(b.app_id) === String(acc.app_id)) ||
    (targetAppLower && accAppLower && (accAppLower.includes(targetAppLower) || targetAppLower.includes(accAppLower))) ||
    (targetAppLower && accAppDisplayLower && (accAppDisplayLower.includes(targetAppLower) || targetAppLower.includes(accAppDisplayLower)))
  );

  const targetPkgLower = (b.package_name || "").toLowerCase().trim();
  const accPkgLower = pkgName.toLowerCase().trim();
  const isSamePkg = Boolean(isSameApp && targetPkgLower && accPkgLower && (accPkgLower.includes(targetPkgLower) || targetPkgLower.includes(accPkgLower)));

  // Active customers currently sharing/occupying this screen
  const activeBindings = masterStats
    ? (masterStats.activeBindingsByAccId.get(acc.id) || [])
    : ((rawBindings && Array.isArray(rawBindings))
      ? rawBindings.filter(rb => !rb.reverted && !rb._isReverted && rb.account_id === acc.id && rb.id !== b.id)
      : []);
  const activeNames = [];
  activeBindings.forEach(rb => {
    const nm = (rb.customer_name || "").trim();
    if (nm && !activeNames.includes(nm)) activeNames.push(nm);
  });
  if (activeBindings.length === 0 && acc.status === "used" && acc.customer_id) {
    const legacyName = String(acc.customer_id).trim();
    if (legacyName) activeNames.push(legacyName);
  }
  const activeUserCount = activeBindings.length > 0 ? activeBindings.length : (acc.status === "used" ? 1 : 0);
  const isOccupied = activeUserCount > 0 || acc.status === "used";

  const emKey = String(acc.email || "").trim().toLowerCase();
  const masterKey = emKey ? `${acc.app_id || ""}::${emKey}` : "";
  const rawMasterCustomers = (masterStats && masterKey && masterStats.masterTotalCustomersByKey.has(masterKey))
    ? masterStats.masterTotalCustomersByKey.get(masterKey)
    : activeUserCount;
  const accountTotalCustomers = Math.max(activeUserCount, rawMasterCustomers);
  const accountTotalScreens = (masterStats && masterKey && masterStats.masterTotalScreensByKey.has(masterKey))
    ? masterStats.masterTotalScreensByKey.get(masterKey)
    : 1;

  const now = new Date();
  const claimRefAcc = (!b.expiry_date && b.account_id) ? allAccountsList.find(a => a.id === b.account_id) : null;
  const custExp = b.expiry_date
    ? new Date(b.expiry_date)
    : (claimRefAcc && claimRefAcc.expiry_date ? new Date(claimRefAcc.expiry_date) : null);
  const expDate = acc.expiry_date ? new Date(acc.expiry_date) : null;
  const isExpValid = expDate && !isNaN(expDate.getTime());
  let diffDays = null;
  let lessThanCustDays = 0;
  let custDiffDays = null; // positive = target expires AFTER customer, 0 = exact match, negative = target expires BEFORE customer
  let expDateShort = "";
  let expLabel = "ยังไม่ระบุวันหมดอายุ";
  let expColor = "#94a3b8";
  let expTone = "muted"; // "muted" | "healthy" | "warning" | "danger"

  if (isExpValid) {
    const isRowExpired = expDate.getTime() <= now.getTime();
    diffDays = Math.ceil((expDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
    expDateShort = formatDateThai(expDate);
    if (custExp && !isNaN(custExp.getTime())) {
      const targetMid = new Date(expDate.getFullYear(), expDate.getMonth(), expDate.getDate());
      const custMid = new Date(custExp.getFullYear(), custExp.getMonth(), custExp.getDate());
      custDiffDays = Math.round((targetMid.getTime() - custMid.getTime()) / 86400000);
    }

    if (isRowExpired) {
      expLabel = `หมดอายุแล้ว (${expDateShort})`;
      expColor = "#f87171";
      expTone = "danger";
    } else if (custDiffDays !== null && custDiffDays < 0) {
      lessThanCustDays = Math.abs(custDiffDays);
      expLabel = `${expDateShort} (เหลือ ${diffDays} วัน • ขาดอีก ${lessThanCustDays} วัน)`;
      expColor = "#fbbf24";
      expTone = "warning";
    } else {
      expLabel = `${expDateShort} (เหลือ ${diffDays} วัน)`;
      expColor = diffDays <= 3 ? "#fbbf24" : "#34d399";
      expTone = diffDays <= 3 ? "warning" : "healthy";
    }
  }

  return {
    acc,
    appName,
    appTheme: getAppTheme(appName),
    pkgName,
    isSameApp,
    isSamePkg,
    isOccupied,
    activeUserCount,
    accountTotalCustomers,
    accountTotalScreens,
    activeNames,
    hasExpiry: Boolean(isExpValid),
    isExpired: Boolean(isExpValid && expDate.getTime() <= now.getTime()),
    diffDays: diffDays ?? -1,
    lessThanCustDays,
    custDiffDays,
    expDateShort,
    expTone,
    expLabel,
    expColor
  };
}

function buildSwapMasterCountBadgeHtml(item) {
  const total = Number(item?.accountTotalCustomers || 0);
  const screens = Number(item?.accountTotalScreens || 0);
  const toneClass = total === 0
    ? "is-empty"
    : (total <= 4 ? "is-low" : (total <= 7 ? "is-mid" : "is-high"));
  const tooltip = screens > 0
    ? `จำนวนลูกค้ารวมทั้งบัญชีนี้ ${total} คน (จากทั้งหมด ${screens} จอ)`
    : `จำนวนลูกค้ารวมทั้งบัญชีนี้ ${total} คน`;
  return `<span class="swap-master-count-badge ${toneClass}" title="${escapeHtml(tooltip)}"><svg viewBox="0 0 24 24" width="10.5" height="10.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg><span>ทั้งบัญชี • ${total} คน</span></span>`;
}

function buildSwapOccupancyBadgeHtml(item) {
  const profileBadge = !item.isOccupied
    ? `<span class="swap-occ-badge is-free"><span class="swap-occ-dot"></span> ว่าง</span>`
    : `<span class="swap-occ-badge is-occupied">👥 ไม่ว่าง • ${item.activeUserCount} คน</span>`;
  return `${profileBadge}${buildSwapMasterCountBadgeHtml(item)}`;
}

function buildSwapSharersSublineHtml(item) {
  if (!item.isOccupied) return "";
  const names = item.activeNames || [];
  if (names.length === 0) {
    return `<div class="swap-opt-sharers"><span class="swap-sharers-label">👤 ใช้อยู่:</span> <span class="swap-sharers-names">มีลูกค้าใช้งาน (${item.activeUserCount} คน)</span></div>`;
  }
  const visible = names.slice(0, 3).join(", ");
  const extra = names.length > 3 ? ` +${names.length - 3} คน` : "";
  return `<div class="swap-opt-sharers" title="${escapeHtml(names.join(", "))}"><span class="swap-sharers-label">👤 ใช้อยู่:</span> <span class="swap-sharers-names">${escapeHtml(visible + extra)}</span></div>`;
}

function buildSwapExpiryPillsHtml(item) {
  const { isExpired, diffDays, lessThanCustDays, custDiffDays, expDateShort, expTone, expLabel } = item;
  if (!expDateShort) {
    return `<span class="swap-exp-pill tone-muted">⏳ ${escapeHtml(expLabel)}</span>`;
  }
  if (isExpired) {
    return `<span class="swap-exp-pill tone-danger">⚠️ หมดอายุแล้ว (${escapeHtml(expDateShort)})</span>`;
  }

  let custDiffPillHtml = "";
  if (custDiffDays !== null && custDiffDays !== undefined) {
    if (custDiffDays < 0) {
      const shortDays = Math.abs(custDiffDays);
      custDiffPillHtml = `<span class="swap-exp-diff-pill diff-short" title="วันหมดอายุบัญชีเป้าหมายหมดก่อนลูกค้า ${shortDays} วัน">⚠️ ขาดอีก ${shortDays} วัน</span>`;
    } else if (custDiffDays === 0) {
      custDiffPillHtml = `<span class="swap-exp-diff-pill diff-exact" title="วันหมดอายุบัญชีเป้าหมายตรงกับวันหมดอายุลูกค้าพอดี">✅ ตรงวันลูกค้าพอดี</span>`;
    } else {
      custDiffPillHtml = `<span class="swap-exp-diff-pill diff-surplus" title="วันหมดอายุบัญชีเป้าหมายเหลือมากกว่าลูกค้า ${custDiffDays} วัน">🟣 เกินลูกค้า +${custDiffDays} วัน</span>`;
    }
  } else if (lessThanCustDays > 0) {
    custDiffPillHtml = `<span class="swap-exp-diff-pill diff-short" title="วันหมดอายุบัญชีนี้น้อยกว่าวันหมดอายุของลูกค้า ${lessThanCustDays} วัน">⚠️ ขาดอีก ${lessThanCustDays} วัน</span>`;
  }

  return `
    <div class="swap-opt-exp-group">
      <span class="swap-exp-pill tone-${expTone}">
        <span>📅 ${escapeHtml(expDateShort)}</span>
        <span class="swap-exp-dot">•</span>
        <span>เหลือ ${diffDays} วัน</span>
      </span>
      ${custDiffPillHtml}
    </div>
  `;
}

function updateSwapOccupiedWarningBanner(item) {
  const warnEl = document.getElementById("swap-occupied-warning-banner");
  if (!warnEl) return;
  if (!item || !item.isOccupied) {
    warnEl.style.display = "none";
    warnEl.innerHTML = "";
    return;
  }
  const names = item.activeNames || [];
  const namesText = names.length > 0
    ? ` (${names.slice(0, 3).join(", ")}${names.length > 3 ? ` +${names.length - 3} คน` : ""})`
    : "";
  warnEl.innerHTML = `
    <span class="swap-warn-ico">⚠️</span>
    <div class="swap-warn-body">
      <div class="swap-warn-title">จอนี้มีลูกค้าใช้งานอยู่แล้ว ${item.activeUserCount} คน${escapeHtml(namesText)} • รวมทั้งบัญชี ${Number(item.accountTotalCustomers || 0)} คน</div>
      <div class="swap-warn-sub">หากกดยืนยัน ระบบจะผูกสิทธิ์ลูกค้าคนนี้เข้าไปใช้งานร่วมกัน (แชร์จอ)</div>
    </div>
  `;
  warnEl.style.display = "flex";
}

function updateSwapTriggerDisplay(selectedId) {
  const triggerContent = document.getElementById("swap-trigger-content");
  if (!triggerContent) return;

  const item = swapCandidateItems.find(x => x.acc.id === selectedId);
  updateSwapOccupiedWarningBanner(item);
  if (!item) {
    triggerContent.innerHTML = `<span class="swap-trigger-placeholder">-- ไม่พบบัญชีของแอปนี้ที่พร้อมสลับ --</span>`;
    return;
  }

  const { acc, appName, appTheme, pkgName, isSamePkg, isOccupied } = item;
  const recBadge = (!isOccupied && isSamePkg)
    ? `<span class="swap-badge-rec">✨ แนะนำ</span>`
    : "";

  triggerContent.innerHTML = `
    <div class="swap-opt-top">
      <div class="swap-opt-badges">
        <span class="swap-badge-app" style="background:${appTheme.gradient}; border-color:${appTheme.border};">${getAppLogoHtml(appName, "sm", appTheme)} ${escapeHtml(cleanAppDisplayName(appName))}</span>
        <span class="swap-badge-id">#${escapeHtml(acc.display_id || "-")}</span>
        <span class="swap-badge-profile">${escapeHtml(acc.profile_name || "จอว่าง")}</span>
      </div>
      <div class="swap-opt-top-right">
        ${buildSwapOccupancyBadgeHtml(item)}
        ${recBadge}
      </div>
    </div>
    <div class="swap-opt-mid">
      <span class="swap-opt-email">📧 ${escapeHtml(acc.email || "-")}</span>
      ${acc.pin_code ? `<span class="swap-opt-pin">PIN: ${escapeHtml(acc.pin_code)}</span>` : ""}
    </div>
    ${buildSwapSharersSublineHtml(item)}
    <div class="swap-opt-bot">
      <span class="swap-opt-pkg">📦 ${escapeHtml(pkgName || "ไม่ระบุแพ็กเกจ")}</span>
      ${buildSwapExpiryPillsHtml(item)}
    </div>
  `;
}

function renderSwapCustomOptions(filterText = "") {
  const listEl = document.getElementById("swap-select-options-list");
  const countEl = document.getElementById("swap-select-count");
  const select = document.getElementById("swap-target-account-select");
  if (!listEl) return;

  const q = (filterText || "").toLowerCase().trim();
  const byExpiry = swapExactOrPlusOneFilter
    ? swapCandidateItems.filter(isSwapItemExactOrPlusOneDay)
    : swapCandidateItems;

  const byOccupancy = byExpiry.filter(item => {
    if (swapOccupancyFilter === "free") return !item.isOccupied;
    if (swapOccupancyFilter === "occupied") return item.isOccupied;
    return true;
  });

  let filtered = q
    ? byOccupancy.filter(item => {
        const { acc, appName, pkgName, activeNames } = item;
        const hay = `${appName} ${pkgName} ${acc.email || ""} ${acc.display_id || ""} ${acc.profile_name || ""} ${acc.pin_code || ""} ${(activeNames || []).join(" ")}`.toLowerCase();
        return hay.includes(q);
      })
    : byOccupancy;

  if (swapExactOrPlusOneFilter && filtered.length > 1) {
    filtered = [...filtered].sort((a, z) => {
      if (a.custDiffDays !== z.custDiffDays) return a.custDiffDays - z.custDiffDays; // 0 (exact) first, then +1
      if (a.activeUserCount !== z.activeUserCount) return a.activeUserCount - z.activeUserCount;
      if (a.accountTotalCustomers !== z.accountTotalCustomers) return a.accountTotalCustomers - z.accountTotalCustomers;
      if (a.isSamePkg !== z.isSamePkg) return a.isSamePkg ? -1 : 1;
      return (a.acc.profile_name || "").localeCompare(z.acc.profile_name || "", "th", { numeric: true });
    });
  }

  if (countEl) {
    countEl.textContent = `${filtered.length} จอ`;
  }

  if (filtered.length === 0) {
    const emptyMsg = swapCandidateItems.length === 0
      ? "📭 ไม่พบบัญชีของแอปนี้ที่พร้อมใช้งานในคลัง"
      : (swapExactOrPlusOneFilter
          ? (swapOccupancyFilter === "free"
              ? "📭 ไม่มีจอว่างที่หมดอายุตรงวันหรือเกิน +1 วัน (ลองสลับไปดูแท็บ 'จอมีคนใช้' หรือ 'ทั้งหมด')"
              : "📭 ไม่พบโปรไฟล์ที่วันหมดอายุบัญชีหลักตรงวันลูกค้าพอดีหรือเกิน +1 วัน")
          : (swapOccupancyFilter === "free"
              ? "📭 ไม่มีจอว่างของแอปนี้ (ลองสลับไปดูแท็บ 'จอมีคนใช้' หรือ 'ทั้งหมด')"
              : "📭 ไม่พบจอที่ตรงกับตัวกรองหรือคำค้นหา"));
    listEl.innerHTML = `<div class="swap-opt-empty">${emptyMsg}</div>`;
    return;
  }

  const currentVal = select ? select.value : "";
  listEl.innerHTML = "";

  filtered.forEach((item, idx) => {
    const { acc, appName, appTheme, pkgName, isSamePkg, isOccupied } = item;
    const isSelected = acc.id === currentVal;
    const cardBtn = document.createElement("button");
    cardBtn.type = "button";
    cardBtn.className = `swap-option-card ${isSelected ? "selected" : ""} ${isOccupied ? "is-occupied" : "is-free"}`;

    const recBadge = (!isOccupied && isSamePkg)
      ? `<span class="swap-badge-rec">✨ ตรงแพ็กเกจ</span>`
      : (!isOccupied && idx === 0 ? `<span class="swap-badge-rec">✨ แนะนำ</span>` : "");

    cardBtn.innerHTML = `
      <div class="swap-opt-top">
        <div class="swap-opt-badges">
          <span class="swap-badge-app" style="background:${appTheme.gradient}; border-color:${appTheme.border};">${getAppLogoHtml(appName, "sm", appTheme)} ${escapeHtml(cleanAppDisplayName(appName))}</span>
          <span class="swap-badge-id">#${escapeHtml(acc.display_id || "-")}</span>
          <span class="swap-badge-profile">${escapeHtml(acc.profile_name || "จอว่าง")}</span>
        </div>
        <div class="swap-opt-top-right">
          ${buildSwapOccupancyBadgeHtml(item)}
          ${isSelected ? `<span class="swap-badge-selected">✓ เลือกอยู่</span>` : recBadge}
        </div>
      </div>
      <div class="swap-opt-mid">
        <span class="swap-opt-email">📧 ${escapeHtml(acc.email || "-")}</span>
        ${acc.pin_code ? `<span class="swap-opt-pin">PIN: ${escapeHtml(acc.pin_code)}</span>` : `<span style="font-size:10px; color:#64748b;">ไม่มี PIN</span>`}
      </div>
      ${buildSwapSharersSublineHtml(item)}
      <div class="swap-opt-bot">
        <span class="swap-opt-pkg">📦 ${escapeHtml(pkgName || "ไม่ระบุแพ็กเกจ")}</span>
        ${buildSwapExpiryPillsHtml(item)}
      </div>
    `;

    cardBtn.addEventListener("click", () => {
      haptic();
      if (select) {
        select.value = acc.id;
        select.dispatchEvent(new Event("change"));
      }
      updateSwapTriggerDisplay(acc.id);
      renderSwapCustomOptions(document.getElementById("swap-select-search")?.value || "");
      const container = document.getElementById("swap-custom-select-container");
      const trigger = document.getElementById("swap-custom-select-trigger");
      if (container) container.classList.remove("open");
      if (trigger) trigger.setAttribute("aria-expanded", "false");
    });

    listEl.appendChild(cardBtn);
  });
}

const SWAP_PROBLEM_STATUS_SET = new Set([
  "broken",
  "locked",
  "expired_master",
  "password_changed",
  "wrong_password",
  "member_dropped",
  "household_blocked",
  "archived",
  "deleted"
]);

function getSwapIneligibleContext(accountsList = []) {
  const nowMs = Date.now();
  const brokenAppEmailSet = new Set();
  const brokenAnyEmailSet = new Set();
  const masterLatestExpiryByAppEmail = new Map();

  (accountsList || []).forEach(a => {
    if (!a) return;
    const st = String(a.status || "").trim().toLowerCase();
    const em = String(a.email || "").trim().toLowerCase();
    const key = em ? `${a.app_id || ""}::${em}` : "";

    if (em && (a.hasBroken || SWAP_PROBLEM_STATUS_SET.has(st))) {
      brokenAppEmailSet.add(key);
      brokenAnyEmailSet.add(em);
    }
    if (key && a.expiry_date) {
      const t = new Date(a.expiry_date).getTime();
      if (!isNaN(t)) {
        const prev = masterLatestExpiryByAppEmail.get(key);
        if (prev === undefined || t > prev) {
          masterLatestExpiryByAppEmail.set(key, t);
        }
      }
    }
  });

  return { nowMs, brokenAppEmailSet, brokenAnyEmailSet, masterLatestExpiryByAppEmail };
}

function isAccountEligibleForSwap(acc, ctx = null) {
  if (!acc) return false;
  const { nowMs, brokenAppEmailSet, brokenAnyEmailSet, masterLatestExpiryByAppEmail } = ctx || getSwapIneligibleContext(allAccountsList);
  const st = String(acc.status || "").trim().toLowerCase();

  // Strictly allow only healthy 'available' or 'used' screens (exclude broken, pending_verify, expired_master, etc.)
  if (acc.hasBroken || (st !== "available" && st !== "used")) return false;

  // Strictly exclude any screen whose master account email has a broken/problem screen in the same app
  const em = String(acc.email || "").trim().toLowerCase();
  const key = em ? `${acc.app_id || ""}::${em}` : "";
  if (key && brokenAppEmailSet.has(key)) return false;
  if (!acc.app_id && em && brokenAnyEmailSet.has(em)) return false;

  // Strictly exclude expired master accounts (own expiry_date <= now OR missing own expiry when master expiry <= now)
  if (acc.expiry_date) {
    const expMs = new Date(acc.expiry_date).getTime();
    if (!isNaN(expMs) && expMs <= nowMs) return false;
  } else if (key && masterLatestExpiryByAppEmail.has(key)) {
    if (masterLatestExpiryByAppEmail.get(key) <= nowMs) return false;
  }

  return true;
}

function openSwapModal(bindingId) {
  haptic();
  initSwapCustomSelectListeners();

  const b = rawBindings.find(x => x.id === bindingId);
  if (!b) return;

  targetBindingForSwap = b;
  const linkedAcc = b.account_id ? allAccountsList.find(a => a.id === b.account_id) : null;
  const details = extractBindingDetails(b, linkedAcc);

  const infoBox = document.getElementById("swap-cust-info-box");
  if (infoBox) {
    infoBox.innerHTML = `
      <div>👤 ลูกค้า: <strong>คุณ ${escapeHtml(b.customer_name)}</strong></div>
      <div>🎬 แอป: <strong>${escapeHtml(b.app_name)}</strong> (${escapeHtml(b.package_name || '-')})</div>
      <div>📦 บัญชีเดิม: <span style="color:#38bdf8;">${escapeHtml(details.email || '-')}</span> ${details.displayId ? '#' + escapeHtml(details.displayId) : ''} (${escapeHtml(details.profileName || 'จอเดิม')})</div>
      <div>⏳ วันหมดอายุคงเดิม: <strong>${formatDateThai(b.expiry_date ? new Date(b.expiry_date) : new Date())}</strong></div>
    `;
  }

  // Populate same-app non-broken accounts (both free & occupied/shared)
  const select = document.getElementById("swap-target-account-select");
  const searchInput = document.getElementById("swap-select-search");
  const container = document.getElementById("swap-custom-select-container");
  const trigger = document.getElementById("swap-custom-select-trigger");
  const filterBar = document.getElementById("swap-occupancy-filter-bar");
  if (searchInput) searchInput.value = "";
  if (container) container.classList.remove("open");
  if (trigger) trigger.setAttribute("aria-expanded", "false");

  // Reset occupancy & expiry filters + old screen status to defaults
  swapOccupancyFilter = "all";
  swapExactOrPlusOneFilter = false;
  swapOldScreenStatus = "broken";
  updateSwapOldStatusUI();
  if (filterBar) {
    filterBar.querySelectorAll(".swap-filter-chip[data-occ-filter]").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.occFilter === "all");
    });
    const exactExpBtn = document.getElementById("swap-filter-exact-exp");
    if (exactExpBtn) {
      exactExpBtn.classList.remove("active");
      exactExpBtn.setAttribute("aria-pressed", "false");
    }
  }

  // Strictly lock to the SAME app and NEVER allow broken/problem, pending_verify, or expired master accounts
  const swapGuardCtx = getSwapIneligibleContext(allAccountsList);
  const swapMasterStats = buildSwapMasterCustomerCountMap(allAccountsList, rawBindings, b);
  const candidates = allAccountsList.filter(a => a.id !== b.account_id && isAccountEligibleForSwap(a, swapGuardCtx));
  const enriched = candidates.map(acc => buildSwapAccountMeta(acc, b, swapMasterStats));
  const sameAppList = enriched.filter(x => x.isSameApp && !x.isExpired);

  // Sort: 1) Free (0 users) first -> fewest users, 2) Most remaining days first, 3) Fewest total master-account users, 4) Same package, 5) Profile name
  const displayItems = sameAppList.sort((a, z) => {
    if (a.activeUserCount !== z.activeUserCount) return a.activeUserCount - z.activeUserCount;
    const aDays = a.hasExpiry ? a.diffDays : -1;
    const zDays = z.hasExpiry ? z.diffDays : -1;
    if (zDays !== aDays) return zDays - aDays;
    if (a.accountTotalCustomers !== z.accountTotalCustomers) return a.accountTotalCustomers - z.accountTotalCustomers;
    if (a.isSamePkg !== z.isSamePkg) return a.isSamePkg ? -1 : 1;
    return (a.acc.profile_name || "").localeCompare(z.acc.profile_name || "", "th", { numeric: true });
  });

  swapCandidateItems = displayItems;

  // Update quick-filter counts (occupancy + exact/plus-1-day expiry)
  updateSwapFilterCounts();

  if (select) {
    select.innerHTML = `<option value="">-- เลือกบัญชีจากคลัง (เฉพาะแอปเดียวกัน) --</option>`;
    displayItems.forEach(({ acc, appName, isOccupied, activeUserCount, accountTotalCustomers }) => {
      const opt = document.createElement("option");
      opt.value = acc.id;
      const occTag = isOccupied ? `ไม่ว่าง ${activeUserCount} คน` : "ว่าง";
      opt.textContent = `[${appName}] #${acc.display_id || '-'} • ${acc.email} (${acc.profile_name || 'จอว่าง'}) [${occTag} | ทั้งบัญชี ${accountTotalCustomers} คน]`;
      select.appendChild(opt);
    });

    if (displayItems.length > 0) {
      select.value = displayItems[0].acc.id;
    } else {
      select.value = "";
    }
  }

  updateSwapTriggerDisplay(select ? select.value : "");
  renderSwapCustomOptions("");

  const modal = document.getElementById("modal-swap-account");
  if (modal) modal.style.display = "flex";
}

function closeSwapModal() {
  const modal = document.getElementById("modal-swap-account");
  if (modal) modal.style.display = "none";
  const container = document.getElementById("swap-custom-select-container");
  const trigger = document.getElementById("swap-custom-select-trigger");
  if (container) container.classList.remove("open");
  if (trigger) trigger.setAttribute("aria-expanded", "false");
  targetBindingForSwap = null;
}

async function executeConfirmSwap() {
  if (!targetBindingForSwap) return;

  const b = targetBindingForSwap;
  const select = document.getElementById("swap-target-account-select");
  const targetAccountId = select ? select.value : "";

  if (!targetAccountId) {
    showToast("❌ กรุณาเลือกบัญชี/จอใหม่จากคลัง!");
    return;
  }

  const newAcc = allAccountsList.find(a => a.id === targetAccountId);
  if (!newAcc) {
    showToast("❌ ไม่พบบัญชีที่เลือกในระบบ");
    return;
  }
  if (!isAccountEligibleForSwap(newAcc)) {
    showToast("❌ บัญชีนี้มีสถานะมีปัญหาหรือบัญชีหลักหมดอายุแล้ว กรุณาเลือกบัญชีอื่น", "error");
    return;
  }

  const confirmBtn = document.getElementById("btn-confirm-swap");
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.textContent = "⏳ กำลังสลับบัญชี...";
  }

  try {
    // 1. Update old account status according to selected mode ("broken" vs "available")
    if (b.account_id) {
      if (swapOldScreenStatus === "available") {
        const oldAcc = allAccountsList.find(a => a.id === b.account_id);
        const unbindRes = determineAccountStatusAfterUnbind(oldAcc, [b.id]);
        const restorePkg = (unbindRes.status === "available" && oldAcc) ? resolveMasterPackageIdForAccount(oldAcc) : null;
        const oldPatch = {
          status: unbindRes.status,
          customer_id: unbindRes.customer_id,
          sold_at: unbindRes.sold_at
        };
        if (restorePkg && restorePkg.targetPackageId) {
          oldPatch.package_id = restorePkg.targetPackageId;
        }
        await patchDatabase("accounts", b.account_id, oldPatch);
      } else {
        await patchDatabase("accounts", b.account_id, { status: "broken" });
      }
    }

    // 2. Mark new account as used (preserve existing expiry date & sold_at if already shared)
    const newAccPatch = {
      status: "used",
      customer_id: b.customer_name,
      sold_at: newAcc.sold_at || new Date().toISOString()
    };
    if (!newAcc.expiry_date) {
      newAccPatch.expiry_date = b.expiry_date;
    }
    await patchDatabase("accounts", newAcc.id, newAccPatch);

    // 3. Update customer_binding
    const newRawData = `อีเมล: ${newAcc.email}\nรหัสผ่าน: ${newAcc.password}\nID จอ: #${newAcc.display_id || '-'}\nโปรไฟล์: ${newAcc.profile_name || 'จอที่กำหนด'}${newAcc.pin_code ? '\nPIN: ' + newAcc.pin_code : ''}`;
    await patchDatabase("customer_bindings", b.id, {
      account_id: newAcc.id,
      supplier_order_id: newAcc.supplier_order_id || b.supplier_order_id || null,
      supplier_url: newAcc.supplier_url || b.supplier_url || null,
      raw_account_data: newRawData
    });

    // 4. Generate handover script & copy (matching app rules + screen ID from buildUnifiedHandoverText)
    const handoverText = buildSwapHandoverText(b, newAcc);

    await copyToClipboard(handoverText);
    closeSwapModal();
    showToast(`✅ เคลมจอสำเร็จ & คัดลอกข้อมูลใหม่ส่งลูกค้าแล้ว!`);
    await loadData(true);
  } catch (err) {
    console.error("Swap account error:", err);
    showToast("❌ เคลมจอไม่สำเร็จ: " + err.message);
  } finally {
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.textContent = "🔄 ยืนยันเคลมจอ & สลับบัญชี";
    }
  }
}

function buildSwapHandoverText(b, newAcc) {
  const appName = b.app_name || newAcc.app_name || "App";
  const cleanId = (newAcc.display_id && newAcc.display_id !== "-" && newAcc.display_id !== "undefined")
    ? String(newAcc.display_id).trim().replace(/^#/, '')
    : "";
  const headerTitle = cleanId
    ? `🔄 แจ้งเปลี่ยนบัญชีใหม่ (เคลมจอ) ${appName} #${cleanId}`
    : `🔄 แจ้งเปลี่ยนบัญชีใหม่ (เคลมจอ) ${appName}`;

  const pkgObj = newAcc.package_id ? rawPackages.find(p => p.id === newAcc.package_id) : null;
  const pkgName = (b.package_name || (pkgObj ? pkgObj.name : "") || "").trim();

  const appObj = (rawApps && rawApps.length > 0)
    ? (rawApps.find(a => a.id === newAcc.app_id) ||
       rawApps.find(a => (a.name || '').toLowerCase() === appName.toLowerCase()) ||
       rawApps.find(a => (a.display_name || '').toLowerCase() === appName.toLowerCase()))
    : null;

  const showProfile = appObj ? (appObj.show_profile !== false && appObj.show_profile !== 0 && appObj.show_profile !== "0") : true;
  const showPin = appObj ? (appObj.show_pin !== false && appObj.show_pin !== 0 && appObj.show_pin !== "0") : true;

  const isNetflix = appName.toLowerCase().includes("netflix");
  const isWrongPassword = isNetflix && (
    newAcc.problemType === "wrong_password" ||
    (typeof newAcc.password === "string" && (newAcc.password.includes("OTP") || newAcc.password.includes("แอดมิน")))
  );
  const passwordDisplay = isWrongPassword ? "เข้าระบบแบบ OTP ได้จากแอดมิน" : (newAcc.password || "-");

  const cleanScreenName = (newAcc.profile_name || "จอที่กำหนด").trim();
  const formattedProfile = cleanScreenName.startsWith("🟢") ? cleanScreenName : `🟢 ${cleanScreenName}`;
  const pinDisplay = (newAcc.pin_code && newAcc.pin_code !== "-" && newAcc.pin_code !== "undefined")
    ? `PIN: ${newAcc.pin_code}`
    : "ไม่มี PIN";

  // Check if user customized Claim script in Script Studio
  const studioClaim = renderStudioTemplateIfCustomized("claim", appObj ? appObj.id : newAcc.app_id, {
    app_name: appName.toUpperCase(),
    package_name: pkgName || "แพ็กเกจพรีเมียม",
    package_id: newAcc.package_id || "",
    display_id: cleanId || "-",
    customer_name: b.customer_name || "ลูกค้า",
    email: newAcc.email || "-",
    password: passwordDisplay,
    profile: cleanScreenName,
    pin: (newAcc.pin_code && newAcc.pin_code !== "-" && newAcc.pin_code !== "undefined") ? newAcc.pin_code : "ไม่มี PIN",
    device: b.device_type || "มือถือ / PC",
    expiry_date: b.expiry_date ? formatDateThai(new Date(b.expiry_date)) : "-",
    otp_link: newAcc.cookie_data || ""
  });
  if (studioClaim) return studioClaim;

  let script = `${headerTitle}\n`;
  if (pkgName) {
    script += `[${pkgName}]\n`;
  }
  script += `━━━━━━━━━━━━━━━━━━\n`;
  script += `👤 คุณ ${b.customer_name}\n`;
  script += `⏳ วันหมดอายุคงเดิม: ${formatDateThai(b.expiry_date ? new Date(b.expiry_date) : new Date())}\n`;
  script += `━━━━━━━━━━━━━━━━━━\n`;
  script += `📧 อีเมล: ${newAcc.email || "-"}\n`;
  script += `🔑 รหัสผ่าน: ${passwordDisplay}\n`;
  if (showProfile) {
    script += `👤 โปรไฟล์/จอ: ${formattedProfile}\n`;
  }
  if (showPin) {
    script += `🔢 ${pinDisplay}\n`;
  }
  script += `━━━━━━━━━━━━━━━━━━\n`;

  const deliverySections = getAppDeliverySegments(appObj);
  if (deliverySections.length > 0) {
    script += `\n${deliverySections.join("\n\n")}\n`;
    script += `━━━━━━━━━━━━━━━━━━\n`;
  }

  script += `🙏 ขออภัยในความไม่สะดวกด้วยนะครับ เข้าใช้งานได้ทันทีครับ ✨`;
  return script;
}

function isExemptApp(appOrBind) {
  const name = ((typeof appOrBind === "string" ? appOrBind : (appOrBind?.app_name || "")) || "").toLowerCase();
  return name.includes("prime") || name.includes("netflix") || name.includes("hbo");
}

// Resolve the true master account package_id when reverting a borrowed/reassigned screen back to stock
function resolveMasterPackageIdForAccount(acc) {
  if (!acc || !acc.email || !acc.app_id || !Array.isArray(allAccountsList)) return null;
  const normEmail = String(acc.email).trim().toLowerCase();
  const sameEmailScreens = allAccountsList.filter(a =>
    a &&
    String(a.app_id) === String(acc.app_id) &&
    String(a.email || "").trim().toLowerCase() === normEmail
  );
  const totalScreens = sameEmailScreens.length;
  if (totalScreens <= 1) return null;

  const siblings = sameEmailScreens.filter(a => a.id !== acc.id && a.package_id);
  if (siblings.length === 0) return null;

  const counts = new Map();
  siblings.forEach(s => {
    const pid = String(s.package_id);
    counts.set(pid, (counts.get(pid) || 0) + 1);
  });

  const getPkg = (pid) => (Array.isArray(rawPackages) ? rawPackages.find(p => String(p.id) === String(pid)) : null);

  const ranked = Array.from(counts.entries()).sort(([pidA, cntA], [pidB, cntB]) => {
    const pkgA = getPkg(pidA);
    const pkgB = getPkg(pidB);
    const fitA = (pkgA && Number(pkgA.screens || 0) >= totalScreens) ? 1 : 0;
    const fitB = (pkgB && Number(pkgB.screens || 0) >= totalScreens) ? 1 : 0;
    if (fitA !== fitB) return fitB - fitA;
    return cntB - cntA;
  });

  const [masterPkgId, masterCount] = ranked[0] || [];
  if (!masterPkgId || String(masterPkgId) === String(acc.package_id || "")) return null;

  const curPkg = acc.package_id ? getPkg(acc.package_id) : null;
  const masterPkg = getPkg(masterPkgId);
  const isUnderCounted = Boolean(
    curPkg && masterPkg &&
    Number(curPkg.screens || 0) > 0 &&
    Number(curPkg.screens || 0) < totalScreens &&
    Number(masterPkg.screens || 0) >= totalScreens
  );
  const isMajority = masterCount >= Math.ceil(siblings.length / 2);

  if (!isUnderCounted && !isMajority) return null;

  return {
    targetPackageId: masterPkgId,
    targetPackageName: masterPkg ? masterPkg.name : "",
    currentPackageName: curPkg ? curPkg.name : "",
    totalScreens
  };
}

function determineAccountStatusAfterUnbind(acc, excludeBindingIds = [], isExempt = false, remainingDays = 999) {
  if (!acc || !acc.id) {
    return {
      status: "available",
      customer_id: null,
      sold_at: null,
      hasOtherActiveUsers: false,
      primaryRemainingCustomer: null,
      remainingCount: 0
    };
  }

  const excludeSet = new Set(
    (Array.isArray(excludeBindingIds) ? excludeBindingIds : [excludeBindingIds]).filter(Boolean)
  );

  const remainingBindings = rawBindings.filter(b => 
    !b.reverted && 
    b.account_id === acc.id && 
    !excludeSet.has(b.id)
  );

  // Filter bindings that are still active (not expired)
  const activeUnexpired = remainingBindings.filter(b => {
    if (!b.expiry_date) return true;
    return new Date(b.expiry_date).getTime() > Date.now();
  });

  if (activeUnexpired.length > 0) {
    return {
      status: "used",
      customer_id: activeUnexpired[0].customer_name || null,
      sold_at: acc.sold_at || activeUnexpired[0].created_at || null,
      hasOtherActiveUsers: true,
      primaryRemainingCustomer: activeUnexpired[0].customer_name,
      remainingCount: activeUnexpired.length
    };
  } else if (remainingBindings.length > 0) {
    return {
      status: "used",
      customer_id: remainingBindings[0].customer_name || null,
      sold_at: acc.sold_at || remainingBindings[0].created_at || null,
      hasOtherActiveUsers: true,
      primaryRemainingCustomer: remainingBindings[0].customer_name,
      remainingCount: remainingBindings.length
    };
  } else {
    const targetStatus = (!isExempt && remainingDays < 2) ? "used" : "available";
    return {
      status: targetStatus,
      customer_id: null,
      sold_at: null,
      hasOtherActiveUsers: false,
      primaryRemainingCustomer: null,
      remainingCount: 0
    };
  }
}

// 2. Revert Single Binding
async function executeRevertBinding(bindingId) {
  haptic();
  const b = rawBindings.find(x => x.id === bindingId);
  if (!b) return;

  const acc = b.account_id ? (accountsByIdMap.get(b.account_id) || allAccountsList.find(a => a.id === b.account_id)) : null;
  const isExempt = isExemptApp(b.app_name || acc?.app_name);
  let remainingDays = 999;
  if (acc && acc.expiry_date) {
    const diffMs = new Date(acc.expiry_date).getTime() - Date.now();
    remainingDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
  }
  const resolution = acc ? determineAccountStatusAfterUnbind(acc, [b.id], isExempt, remainingDays) : null;
  const restorePkg = (acc && resolution && resolution.status === "available") ? resolveMasterPackageIdForAccount(acc) : null;

  let confirmMsg = `คุณต้องการปลดลิ้งก์สิทธิ์ของคุณ ${b.customer_name} (${b.app_name}) ใช่หรือไม่?\n`;
  if (resolution && resolution.hasOtherActiveUsers) {
    confirmMsg += `(จอนี้จะยังคงสถานะใช้งานต่อ เนื่องจากยังมีคุณ "${resolution.primaryRemainingCustomer}" ใช้งานอยู่)`;
  } else {
    confirmMsg += `(ระบบจะดีดบัญชีและสิทธิ์หน้าจอนี้กลับคลังเพื่อให้ว่างสำหรับขายต่อทันที)`;
    if (restorePkg && restorePkg.targetPackageName) {
      confirmMsg += `\n\n🔄 ตรวจพบจอนี้เคยถูกยืม/เปลี่ยนแพ็กเกจ: ระบบจะคืนแพ็กเกจกลับเป็น "${restorePkg.targetPackageName}" ตามบัญชีหลัก (${restorePkg.totalScreens} จอ) ให้อัตโนมัติ`;
    }
  }

  if (!confirm(confirmMsg)) {
    return;
  }

  showToast("⏳ กำลังดำเนินการปลดลิ้งก์และคืนคลัง...");

  try {
    // 1. Mark binding reverted = true
    await patchDatabase("customer_bindings", b.id, { reverted: true });
    b.reverted = true;

    // 2. If account linked, update status according to resolution (and restore master package_id if borrowed)
    if (acc) {
      if (resolution.status === "available") {
        const isNetflixRevert = isNetflixAppObj(b.app_name) || isNetflixAppObj(acc.app_name) || isNetflixAppObj(rawApps.find(a => a.id === acc.app_id));
        const availPatch = {
          status: "available",
          customer_id: null,
          sold_at: null
        };
        if (isNetflixRevert) {
          availPatch.device_type = null;
        }
        if (restorePkg && restorePkg.targetPackageId) {
          availPatch.package_id = restorePkg.targetPackageId;
        }
        await patchDatabase("accounts", acc.id, availPatch);
        if (restorePkg && restorePkg.targetPackageName) {
          showToast(`↩️ คืนจอเข้าสต็อก & คืนแพ็กเกจกลับเป็น "${restorePkg.targetPackageName}" เรียบร้อย!`);
        } else {
          showToast("↩️ ปลดสิทธิ์และคืนจอเข้าสต็อกพร้อมขายเรียบร้อยแล้ว!");
        }
      } else {
        await patchDatabase("accounts", acc.id, {
          status: "used",
          customer_id: resolution.customer_id,
          sold_at: resolution.sold_at
        });
        showToast(`↩️ ปลดสิทธิ์สำเร็จ (จอยังคงมีคุณ ${resolution.primaryRemainingCustomer || 'ลูกค้า'} ใช้งานอยู่)`);
      }
    } else {
      showToast("↩️ ปลดสิทธิ์เรียบร้อยแล้ว");
    }

    await loadData(true);
  } catch (err) {
    console.error("Revert binding error:", err);
    showToast("❌ ปลดสิทธิ์ไม่สำเร็จ: " + err.message);
  }
}

// 2.1 Batch Revert Expired Bindings (1-Click Revert from Expiry Tracker)
async function batchRevertExpiredBindings(bindingsToRevert) {
  haptic();
  if (!bindingsToRevert || bindingsToRevert.length === 0) {
    showToast("⚠️ ไม่มีรายการให้ปลดลิ้งก์");
    return;
  }

  const count = bindingsToRevert.length;
  if (!confirm(`⚠️ ยืนยันการ "ปลดลิ้งก์ทั้งหมด" จำนวน ${count} รายการหรือไม่?\n\n(ระบบจะเปลี่ยนสถานะ reverted = true และคืนสถานะจอเข้าคลัง โดยจอที่ยังมีลูกค้าคนอื่นใช้งานอยู่จะคงสถานะใช้แล้ว และรายการที่อายุบัญชีหลักเหลือน้อยกว่า 2 วัน จะติดสถานะใช้แล้ว ยกเว้น Prime/Netflix/HBO ที่จะคืนคลังปกติ)`)) {
    return;
  }

  showToast(`⏳ กำลังปลดลิ้งก์ทั้งหมด ${count} รายการ...`);

  const bindIds = bindingsToRevert.map(b => b.id);

  // Group affected accounts
  const affectedAccountIds = [...new Set(bindingsToRevert.map(b => b.account_id).filter(Boolean))];

  const availableAccountUpdates = []; // { id, package_id? }
  const usedAccountUpdates = []; // { id, customer_id, sold_at }

  affectedAccountIds.forEach(accId => {
    const acc = accountsByIdMap.get(accId) || allAccountsList.find(a => a.id === accId);
    if (!acc) return;
    const sampleBind = bindingsToRevert.find(b => b.account_id === accId) || {};
    const isExempt = isExemptApp(sampleBind.app_name || acc.app_name);

    let remainingDays = 999;
    if (acc.expiry_date) {
      const diffMs = new Date(acc.expiry_date).getTime() - Date.now();
      remainingDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
    }

    const resolution = determineAccountStatusAfterUnbind(acc, bindIds, isExempt, remainingDays);

    if (resolution.status === "available") {
      const restorePkg = resolveMasterPackageIdForAccount(acc);
      const isNetflixItem = isNetflixAppObj(sampleBind.app_name) || isNetflixAppObj(acc.app_name) || isNetflixAppObj(rawApps.find(a => a.id === acc.app_id));
      availableAccountUpdates.push({
        id: accId,
        package_id: restorePkg ? restorePkg.targetPackageId : null,
        isNetflix: isNetflixItem
      });
    } else {
      usedAccountUpdates.push({
        id: accId,
        customer_id: resolution.customer_id,
        sold_at: resolution.sold_at
      });
    }
  });

  try {
    // 1. Patch customer_bindings in batches of 20
    const chunkSize = 20;
    for (let i = 0; i < bindIds.length; i += chunkSize) {
      const chunk = bindIds.slice(i, i + chunkSize);
      await Promise.all(chunk.map(id => patchDatabase("customer_bindings", id, { reverted: true })));
    }

    // 2. Patch available accounts (and restore master package_id if borrowed)
    for (let i = 0; i < availableAccountUpdates.length; i += chunkSize) {
      const chunk = availableAccountUpdates.slice(i, i + chunkSize);
      await Promise.all(chunk.map(item => {
        const patch = {
          status: "available",
          sold_at: null,
          customer_id: null
        };
        if (item.isNetflix) patch.device_type = null;
        if (item.package_id) patch.package_id = item.package_id;
        return patchDatabase("accounts", item.id, patch);
      }));
    }

    // 3. Patch used accounts
    for (let i = 0; i < usedAccountUpdates.length; i += chunkSize) {
      const chunk = usedAccountUpdates.slice(i, i + chunkSize);
      await Promise.all(chunk.map(u => patchDatabase("accounts", u.id, {
        status: "used",
        sold_at: u.sold_at,
        customer_id: u.customer_id
      })));
    }

    showToast(`✅ ปลดลิ้งก์ ${count} รายการและอัปเดตสต็อกเรียบร้อยแล้ว!`);
    await loadData(true);
  } catch (err) {
    console.error("Batch revert error:", err);
    showToast("❌ ปลดลิ้งก์ไม่สำเร็จบางรายการ: " + err.message);
    await loadData(true);
  }
}

// 2.5. Direct Edit Customer Expiry Date via Thai Datepicker (div.thai-datepicker-content)
async function handleEditBindingExpiry(bindingId) {
  haptic();
  const b = rawBindings.find(x => x.id === bindingId);
  if (!b) return;

  const currentExp = b.expiry_date ? new Date(b.expiry_date) : new Date();

  openThaiDatePicker({
    initialDate: currentExp,
    title: `📆 แก้ไขวันหมดอายุ: คุณ ${b.customer_name || 'ลูกค้า'}`,
    onConfirm: async (valStr, finalDate) => {
      try {
        if (!finalDate) {
          // Case: Clear date
          showToast("⏳ กำลังล้างวันหมดอายุ...");
          await patchDatabase("customer_bindings", b.id, {
            expiry_date: null,
            days: 0
          });
          b.expiry_date = null;
          b.days = 0;
          showToast(`🟢 ล้างวันหมดอายุของคุณ ${b.customer_name || 'ลูกค้า'} เรียบร้อยแล้ว`);
        } else {
          // Case: Valid finalDate chosen
          const isoStr = finalDate.toISOString();
          const baseDate = b.created_at ? new Date(b.created_at) : new Date();
          const diffMs = finalDate.getTime() - baseDate.getTime();
          const calculatedDays = Math.max(1, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));

          showToast("⏳ กำลังบันทึกวันหมดอายุ...");

          await patchDatabase("customer_bindings", b.id, {
            expiry_date: isoStr,
            days: calculatedDays
          });

          b.expiry_date = isoStr;
          b.days = calculatedDays;

          showToast(`📅 อัปเดตวันหมดอายุของคุณ ${b.customer_name || 'ลูกค้า'} เป็น ${formatDateThai(finalDate)} สำเร็จ!`);
        }

        preprocessBindings();
        renderBindingsFeed();
        updateBindingMetrics();
    renderBindingAppFilterChips();
      } catch (err) {
        console.error("Update binding expiry error:", err);
        showToast("❌ อัปเดตวันหมดอายุไม่สำเร็จ: " + err.message);
      }
    }
  });
}

// 2.6. Direct Edit Master Account Expiry Date via Thai Datepicker (div.binding-master-expiry-strip)
async function handleEditMasterExpiry(bindingId, accountId) {
  haptic();
  const b = rawBindings.find(x => x.id === bindingId);
  const masterAcc = accountId 
    ? (accountsByIdMap.get(accountId) || allAccountsList.find(a => a.id === accountId))
    : (b ? getMasterAccountForBinding(b) : null);

  if (!masterAcc) {
    showToast("⚠️ ไม่พบบัญชีหลักที่เชื่อมโยงกับรายการนี้", "warning");
    return;
  }

  const currentExp = masterAcc.expiry_date ? new Date(masterAcc.expiry_date) : new Date();
  const masterTitle = masterAcc.email ? `${masterAcc.email}` : (b?.app_name || 'บัญชีหลัก');

  openThaiDatePicker({
    initialDate: currentExp,
    title: `📆 แก้ไขวันหมดอายุบัญชีหลัก: ${masterTitle}`,
    onConfirm: async (valStr, finalDate) => {
      try {
        // Find all account screens belonging to this master account
        const targetAccounts = (masterAcc.email && masterAcc.email !== "-")
          ? allAccountsList.filter(a => 
              (a.email || "").toLowerCase().trim() === (masterAcc.email || "").toLowerCase().trim() &&
              (!masterAcc.app_name || (a.app_name || "").toLowerCase().trim() === (masterAcc.app_name || "").toLowerCase().trim())
            )
          : [masterAcc];

        if (targetAccounts.length === 0) targetAccounts.push(masterAcc);

        const nowIso = new Date().toISOString();
        if (!finalDate) {
          // Case: Clear date
          showToast("⏳ กำลังล้างวันหมดอายุบัญชีหลัก...");
          for (const acc of targetAccounts) {
            await patchDatabase("accounts", acc.id, {
              expiry_date: null
            });
            acc.expiry_date = null;
            acc.updated_at = nowIso;
          }
          masterAcc.expiry_date = null;
          masterAcc.updated_at = nowIso;
          showToast(`🟢 ล้างวันหมดอายุบัญชีหลัก (${targetAccounts.length} จอ) เรียบร้อยแล้ว`);
        } else {
          // Case: Valid finalDate chosen
          const isoStr = finalDate.toISOString();
          showToast("⏳ กำลังบันทึกวันหมดอายุบัญชีหลัก...");

          for (const acc of targetAccounts) {
            await patchDatabase("accounts", acc.id, {
              expiry_date: isoStr
            });
            acc.expiry_date = isoStr;
            acc.updated_at = nowIso;
          }
          masterAcc.expiry_date = isoStr;
          masterAcc.updated_at = nowIso;

          showToast(`📅 อัปเดตวันหมดอายุบัญชีหลัก (${targetAccounts.length} จอ) เป็น ${formatDateThai(finalDate)} สำเร็จ!`);
        }

        rebuildAccountsIndex();
        preprocessBindings();
        renderBindingsFeed();
        updateBindingMetrics();
    renderBindingAppFilterChips();
      } catch (err) {
        console.error("Update master account expiry error:", err);
        showToast("❌ อัปเดตวันหมดอายุบัญชีหลักไม่สำเร็จ: " + err.message);
      }
    }
  });
}

// 3. Extend Days Modal
function openExtendModal(bindingId) {
  haptic();
  const b = rawBindings.find(x => x.id === bindingId);
  if (!b) return;

  targetBindingForExtend = b;
  const expDate = b.expiry_date ? new Date(b.expiry_date) : new Date();

  const infoBox = document.getElementById("extend-cust-info-box");
  if (infoBox) {
    infoBox.innerHTML = `
      <div>👤 ลูกค้า: <strong>คุณ ${escapeHtml(b.customer_name)}</strong></div>
      <div>🎬 แอป: <strong>${escapeHtml(b.app_name)}</strong> (${escapeHtml(b.package_name || '-')})</div>
      <div>📅 วันหมดอายุปัจจุบัน: <strong>${formatDateThai(expDate)}</strong></div>
    `;
  }

  const modal = document.getElementById("modal-extend-days");
  if (modal) modal.style.display = "flex";
}

function closeExtendModal() {
  const modal = document.getElementById("modal-extend-days");
  if (modal) modal.style.display = "none";
  targetBindingForExtend = null;
}

async function executeConfirmExtend() {
  if (!targetBindingForExtend) return;

  const b = targetBindingForExtend;
  const input = document.getElementById("input-extend-custom-days");
  const addDays = parseInt(input ? input.value : 30, 10);

  if (isNaN(addDays) || addDays <= 0) {
    showToast("❌ กรุณาระบุจำนวนวันมากกว่า 0!");
    return;
  }

  const confirmBtn = document.getElementById("btn-confirm-extend");
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.textContent = "⏳ กำลังบันทึก...";
  }

  try {
    const currentExpiry = b.expiry_date ? new Date(b.expiry_date) : new Date();
    const base = currentExpiry > new Date() ? currentExpiry : new Date();
    const newExpiry = new Date(base.getTime() + addDays * 24 * 60 * 60 * 1000);
    newExpiry.setHours(23, 59, 0, 0);

    const newDaysTotal = (parseInt(b.days, 10) || 0) + addDays;

    await patchDatabase("customer_bindings", b.id, {
      days: newDaysTotal,
      expiry_date: newExpiry.toISOString()
    });

    b.days = newDaysTotal;
    b.expiry_date = newExpiry.toISOString();

    const msg = `✨ แจ้งต่ออายุการใช้งาน ${b.app_name}\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `👤 คุณ ${b.customer_name}\n` +
      `➕ เพิ่มระยะเวลา: +${addDays} วัน\n` +
      `📅 วันหมดอายุใหม่: ${formatDateThai(newExpiry)}\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `ขอบคุณที่ไว้วางใจใช้บริการครับ ✨`;

    await copyToClipboard(msg);
    closeExtendModal();
    showToast(`➕ ต่ออายุ +${addDays} วันสำเร็จ & คัดลอกข้อความแล้ว!`);
    preprocessBindings();
    renderBindingsFeed();
    updateBindingMetrics();
    renderBindingAppFilterChips();
  } catch (err) {
    console.error("Extend error:", err);
    showToast("❌ ต่ออายุไม่สำเร็จ: " + err.message);
  } finally {
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.textContent = "💾 บันทึกการต่ออายุ";
    }
  }
}

// 4. Mark Broken
async function executeMarkBroken(bindingId) {
  haptic();
  const b = rawBindings.find(x => x.id === bindingId);
  if (!b) return;

  if (!b.account_id) {
    showToast("⚠️ รายการนี้ไม่ได้ผูก ID บัญชีในระบบ");
    return;
  }

  if (!confirm(`ต้องการทำเครื่องหมายว่า "บัญชี/จอ มีปัญหา" ใช่หรือไม่?\n\nระบบจะปรับสถานะบัญชีนี้ในคลังเป็น broken เพื่อไม่ให้นำไปขายซ้ำ`)) {
    return;
  }

  try {
    await patchDatabase("accounts", b.account_id, { status: "broken" });
    showToast("⚠️ ปรับสถานะบัญชีเป็น 'มีปัญหา' (broken) เรียบร้อยแล้ว");
    await loadData(true);
  } catch (err) {
    showToast("❌ อัปเดตสถานะไม่สำเร็จ: " + err.message);
  }
}

// ============================================================================
// 5. Edit Credentials & Account Management Modal (Unified Dual Mode)
// ============================================================================
let editCredsContext = {
  mode: "binding", // "binding" | "stock"
  targetBinding: null,
  groupKey: null,
  emailKey: null,
  screens: [],
  selectedScreenId: null,
  randomizedPinsMap: {},
  screenEdits: {} // screenId -> { pinCode, profileName, deviceType }
};

function saveCurrentScreenInputsToMemory() {
  if (editCredsContext.mode !== "stock" || !editCredsContext.selectedScreenId) return;
  const sId = editCredsContext.selectedScreenId;
  if (!editCredsContext.screenEdits[sId]) editCredsContext.screenEdits[sId] = {};
  
  const pinInput = document.getElementById("edit-creds-pin");
  if (pinInput) editCredsContext.screenEdits[sId].pinCode = pinInput.value.trim();
  
  const profInput = document.getElementById("edit-creds-profile");
  if (profInput) editCredsContext.screenEdits[sId].profileName = profInput.value.trim();
  
  const devSelect = document.getElementById("edit-creds-device");
  if (devSelect) editCredsContext.screenEdits[sId].deviceType = devSelect.value;
}

function populateScreenFields(screenObj) {
  const sId = screenObj.id;
  const edits = editCredsContext.screenEdits[sId] || {};
  
  const pinInput = document.getElementById("edit-creds-pin");
  if (pinInput) {
    if (edits.pinCode !== undefined) {
      pinInput.value = edits.pinCode;
    } else if (editCredsContext.randomizedPinsMap[sId] !== undefined) {
      pinInput.value = editCredsContext.randomizedPinsMap[sId];
    } else {
      pinInput.value = screenObj.pin_code || "";
    }
  }

  const profileInput = document.getElementById("edit-creds-profile");
  if (profileInput) {
    profileInput.value = edits.profileName !== undefined ? edits.profileName : (screenObj.profile_name || "");
  }

  const deviceSelect = document.getElementById("edit-creds-device");
  if (deviceSelect) {
    const devVal = edits.deviceType !== undefined ? edits.deviceType : (screenObj.device_type || "");
    const devLower = String(devVal || "").toLowerCase();
    if (!devLower || devLower.includes("ทุก") || devLower === "all") {
      deviceSelect.value = "";
    } else if (devLower.includes("tv") || devLower.includes("ทีวี")) {
      deviceSelect.value = "tv";
    } else {
      deviceSelect.value = "mobile";
    }
  }
}

function renderScreenSelectOptions(screens, activeScreenId) {
  const screenSelect = document.getElementById("edit-creds-screen-select");
  if (!screenSelect) return;
  screenSelect.innerHTML = screens.map(s => {
    const edits = editCredsContext.screenEdits[s.id] || {};
    const pName = edits.profileName || s.profile_name || "จอ";
    const pin = edits.pinCode !== undefined 
      ? edits.pinCode 
      : (editCredsContext.randomizedPinsMap[s.id] !== undefined ? editCredsContext.randomizedPinsMap[s.id] : s.pin_code);
    const pinStr = pin ? `PIN: ${pin}` : "ไม่มี PIN";
    const idStr = s.display_id ? `#${s.display_id}` : "";
    return `<option value="${s.id}" ${s.id === activeScreenId ? 'selected' : ''}>${escapeHtml(pName)} ${escapeHtml(idStr)} (${escapeHtml(pinStr)})</option>`;
  }).join("");
}

// 5.1 Open for Stock Account & Screens
function openEditStockAccountModal(groupKey, emailKey, targetAccountId = null) {
  haptic();
  const group = getStockGroupByKey(groupKey, emailKey);
  if (!group) return;
  const acc = group.accountsByEmail[emailKey];
  if (!acc) return;

  const screens = acc.screens || [];
  if (screens.length === 0) return;

  const selectedScreen = (targetAccountId ? screens.find(s => s.id === targetAccountId) : null) || screens[0];

  editCredsContext = {
    mode: "stock",
    targetBinding: null,
    groupKey: groupKey,
    emailKey: emailKey,
    screens: screens,
    selectedScreenId: selectedScreen.id,
    randomizedPinsMap: {},
    screenEdits: {}
  };

  const theme = getAppTheme(group.appName);
  const infoBox = document.getElementById("edit-creds-info-box");
  if (infoBox) {
    infoBox.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: center;">
        <div>${theme.icon} <strong>${escapeHtml(group.appName)}</strong> <span style="font-size: 11px; color: var(--text-dim);">[${escapeHtml(group.pkgName || 'สต็อกพร้อมขาย')}]</span></div>
        <span class="binding-screen-tag"><span>📺</span><span>${screens.length} จอในบัญชี</span></span>
      </div>
      <div style="margin-top: 4px; font-size: 11px;">📧 อีเมล: <span style="color:#38bdf8; font-family: 'JetBrains Mono', monospace;">${escapeHtml(acc.email)}</span></div>
    `;
  }

  // Toggle Visibility for Stock Mode
  const custGroup = document.getElementById("edit-creds-cust-group");
  if (custGroup) custGroup.style.display = "none";

  const emailGroup = document.getElementById("edit-creds-email-group");
  if (emailGroup) {
    emailGroup.style.display = "block";
    const emailInput = document.getElementById("edit-creds-email");
    if (emailInput) emailInput.value = acc.email || "";
  }

  const screenSelectGroup = document.getElementById("edit-creds-screen-select-group");
  if (screenSelectGroup) {
    screenSelectGroup.style.display = "block";
    renderScreenSelectOptions(screens, selectedScreen.id);
  }

  const expiryGroup = document.getElementById("edit-creds-expiry-group");
  if (expiryGroup) {
    expiryGroup.style.display = "block";
    const expInput = document.getElementById("edit-creds-expiry");
    const expText = document.getElementById("edit-creds-expiry-text");
    if (expInput) {
      if (acc.expiry_date) {
        const d = new Date(acc.expiry_date);
        if (!isNaN(d.getTime())) {
          const pad = n => String(n).padStart(2, '0');
          expInput.value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
          if (expText) expText.textContent = formatThaiDateTime(d);
        } else {
          expInput.value = "";
          if (expText) expText.textContent = "📅 คลิกเลือกวันเวลา...";
        }
      } else {
        expInput.value = "";
        if (expText) expText.textContent = "📅 คลิกเลือกวันเวลา...";
      }
    }
    let updatedMetaEl = document.getElementById("edit-creds-updated-at");
    if (!updatedMetaEl) {
      updatedMetaEl = document.createElement("div");
      updatedMetaEl.id = "edit-creds-updated-at";
      updatedMetaEl.style.cssText = "font-size: 10px; color: #94a3b8; margin-top: 4px;";
      expiryGroup.appendChild(updatedMetaEl);
    }
    updatedMetaEl.textContent = getMasterAccountUpdatedText(acc);
  }

  const pwInput = document.getElementById("edit-creds-password");
  if (pwInput) pwInput.value = acc.password || "";

  populateScreenFields(selectedScreen);

  const otpInput = document.getElementById("edit-creds-otp");
  if (otpInput) {
    const firstOtp = screens.find(s => s.supplier_url)?.supplier_url || "";
    otpInput.value = firstOtp;
  }

  const confirmBtn = document.getElementById("btn-confirm-edit-creds");
  if (confirmBtn) confirmBtn.textContent = "💾 บันทึกข้อมูลบัญชี & จอ";

  const modal = document.getElementById("modal-edit-credentials");
  if (modal) modal.style.display = "flex";
}

// 5.2 Open for Customer Binding
function openEditCredsModal(bindingId) {
  haptic();
  const b = rawBindings.find(x => x.id === bindingId);
  if (!b) return;

  targetBindingForEditCreds = b;
  editCredsContext = {
    mode: "binding",
    targetBinding: b,
    groupKey: null,
    emailKey: null,
    screens: [],
    selectedScreenId: null,
    randomizedPinsMap: {},
    screenEdits: {}
  };

  const linkedAcc = b.account_id ? allAccountsList.find(a => a.id === b.account_id) : null;
  const details = extractBindingDetails(b, linkedAcc);

  const infoBox = document.getElementById("edit-creds-info-box");
  if (infoBox) {
    infoBox.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: center;">
        <div>👤 ลูกค้า: <strong>คุณ ${escapeHtml(b.customer_name || 'ลูกค้า')}</strong> (${escapeHtml(b.app_name || '')})</div>
        <span class="binding-screen-tag"><span>📺</span><span>${details.displayId ? '#' + escapeHtml(details.displayId) : 'ID สิทธิ์'}</span></span>
      </div>
      <div style="margin-top: 4px; font-size: 11px;">📧 อีเมล: <span style="color:#38bdf8; font-family: 'JetBrains Mono', monospace;">${escapeHtml(details.email || '-')}</span></div>
    `;
  }

  const custGroup = document.getElementById("edit-creds-cust-group");
  if (custGroup) custGroup.style.display = "block";
  const emailGroup = document.getElementById("edit-creds-email-group");
  if (emailGroup) emailGroup.style.display = "none";
  const screenSelectGroup = document.getElementById("edit-creds-screen-select-group");
  if (screenSelectGroup) screenSelectGroup.style.display = "none";
  const expiryGroup = document.getElementById("edit-creds-expiry-group");
  if (expiryGroup) expiryGroup.style.display = "none";

  const custNameInput = document.getElementById("edit-creds-customer-name");
  if (custNameInput) custNameInput.value = b.customer_name || "";

  const pwInput = document.getElementById("edit-creds-password");
  if (pwInput) pwInput.value = details.password || "";

  const pinInput = document.getElementById("edit-creds-pin");
  if (pinInput) pinInput.value = details.pinCode || "";

  const profileInput = document.getElementById("edit-creds-profile");
  if (profileInput) profileInput.value = details.profileName || "";

  const deviceSelect = document.getElementById("edit-creds-device");
  if (deviceSelect) {
    const dev = (details.deviceType || "").toLowerCase();
    if (!dev || dev.includes("ทุก") || dev === "all") {
      deviceSelect.value = "";
    } else {
      deviceSelect.value = dev.includes("tv") || dev.includes("ทีวี") ? "tv" : "mobile";
    }
  }

  const otpInput = document.getElementById("edit-creds-otp");
  if (otpInput) otpInput.value = details.otpUrl || "";

  const confirmBtn = document.getElementById("btn-confirm-edit-creds");
  if (confirmBtn) confirmBtn.textContent = "💾 บันทึกข้อมูล & ส่งลูกค้า";

  const modal = document.getElementById("modal-edit-credentials");
  if (modal) modal.style.display = "flex";
}

function closeEditCredsModal() {
  const modal = document.getElementById("modal-edit-credentials");
  if (modal) modal.style.display = "none";
  targetBindingForEditCreds = null;
  editCredsContext.screens = [];
  editCredsContext.randomizedPinsMap = {};
  editCredsContext.screenEdits = {};
}

// 5.3 Confirm Save Handler for Both Modes
async function executeConfirmEditCreds() {
  const confirmBtn = document.getElementById("btn-confirm-edit-creds");
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.textContent = "⏳ กำลังบันทึก...";
  }

  try {
    // ----------------------------------------------------
    // Mode A: Stock Account & Screens Edit
    // ----------------------------------------------------
    if (editCredsContext.mode === "stock") {
      saveCurrentScreenInputsToMemory();

      const newEmail = (document.getElementById("edit-creds-email")?.value || "").trim();
      const newPw = (document.getElementById("edit-creds-password")?.value || "").trim();
      const newExpiryVal = (document.getElementById("edit-creds-expiry")?.value || "").trim();
      const newExpiryIso = newExpiryVal ? new Date(newExpiryVal).toISOString() : null;
      const newOtp = (document.getElementById("edit-creds-otp")?.value || "").trim();

      const screens = editCredsContext.screens || [];
      for (const s of screens) {
        const payload = {};
        if (newEmail && newEmail !== s.email) payload.email = newEmail;
        if (newPw) payload.password = newPw;
        if (newExpiryIso) payload.expiry_date = newExpiryIso;
        payload.supplier_url = newOtp || null;

        const edits = editCredsContext.screenEdits[s.id] || {};
        if (edits.pinCode !== undefined) {
          payload.pin_code = edits.pinCode || null;
        } else if (editCredsContext.randomizedPinsMap[s.id] !== undefined) {
          payload.pin_code = editCredsContext.randomizedPinsMap[s.id] || null;
        }

        if (edits.profileName !== undefined && edits.profileName) {
          payload.profile_name = edits.profileName;
        }
        if (edits.deviceType !== undefined) {
          payload.device_type = !edits.deviceType
            ? null
            : (edits.deviceType === "tv" ? "สมาร์ททีวี" : "มือถือ / PC");
        }

        await patchDatabase("accounts", s.id, payload);
      }

      closeEditCredsModal();
      showToast(`💾 บันทึกข้อมูลบัญชี & ${screens.length} จอในคลังเรียบร้อยแล้ว!`);
      await loadData(true);
      return;
    }

    // ----------------------------------------------------
    // Mode B: Customer Binding Edit
    // ----------------------------------------------------
    if (!targetBindingForEditCreds) return;
    const b = targetBindingForEditCreds;
    const newCustomerName = (document.getElementById("edit-creds-customer-name")?.value || "").trim();
    const newPw = (document.getElementById("edit-creds-password")?.value || "").trim();
    const newPin = (document.getElementById("edit-creds-pin")?.value || "").trim();
    const newProfile = (document.getElementById("edit-creds-profile")?.value || "").trim();
    const newDeviceVal = (document.getElementById("edit-creds-device")?.value ?? "mobile");
    const deviceDisplay = !newDeviceVal
      ? "🌐 ทุกอุปกรณ์"
      : (newDeviceVal === "tv" ? "📺 สมาร์ททีวี" : "📱 มือถือ / PC");
    const newOtp = (document.getElementById("edit-creds-otp")?.value || "").trim();

    const linkedAcc = b.account_id ? allAccountsList.find(a => a.id === b.account_id) : null;
    const prevDetails = extractBindingDetails(b, linkedAcc);
    const targetEmail = ((linkedAcc && linkedAcc.email) || prevDetails.email || "").toLowerCase().trim();
    const targetAppName = ((linkedAcc && linkedAcc.app_name) || b.app_name || "").toLowerCase().trim();
    const targetAppId = linkedAcc && linkedAcc.app_id ? linkedAcc.app_id : null;

    // 1. Update Accounts table if linked (and propagate new password to all screens in the same account)
    const accountIdsInGroup = b.account_id ? [b.account_id] : [];
    let updatedScreensCount = b.account_id ? 1 : 0;

    const otpChanged = newOtp !== (prevDetails.otpUrl || "");

    if (b.account_id) {
      const accPayload = {};
      if (newPw) accPayload.password = newPw;
      accPayload.pin_code = newPin || null;
      if (newProfile) accPayload.profile_name = newProfile;
      accPayload.device_type = deviceDisplay;
      if (otpChanged || newOtp) accPayload.supplier_url = newOtp || null;
      if (newCustomerName) accPayload.customer_id = newCustomerName;

      await patchDatabase("accounts", b.account_id, accPayload);

      if (linkedAcc) {
        if (newPw) linkedAcc.password = newPw;
        linkedAcc.pin_code = newPin || null;
        if (newProfile) linkedAcc.profile_name = newProfile;
        linkedAcc.device_type = deviceDisplay;
        if (otpChanged || newOtp) linkedAcc.supplier_url = newOtp || null;
        if (newCustomerName) linkedAcc.customer_id = newCustomerName;
      }
    }

    if ((newPw || otpChanged) && targetEmail && targetEmail !== "-") {
      const matchingAccounts = allAccountsList.filter(a => {
        const aEmail = (a.email || "").toLowerCase().trim();
        if (aEmail !== targetEmail) return false;
        if (targetAppId && a.app_id) return a.app_id === targetAppId;
        if (targetAppName && a.app_name) return a.app_name.toLowerCase().trim() === targetAppName;
        return true;
      });

      for (const acc of matchingAccounts) {
        if (!accountIdsInGroup.includes(acc.id)) accountIdsInGroup.push(acc.id);
        if (acc.id !== b.account_id) {
          const otherAccPayload = {};
          if (newPw && acc.password !== newPw) otherAccPayload.password = newPw;
          if (otpChanged && (acc.supplier_url || "") !== newOtp) otherAccPayload.supplier_url = newOtp || null;

          if (Object.keys(otherAccPayload).length > 0) {
            await patchDatabase("accounts", acc.id, otherAccPayload);
            if (otherAccPayload.password !== undefined) acc.password = otherAccPayload.password;
            if (otherAccPayload.supplier_url !== undefined) acc.supplier_url = otherAccPayload.supplier_url;
            updatedScreensCount++;
          }
        }
      }
    }

    // 2. Build updated raw_account_data
    const emailStr = linkedAcc ? (linkedAcc.email || '-') : (prevDetails.email || '-');
    const displayIdStr = linkedAcc && linkedAcc.display_id ? '#' + linkedAcc.display_id : '-';
    const profileStr = newProfile || (linkedAcc ? linkedAcc.profile_name : 'จอ 1');
    const finalPw = newPw || (linkedAcc ? linkedAcc.password : '-');

    let updatedRaw = `อีเมล: ${emailStr}\nรหัสผ่าน: ${finalPw}\nID จอ: ${displayIdStr}\nโปรไฟล์: ${profileStr}`;
    if (newPin) updatedRaw += `\nPIN: ${newPin}`;
    updatedRaw += `\nอุปกรณ์: ${deviceDisplay}`;
    if (newOtp) updatedRaw += `\nเว็บรับ OTP: ${newOtp}`;

    // 3. Update customer_bindings table
    const bindingPayload = {
      raw_account_data: updatedRaw,
      device_type: deviceDisplay
    };
    if (newCustomerName) bindingPayload.customer_name = newCustomerName;
    if (otpChanged || newOtp) bindingPayload.supplier_url = newOtp || null;

    await patchDatabase("customer_bindings", b.id, bindingPayload);

    // Update in-memory binding
    if (newCustomerName) b.customer_name = newCustomerName;
    b.raw_account_data = updatedRaw;
    b.device_type = deviceDisplay;
    if (otpChanged || newOtp) b.supplier_url = newOtp || null;
    b._details = null;

    // 3.1 Sync new password & OTP URL into other active bindings in the same account
    if ((newPw || otpChanged) && (accountIdsInGroup.length > 0 || (targetEmail && targetEmail !== "-"))) {
      const pwLineRegex = /((?:รหัสผ่าน|พาส|พาสเวิร์ด|password|pass)[:\s\t\-]+)([^\s\n\r]+)/i;
      const otpLineRegex = /((?:เว็บรับ\s*OTP|ลิงก์\s*OTP|otp\s*url|otp\s*link|otp)[:\s\t\-]+)([^\n\r]+)/i;
      for (const otherB of rawBindings) {
        if (otherB.id === b.id || otherB.reverted) continue;
        const sameAccId = otherB.account_id && accountIdsInGroup.includes(otherB.account_id);
        let sameEmail = false;
        if (!sameAccId && targetEmail && targetEmail !== "-") {
          const otherDetails = extractBindingDetails(otherB);
          const otherEmail = (otherDetails.email || "").toLowerCase().trim();
          const otherApp = (otherB.app_name || "").toLowerCase().trim();
          sameEmail = otherEmail === targetEmail && (!targetAppName || !otherApp || otherApp === targetAppName);
        }
        if (!sameAccId && !sameEmail) continue;

        otherB._details = null;
        const otherBindingPayload = {};
        let updatedOtherRaw = otherB.raw_account_data || "";
        let rawChanged = false;

        if (newPw && updatedOtherRaw && pwLineRegex.test(updatedOtherRaw)) {
          const currentMatch = updatedOtherRaw.match(pwLineRegex);
          if (currentMatch && currentMatch[2] !== newPw) {
            updatedOtherRaw = updatedOtherRaw.replace(pwLineRegex, `$1${newPw}`);
            rawChanged = true;
          }
        }

        if (otpChanged) {
          if ((otherB.supplier_url || "") !== newOtp) {
            otherBindingPayload.supplier_url = newOtp || null;
          }
          if (newOtp) {
            if (updatedOtherRaw && otpLineRegex.test(updatedOtherRaw)) {
              const otpMatch = updatedOtherRaw.match(otpLineRegex);
              if (otpMatch && otpMatch[2].trim() !== newOtp) {
                updatedOtherRaw = updatedOtherRaw.replace(otpLineRegex, `$1${newOtp}`);
                rawChanged = true;
              }
            } else if (updatedOtherRaw) {
              updatedOtherRaw = `${updatedOtherRaw.trimEnd()}\nเว็บรับ OTP: ${newOtp}`;
              rawChanged = true;
            }
          } else if (updatedOtherRaw && otpLineRegex.test(updatedOtherRaw)) {
            updatedOtherRaw = updatedOtherRaw
              .replace(/\n?(?:เว็บรับ\s*OTP|ลิงก์\s*OTP|otp\s*url|otp\s*link|otp)[:\s\t\-]+[^\n\r]*/gi, "")
              .trim();
            rawChanged = true;
          }
        }

        if (rawChanged) otherBindingPayload.raw_account_data = updatedOtherRaw;

        if (Object.keys(otherBindingPayload).length > 0) {
          await patchDatabase("customer_bindings", otherB.id, otherBindingPayload);
          if (otherBindingPayload.raw_account_data !== undefined) otherB.raw_account_data = otherBindingPayload.raw_account_data;
          if (otherBindingPayload.supplier_url !== undefined) otherB.supplier_url = otherBindingPayload.supplier_url;
        }
      }
    }

    // 4. Auto-generate customer notification text & copy to clipboard
    const copyMsg = `✨ แจ้งอัปเดตข้อมูลบัญชี ${b.app_name || 'พรีเมียม'}\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `👤 คุณ ${newCustomerName || b.customer_name || 'ลูกค้า'}\n` +
      `📧 อีเมล: ${emailStr}\n` +
      `🔑 รหัสผ่าน: ${finalPw}\n` +
      `👤 จอ / โปรไฟล์: ${profileStr}\n` +
      (newPin ? `🔢 รหัส PIN: ${newPin}\n` : '') +
      `📱 อุปกรณ์: ${deviceDisplay}\n` +
      (newOtp ? `🌐 เว็บรับ OTP: ${newOtp}\n` : '') +
      `━━━━━━━━━━━━━━━━━━\n` +
      `เข้าใช้งานได้ทันทีครับ ขอบคุณครับ ✨`;

    await copyToClipboard(copyMsg);
    closeEditCredsModal();
    showToast("💾 อัปเดตข้อมูลสำเร็จ & คัดลอกข้อความส่งลูกค้าแล้ว!");
    await loadData(true);
  } catch (err) {
    console.error("Edit creds error:", err);
    showToast("❌ อัปเดตไม่สำเร็จ: " + err.message);
  } finally {
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.textContent = editCredsContext.mode === "stock" ? "💾 บันทึกข้อมูลบัญชี & จอ" : "💾 บันทึกข้อมูล & ส่งลูกค้า";
    }
  }
}

// 5.9 Delete Stock Account Group Modal Handlers
let targetAccountGroupToDelete = null;

function openDeleteAccountModal(groupKey, emailKey) {
  haptic();
  const group = getStockGroupByKey(groupKey, emailKey);
  if (!group) return;
  const acc = group.accountsByEmail[emailKey];
  if (!acc) return;

  targetAccountGroupToDelete = {
    groupKey,
    emailKey,
    group,
    acc
  };

  const screens = acc.screens || [];
  const boundCount = screens.filter(s => s.status === "bound" || s.customer_name).length;

  const modal = document.getElementById("modal-delete-account");
  const detailsBox = document.getElementById("delete-acc-details-box");

  if (detailsBox) {
    detailsBox.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,0.08); padding-bottom: 6px;">
        <span style="color: var(--text-dim);">🎬 แอปพลิเคชัน:</span>
        <strong style="color: #fff; font-size: 12.5px;">${escapeHtml(group.appName)}</strong>
      </div>
      <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,0.08); padding-bottom: 6px;">
        <span style="color: var(--text-dim);">📧 อีเมลบัญชี:</span>
        <span style="color: #38bdf8; font-family: monospace; font-weight: 700; word-break: break-all;">${escapeHtml(acc.email)}</span>
      </div>
      <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,0.08); padding-bottom: 6px;">
        <span style="color: var(--text-dim);">📦 แพ็กเกจ:</span>
        <span style="color: #c084fc; font-weight: 600;">${escapeHtml(group.pkgName || 'ไม่ระบุ')}</span>
      </div>
      <div style="display: flex; justify-content: space-between; align-items: center;">
        <span style="color: var(--text-dim);">📺 จำนวนจอที่จะถูกลบ:</span>
        <strong style="color: #fbbf24; font-size: 13px;">${screens.length} จอ</strong>
      </div>
      ${boundCount > 0 ? `
      <div style="margin-top: 6px; padding: 8px 10px; background: rgba(245, 158, 11, 0.15); border: 1px solid rgba(245, 158, 11, 0.4); border-radius: 6px; color: #fde68a; font-size: 11px; line-height: 1.5;">
        ⚠️ <strong>คำเตือน:</strong> มี <strong>${boundCount} จอ</strong> กำลังผูกกับลูกค้าอยู่! หากลบ สิทธิ์ของลูกค้าจะถูกปลดการเชื่อมโยงทันที
      </div>` : ''}
    `;
  }

  if (modal) {
    modal.style.display = "flex";
  } else {
    // Direct alert confirm fallback if modal container isn't rendered
    if (confirm(`🗑️ ยืนยันการลบบัญชี ${acc.email} (${group.appName}) และทุกจอ (${screens.length} จอ) ออกจากฐานข้อมูลหรือไม่?`)) {
      executeConfirmDeleteAccount();
    }
  }
}

function closeDeleteAccountModal() {
  const modal = document.getElementById("modal-delete-account");
  if (modal) modal.style.display = "none";
  targetAccountGroupToDelete = null;
}

async function executeConfirmDeleteAccount() {
  if (!targetAccountGroupToDelete) return;
  const { group, acc } = targetAccountGroupToDelete;
  const screens = acc.screens || [];
  const screenIds = screens.map(s => s.id);
  const email = acc.email;

  const confirmBtn = document.getElementById("btn-confirm-delete-acc");
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.textContent = "⏳ กำลังลบข้อมูล...";
  }

  showToast(`⏳ กำลังลบบัญชี ${email} ออกจากฐานข้อมูล...`);

  try {
    // 1. Delete each screen using deleteAccountRecord(id)
    for (const sid of screenIds) {
      await deleteAccountRecord(sid);
    }

    // 2. Also execute clean-up delete by email & app_id in accounts table
    try {
      let delUrl, delHeaders;
      if (currentShop.type === "supabase") {
        delUrl = `${currentShop.url}/rest/v1/accounts?email=eq.${encodeURIComponent(email)}&app_id=eq.${encodeURIComponent(group.appId)}`;
        delHeaders = {
          "apikey": currentShop.key,
          "Authorization": `Bearer ${currentShop.key}`
        };
      } else {
        delUrl = `${currentShop.url}/api/accounts?email=eq.${encodeURIComponent(email)}&app_id=eq.${encodeURIComponent(group.appId)}`;
        delHeaders = {
          "Authorization": `Bearer ${currentShop.key}`
        };
      }
      await fetch(delUrl, { method: "DELETE", headers: delHeaders });
    } catch (e) { }

    showToast(`🟢 ลบบัญชี ${email} ออกจากฐานข้อมูลเรียบร้อยแล้ว!`);
    haptic();

    closeDeleteAccountModal();

    // 3. Refresh live data
    if (typeof loadData === "function") {
      await loadData(true);
    } else {
      location.reload();
    }
  } catch (err) {
    console.error("Delete account group error:", err);
    showToast(`❌ ลบล้มเหลว: ${err.message || err}`);
  } finally {
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.textContent = "🗑️ ยืนยันลบออกจากระบบ";
    }
  }
}

// 6. Raw Data Modal
function openRawDataModal(rawText) {
  haptic();
  const modal = document.getElementById("modal-raw-data");
  const content = document.getElementById("modal-raw-text-content");
  if (content) content.value = rawText || "ไม่มีข้อมูล";
  if (modal) modal.style.display = "flex";
}

function closeRawDataModal() {
  const modal = document.getElementById("modal-raw-data");
  if (modal) modal.style.display = "none";
}

// 7. Handover Script Copier
async function copyBindingHandoverScript(bindingId, btnElement = null) {
  haptic();
  const b = rawBindings.find(x => x.id === bindingId);
  if (!b) return;

  const linkedAcc = b.account_id ? allAccountsList.find(a => a.id === b.account_id) : null;
  const details = extractBindingDetails(b, linkedAcc);
  const expStr = b.expiry_date ? formatDateThai(new Date(b.expiry_date)) : "-";

  const appName = b.app_name || (linkedAcc ? linkedAcc.app_name : "") || "App";
  const cleanId = (details.displayId && details.displayId !== "-" && details.displayId !== "undefined")
    ? String(details.displayId).trim().replace(/^#/, '')
    : "";
  const headerTitle = cleanId
    ? `✨ *ข้อมูลการใช้งาน ${appName.toUpperCase()}* #${cleanId}`
    : `✨ *ข้อมูลการใช้งาน ${appName.toUpperCase()}*`;

  const appObj = (rawApps && rawApps.length > 0)
    ? (rawApps.find(a => linkedAcc && a.id === linkedAcc.app_id) ||
       rawApps.find(a => (a.name || '').toLowerCase() === appName.toLowerCase()) ||
       rawApps.find(a => (a.display_name || '').toLowerCase() === appName.toLowerCase()))
    : null;

  const showProfile = appObj ? (appObj.show_profile !== false && appObj.show_profile !== 0 && appObj.show_profile !== "0") : true;
  const showPin = appObj ? (appObj.show_pin !== false && appObj.show_pin !== 0 && appObj.show_pin !== "0") : true;

  const isNetflix = appName.toLowerCase().includes("netflix");
  const rawPwd = details.password || '-';
  const isWrongPassword = isNetflix && (
    (linkedAcc && linkedAcc.problemType === "wrong_password") ||
    (typeof rawPwd === "string" && (rawPwd.includes("OTP") || rawPwd.includes("แอดมิน")))
  );
  const passwordDisplay = isWrongPassword ? "เข้าระบบแบบ OTP ได้จากแอดมิน" : rawPwd;

  // Check if user customized Delivery script in Script Studio
  const studioDelivery = renderStudioTemplateIfCustomized("delivery", appObj ? appObj.id : (linkedAcc ? linkedAcc.app_id : null), {
    app_name: appName.toUpperCase(),
    package_name: b.package_name || "แพ็กเกจพรีเมียม",
    package_id: (linkedAcc && linkedAcc.package_id) || "",
    display_id: cleanId || "-",
    customer_name: b.customer_name || "ลูกค้า",
    email: details.email || "-",
    password: passwordDisplay,
    profile: details.profileName || "จอที่กำหนด",
    pin: details.pinCode || "ไม่มี PIN",
    device: details.deviceType || "มือถือ / PC",
    expiry_date: expStr,
    otp_link: (linkedAcc && linkedAcc.cookie_data) || ""
  });

  let script = studioDelivery || "";
  if (!script) {
    script = `${headerTitle}\n`;
  script += `[${b.package_name || 'แพ็กเกจพรีเมียม'}]\n`;
  script += `━━━━━━━━━━━━━━━━━━━━━\n`;
  script += `👤 คุณ: *${b.customer_name}*\n`;
  script += `📧 อีเมล: ${details.email || '-'}\n`;
  script += `🔑 รหัสผ่าน: ${passwordDisplay}\n`;
  if (cleanId) {
    script += `🆔 ID จอ: #${cleanId}\n`;
  }
  if (showProfile) {
    script += `👤 โปรไฟล์/จอ: ${details.profileName || 'จอที่กำหนด'}\n`;
  }
  if (showPin && details.pinCode) {
    script += `🔢 รหัส PIN: ${details.pinCode}\n`;
  }
  script += `📱 อุปกรณ์: ${details.deviceType || 'มือถือ / PC'}\n`;
  if (expStr !== "-") {
    script += `📅 วันหมดอายุ: ${expStr}\n`;
  }
  script += `━━━━━━━━━━━━━━━━━━━━━\n`;

    const deliverySections = getAppDeliverySegments(appObj);
    if (deliverySections.length > 0) {
      script += `\n${deliverySections.join("\n\n")}\n`;
      script += `━━━━━━━━━━━━━━━━━━━━━\n`;
    }
    script += `🙏 ขอบคุณที่ใช้บริการครับ ✨`;
  }

  await copyToClipboard(script);

  if (btnElement) {
    const orig = btnElement.innerHTML;
    btnElement.innerHTML = `<span>✅</span><span>คัดลอกแล้ว!</span>`;
    setTimeout(() => btnElement.innerHTML = orig, 1500);
  }

  showToast(`📋 คัดลอกสิทธิ์ของคุณ ${b.customer_name} เรียบร้อย!`);
}

// 7.1 Renewal / Upsell Reminder Script Copier & LINE OA Chat Opener
function getRenewalReminderScript(b) {
  const linkedAcc = b.account_id ? (accountsByIdMap.get(b.account_id) || allAccountsList.find(a => a.id === b.account_id)) : null;
  const details = extractBindingDetails(b, linkedAcc);
  const expDate = b.expiry_date ? new Date(b.expiry_date) : null;
  const expStr = expDate ? formatDateThai(expDate) : "-";
  const now = new Date();

  let timeContext = "ครบกำหนดหมดอายุแล้ว";
  if (expDate) {
    const diffHours = (expDate.getTime() - now.getTime()) / (1000 * 60 * 60);
    if (diffHours < 0) {
      const daysPassed = Math.round(Math.abs(diffHours) / 24);
      timeContext = daysPassed > 0 ? `ครบกำหนดหมดอายุแล้ว (${daysPassed} วันที่ผ่านมา)` : `ครบกำหนดหมดอายุแล้ว`;
    } else if (diffHours <= 24) {
      timeContext = `จะครบกำหนดหมดอายุในวันนี้ (${expStr})`;
    } else {
      const daysLeft = Math.ceil(diffHours / 24);
      timeContext = `จะครบกำหนดหมดอายุในอีก ${daysLeft} วัน (${expStr})`;
    }
  }

  // Check if user customized Renewal script in Script Studio
  const renewalAppObj = (rawApps || []).find(a =>
    (linkedAcc && a.id === linkedAcc.app_id) ||
    (a.name || "").toLowerCase() === (b.app_name || "").toLowerCase() ||
    (a.display_name || "").toLowerCase() === (b.app_name || "").toLowerCase()
  );
  const studioRenewal = renderStudioTemplateIfCustomized("renewal", renewalAppObj ? renewalAppObj.id : (linkedAcc ? linkedAcc.app_id : null), {
    app_name: (b.app_name || "").toUpperCase(),
    package_name: b.package_name || "แพ็กเกจพรีเมียม",
    package_id: (linkedAcc && linkedAcc.package_id) || "",
    display_id: (details.displayId || "-").toString().replace(/^#/, ""),
    customer_name: b.customer_name || "ลูกค้า",
    email: details.email || "-",
    password: details.password || "-",
    profile: details.profileName || "จอที่กำหนด",
    pin: details.pinCode || "ไม่มี PIN",
    device: details.deviceType || "มือถือ / PC",
    expiry_date: `${expStr} (${timeContext})`,
    otp_link: (linkedAcc && linkedAcc.cookie_data) || ""
  });
  if (studioRenewal) return studioRenewal;

  let text = `สวัสดีครับคุณ ${b.customer_name || 'ลูกค้า'} 🙏✨\n\n`;
  text += `แจ้งเตือนสิทธิ์การใช้งาน *${(b.app_name || '').toUpperCase()}* [${b.package_name || 'แพ็กเกจพรีเมียม'}]\n`;
  text += `━━━━━━━━━━━━━━━━━━━━━\n`;
  if (details.profileName) text += `👤 โปรไฟล์/จอ: ${details.profileName}\n`;
  if (details.email) text += `📧 บัญชี: ${details.email}\n`;
  text += `⏰ สถานะ: *${timeContext}*\n`;
  text += `━━━━━━━━━━━━━━━━━━━━━\n`;
  text += `หากคุณลูกค้าต้องการต่ออายุการใช้งานต่อ สามารถแจ้งแอดมินเพื่อต่ออายุได้เลยนะครับ ขอบคุณครับ 💖`;
  return text;
}

async function handleRenewalReminder(bindingId, btnElement = null) {
  haptic();
  const b = rawBindings.find(x => x.id === bindingId);
  if (!b) return;

  const script = getRenewalReminderScript(b);
  await copyToClipboard(script);

  if (btnElement) {
    const orig = btnElement.innerHTML;
    btnElement.innerHTML = `<span>✅</span><span>คัดลอกแล้ว!</span>`;
    setTimeout(() => { btnElement.innerHTML = orig; }, 1500);
  }

  showToast(`💬 คัดลอกข้อความเตือนต่ออายุของคุณ ${b.customer_name || 'ลูกค้า'} เรียบร้อย!`);

  // If customer has chat_url (e.g. LINE OA chat), open it in a new window/tab
  if (b.chat_url && typeof b.chat_url === "string" && b.chat_url.startsWith("http")) {
    window.open(b.chat_url, "_blank");
  }
}

// ----------------------------------------------------------------------------
// Universal Database Insert Helper (Cloudflare D1 & Supabase Dual Compatible)
// ----------------------------------------------------------------------------
async function insertDatabase(tableName, payload) {
  let url, headers;
  if (currentShop.type === "supabase") {
    url = `${currentShop.url}/rest/v1/${tableName}`;
    headers = {
      "apikey": currentShop.key,
      "Authorization": `Bearer ${currentShop.key}`,
      "Content-Type": "application/json",
      "Prefer": "return=representation"
    };
  } else {
    url = `${currentShop.url}/api/${tableName}`;
    headers = {
      "Authorization": `Bearer ${currentShop.key}`,
      "Content-Type": "application/json"
    };
  }

  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(err || `HTTP ${res.status}`);
  }
  return res.json().catch(() => ({}));
}

let accountsSupportsUpdatedAt = true;

// ----------------------------------------------------------------------------
// Universal Database Patch Helper (Cloudflare D1 & Supabase Dual Compatible)
// ----------------------------------------------------------------------------
async function patchDatabase(tableName, id, payload) {
  let url, headers;
  if (currentShop.type === "supabase") {
    url = `${currentShop.url}/rest/v1/${tableName}?id=eq.${id}`;
    headers = {
      "apikey": currentShop.key,
      "Authorization": `Bearer ${currentShop.key}`,
      "Content-Type": "application/json",
      "Prefer": "return=representation"
    };
  } else {
    url = `${currentShop.url}/api/${tableName}?id=eq.${id}`;
    headers = {
      "Authorization": `Bearer ${currentShop.key}`,
      "Content-Type": "application/json"
    };
  }

  let effectivePayload = payload;
  let injectedUpdatedAt = false;
  if (tableName === "accounts" && accountsSupportsUpdatedAt && payload && typeof payload === "object" && !("updated_at" in payload)) {
    effectivePayload = { ...payload, updated_at: new Date().toISOString() };
    injectedUpdatedAt = true;
  }

  let res = await fetch(url, {
    method: "PATCH",
    headers,
    body: JSON.stringify(effectivePayload)
  });

  if (!res.ok && injectedUpdatedAt) {
    accountsSupportsUpdatedAt = false;
    res = await fetch(url, {
      method: "PATCH",
      headers,
      body: JSON.stringify(payload)
    });
  }

  if (!res.ok) {
    const err = await res.text();
    throw new Error(err || `HTTP ${res.status}`);
  }
  return res.json().catch(() => ({}));
}

function formatDateThaiShort(dateObj) {
  if (!dateObj || isNaN(dateObj.getTime())) return "-";
  const thaiMonths = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  const d = dateObj.getDate();
  const m = thaiMonths[dateObj.getMonth()];
  const y = dateObj.getFullYear() + 543;
  return `${d} ${m} ${y}`;
}

function getStockExpiryInfo(expiryDateVal, now = new Date()) {
  if (!expiryDateVal) {
    return {
      isValid: false,
      isExpired: false,
      diffDays: 0,
      expiredDays: 0,
      statusClass: "healthy",
      dateText: "-",
      shortLabel: "-",
      display: "-"
    };
  }
  const expDate = new Date(expiryDateVal);
  if (isNaN(expDate.getTime())) {
    return {
      isValid: false,
      isExpired: false,
      diffDays: 0,
      expiredDays: 0,
      statusClass: "healthy",
      dateText: "-",
      shortLabel: "-",
      display: "-"
    };
  }

  const diffMs = expDate.getTime() - now.getTime();
  const dateText = formatDateThaiShort(expDate);

  if (diffMs <= 0) {
    const expiredDays = Math.floor(Math.abs(diffMs) / (1000 * 60 * 60 * 24));
    const expiredSuffix = expiredDays > 0 ? `หมดอายุแล้ว ${expiredDays} วัน` : "หมดอายุแล้ว";
    return {
      isValid: true,
      isExpired: true,
      diffDays: -expiredDays,
      expiredDays,
      statusClass: "danger",
      dateText,
      shortLabel: expiredSuffix,
      display: `${dateText} (${expiredSuffix})`
    };
  }

  const diffDays = Math.max(1, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
  const statusClass = diffDays <= 3 ? "danger" : diffDays <= 7 ? "warning" : "healthy";
  return {
    isValid: true,
    isExpired: false,
    diffDays,
    expiredDays: 0,
    statusClass,
    dateText,
    shortLabel: `เหลือ ${diffDays} วัน`,
    display: `${dateText} (เหลือ ${diffDays} วัน)`
  };
}

function formatDateThai(dateObj) {
  if (!dateObj || isNaN(dateObj.getTime())) return "-";
  const thaiMonths = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  const pad = n => String(n).padStart(2, '0');
  const d = dateObj.getDate();
  const m = thaiMonths[dateObj.getMonth()];
  const y = dateObj.getFullYear() + 543;
  const time = `${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}`;
  return `${d} ${m} ${y} (${time} น.)`;
}

// ============================================================================
// 📦 Package Changer & Auto-Screen Count Synchronizer
// ============================================================================
let currentPkgModalGroupKey = null;
let currentPkgModalEmail = null;

function openChangePackageModal(groupKey, specificEmail = null) {
  haptic();
  currentPkgModalGroupKey = groupKey;
  currentPkgModalEmail = specificEmail;

  const group = getStockGroupByKey(groupKey, specificEmail);
  if (!group) return;

  const modal = document.getElementById("modal-change-package");
  const titleEl = document.getElementById("change-pkg-modal-title");
  const subtitleEl = document.getElementById("change-pkg-modal-subtitle");
  const summaryEl = document.getElementById("change-pkg-accounts-summary");
  const listContainer = document.getElementById("change-pkg-list-container");
  if (!modal || !listContainer) return;

  const theme = getAppTheme(group.appName);
  titleEl.innerHTML = `<span>${theme.icon}</span> <span>เลือกประเภทแพ็กเกจ (${escapeHtml(group.appName)})</span>`;
  subtitleEl.textContent = `ระบบจะเปลี่ยนแพ็กเกจ และปรับเพิ่ม/ลดจำนวนจอ (div.screen-item) ตามการตั้งค่าอัตโนมัติ`;

  // Accounts summary
  const emailKeys = Object.keys(group.accountsByEmail);
  if (specificEmail) {
    summaryEl.innerHTML = `
      <div style="font-weight: 700; color: #fff;">👤 บัญชีเป้าหมาย:</div>
      <div style="font-family: monospace; font-size: 11.5px; color: #38bdf8; margin-top: 2px;">${escapeHtml(specificEmail)}</div>
    `;
  } else if (emailKeys.length === 1) {
    summaryEl.innerHTML = `
      <div style="font-weight: 700; color: #fff;">👤 บัญชีในกลุ่มนี้ (1 บัญชี):</div>
      <div style="font-family: monospace; font-size: 11.5px; color: #38bdf8; margin-top: 2px;">${escapeHtml(emailKeys[0])}</div>
    `;
  } else {
    summaryEl.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: center;">
        <span style="font-weight: 700; color: #fff;">👥 บัญชีในกลุ่มนี้ (${emailKeys.length} บัญชี):</span>
        <span style="font-size: 10.5px; color: #94a3b8;">ใช้กับทุกบัญชีในกลุ่ม</span>
      </div>
      <div style="font-family: monospace; font-size: 11px; color: #94a3b8; margin-top: 4px; max-height: 48px; overflow-y: auto;">
        ${emailKeys.map(e => `• ${escapeHtml(e)}`).join("<br>")}
      </div>
    `;
  }

  // Filter saleable packages for this app (keep currently assigned package visible if closed)
  const appPkgs = rawPackages.filter(p =>
    p.app_id === group.appId &&
    (!isPackageSaleDisabled(p) || (group.pkgName && group.pkgName.trim() === (p.name || "").trim()))
  );
  const isCurrentlyUnassigned = !group.pkgName;
  const unassignedCardHtml = `
    <div class="pkg-picker-card ${isCurrentlyUnassigned ? 'current-active' : ''}" 
         data-pkg-id="__UNASSIGNED__" 
         data-pkg-name="รอกำหนดประเภทแพ็กเกจ" 
         data-pkg-screens="0"
         style="border-color: rgba(245, 158, 11, 0.35); background: rgba(245, 158, 11, 0.06);">
      <div class="pkg-picker-top">
        <span class="pkg-picker-name" style="color: #fbbf24;">⏳ รอกำหนดประเภทแพ็กเกจ (ยังไม่กำหนด)</span>
        ${isCurrentlyUnassigned ? `<span class="pkg-current-badge">✓ ใช้อยู่</span>` : `<span class="pkg-action-hint" style="color: #fbbf24;">เลือก ➔</span>`}
      </div>
      <div class="pkg-picker-meta-row">
        <span class="pkg-meta-badge" style="color: #cbd5e1; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.12);">
          <span>🔓</span> <span>ล้างแพ็กเกจออก • คงจำนวนจอเดิมไว้</span>
        </span>
      </div>
    </div>
  `;

  if (appPkgs.length === 0) {
    listContainer.innerHTML = `
      <div style="text-align: center; padding: 14px 12px; color: var(--text-dim); font-size: 12.5px;">
        ⚠️ ไม่พบรายการประเภทแพ็กเกจสำหรับแอป ${escapeHtml(group.appName)} ในระบบ
      </div>
      ${unassignedCardHtml}
    `;
  } else {
    listContainer.innerHTML = appPkgs.map(pkg => {
      const screens = pkg.screens || 1;
      const isCurrent = group.pkgName && (group.pkgName.trim() === (pkg.name || "").trim());
      const days = pkg.days || 30;
      return `
        <div class="pkg-picker-card ${isCurrent ? 'current-active' : ''}" 
             data-pkg-id="${escapeHtml(pkg.id)}" 
             data-pkg-name="${escapeHtml(pkg.name)}" 
             data-pkg-screens="${screens}">
          <div class="pkg-picker-top">
            <span class="pkg-picker-name">${escapeHtml(pkg.name)}</span>
            ${isCurrent ? `<span class="pkg-current-badge">✓ ใช้อยู่</span>` : `<span class="pkg-action-hint">เลือก ➔</span>`}
          </div>
          <div class="pkg-picker-meta-row">
            <span class="pkg-meta-badge screens-badge">
              <span>🔢</span> <span>${screens} จอ</span>
            </span>
            <span class="pkg-meta-badge days-badge">
              <span>📅</span> <span>${days} วัน</span>
            </span>
            ${pkg.price ? `
              <span class="pkg-meta-badge price-badge">
                <span>฿</span><span>${pkg.price}</span>
              </span>
            ` : ''}
          </div>
        </div>
      `;
    }).join("") + unassignedCardHtml;
  }

  modal.style.display = "flex";
}

function closeChangePackageModal() {
  const modal = document.getElementById("modal-change-package");
  if (modal) modal.style.display = "none";
  currentPkgModalGroupKey = null;
  currentPkgModalEmail = null;
}

async function applyPackageChange(targetPkgId, targetPkgName, targetScreensCount) {
  if (!currentPkgModalGroupKey) return;
  const group = getStockGroupByKey(currentPkgModalGroupKey, currentPkgModalEmail);
  if (!group) return;

  const specificEmail = currentPkgModalEmail;
  const emailsToUpdate = specificEmail ? [specificEmail] : Object.keys(group.accountsByEmail);

  closeChangePackageModal();
  haptic();
  const isUnassigning = targetPkgId === null || targetScreensCount === null;
  showToast(isUnassigning
    ? `⏳ กำลังปรับเป็น "รอกำหนดประเภทแพ็กเกจ"...`
    : `⏳ กำลังเปลี่ยนแพ็กเกจเป็น "${targetPkgName}" (${targetScreensCount} จอ)...`);

  try {
    for (const email of emailsToUpdate) {
      await updateSingleAccountPackageAndScreens(group.appId, email, targetPkgId, targetPkgName, targetScreensCount);
    }

    showToast(isUnassigning
      ? `🟢 ปรับเป็น "รอกำหนดประเภทแพ็กเกจ" เรียบร้อย! ✨`
      : `🟢 เปลี่ยนแพ็กเกจเป็น "${targetPkgName}" (${targetScreensCount} จอ) เรียบร้อย! ✨`);
    await loadData(true);
    selectChip(group.appId);
  } catch (err) {
    console.error("Change package error:", err);
    showToast("❌ เปลี่ยนแพ็กเกจไม่สำเร็จ: " + err.message);
  }
}

async function updateSingleAccountPackageAndScreens(appId, email, targetPkgId, targetPkgName, targetScreensCount) {
  const emailLower = (email || "").toLowerCase().trim();

  // 1. Find all account records for this email and appId
  const accountProfiles = allAccountsList.filter(a =>
    a.app_id === appId && (a.email || "").toLowerCase().trim() === emailLower
  );

  if (accountProfiles.length === 0) {
    console.warn(`No account profiles found for ${email}`);
    return;
  }

  const firstAcc = accountProfiles[0];
  const password = firstAcc.password || "";
  const expiry = firstAcc.expiry_date || null;
  const supplierUrl = firstAcc.supplier_url || null;
  const cookieData = firstAcc.cookie_data || null;

  // 2. Update package_id on all existing records of this account
  for (const prof of accountProfiles) {
    if ((prof.package_id || null) !== (targetPkgId || null)) {
      await patchDatabase("accounts", prof.id, {
        package_id: targetPkgId
      });
      prof.package_id = targetPkgId;
    }
  }

  // When unassigning to "รอกำหนดประเภทแพ็กเกจ", keep existing screens untouched
  if (targetPkgId === null || !targetScreensCount || targetScreensCount <= 0) {
    return;
  }

  // 3. Screen count adjustments matching targetScreensCount
  const currentCount = accountProfiles.length;

  if (currentCount < targetScreensCount) {
    // Need to insert missing screens
    const needed = targetScreensCount - currentCount;

    const existingNumbers = new Set(
      accountProfiles.map(p => {
        const m = (p.profile_name || "").match(/\d+/);
        return m ? parseInt(m[0], 10) : 0;
      })
    );

    const appObj = rawApps.find(a => a.id === appId);
    const isNetflix = appObj && (appObj.name || "").toLowerCase().includes("netflix");

    let maxDisplayId = allAccountsList.reduce((m, a) => Math.max(m, Number(a.display_id) || 0), 3500);
    let nextDisplayId = Math.max(maxDisplayId, 3512) + 1;

    let nextScreenNum = 1;
    const newRecords = [];

    for (let i = 0; i < needed; i++) {
      while (existingNumbers.has(nextScreenNum)) {
        nextScreenNum++;
      }
      existingNumbers.add(nextScreenNum);

      newRecords.push({
        app_id: appId,
        package_id: targetPkgId,
        email: firstAcc.email,
        password: password,
        profile_name: `จอ ${nextScreenNum}`,
        pin_code: null,
        device_type: isNetflix ? null : "mobile",
        expiry_date: expiry,
        status: "available",
        supplier_url: supplierUrl,
        cookie_data: cookieData,
        display_id: nextDisplayId++
      });
    }

    if (newRecords.length > 0) {
      let insertRes;
      if (currentShop.type === "supabase") {
        insertRes = await fetch(`${currentShop.url}/rest/v1/accounts`, {
          method: "POST",
          headers: {
            "apikey": currentShop.key,
            "Authorization": `Bearer ${currentShop.key}`,
            "Content-Type": "application/json",
            "Prefer": "return=representation"
          },
          body: JSON.stringify(newRecords)
        });
      } else {
        insertRes = await fetch(`${currentShop.url}/api/accounts`, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${currentShop.key}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify(newRecords)
        });
      }

      if (!insertRes.ok) {
        throw new Error(await insertRes.text() || `Insert screens error ${insertRes.status}`);
      }
    }
  } else if (currentCount > targetScreensCount) {
    // Need to reduce available screens down to targetScreensCount
    const excess = currentCount - targetScreensCount;

    const sortedProfiles = [...accountProfiles].sort((x, y) => {
      const xNum = parseInt((x.profile_name || "").replace(/\D/g, ""), 10) || 0;
      const yNum = parseInt((y.profile_name || "").replace(/\D/g, ""), 10) || 0;
      return yNum - xNum;
    });

    let deletedCount = 0;
    for (const prof of sortedProfiles) {
      if (deletedCount >= excess) break;
      if (prof.status === "available") {
        await deleteAccountRecord(prof.id);
        deletedCount++;
      }
    }
  }
}

async function deleteAccountRecord(id) {
  try {
    if (currentShop.type === "supabase") {
      await fetch(`${currentShop.url}/rest/v1/customer_bindings?account_id=eq.${id}`, {
        method: "PATCH",
        headers: {
          "apikey": currentShop.key,
          "Authorization": `Bearer ${currentShop.key}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ account_id: null })
      });
    } else {
      await fetch(`${currentShop.url}/api/customer_bindings?account_id=eq.${id}`, {
        method: "PATCH",
        headers: {
          "Authorization": `Bearer ${currentShop.key}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ account_id: null })
      });
    }
  } catch (e) {
    // Ignore binding patch error
  }

  let url, headers;
  if (currentShop.type === "supabase") {
    url = `${currentShop.url}/rest/v1/accounts?id=eq.${id}`;
    headers = {
      "apikey": currentShop.key,
      "Authorization": `Bearer ${currentShop.key}`
    };
  } else {
    url = `${currentShop.url}/api/accounts?id=eq.${id}`;
    headers = {
      "Authorization": `Bearer ${currentShop.key}`
    };
  }

  const res = await fetch(url, { method: "DELETE", headers });
  if (!res.ok) {
    console.warn(`Delete account record ${id} error:`, await res.text());
  }
}

// ============================================================================
// 🚀 PHASE 1: Send & Bind Screen with Auto-Rename Customer Name Generator
// ============================================================================

let currentSendBindContext = null;

// 1. Generator for random customer name in LINE OA Auto-rename format (18 characters, OCR-Safe Alphabet)
// Excludes OCR-confusable characters: 0/O, 1/I/L, 2/Z, 5/S, 8/B, G (vs 6) so mobile OCR reads 99.9% accurately
const OCR_SAFE_CUSTOMER_CHARS = 'ACDEFHJKMNPQRTUVWXY34679';
function generateRandomCustomerName(length = 18) {
  let result = '';
  for (let i = 0; i < length; i++) {
    result += OCR_SAFE_CUSTOMER_CHARS.charAt(Math.floor(Math.random() * OCR_SAFE_CUSTOMER_CHARS.length));
  }
  return result;
}

// 2. Generator that guarantees uniqueness against existing customer_bindings and accounts
function generateUniqueCustomerName(length = 18) {
  const existingNames = new Set();
  if (Array.isArray(rawBindings)) {
    rawBindings.forEach(b => {
      if (b && b.customer_name) existingNames.add(b.customer_name.trim().toUpperCase());
    });
  }
  if (Array.isArray(allAccountsList)) {
    allAccountsList.forEach(a => {
      if (a && a.customer_id) existingNames.add(a.customer_id.trim().toUpperCase());
    });
  }

  let name = '';
  let attempts = 0;
  do {
    name = generateRandomCustomerName(length);
    attempts++;
  } while (existingNames.has(name) && attempts < 200);

  return name;
}

// 2.5 Populate Datalist with existing customer names for autocomplete
function populateCustomerDatalist() {
  const datalist = document.getElementById("send-bind-customer-datalist");
  if (!datalist) return;
  const uniqueNames = new Set();
  if (Array.isArray(rawBindings)) {
    rawBindings.forEach(b => {
      if (b && b.customer_name) {
        const nm = b.customer_name.trim();
        if (nm) uniqueNames.add(nm);
      }
    });
  }
  if (Array.isArray(allAccountsList)) {
    allAccountsList.forEach(a => {
      if (a && a.customer_id) {
        const nm = a.customer_id.trim();
        if (nm) uniqueNames.add(nm);
      }
    });
  }
  const sorted = Array.from(uniqueNames).sort((a, b) => a.localeCompare(b, 'th'));
  datalist.innerHTML = sorted.map(name => `<option value="${escapeHtml(name)}"></option>`).join('');
}

// 3. Uniqueness and format validator
function checkCustomerNameStatus(name) {
  if (!name || !name.trim()) {
    return { valid: false, message: 'พิมพ์ชื่อลูกค้าเก่า หรือกดสุ่มชื่อลูกค้าใหม่ 🎲', color: '#94a3b8' };
  }
  const clean = name.trim().toUpperCase();
  const existingBindings = (rawBindings || []).filter(b => b.customer_name && b.customer_name.trim().toUpperCase() === clean);
  const existingAccountsOnly = (allAccountsList || []).filter(a => {
    if (!a || a.status !== "used" || !a.customer_id || a.customer_id.trim().toUpperCase() !== clean) return false;
    return !existingBindings.some(b => String(b.account_id) === String(a.id));
  });
  const totalExisting = existingBindings.length + existingAccountsOnly.length;

  if (totalExisting > 0) {
    const activeCount = existingBindings.filter(b => !b.reverted).length + existingAccountsOnly.length;
    const badgeText = activeCount > 0 ? `${activeCount} รายการผูกสิทธิ์` : `มีประวัติในระบบ (${totalExisting})`;
    return { valid: true, isExisting: true, message: `👥 ลูกค้าเก่าในระบบ (${badgeText}) • พร้อมผูกเพิ่ม`, color: '#38bdf8' };
  }

  const isAutoRenameFormat = /^[A-Z0-9]{16,20}$/.test(clean);
  if (isAutoRenameFormat) {
    return { valid: true, isAutoRename: true, message: '✅ รหัส Auto-Rename LINE OA (18 หลัก) • ลูกค้าใหม่', color: '#34d399' };
  }
  return { valid: true, isAutoRename: false, message: '✨ ชื่อลูกค้าใหม่ • พร้อมผูกสิทธิ์', color: '#10b981' };
}

// 3.9 Open Send & Bind Modal in Co-Share Mode from an Existing Binding Card (Tab 2)
function openAddCoShareBindFromBinding(bindingId, btnEl = null) {
  haptic();
  const b = (rawBindings || []).find(item => String(item.id) === String(bindingId));
  if (!b) {
    showToast("❌ ไม่พบข้อมูลสิทธิ์ต้นทาง", "error");
    return;
  }

  const linkedAcc = (b.account_id ? accountsByIdMap.get(b.account_id) : null) || getMasterAccountForBinding(b);
  const details = extractBindingDetails(b, linkedAcc);

  let resolvedAppObj = null;
  if (linkedAcc && linkedAcc.app_id) {
    resolvedAppObj = (rawApps || []).find(a => String(a.id) === String(linkedAcc.app_id)) || null;
  }
  if (!resolvedAppObj && b.app_name) {
    const key = resolveCanonicalAppKey(b.app_name);
    resolvedAppObj = (rawApps || []).find(a => resolveCanonicalAppKey(a.display_name, a.name) === key) || null;
  }

  const appId = resolvedAppObj ? resolvedAppObj.id : (linkedAcc ? linkedAcc.app_id : "");
  const appName = resolvedAppObj
    ? cleanAppDisplayName(resolvedAppObj.display_name || resolvedAppObj.name)
    : cleanAppDisplayName(b.app_name || (linkedAcc ? linkedAcc.app_name : "App"));

  const email = details.email || (linkedAcc ? linkedAcc.email : "") || "-";
  const password = details.password || (linkedAcc ? linkedAcc.password : "") || "-";
  const screenName = details.profileName || (linkedAcc ? linkedAcc.profile_name : "") || "จอ 1";
  const pinCode = details.pinCode || (linkedAcc ? linkedAcc.pin_code : "") || "";
  const pinTxt = pinCode ? `🔒 PIN: ${pinCode}` : "🔓 ไม่มี PIN";
  const screenId = details.displayId || (linkedAcc ? (linkedAcc.display_id || linkedAcc.id) : "");
  const pkgName = b.package_name || (linkedAcc ? linkedAcc.package_name : "") || "";
  const deviceType = details.deviceType || b.device_type || (linkedAcc ? linkedAcc.device_type : "มือถือ / PC");
  const expiryVal = (linkedAcc && linkedAcc.expiry_date) ? linkedAcc.expiry_date : (b.expiry_date || "-");

  // Collect all active customers currently sharing this exact screen
  const existingSharers = [];
  const seenCustNames = new Set();
  const addSharer = (bindObj) => {
    if (!bindObj || bindObj._isReverted || bindObj.reverted) return;
    const cname = (bindObj.customer_name || "").trim();
    if (!cname) return;
    const k = cname.toLowerCase();
    if (!seenCustNames.has(k)) {
      seenCustNames.add(k);
      existingSharers.push(cname);
    }
  };
  addSharer(b);
  (rawBindings || []).forEach(other => {
    if (!other || other._isReverted || other.reverted || other.id === b.id) return;
    const sameAccId = b.account_id && other.account_id && String(other.account_id) === String(b.account_id);
    const sameEmailProf = !b.account_id && email !== "-" &&
      (other._emailLower || "") === email.toLowerCase() &&
      ((other._details && other._details.profileName) || "").toLowerCase() === screenName.toLowerCase();
    if (sameAccId || sameEmailProf) addSharer(other);
  });

  openSendBindModal({
    accountId: linkedAcc ? linkedAcc.id : (b.account_id || ""),
    appName,
    appId,
    email,
    password,
    screenName,
    pinTxt,
    pinCode,
    expiry: expiryVal,
    screenId: String(screenId || ""),
    pkgName,
    deviceType
  }, btnEl, {
    isCoShareMode: true,
    existingSharers,
    sourceBinding: b
  });
}

// 4. Open Send & Bind Modal
function openSendBindModal(screenDataset, btnEl = null, options = {}) {
  haptic();

  let targetAcc = null;
  if (screenDataset.accountId) {
    targetAcc = allAccountsList.find(a => String(a.id) === String(screenDataset.accountId));
  }
  if (!targetAcc && screenDataset.email) {
    targetAcc = allAccountsList.find(a => 
      (a.email || '').trim().toLowerCase() === (screenDataset.email || '').trim().toLowerCase() &&
      (a.profile_name || '').trim() === (screenDataset.screenName || '').trim()
    );
  }

  const accountId = targetAcc ? targetAcc.id : screenDataset.accountId;
  const appName = screenDataset.appName || (targetAcc ? targetAcc.app_name : 'App');
  const appId = screenDataset.appId || (targetAcc ? targetAcc.app_id : null);
  const email = screenDataset.email || (targetAcc ? targetAcc.email : '-');
  const password = screenDataset.password || (targetAcc ? targetAcc.password : '-');
  const screenName = screenDataset.screenName || (targetAcc ? targetAcc.profile_name : 'จอว่าง');
  const pinTxt = screenDataset.pinTxt || (targetAcc && targetAcc.pin_code ? `🔒 PIN: ${targetAcc.pin_code}` : '🔓 ไม่มี PIN');
  const pinCode = screenDataset.pinCode || (targetAcc ? targetAcc.pin_code : '');
  const expiry = screenDataset.expiry || (targetAcc ? targetAcc.expiry_date : '-');
  const screenId = screenDataset.screenId || (targetAcc ? (targetAcc.display_id || targetAcc.id) : '');
  const pkgName = screenDataset.pkgName || (targetAcc ? targetAcc.package_name : '');
  const deviceType = screenDataset.deviceType || (targetAcc ? targetAcc.device_type : 'มือถือ / PC');

  const isCoShareMode = Boolean(options && options.isCoShareMode);
  const existingSharers = Array.isArray(options && options.existingSharers) ? options.existingSharers : [];

  currentSendBindContext = {
    accountId,
    appName,
    appId,
    email,
    password,
    screenName,
    pinTxt,
    pinCode,
    expiry,
    screenId,
    pkgName,
    basePkgName: pkgName,
    selectedPkgId: null,
    isExplicitPkgSelected: false,
    deviceType,
    targetAcc,
    btnEl,
    isCoShareMode,
    existingSharers
  };

  const modal = document.getElementById("modal-send-bind-screen");
  const modalTitleEl = document.getElementById("send-bind-modal-title");
  const modalSubtitleEl = document.getElementById("send-bind-modal-subtitle");
  const previewEl = document.getElementById("send-bind-screen-preview");
  const nameInput = document.getElementById("send-bind-customer-name");
  const daysInput = document.getElementById("send-bind-days");
  const priceInput = document.getElementById("send-bind-price");
  const deviceSelect = document.getElementById("send-bind-device");

  if (!modal || !nameInput) return;

  const appTheme = getAppTheme(appName);
  const cleanId = (screenId && screenId !== "-" && screenId !== "undefined") ? String(screenId).trim().replace(/^#/, '') : "";
  const cleanAppName = String(appName || "").replace(/^[\u2600-\u27BF\uD83C-\uDBFF\uDC00-\uDFFF\uFE0F\s]+|[\u2600-\u27BF\uD83C-\uDBFF\uDC00-\uDFFF\uFE0F\s]+$/g, "").trim() || appName;
  const cleanPinText = String(pinTxt || "ไม่มี PIN").replace(/^[🔒🔓🔢\uFE0F\s]+/, "").trim() || "ไม่มี PIN";
  const hasActualPin = !/ไม่มี\s*PIN/i.test(cleanPinText);

  if (modalTitleEl) {
    modalTitleEl.textContent = isCoShareMode
      ? "👥 ผูกสิทธิ์ลูกค้าเพิ่ม (แชร์จอเดียวกัน)"
      : "🚀 ส่งมอบจอ & ผูกสิทธิ์ลูกค้า";
  }
  if (modalSubtitleEl) {
    if (isCoShareMode) {
      const sharerSummary = existingSharers.length > 0
        ? `ปัจจุบันมี ${existingSharers.length} ท่าน (${existingSharers.slice(0, 2).join(", ")}${existingSharers.length > 2 ? ` +${existingSharers.length - 2}` : ""})`
        : "เพิ่มลูกค้าใหม่ลงบนจอ/บัญชีเดิมโดยไม่ลบสิทธิ์เก่า";
      modalSubtitleEl.textContent = `ผูกสิทธิ์ลูกค้าเพิ่มเข้าจอ${cleanId ? ` #${cleanId}` : ''} • ${sharerSummary}`;
    } else {
      modalSubtitleEl.textContent = "บันทึกการขาย ตัดสต็อกจอ และส่งมอบสิทธิ์ในคลิกเดียว";
    }
  }

  const coShareNoticeHtml = isCoShareMode ? `
    <div class="send-bind-coshare-notice">
      <span>👥</span>
      <span>
        ${existingSharers.length > 0
          ? `แชร์จอร่วมกับลูกค้าเดิม <b>${existingSharers.length} ท่าน</b> (${escapeHtml(existingSharers.slice(0, 3).join(", "))}${existingSharers.length > 3 ? ` +${existingSharers.length - 3}` : ""}) • การผูกเพิ่มจะไม่ลบสิทธิ์เดิม`
          : `ผูกสิทธิ์ลูกค้าเพิ่มเติมลงบนบัญชี/จอนี้โดยคงข้อมูลบัญชีหลักเดิมไว้`}
      </span>
    </div>
  ` : "";

  previewEl.innerHTML = `
    <div class="send-bind-screen-header">
      <span class="send-bind-app-tag" style="color: ${appTheme.color || '#38bdf8'};">
        <span class="send-bind-app-icon-pill">${getAppLogoHtml(appName, "sm", appTheme)}</span>
        <span>${escapeHtml(cleanAppName)}</span>
      </span>
      <div class="send-bind-screen-badges">
        <span class="send-bind-badge slot">📺 ${escapeHtml(screenName || 'จอว่าง')}</span>
        ${cleanId ? `<span class="send-bind-badge id">🆔 #${escapeHtml(cleanId)}</span>` : ''}
      </div>
    </div>
    <div class="send-bind-screen-details send-bind-bento-grid">
      <div class="detail-cell detail-cell-email" title="อีเมล: ${escapeHtml(email)}">
        <span class="detail-label">📧</span>
        <span class="detail-val">${escapeHtml(email)}</span>
      </div>
      <div class="detail-cell detail-cell-pass" title="รหัสผ่าน: ${escapeHtml(password)}">
        <span class="detail-label">🔑</span>
        <span class="detail-val">${escapeHtml(password)}</span>
      </div>
      <div class="detail-cell detail-cell-pin" title="PIN: ${escapeHtml(cleanPinText.replace(/^PIN:\s*/i, ''))}">
        <span class="detail-label">${hasActualPin ? '🔒' : '🔓'}</span>
        <span class="detail-val ${hasActualPin ? 'has-pin-val' : 'no-pin-val'}">${escapeHtml(cleanPinText.replace(/^PIN:\s*/i, ''))}</span>
      </div>
      <div class="detail-cell detail-cell-pkg">
        <span class="detail-label">📦 แพ็กเกจ</span>
        <span id="send-bind-preview-pkg-name" class="detail-val detail-pkg-val">${escapeHtml(pkgName || 'เลือกแพ็กเกจด้านล่าง')}</span>
      </div>
    </div>
    ${coShareNoticeHtml}
  `;

  // Populate datalist with existing customer names for autocomplete
  populateCustomerDatalist();

  // Pre-fill from URL params if launched from LINE OA extension, or reset to empty
  const urlParams = new URLSearchParams(window.location.search);
  const paramCustName = urlParams.get("customer_name") || urlParams.get("name") || "";
  nameInput.value = paramCustName;
  updateCustomerNameStatusDisplay(paramCustName);

  // Auto-focus input so user can start typing immediately
  setTimeout(() => {
    try {
      nameInput.focus();
    } catch (e) {}
  }, 100);

  // Set device buttons & default from unified D1 deliveryDeviceConfig (package override > app config > smart fallback)
  const { isDisney: isDisneyApp, isNetflix: isNetflixApp, defaultsToAllDevices } = resolveAppFlagsForBind(appName, appId);
  const initialAccPkgId = (targetAcc && targetAcc.package_id) ? String(targetAcc.package_id) : null;
  const resolvedDevCfg = renderDeviceChipsForContainer("send-bind-device-chips", deviceSelect, isDisneyApp, true, appId, initialAccPkgId);
  let targetDevice = (resolvedDevCfg && resolvedDevCfg.defaultDevice)
    ? resolvedDevCfg.defaultDevice
    : (defaultsToAllDevices ? "ทุกอุปกรณ์" : "มือถือ/แท็บเล็ต/PC/iPad");

  if (deviceSelect) {
    const devLower = (deviceType || "").toLowerCase();
    const scrLower = (screenName || "").toLowerCase();
    const pkgLower = (pkgName || "").toLowerCase();
    const isTv = devLower.includes("tv") || devLower.includes("ทีวี") || scrLower.includes("tv");
    const hasConfiguredCustom = Boolean(resolvedDevCfg && resolvedDevCfg.source !== "default");

    if (!hasConfiguredCustom) {
      if (isDisneyApp) {
        if (isTv) {
          targetDevice = "สมาร์ททีวี";
        } else if (devLower.includes("ipad") || devLower.includes("ไอแพด") || devLower.includes("แท็บเล็ต") || devLower.includes("tablet")) {
          targetDevice = "ไอแพด";
        } else if (devLower.includes("pc") || devLower.includes("คอม") || devLower.includes("computer") || devLower.includes("mac") || devLower.includes("notebook")) {
          targetDevice = "คอมพิวเตอร์";
        } else {
          targetDevice = "มือถือ";
        }
      } else if (isNetflixApp) {
        const isFreshAvailableNetflix = !isCoShareMode && targetAcc && targetAcc.status === "available";
        const pkgWantsTv = /สมาร์ททีวี|ทีวี|\btv\b/.test(pkgLower) && !/มือถือ/.test(pkgLower);
        const isAll = !isFreshAvailableNetflix && deviceType && (deviceType.includes("ทุก") || devLower.includes("all"));
        targetDevice = isFreshAvailableNetflix
          ? (pkgWantsTv ? "TV / PC" : "มือถือ/แท็บเล็ต/PC/iPad")
          : (isTv ? "TV / PC" : (isAll ? "ทุกอุปกรณ์" : "มือถือ/แท็บเล็ต/PC/iPad"));
      } else {
        targetDevice = "ทุกอุปกรณ์";
      }
    }

    if (resolvedDevCfg && resolvedDevCfg.buttons.length > 0 && !resolvedDevCfg.buttons.some(b => b.value === targetDevice)) {
      targetDevice = resolvedDevCfg.defaultDevice || resolvedDevCfg.buttons[0].value;
    }
    deviceSelect.value = targetDevice;
    updateSendBindDeviceUI(targetDevice);
  }

  // Populate flexible package selector & quick package pills for this app
  const initialPkg = populateSendBindPackageSelector(appId, appName, pkgName, targetDevice);
  if (initialPkg) {
    applySendBindSelectedPackage(initialPkg.id, { syncFields: true });
  } else {
    // Fallback when app has no preset packages or custom package string
    const defaultDays = getPackageDays(pkgName, appId) || 30;
    daysInput.value = defaultDays;
    updateQuickDayChips(defaultDays);
    syncSendBindExpiryFromDays(defaultDays);

    let defaultPrice = 0;
    if (rawPackages && rawPackages.length > 0 && pkgName) {
      const pkg = rawPackages.find(p => p.name === pkgName && (!appId || p.app_id === appId)) || rawPackages.find(p => p.name === pkgName);
      if (pkg && pkg.price) defaultPrice = pkg.price;
    }
    priceInput.value = defaultPrice;
    syncSendBindPackageForDaysAndDevice(defaultDays, targetDevice, { updatePrice: false });
  }

  // Reset confirm button state
  const confirmBtn = document.getElementById("btn-confirm-send-bind");
  if (confirmBtn) {
    confirmBtn.disabled = false;
    confirmBtn.innerHTML = isCoShareMode
      ? `<span>👥</span><span>ยืนยันผูกสิทธิ์ลูกค้าเพิ่ม (พร้อมคัดลอกสคริปต์)</span>`
      : `<span>🚀</span><span>ผูกสิทธิ์ & ตัดสต็อก (พร้อมคัดลอกสคริปต์)</span>`;
  }

  // Smart Candidates Recommendation Carousel in Send-Bind Modal (Compact Collapsible, Non-Expired First)
  const candContainer = document.getElementById("send-bind-candidates-container");
  const candCarousel = document.getElementById("send-bind-candidates-carousel");
  const candCountBadge = document.getElementById("send-bind-candidates-count");
  const candToggleBtn = document.getElementById("send-bind-candidates-toggle");

  if (candContainer && candCarousel) {
    if (candToggleBtn && !candToggleBtn.dataset.boundToggle) {
      candToggleBtn.dataset.boundToggle = "1";
      candToggleBtn.addEventListener("click", () => {
        haptic();
        const expanded = candContainer.classList.toggle("is-expanded");
        candToggleBtn.setAttribute("aria-expanded", expanded ? "true" : "false");
        const labelEl = candToggleBtn.querySelector(".smart-candidates-toggle-label");
        if (labelEl) labelEl.textContent = expanded ? "พับเก็บ" : "เปลี่ยนจอ";
      });
    }

    const candidatePool = (allAccountsList || []).filter(a => {
      if (appId && a.app_id !== appId) return false;
      if (!appId && appName && a.app_name !== appName) return false;
      if (a.status === "broken" || a.hasBroken) return false;
      return true;
    });

    const nonExpiredPool = candidatePool.filter(a => !a.expiry_date || getAccountRemainingDays(a.expiry_date) > 0);
    const effectivePool = nonExpiredPool.length > 0 ? nonExpiredPool : candidatePool;

    const activePkg = (rawPackages || []).find(p => p.name === pkgName && (!appId || p.app_id === appId)) || pkgName;
    let sortedCandidates = [];
    if (isCoShareMode && email && email !== "-") {
      // In co-share mode, show sibling screens of THIS SAME master email first, followed by available screens
      const emailLower = email.trim().toLowerCase();
      const sameEmailScreens = effectivePool.filter(a => (a.email || "").trim().toLowerCase() === emailLower);
      const otherAvail = effectivePool.filter(a => (a.email || "").trim().toLowerCase() !== emailLower && a.status === "available");
      sortedCandidates = [
        ...sameEmailScreens.sort((x, y) => (parseInt((x.profile_name || "").replace(/\D/g, "")) || 0) - (parseInt((y.profile_name || "").replace(/\D/g, "")) || 0)),
        ...sortCandidateAccountsForSmartFetch(otherAvail, activePkg, false)
      ];
    } else {
      let availables = effectivePool.filter(a => a.status === "available");
      let poolForSort = availables.length > 0 ? availables : effectivePool.filter(a => a.status === "used");
      sortedCandidates = sortCandidateAccountsForSmartFetch(poolForSort, activePkg, availables.length === 0);
    }

    if (sortedCandidates.length > 1) {
      candContainer.style.display = "block";
      const shouldExpand = Boolean(options && options.keepCandidatesOpen);
      candContainer.classList.toggle("is-expanded", shouldExpand);
      if (candToggleBtn) {
        candToggleBtn.setAttribute("aria-expanded", shouldExpand ? "true" : "false");
        const labelEl = candToggleBtn.querySelector(".smart-candidates-toggle-label");
        if (labelEl) labelEl.textContent = shouldExpand ? "พับเก็บ" : "เปลี่ยนจอ";
      }
      if (candCountBadge) candCountBadge.textContent = `${sortedCandidates.length} จอ`;
      renderSmartCandidatesCarousel(candCarousel, sortedCandidates, accountId, (chosenAcc) => {
        // Compute active sharers for chosenAcc if staying in co-share mode
        const nextSharers = (rawBindings || [])
          .filter(ob => !ob._isReverted && !ob.reverted && ob.account_id && String(ob.account_id) === String(chosenAcc.id) && ob.customer_name)
          .map(ob => ob.customer_name.trim());
        openSendBindModal({
          accountId: chosenAcc.id,
          appName: chosenAcc.app_name || appName,
          appId: chosenAcc.app_id || appId,
          email: chosenAcc.email,
          password: chosenAcc.password,
          screenName: chosenAcc.profile_name,
          pinTxt: chosenAcc.pin_code ? `🔒 PIN: ${chosenAcc.pin_code}` : '🔓 ไม่มี PIN',
          pinCode: chosenAcc.pin_code,
          expiry: chosenAcc.expiry_date,
          screenId: chosenAcc.display_id || chosenAcc.id,
          pkgName: chosenAcc.package_name || pkgName,
          deviceType: chosenAcc.device_type || deviceType
        }, null, {
          keepCandidatesOpen: true,
          isCoShareMode: isCoShareMode || nextSharers.length > 0,
          existingSharers: nextSharers
        });
      });
    } else {
      candContainer.style.display = "none";
      candContainer.classList.remove("is-expanded");
    }
  }

  modal.style.display = "flex";
}

function closeSendBindModal() {
  const modal = document.getElementById("modal-send-bind-screen");
  if (modal) modal.style.display = "none";
  currentSendBindContext = null;
}

const stockCustomerCrmCache = new Map(); // key: UPPER_NAME -> { fetched: true, profile: obj|null }
const stockCustomerCrmPending = new Set();

function parseStockCustomerJson(val, fallback) {
  if (val === null || val === undefined || val === "") return fallback;
  if (typeof val === "object") return val;
  try {
    const p = JSON.parse(val);
    return (p !== null && typeof p === "object") ? p : fallback;
  } catch (e) {
    return fallback;
  }
}

function fetchStockCustomerCrmProfile(cleanUpperName, onLoaded) {
  if (!cleanUpperName || stockCustomerCrmCache.has(cleanUpperName) || stockCustomerCrmPending.has(cleanUpperName)) return;
  if (!currentShop || !currentShop.url) return;
  stockCustomerCrmPending.add(cleanUpperName);
  const baseUrl = currentShop.url.replace(/\/+$/, "");
  const isSupa = currentShop.type === "supabase";
  const endpoint = isSupa
    ? `${baseUrl}/rest/v1/customers?display_name=ilike.${encodeURIComponent(cleanUpperName)}&limit=1`
    : `${baseUrl}/api/customers?display_name=ilike.${encodeURIComponent(cleanUpperName)}&limit=1`;
  const headers = isSupa
    ? { "apikey": currentShop.key, "Authorization": `Bearer ${currentShop.key}`, "Accept": "application/json" }
    : { "Authorization": `Bearer ${currentShop.key}`, "Accept": "application/json" };
  fetch(endpoint, { headers })
    .then(r => (r.ok ? r.json() : null))
    .then(rows => {
      const row = Array.isArray(rows) ? rows[0] : null;
      const profile = row
        ? {
            ...row,
            tags: Array.isArray(parseStockCustomerJson(row.tags, [])) ? parseStockCustomerJson(row.tags, []) : [],
            devices: (() => {
              const d = parseStockCustomerJson(row.devices, {});
              return (d && typeof d === "object" && !Array.isArray(d)) ? d : {};
            })(),
            aliases: Array.isArray(parseStockCustomerJson(row.aliases, [])) ? parseStockCustomerJson(row.aliases, []) : [],
            chat_urls: Array.isArray(parseStockCustomerJson(row.chat_urls, [])) ? parseStockCustomerJson(row.chat_urls, []) : []
          }
        : null;
      stockCustomerCrmCache.set(cleanUpperName, { fetched: true, profile });
      stockCustomerCrmPending.delete(cleanUpperName);
      if (profile && typeof onLoaded === "function") onLoaded(profile);
    })
    .catch(() => {
      stockCustomerCrmCache.set(cleanUpperName, { fetched: true, profile: null });
      stockCustomerCrmPending.delete(cleanUpperName);
    });
}

function isCompleteLineChatRoomUrl(url) {
  const clean = (url || "").split("?")[0].split("#")[0].trim().replace(/\/+$/, "");
  if (!clean) return false;
  // Must have BOTH account/OA ID and customer chat room ID after /chat/ or /c/
  // Rejects incomplete URLs such as https://chat.line.biz/ or https://chat.line.biz/U.../chat/
  return /^https?:\/\/chat\.line\.biz\/[A-Za-z0-9_-]{6,}\/(?:chat|c)\/[A-Za-z0-9_-]{10,}$/i.test(clean);
}

function isValidCustomerChatUrl(url) {
  const clean = (url || "").split("?")[0].split("#")[0].trim().replace(/\/+$/, "");
  if (!clean || !/^https?:\/\//i.test(clean)) return false;
  if (/^https?:\/\/chat\.line\.biz(?:\/|$)/i.test(clean)) {
    return isCompleteLineChatRoomUrl(clean);
  }
  return clean.length > 25;
}

function resolveBestChatUrlForBind(customerName, manualInputId) {
  const urlParams = new URLSearchParams(window.location.search);
  const manualVal = (document.getElementById(manualInputId)?.value || "").trim();
  const existingInfo = findExistingValidChatUrlForCustomer(customerName);
  return (
    (isValidCustomerChatUrl(manualVal) ? manualVal : "") ||
    (isValidCustomerChatUrl(urlParams.get("chat_url")) ? urlParams.get("chat_url") : "") ||
    existingInfo.primaryUrl ||
    "https://chat.line.biz/"
  );
}

function openCustomerChatUrlAfterBind(chatUrl) {
  if (!isCompleteLineChatRoomUrl(chatUrl)) return false;
  try {
    const win = window.open(chatUrl, "_blank");
    if (!win || win.closed || typeof win.closed === "undefined") {
      // Fallback for mobile Safari / Chrome when popup after async await is blocked
      window.location.href = chatUrl;
    }
    return true;
  } catch (e) {
    window.location.href = chatUrl;
    return true;
  }
}

function updateConfirmBindButtonChatLabel(mode, customerName) {
  const isSmartFetch = mode === "smart-fetch";
  const btnId = isSmartFetch ? "btn-confirm-smart-fetch" : "btn-confirm-send-bind";
  const manualId = isSmartFetch ? "smart-fetch-manual-chat-url" : "send-bind-manual-chat-url";
  const btn = document.getElementById(btnId);
  if (!btn || btn.disabled) return;
  const resolved = resolveBestChatUrlForBind(customerName, manualId);
  const hasCompleteUrl = isCompleteLineChatRoomUrl(resolved);
  btn.dataset.autoOpenChat = hasCompleteUrl ? "true" : "false";
  if (hasCompleteUrl) {
    btn.innerHTML = isSmartFetch
      ? `<span>🚀</span><span>ยืนยันผูกสิทธิ์ & เปิดแชท LINE</span>`
      : `<span>🚀</span><span>ผูกสิทธิ์ & เปิดแชท LINE (พร้อมคัดลอกสคริปต์)</span>`;
  } else {
    btn.innerHTML = isSmartFetch
      ? `<span>🚀</span><span>ยืนยันผูกสิทธิ์ & ตัดสต็อก (พร้อมคัดลอกสคริปต์)</span>`
      : `<span>🚀</span><span>ผูกสิทธิ์ & ตัดสต็อก (พร้อมคัดลอกสคริปต์)</span>`;
  }
}

function formatCompactStockChatUrl(url) {
  const clean = (url || "").split("?")[0].split("#")[0].trim().replace(/\/+$/, "");
  if (!isValidCustomerChatUrl(clean)) return "ยังไม่มี URL แชท";
  const m = clean.match(/\/(?:chat|c)\/([a-zA-Z0-9_-]{8,})/i) || clean.match(/(U[0-9a-fA-F]{16,36})/i);
  if (m) {
    const cid = m[1] || m[0];
    return cid.length > 18 ? `.../chat/${cid.slice(0, 8)}…${cid.slice(-6)}` : `.../chat/${cid}`;
  }
  return clean.length > 36 ? `${clean.slice(0, 20)}…${clean.slice(-12)}` : clean;
}

function findExistingValidChatUrlForCustomer(rawName) {
  const clean = (rawName || "").trim().toUpperCase();
  if (!clean) return { hasUrl: false, primaryUrl: "", linkedCount: 0, totalCount: 0, missingUrlBindingIds: [] };
  const matched = (rawBindings || [])
    .filter(b => b && b.customer_name && b.customer_name.trim().toUpperCase() === clean)
    .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
  const validUrls = matched.map(b => (b.chat_url || "").trim()).filter(isValidCustomerChatUrl);
  const missingUrlBindingIds = matched
    .filter(b => b.id && !isValidCustomerChatUrl(b.chat_url))
    .map(b => b.id);
  const crmProfile = stockCustomerCrmCache.get(clean)?.profile || null;
  const crmValidUrl = (crmProfile && Array.isArray(crmProfile.chat_urls))
    ? (crmProfile.chat_urls.find(isValidCustomerChatUrl) || "")
    : "";
  const primaryUrl = validUrls[0] || crmValidUrl || "";
  return {
    hasUrl: Boolean(primaryUrl),
    primaryUrl,
    linkedCount: validUrls.length,
    totalCount: matched.length,
    missingUrlBindingIds
  };
}

function formatShortThaiDateCompact(isoStr) {
  if (!isoStr) return "-";
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return "-";
  const months = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  return `${d.getDate()} ${months[d.getMonth()]} ${String(d.getFullYear() + 543).slice(-2)}`;
}

function renderExistingCustomerDetailsCard(containerId, rawName, currentAppName = "") {
  const container = document.getElementById(containerId);
  if (!container) return;

  const clean = (rawName || "").trim().toUpperCase();
  if (!clean) {
    container.style.display = "none";
    container.innerHTML = "";
    return;
  }

  const matchedBindings = (rawBindings || []).filter(
    b => b && b.customer_name && b.customer_name.trim().toUpperCase() === clean
  );
  // Exclude broken/swapped-out or available accounts so claimed old screens aren't double-counted as extra purchases
  const matchedAccountsOnly = (allAccountsList || []).filter(a => {
    if (!a || a.status !== "used" || !a.customer_id || a.customer_id.trim().toUpperCase() !== clean) return false;
    return !matchedBindings.some(b => String(b.account_id) === String(a.id));
  });

  const cachedEntry = stockCustomerCrmCache.get(clean);
  const crmProfile = cachedEntry ? cachedEntry.profile : null;

  if (matchedBindings.length === 0 && matchedAccountsOnly.length === 0 && !crmProfile) {
    container.style.display = "none";
    container.innerHTML = "";
    return;
  }

  // Trigger silent lazy D1 CRM profile lookup if not cached yet
  if (!cachedEntry) {
    fetchStockCustomerCrmProfile(clean, () => {
      const inpId = containerId === "smart-fetch-customer-details" ? "smart-fetch-customer-name" : "send-bind-customer-name";
      const curVal = (document.getElementById(inpId)?.value || "").trim().toUpperCase();
      if (curVal === clean) {
        renderExistingCustomerDetailsCard(containerId, curVal, currentAppName);
      }
    });
  }

  const nowMs = Date.now();
  const normalizeItem = (b) => {
    const acc = b.account_id ? (accountsByIdMap?.get(b.account_id) || allAccountsList.find(a => String(a.id) === String(b.account_id))) : null;
    const details = typeof extractBindingDetails === "function" ? extractBindingDetails(b, acc) : {};
    const expMs = b.expiry_date ? new Date(b.expiry_date).getTime() : 0;
    const diffDays = expMs ? Math.ceil((expMs - nowMs) / 86400000) : null;
    const isReverted = Boolean(b.reverted);
    const isExpired = !isReverted && expMs > 0 && expMs <= nowMs;
    const isActive = !isReverted && !isExpired;
    return {
      id: b.id,
      appName: b.app_name || acc?.app_name || "แอป",
      pkgName: b.package_name || acc?.package_name || "",
      device: b.device_type || acc?.device_type || "",
      email: details.email || acc?.email || "",
      profileName: details.profileName || acc?.profile_name || "",
      displayId: details.displayId || (acc?.display_id ? String(acc.display_id) : ""),
      pricePaid: Number(b.price_paid || 0) || 0,
      createdAt: b.created_at || "",
      expiryDate: b.expiry_date || "",
      chatUrl: (b.chat_url || "").trim(),
      diffDays,
      isReverted,
      isExpired,
      isActive,
      sortRank: isActive ? 0 : (isExpired ? 1 : 2),
      createdMs: b.created_at ? new Date(b.created_at).getTime() : 0
    };
  };

  const items = [
    ...matchedBindings.map(normalizeItem),
    ...matchedAccountsOnly.map(a => {
      const expMs = a.expiry_date ? new Date(a.expiry_date).getTime() : 0;
      const diffDays = expMs ? Math.ceil((expMs - nowMs) / 86400000) : null;
      const isExpired = expMs > 0 && expMs <= nowMs;
      return {
        id: a.id,
        appName: a.app_name || "แอป",
        pkgName: a.package_name || "",
        device: a.device_type || "",
        email: a.email || "",
        profileName: a.profile_name || "",
        displayId: a.display_id ? String(a.display_id) : "",
        pricePaid: 0,
        createdAt: a.sold_at || a.created_at || "",
        expiryDate: a.expiry_date || "",
        chatUrl: "",
        diffDays,
        isReverted: false,
        isExpired,
        isActive: !isExpired,
        sortRank: !isExpired ? 0 : 1,
        createdMs: (a.sold_at || a.created_at) ? new Date(a.sold_at || a.created_at).getTime() : 0
      };
    })
  ].sort((a, b) => {
    if (a.sortRank !== b.sortRank) return a.sortRank - b.sortRank;
    return b.createdMs - a.createdMs;
  });

  const totalOrders = items.length;
  const activeItems = items.filter(x => x.isActive);
  const expiredCount = items.filter(x => x.isExpired).length;
  const totalSpent = items.reduce((sum, x) => sum + x.pricePaid, 0);
  const latestOrderDate = items.reduce((max, x) => (x.createdMs > max ? x.createdMs : max), 0);

  // Determine tier
  const computedTier = (totalOrders >= 5 || totalSpent >= 500) ? "vip" : (totalOrders >= 2 ? "regular" : "existing");
  const effectiveTier = (crmProfile && crmProfile.tier && crmProfile.tier !== "new") ? crmProfile.tier : computedTier;
  const tierBadgeHtml = effectiveTier === "vip"
    ? `<span class="cust-match-tier tier-vip">🌟 VIP</span>`
    : (effectiveTier === "regular"
      ? `<span class="cust-match-tier tier-regular">💎 ลูกค้าประจำ</span>`
      : `<span class="cust-match-tier tier-existing">👤 ลูกค้าเก่า</span>`);

  // Find valid LINE chat URL across DB bindings + CRM profile
  const urlCheckInfo = findExistingValidChatUrlForCustomer(clean);
  const validChatUrl = urlCheckInfo.primaryUrl;
  const manualInputId = containerId === "smart-fetch-customer-details" ? "smart-fetch-manual-chat-url" : "send-bind-manual-chat-url";
  const prevManualUrl = (document.getElementById(manualInputId)?.value || "").trim();
  const wasManualUrlOpen = Boolean(prevManualUrl || container.querySelector(".cust-match-manual-url-wrap")?.style.display === "flex");

  // Check same-app overlap alert
  const targetAppLower = (currentAppName || "").toLowerCase().trim();
  const sameAppActive = targetAppLower
    ? activeItems.find(x => {
        const xApp = (x.appName || "").toLowerCase().trim();
        return xApp && (xApp.includes(targetAppLower) || targetAppLower.includes(xApp));
      })
    : null;

  // Unique devices used
  const deviceSet = new Set();
  items.forEach(x => {
    if (x.device && x.device.trim() && x.device.trim() !== "-") deviceSet.add(x.device.trim());
  });
  const savedDeviceLabels = [];
  if (crmProfile && crmProfile.devices && typeof crmProfile.devices === "object") {
    const devMap = { mobile: "มือถือ", ipad: "iPad", pc: "PC", tv: "Smart TV", box: "กล่อง TV" };
    Object.entries(crmProfile.devices).forEach(([appNm, info]) => {
      const types = Array.isArray(info) ? info : (Array.isArray(info?.types) ? info.types : []);
      if (types.length > 0) {
        savedDeviceLabels.push(`${appNm.split(" ")[0]}: ${types.map(k => devMap[k] || k).join("/")}`);
      }
    });
  }

  const tags = Array.isArray(crmProfile?.tags) ? crmProfile.tags : [];
  const adminNote = (crmProfile?.admin_note || "").trim();

  const renderItemRow = (item) => {
    const appTheme = getAppTheme(item.appName);
    const statusPill = item.isReverted
      ? `<span class="cust-match-item-status st-reverted">⚪ ดีดคืน</span>`
      : (item.isExpired
        ? `<span class="cust-match-item-status st-expired">🔴 หมดอายุ</span>`
        : (item.diffDays !== null && item.diffDays <= 3
          ? `<span class="cust-match-item-status st-expiring">🟡 เหลือ ${Math.max(0, item.diffDays)} วัน</span>`
          : `<span class="cust-match-item-status st-active">🟢 ${item.diffDays !== null ? `เหลือ ${item.diffDays} วัน` : 'ใช้งาน'}</span>`));

    const itemHasUrl = isValidCustomerChatUrl(item.chatUrl);
    return `
      <div class="cust-match-item ${item.isActive ? 'is-active' : (item.isExpired ? 'is-expired' : 'is-reverted')}">
        <div class="cust-match-item-top">
          <div class="cust-match-item-app">
            <span class="cust-match-item-logo">${getAppLogoHtml(item.appName, "sm", appTheme)}</span>
            <span class="cust-match-item-appname">${escapeHtml(cleanAppDisplayName(item.appName))}</span>
            ${item.displayId ? `<span class="cust-match-item-id">#${escapeHtml(item.displayId)}</span>` : ''}
            ${item.profileName ? `<span class="cust-match-item-slot">${escapeHtml(item.profileName)}</span>` : ''}
            <span class="cust-match-item-url-pill ${itemHasUrl ? 'has-url' : 'no-url'}" title="${itemHasUrl ? escapeHtml(item.chatUrl) : 'รายการนี้ยังไม่มีลิ้งก์แชท LINE OA ในฐานข้อมูล'}">
              ${itemHasUrl ? '🔗 มี URL' : '⏳ ไม่มี URL'}
            </span>
          </div>
          ${statusPill}
        </div>
        <div class="cust-match-item-meta">
          ${item.pkgName ? `<span>📦 ${escapeHtml(item.pkgName)}</span>` : ''}
          ${item.device ? `<span>📱 ${escapeHtml(item.device)}</span>` : ''}
          ${item.pricePaid > 0 ? `<span class="cust-match-item-price">฿${item.pricePaid.toLocaleString()}</span>` : ''}
        </div>
        <div class="cust-match-item-sub">
          ${item.email ? `<span class="cust-match-item-email" title="${escapeHtml(item.email)}">📧 ${escapeHtml(item.email)}</span>` : ''}
          <span class="cust-match-item-dates">📅 ${formatShortThaiDateCompact(item.createdAt)} → ${formatShortThaiDateCompact(item.expiryDate)}</span>
        </div>
      </div>
    `;
  };

  const initialCount = 3;
  const visibleItems = items.slice(0, initialCount);
  const hiddenItems = items.slice(initialCount);

  container.innerHTML = `
    <div class="cust-match-card">
      <div class="cust-match-header">
        <div class="cust-match-header-left">
          ${tierBadgeHtml}
          <span class="cust-match-title">พบข้อมูลลูกค้าในฐานข้อมูล</span>
        </div>
        <div class="cust-match-header-right">
          ${validChatUrl
            ? `<a href="${escapeHtml(validChatUrl)}" target="_blank" rel="noopener" class="cust-match-chat-link" title="เปิดห้องแชท LINE OA ของลูกค้า">💬 แชท LINE ↗</a>`
            : `<span class="cust-match-no-chat" title="ยังไม่ได้เชื่อมลิ้งก์แชท LINE OA">⏳ รอเชื่อมแชท</span>`
          }
        </div>
      </div>

      <div class="cust-match-kpi-row">
        <span class="cust-match-kpi">🛍️ ซื้อ <strong>${totalOrders}</strong> ครั้ง</span>
        <span class="cust-match-kpi kpi-active">🟢 ใช้งาน <strong>${activeItems.length}</strong></span>
        ${expiredCount > 0 ? `<span class="cust-match-kpi kpi-expired">🔴 หมดอายุ <strong>${expiredCount}</strong></span>` : ''}
        ${totalSpent > 0 ? `<span class="cust-match-kpi kpi-spent">💰 <strong>฿${totalSpent.toLocaleString()}</strong></span>` : ''}
        ${latestOrderDate ? `<span class="cust-match-kpi kpi-date">🗓️ ล่าสุด ${formatShortThaiDateCompact(new Date(latestOrderDate).toISOString())}</span>` : ''}
      </div>

      <!-- Chat URL Database Verification Box -->
      <div class="cust-match-url-check ${urlCheckInfo.hasUrl ? 'has-url' : 'no-url'}">
        <div class="cust-match-url-check-top">
          <div class="cust-match-url-check-info">
            <div class="cust-match-url-check-title">
              ${urlCheckInfo.hasUrl
                ? `✅ มี URL แชทในฐานข้อมูล (${urlCheckInfo.linkedCount}/${Math.max(urlCheckInfo.totalCount, 1)} รายการ)`
                : `⚠️ ยังไม่มี URL แชทลูกค้าในฐานข้อมูล`
              }
            </div>
            <div class="cust-match-url-check-sub" title="${escapeHtml(validChatUrl || 'ยังไม่มีลิ้งก์แชท LINE OA ในฐานข้อมูล')}">
              ${urlCheckInfo.hasUrl
                ? `<span class="cust-match-url-code">${escapeHtml(formatCompactStockChatUrl(validChatUrl))}</span> • ดึงไปผูกให้อัตโนมัติ`
                : `พบเฉพาะค่าเริ่มต้น (ยังไม่ได้เชื่อมห้องแชท LINE OA)`
              }
            </div>
          </div>
          <div class="cust-match-url-check-actions">
            ${urlCheckInfo.hasUrl ? `
              <button type="button" class="cust-match-url-btn btn-copy-cust-db-url" data-url="${escapeHtml(validChatUrl)}" title="คัดลอกลิ้งก์แชทจากฐานข้อมูล">📋 ก๊อป URL</button>
              <a href="${escapeHtml(validChatUrl)}" target="_blank" rel="noopener" class="cust-match-url-btn is-open" title="เปิดห้องแชท LINE OA">💬 เปิด ↗</a>
            ` : `
              <button type="button" class="cust-match-url-btn btn-toggle-manual-chat-url" title="วางลิ้งก์แชท LINE OA เพื่อผูกไปพร้อมออเดอร์นี้">➕ วาง URL แชท</button>
            `}
          </div>
        </div>
        ${(urlCheckInfo.hasUrl && urlCheckInfo.missingUrlBindingIds.length > 0) ? `
        <button type="button" class="cust-match-backfill-url-btn" title="เติม URL แชทนี้ให้กับรายการเดิมของลูกค้าที่ยังไม่มี URL ทั้งหมดทันที">
          🔄 เติม URL ให้ครบ (ขาด ${urlCheckInfo.missingUrlBindingIds.length})
        </button>
        ` : ''}
        ${!urlCheckInfo.hasUrl ? `
        <div class="cust-match-manual-url-wrap" style="display: ${wasManualUrlOpen ? 'flex' : 'none'};">
          <input type="url" id="${manualInputId}" class="cust-match-manual-url-input" value="${escapeHtml(prevManualUrl)}" placeholder="วางลิ้งก์ https://chat.line.biz/... เพื่อผูกแชทไปพร้อมออเดอร์นี้">
        </div>
        ` : ''}
      </div>

      ${sameAppActive ? `
      <div class="cust-match-same-app-alert">
        ⚡ <strong>กำลังใช้ ${escapeHtml(cleanAppDisplayName(sameAppActive.appName))} อยู่แล้ว</strong>
        ${sameAppActive.displayId ? `(#${escapeHtml(sameAppActive.displayId)}` : '('}${sameAppActive.profileName ? ` • ${escapeHtml(sameAppActive.profileName)}` : ''}${sameAppActive.diffDays !== null ? ` • เหลือ ${sameAppActive.diffDays} วัน` : ''})
      </div>
      ` : ''}

      ${(tags.length > 0 || savedDeviceLabels.length > 0 || deviceSet.size > 0) ? `
      <div class="cust-match-tags-row">
        ${tags.map(t => `<span class="cust-match-tag">🏷️ ${escapeHtml(t)}</span>`).join("")}
        ${savedDeviceLabels.length > 0
          ? savedDeviceLabels.slice(0, 3).map(d => `<span class="cust-match-dev-pill">📱 ${escapeHtml(d)}</span>`).join("")
          : Array.from(deviceSet).slice(0, 3).map(d => `<span class="cust-match-dev-pill">📱 ${escapeHtml(d)}</span>`).join("")
        }
      </div>
      ` : ''}

      ${adminNote ? `
      <div class="cust-match-note-box" title="${escapeHtml(adminNote)}">
        📝 <strong>โน้ตแอดมิน:</strong> ${escapeHtml(adminNote)}
      </div>
      ` : ''}

      <div class="cust-match-list">
        ${visibleItems.map(renderItemRow).join("")}
      </div>

      ${hiddenItems.length > 0 ? `
      <div class="cust-match-hidden-list" style="display: none;">
        ${hiddenItems.map(renderItemRow).join("")}
      </div>
      <button type="button" class="cust-match-expand-btn" data-expanded="false">
        ดูประวัติทั้งหมด (+${hiddenItems.length} รายการ) ▾
      </button>
      ` : ''}
    </div>
  `;

  container.style.display = "block";

  const copyUrlBtn = container.querySelector(".btn-copy-cust-db-url");
  if (copyUrlBtn) {
    copyUrlBtn.addEventListener("click", () => {
      haptic();
      const u = (copyUrlBtn.dataset.url || "").trim();
      if (u) {
        copyToClipboard(u);
        showToast("📋 คัดลอกลิ้งก์ URL แชทลูกค้าเรียบร้อยแล้ว!");
      }
    });
  }

  const backfillBtn = container.querySelector(".cust-match-backfill-url-btn");
  if (backfillBtn && urlCheckInfo.hasUrl && urlCheckInfo.missingUrlBindingIds.length > 0) {
    backfillBtn.addEventListener("click", async () => {
      haptic();
      const targetIds = [...urlCheckInfo.missingUrlBindingIds];
      const origTxt = backfillBtn.textContent;
      backfillBtn.disabled = true;
      backfillBtn.textContent = `⏳ กำลังเติม URL (${targetIds.length} รายการ)...`;
      try {
        await Promise.all(
          targetIds.map(bid => patchDatabase("customer_bindings", bid, { chat_url: validChatUrl }))
        );
        // Update in-memory rawBindings immediately
        (rawBindings || []).forEach(b => {
          if (b && targetIds.includes(b.id)) {
            b.chat_url = validChatUrl;
          }
        });
        showToast(`✅ เติม URL แชทให้ครบทั้ง ${urlCheckInfo.totalCount} รายการเรียบร้อยแล้ว!`);
        renderExistingCustomerDetailsCard(containerId, rawName, currentAppName);
      } catch (err) {
        console.error("Backfill chat_url error:", err);
        backfillBtn.disabled = false;
        backfillBtn.textContent = origTxt;
        showToast(`❌ เติม URL ไม่สำเร็จ: ${err.message || "กรุณาลองใหม่"}`);
      }
    });
  }

  const toggleManualUrlBtn = container.querySelector(".btn-toggle-manual-chat-url");
  const manualUrlWrap = container.querySelector(".cust-match-manual-url-wrap");
  if (toggleManualUrlBtn && manualUrlWrap) {
    toggleManualUrlBtn.addEventListener("click", () => {
      haptic();
      const isHidden = manualUrlWrap.style.display === "none";
      manualUrlWrap.style.display = isHidden ? "flex" : "none";
      if (isHidden) {
        const inp = manualUrlWrap.querySelector("input");
        if (inp) setTimeout(() => inp.focus(), 40);
      }
    });
  }

  const manualUrlInput = container.querySelector(`#${manualInputId}`);
  if (manualUrlInput) {
    manualUrlInput.addEventListener("input", () => {
      updateConfirmBindButtonChatLabel(
        containerId === "smart-fetch-customer-details" ? "smart-fetch" : "send-bind",
        rawName
      );
    });
  }

  updateConfirmBindButtonChatLabel(
    containerId === "smart-fetch-customer-details" ? "smart-fetch" : "send-bind",
    rawName
  );

  const expandBtn = container.querySelector(".cust-match-expand-btn");
  const hiddenBox = container.querySelector(".cust-match-hidden-list");
  if (expandBtn && hiddenBox) {
    expandBtn.addEventListener("click", () => {
      haptic();
      const isExp = expandBtn.dataset.expanded === "true";
      expandBtn.dataset.expanded = isExp ? "false" : "true";
      hiddenBox.style.display = isExp ? "none" : "flex";
      expandBtn.textContent = isExp
        ? `ดูประวัติทั้งหมด (+${hiddenItems.length} รายการ) ▾`
        : `ซ่อนประวัติเพิ่มเติม ▴`;
    });
  }
}

// ============================================================================
// 🔎 OCR-AWARE FUZZY MATCH, PASTE CLEANER & #ID / SUFFIX CUSTOMER LOOKUP
// ============================================================================
let cachedCustomerOcrIndex = null;
let cachedCustomerOcrSignature = "";

function ocrNormalizeStr(str) {
  return String(str || "")
    .toUpperCase()
    .replace(/[\s\-_•·.,:;'"`~|\\/()[\]{}\u200B-\u200D\uFEFF\u00A0]+/g, "")
    .replace(/[OQD]/g, "0")
    .replace(/[IL]/g, "1")
    .replace(/Z/g, "2")
    .replace(/S/g, "5")
    .replace(/G/g, "6")
    .replace(/B/g, "8")
    .replace(/V/g, "U")
    .replace(/N/g, "M");
}

function cleanOcrPastedCustomerText(raw) {
  const original = String(raw || "");
  if (!original.trim()) return { cleaned: "", wasCleaned: false };

  // 1. Remove zero-width / invisible characters and normalize line breaks
  const stripped = original.replace(/[\u200B-\u200D\uFEFF\u00A0]/g, " ").trim();

  // 2. If OCR text contains a 14-22 char alphanumeric code (even split by spaces/noise), extract it cleanly!
  const compactLines = stripped.split(/[\r\n]+/).map(l => l.trim()).filter(Boolean);
  for (const line of compactLines) {
    const alnumOnly = line.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    if (alnumOnly.length >= 14 && alnumOnly.length <= 22 && /^[A-Z0-9]+$/.test(alnumOnly)) {
      const cleaned = alnumOnly;
      return { cleaned, wasCleaned: cleaned !== original.trim().toUpperCase() };
    }
  }
  const tokenMatch = stripped.match(/[A-Za-z0-9][A-Za-z0-9\s\-|]{13,24}[A-Za-z0-9]/);
  if (tokenMatch) {
    const cand = tokenMatch[0].replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    if (cand.length >= 14 && cand.length <= 22) {
      return { cleaned: cand, wasCleaned: cand !== original.trim().toUpperCase() };
    }
  }

  // 3. General cleanup (collapse newlines/excess spaces, trim stray OCR punctuation at edges)
  const general = stripped
    .replace(/[\r\n]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s|•·.,:;'"`~]+|[\s|•·.,:;'"`~]+$/g, "")
    .trim();
  return { cleaned: general, wasCleaned: general !== original.trim() };
}

function handleOcrCustomerNamePaste(event, inputEl, onUpdateFn) {
  try {
    const pasted = (event.clipboardData || window.clipboardData)?.getData("text");
    if (!pasted) return;
    const { cleaned, wasCleaned } = cleanOcrPastedCustomerText(pasted);
    if (wasCleaned && cleaned) {
      event.preventDefault();
      inputEl.value = cleaned;
      if (typeof onUpdateFn === "function") onUpdateFn(cleaned);
      showToast("🧹 ล้างช่องว่าง/อักขระขยะจาก OCR ให้อัตโนมัติแล้ว");
    }
  } catch (e) {}
}

function getCustomerOcrSearchIndex() {
  const sig = `${(rawBindings || []).length}|${(allAccountsList || []).length}`;
  if (cachedCustomerOcrIndex && cachedCustomerOcrSignature === sig) {
    return cachedCustomerOcrIndex;
  }

  const map = new Map(); // UPPER_NAME -> entry
  const nowMs = Date.now();

  const ensureEntry = (rawName) => {
    const trimmed = String(rawName || "").trim();
    if (!trimmed) return null;
    const upper = trimmed.toUpperCase();
    let entry = map.get(upper);
    if (!entry) {
      entry = {
        name: trimmed,
        upper,
        compactUpper: upper.replace(/\s+/g, ""),
        ocrKey: ocrNormalizeStr(upper),
        orderCount: 0,
        activeCount: 0,
        latestMs: 0,
        apps: [],
        screenIds: new Set(),
        hasValidUrl: false
      };
      map.set(upper, entry);
    }
    return entry;
  };

  (rawBindings || []).forEach(b => {
    if (!b || !b.customer_name) return;
    const entry = ensureEntry(b.customer_name);
    if (!entry) return;
    entry.orderCount++;
    const expMs = b.expiry_date ? new Date(b.expiry_date).getTime() : 0;
    if (!b.reverted && (!expMs || expMs > nowMs)) entry.activeCount++;
    const cMs = b.created_at ? new Date(b.created_at).getTime() : 0;
    if (cMs > entry.latestMs) entry.latestMs = cMs;
    if (b.app_name && !entry.apps.includes(b.app_name)) entry.apps.push(b.app_name);
    if (isValidCustomerChatUrl(b.chat_url)) entry.hasValidUrl = true;
    const acc = b.account_id ? (accountsByIdMap?.get(b.account_id) || null) : null;
    if (acc && acc.display_id) entry.screenIds.add(String(acc.display_id));
    const rawIdMatch = (b.raw_account_data || "").match(/#(?:id\s*)?(\d{3,7})/i);
    if (rawIdMatch && rawIdMatch[1]) entry.screenIds.add(rawIdMatch[1]);
  });

  (allAccountsList || []).forEach(a => {
    if (!a || a.status !== "used" || !a.customer_id) return;
    const entry = ensureEntry(a.customer_id);
    if (!entry) return;
    if (a.display_id) entry.screenIds.add(String(a.display_id));
    if (a.app_name && !entry.apps.includes(a.app_name)) entry.apps.push(a.app_name);
    if (entry.orderCount === 0) entry.orderCount = 1;
  });

  cachedCustomerOcrIndex = Array.from(map.values());
  cachedCustomerOcrSignature = sig;
  return cachedCustomerOcrIndex;
}

function areOcrConfusablePair(c1, c2) {
  if (c1 === c2) return true;
  return ocrNormalizeStr(c1) === ocrNormalizeStr(c2);
}

function ocrWeightedLevenshtein(a, b, maxCost = 2.6) {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 3) return maxCost + 1;
  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a[i - 1];
    for (let j = 1; j <= n; j++) {
      const cb = b[j - 1];
      let subCost = 0;
      if (ca !== cb) {
        subCost = areOcrConfusablePair(ca, cb) ? 0.25 : 1;
      }
      const val = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + subCost
      );
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxCost) return maxCost + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

function buildOcrSuggestionHighlightHtml(typedUpper, dbUpper) {
  if (!typedUpper || !dbUpper) return escapeHtml(dbUpper || "");
  if (Math.abs(typedUpper.length - dbUpper.length) <= 2 && typedUpper.length >= 8) {
    let html = "";
    const diffPairs = [];
    for (let i = 0; i < dbUpper.length; i++) {
      const chDb = dbUpper[i];
      const chTyped = i < typedUpper.length ? typedUpper[i] : "";
      if (chTyped === chDb) {
        html += escapeHtml(chDb);
      } else {
        html += `<mark class="cust-ocr-diff-mark">${escapeHtml(chDb)}</mark>`;
        if (chTyped && diffPairs.length < 3) {
          diffPairs.push(`${chTyped}→${chDb}`);
        }
      }
    }
    return { html, diffSummary: diffPairs.length > 0 ? diffPairs.join(", ") : "" };
  }
  // Suffix / substring highlight
  const idx = dbUpper.indexOf(typedUpper);
  if (idx !== -1) {
    const before = escapeHtml(dbUpper.slice(0, idx));
    const mid = `<mark class="cust-ocr-sub-mark">${escapeHtml(dbUpper.slice(idx, idx + typedUpper.length))}</mark>`;
    const after = escapeHtml(dbUpper.slice(idx + typedUpper.length));
    return { html: before + mid + after, diffSummary: "" };
  }
  return { html: escapeHtml(dbUpper), diffSummary: "" };
}

function findSmartCustomerSuggestions(rawQuery) {
  const qRaw = String(rawQuery || "").trim();
  if (!qRaw || qRaw.length < 3) return [];

  const qUpper = qRaw.toUpperCase();
  const qCompact = qUpper.replace(/\s+/g, "");
  const qOcr = ocrNormalizeStr(qUpper);
  const index = getCustomerOcrSearchIndex();

  // If exact customer name already exists, no fuzzy suggestions needed
  if (index.some(e => e.upper === qUpper)) return [];

  const results = [];
  const seen = new Set();

  // Mode A: #ID screen lookup (e.g. "#6511" or pure 3-6 digits "6511")
  const idMatch = qRaw.match(/^#?(\d{3,7})$/);
  if (idMatch) {
    const targetId = idMatch[1];
    index.forEach(entry => {
      if (entry.screenIds.has(targetId) && !seen.has(entry.upper)) {
        seen.add(entry.upper);
        results.push({
          entry,
          score: 1000,
          matchType: "screen_id",
          badgeText: `🆔 พบจากจอ #${targetId}`,
          highlightedNameHtml: escapeHtml(entry.upper)
        });
      }
    });
  }

  // Mode B: OCR-Exact & OCR-Weighted Fuzzy Match (for codes/names >= 8 chars)
  if (qCompact.length >= 8 && !idMatch) {
    index.forEach(entry => {
      if (seen.has(entry.upper)) return;
      // Tier 1: Exact match after OCR-confusable normalization (e.g. 0↔O, 1↔I, 5↔S, 8↔B, 2↔Z)
      if (qOcr.length >= 8 && entry.ocrKey === qOcr) {
        seen.add(entry.upper);
        const hl = buildOcrSuggestionHighlightHtml(qCompact, entry.upper);
        results.push({
          entry,
          score: 980,
          matchType: "ocr_exact",
          badgeText: hl.diffSummary ? `✨ OCR เพี้ยน (${hl.diffSummary})` : `✨ ตรงแบบ OCR`,
          highlightedNameHtml: hl.html
        });
        return;
      }

      // Tier 2: Weighted Levenshtein <= 2.5 (allows 1-2 real typos + OCR swaps)
      if (Math.abs(entry.compactUpper.length - qCompact.length) <= 2) {
        const dist = ocrWeightedLevenshtein(qCompact, entry.compactUpper, 2.5);
        if (dist <= 2.5) {
          seen.add(entry.upper);
          const hl = buildOcrSuggestionHighlightHtml(qCompact, entry.upper);
          const approxDiffs = Math.max(1, Math.round(dist));
          results.push({
            entry,
            score: Math.round(920 - dist * 40),
            matchType: "ocr_fuzzy",
            badgeText: hl.diffSummary ? `🔎 ใกล้เคียงมาก (${hl.diffSummary})` : `🔎 ใกล้เคียง (ต่าง ~${approxDiffs} จุด)`,
            highlightedNameHtml: hl.html
          });
        }
      }
    });
  }

  // Mode C: Fast Suffix / Prefix / Substring lookup (4+ chars, or 3+ Thai/non-digit chars)
  const allowPartial = !idMatch && (qCompact.length >= 4 || (/[^\d]/.test(qRaw) && qRaw.length >= 3));
  if (allowPartial) {
    index.forEach(entry => {
      if (seen.has(entry.upper)) return;
      const isRawSuffix = entry.upper.endsWith(qUpper);
      const isRawPrefix = entry.upper.startsWith(qUpper);
      const isRawSub = entry.upper.includes(qUpper);
      const isOcrSuffix = qOcr.length >= 4 && entry.ocrKey.endsWith(qOcr);
      const isOcrSub = qOcr.length >= 5 && entry.ocrKey.includes(qOcr);

      if (isRawSuffix || isRawPrefix || isRawSub || isOcrSuffix || isOcrSub) {
        seen.add(entry.upper);
        const hl = buildOcrSuggestionHighlightHtml(qUpper, entry.upper);
        let score = 500;
        let badgeText = "🔍 ตรงบางส่วนของชื่อ";
        if (isRawSuffix) {
          score = 780;
          badgeText = "🎯 ตรงกับส่วนท้ายชื่อ";
        } else if (isRawPrefix) {
          score = 760;
          badgeText = "🎯 ตรงกับส่วนต้นชื่อ";
        } else if (isOcrSuffix) {
          score = 720;
          badgeText = "✨ ส่วนท้ายตรงแบบ OCR";
        } else if (isRawSub) {
          score = 650;
          badgeText = "🔍 พบคำนี้ในชื่อลูกค้า";
        } else {
          score = 600;
          badgeText = "✨ พบใกล้เคียงแบบ OCR";
        }
        results.push({
          entry,
          score,
          matchType: "partial",
          badgeText,
          highlightedNameHtml: hl.html
        });
      }
    });
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.entry.activeCount !== a.entry.activeCount) return b.entry.activeCount - a.entry.activeCount;
    return b.entry.latestMs - a.entry.latestMs;
  });

  return results.slice(0, 4);
}

function renderSmartCustomerSuggestions(suggestContainerId, inputElId, rawQuery, onApplyFn) {
  const container = document.getElementById(suggestContainerId);
  if (!container) return;

  const suggestions = findSmartCustomerSuggestions(rawQuery);
  if (!suggestions || suggestions.length === 0) {
    container.style.display = "none";
    container.innerHTML = "";
    return;
  }

  const isOcrMode = suggestions[0].matchType === "ocr_exact" || suggestions[0].matchType === "ocr_fuzzy";
  const headerTitle = isOcrMode
    ? "🔎 หรือคุณหมายถึงลูกค้าเก่าคนนี้? (ตรวจพบชื่อใกล้เคียงจาก OCR)"
    : (suggestions[0].matchType === "screen_id"
      ? "🆔 พบลูกค้าเก่าจาก #ID จอเดิมในฐานข้อมูล"
      : `🎯 พบลูกค้าเก่าที่ตรงกัน (${suggestions.length} รายการ)`);

  container.innerHTML = `
    <div class="cust-ocr-suggest-box ${isOcrMode ? 'is-ocr-alert' : ''}">
      <div class="cust-ocr-suggest-header">${headerTitle}</div>
      <div class="cust-ocr-suggest-list">
        ${suggestions.map(s => {
          const appSummary = s.entry.apps.slice(0, 2).map(a => cleanAppDisplayName(a)).join(", ");
          const moreApps = s.entry.apps.length > 2 ? ` +${s.entry.apps.length - 2}` : "";
          return `
            <button type="button" class="cust-ocr-suggest-item" data-cust-name="${escapeHtml(s.entry.name)}">
              <div class="cust-ocr-suggest-main">
                <div class="cust-ocr-suggest-name">${s.highlightedNameHtml}</div>
                <div class="cust-ocr-suggest-meta">
                  <span class="cust-ocr-suggest-reason">${escapeHtml(s.badgeText)}</span>
                  <span>• ซื้อ ${s.entry.orderCount} ครั้ง</span>
                  ${appSummary ? `<span>• ${escapeHtml(appSummary + moreApps)}</span>` : ''}
                  ${s.entry.hasValidUrl ? `<span class="cust-ocr-has-url">🔗 มี URL</span>` : ''}
                </div>
              </div>
              <span class="cust-ocr-apply-pill">✨ ใช้ชื่อนี้</span>
            </button>
          `;
        }).join("")}
      </div>
    </div>
  `;

  container.style.display = "block";

  container.querySelectorAll(".cust-ocr-suggest-item").forEach(btn => {
    btn.addEventListener("click", () => {
      haptic();
      const chosenName = btn.dataset.custName || "";
      const inp = document.getElementById(inputElId);
      if (inp && chosenName) {
        inp.value = chosenName;
        if (typeof onApplyFn === "function") onApplyFn(chosenName);
        showToast(`✅ เลือกชื่อลูกค้าจริงในระบบแล้ว: ${chosenName}`);
      }
    });
  });
}

function updateCustomerNameStatusDisplay(name) {
  const statusEl = document.getElementById("send-bind-name-status");
  if (!statusEl) return;
  const status = checkCustomerNameStatus(name);
  statusEl.textContent = status.message;
  statusEl.style.color = status.color;
  renderSmartCustomerSuggestions(
    "send-bind-customer-suggestions",
    "send-bind-customer-name",
    name,
    updateCustomerNameStatusDisplay
  );
  renderExistingCustomerDetailsCard("send-bind-customer-details", name, currentSendBindContext?.appName || "");
  updateConfirmBindButtonChatLabel("send-bind", name);
}

function updateQuickDayChips(selectedDays) {
  document.querySelectorAll(".btn-quick-day-chip").forEach(chip => {
    const chipDays = parseInt(chip.dataset.days, 10);
    if (chipDays === parseInt(selectedDays, 10)) {
      chip.classList.add("active");
    } else {
      chip.classList.remove("active");
    }
  });
}

function renderDeviceChipsForContainer(containerId, selectEl, isDisney, withCheckMark = true, appId = null, pkgId = null) {
  const container = document.getElementById(containerId);
  const resolved = (typeof resolveDeliveryDeviceConfig === "function")
    ? resolveDeliveryDeviceConfig(appId || (isDisney ? { name: "Disney+" } : null), pkgId)
    : null;

  const options = (resolved && Array.isArray(resolved.buttons) && resolved.buttons.length > 0)
    ? resolved.buttons.map(b => ({
        value: b.value,
        label: b.label,
        icon: b.icon || guessDeliveryDeviceIcon(b.label)
      }))
    : (isDisney
      ? [
          { value: "มือถือ", label: "มือถือ", icon: "📱" },
          { value: "สมาร์ททีวี", label: "สมาร์ททีวี", icon: "📺" },
          { value: "ไอแพด", label: "ไอแพด", icon: "📲" },
          { value: "คอมพิวเตอร์", label: "คอมพิวเตอร์", icon: "💻" }
        ]
      : [
          { value: "มือถือ/แท็บเล็ต/PC/iPad", label: withCheckMark ? "มือถือ/แท็บเล็ต/PC/iPad" : "มือถือ/แท็บเล็ต", icon: "📱" },
          { value: "TV / PC", label: "TV / PC", icon: "📺" },
          { value: "ทุกอุปกรณ์", label: "ทุกอุปกรณ์", icon: "🌐" }
        ]);

  const defaultVal = (resolved && resolved.defaultDevice && options.some(o => o.value === resolved.defaultDevice))
    ? resolved.defaultDevice
    : (options[0] ? options[0].value : "");

  if (container) {
    const isShort4 = options.length === 4 && options.every(o => String(o.label || "").length <= 12);
    const hasLongLabel = options.some(o => String(o.label || "").length >= 18);
    container.classList.toggle("is-disney-grid", isShort4);
    container.classList.toggle("is-count-1", options.length === 1);
    container.classList.toggle("is-count-2", options.length === 2);
    container.classList.toggle("is-count-many", (options.length >= 4 && !isShort4) || (options.length >= 3 && hasLongLabel));
    container.innerHTML = options.map((opt) => `
      <button type="button" class="btn-device-chip${opt.value === defaultVal ? " active" : ""}" data-device="${escapeHtml(opt.value)}">
        <span class="chip-icon">${opt.icon}</span>
        <span class="chip-label">${escapeHtml(opt.label)}</span>
        ${withCheckMark ? '<span class="chip-check">✓</span>' : ''}
      </button>
    `).join("");
  }

  if (selectEl) {
    selectEl.innerHTML = options.map((opt) =>
      `<option value="${escapeHtml(opt.value)}"${opt.value === defaultVal ? " selected" : ""}>${escapeHtml(opt.value)}</option>`
    ).join("");
    if (defaultVal) selectEl.value = defaultVal;
  }

  return resolved || { buttons: options, defaultDevice: defaultVal, source: "default" };
}

function syncSendBindExpiryFromDays(daysVal) {
  const days = parseInt(daysVal, 10) || 30;
  const expiryDateObj = new Date();
  expiryDateObj.setDate(expiryDateObj.getDate() + Math.max(0, days - 1));
  expiryDateObj.setHours(23, 59, 0, 0);

  const pad = n => String(n).padStart(2, '0');
  const localVal = `${expiryDateObj.getFullYear()}-${pad(expiryDateObj.getMonth() + 1)}-${pad(expiryDateObj.getDate())}T23:59`;

  const expInput = document.getElementById("send-bind-expiry");
  const expText = document.getElementById("send-bind-expiry-text");
  if (expInput) expInput.value = localVal;
  if (expText) expText.textContent = formatThaiDateTime(expiryDateObj);
  return expiryDateObj;
}

function resolvePackageForDaysAndDevice(appId, appName, basePkgName, daysVal, deviceVal) {
  const days = Math.max(1, parseInt(daysVal, 10) || 30);
  const baseName = (basePkgName || "").trim();
  const appLower = (appName || "").trim().toLowerCase();
  const devLower = (deviceVal || "").toLowerCase();
  const baseLower = baseName.toLowerCase();

  // Determine device category (check Mobile/Tablet before TV/PC so "มือถือ/แท็บเล็ต/PC/iPad" isn't treated as TV/PC)
  const isAllDevices = /ทุกอุปกรณ์|all/.test(devLower);
  const isMobileDevice = !isAllDevices && (
    /มือถือ|แท็บ|tablet|mobile|ipad|ไอแพด/.test(devLower) ||
    (!devLower && /มือถือ|แท็บ|tablet|mobile|ipad/.test(baseLower))
  );
  const isTvDevice = !isAllDevices && !isMobileDevice && (
    /tv|ทีวี|คอม|pc|laptop/.test(devLower) ||
    (!devLower && /ทีวี|tv|คอม/.test(baseLower))
  );

  // Idea 2: Match real saleable package in rawPackages by same app + days + device category
  if (Array.isArray(rawPackages) && rawPackages.length > 0) {
    const appPackages = rawPackages.filter(p => {
      if (isPackageSaleDisabled(p)) return false;
      if (appId && p.app_id === appId) return true;
      if (appLower && Array.isArray(rawApps)) {
        const pApp = rawApps.find(a => a.id === p.app_id);
        const pAppName = (pApp?.name || "").toLowerCase();
        const pAppDisp = (pApp?.display_name || "").toLowerCase();
        return pAppName === appLower || pAppDisp === appLower;
      }
      return false;
    });

    const dayMatches = appPackages.filter(p => {
      const pDays = p.days || getPackageDays(p.name, p.app_id);
      return Number(pDays) === days;
    });

    if (dayMatches.length > 0) {
      // Score each candidate by specific device match + tier similarity with basePkgName (supports Netflix, Disney+, etc.)
      const baseIsNoConflict = /ไม่ชน/.test(baseLower);
      const baseIsConflict = /จอชน/.test(baseLower) && !baseIsNoConflict;

      const isSpecificIpad = /ไอแพด|ipad/.test(devLower) && !/มือถือ/.test(devLower);
      const isSpecificPc = /คอมพิวเตอร์/.test(devLower) || (/คอม|\bpc\b/.test(devLower) && !/มือถือ|ทีวี|tv/.test(devLower));
      const isSpecificSmartTv = /สมาร์ททีวี/.test(devLower) || (/ทีวี|tv/.test(devLower) && !/มือถือ|คอม|\bpc\b/.test(devLower));
      const isSpecificMobile = /^มือถือ$/.test(devLower.trim());

      const scoreCandidate = (p) => {
        const n = (p.name || "").toLowerCase();
        let score = 0;

        // Specific device match (Disney+ 4-device separation)
        if (isSpecificIpad && /ไอแพด|ipad|แท็บ/.test(n)) score += 20;
        else if (isSpecificPc && /คอมพิวเตอร์|คอม|\bpc\b/.test(n)) score += 20;
        else if (isSpecificSmartTv && /สมาร์ททีวี|ทีวี|\btv\b/.test(n)) score += 20;
        else if (isSpecificMobile && /มือถือ/.test(n)) score += 20;

        // Broad device category match (Netflix / standard apps)
        if (isTvDevice && /ทีวี|\btv\b|คอม|\bpc\b/.test(n) && !/มือถือ/.test(n)) score += 10;
        else if (isTvDevice && /ทีวี|\btv\b|คอม|\bpc\b/.test(n)) score += 6;
        else if (isMobileDevice && /มือถือ|แท็บ|tablet|mobile|ipad|ไอแพด/.test(n)) score += 10;

        // Preserve tier (e.g. ไม่ชน vs จอชน for Disney+)
        if (baseIsNoConflict && /ไม่ชน/.test(n)) score += 5;
        if (baseIsConflict && /จอชน/.test(n) && !/ไม่ชน/.test(n)) score += 5;

        return score;
      };

      const scored = dayMatches
        .map(p => ({ p, score: scoreCandidate(p) }))
        .sort((a, b) => b.score - a.score);

      let bestMatch = scored[0].score > 0 ? scored[0].p : (dayMatches.length === 1 ? dayMatches[0] : null);
      if (bestMatch) {
        return {
          pkgName: bestMatch.name,
          price: bestMatch.price,
          matchedPkg: bestMatch
        };
      }
    }
  }

  // Idea 1 fallback: Replace "X วัน" in basePkgName with selected days
  if (baseName) {
    if (/\d+\s*วัน/.test(baseName)) {
      return {
        pkgName: baseName.replace(/\d+\s*วัน/, `${days} วัน`),
        price: null,
        matchedPkg: null
      };
    }
    const baseDays = getPackageDays(baseName, appId);
    if (baseDays && baseDays !== days) {
      return {
        pkgName: `${baseName} (${days} วัน)`,
        price: null,
        matchedPkg: null
      };
    }
    return { pkgName: baseName, price: null, matchedPkg: null };
  }

  return { pkgName: `แพ็กเกจ ${days} วัน`, price: null, matchedPkg: null };
}

function getSendBindAppPackages(appId, appName) {
  if (!Array.isArray(rawPackages) || rawPackages.length === 0) return [];
  const appLower = (appName || "").trim().toLowerCase();
  return rawPackages.filter(p => {
    if (isPackageSaleDisabled(p)) return false;
    if (appId && p.app_id === appId) return true;
    if (appLower && Array.isArray(rawApps)) {
      const pApp = rawApps.find(a => a.id === p.app_id);
      const pAppName = (pApp?.name || "").toLowerCase();
      const pAppDisp = (pApp?.display_name || "").toLowerCase();
      return pAppName === appLower || pAppDisp === appLower;
    }
    return false;
  });
}

function populateSendBindPackageSelector(appId, appName, initialPkgName = "", initialDevice = "") {
  const pkgSection = document.getElementById("send-bind-pkg-section");
  const pkgSelect = document.getElementById("send-bind-pkg-select");
  const pkgChips = document.getElementById("send-bind-pkg-chips");
  const modeBadge = document.getElementById("send-bind-pkg-mode-badge");
  if (!pkgSelect) return null;

  const appPackages = getSendBindAppPackages(appId, appName)
    .slice()
    .sort((a, b) => (Number(a.price) || 0) - (Number(b.price) || 0));
  const isDisney = isDisneyAppObj(appName);
  const isNetflix = isNetflixAppObj(appName);

  if (pkgSection) {
    pkgSection.style.display = "block";
  }
  if (modeBadge) {
    modeBadge.textContent = isDisney
      ? `🏰 เลือกด่วนตามราคา (${appPackages.length} แพ็กเกจ)`
      : (isNetflix
        ? `🍿 เลือกด่วนตามราคา (${appPackages.length} แพ็กเกจ)`
        : (appPackages.length > 0 ? `แตะเลือกราคา (${appPackages.length})` : "กำหนดเองอิสระ"));
  }

  let selectHtml = "";
  appPackages.forEach(pkg => {
    const pDays = pkg.days || getPackageDays(pkg.name, pkg.app_id) || 30;
    const pPrice = (pkg.price !== undefined && pkg.price !== null) ? `${pkg.price}฿` : "0฿";
    selectHtml += `<option value="${escapeHtml(pkg.id)}">${escapeHtml(pkg.name)} (${pPrice} • ${pDays} วัน)</option>`;
  });
  selectHtml += `<option value="__CUSTOM__">✨ กำหนดเองอิสระ (ตามจำนวนวันและอุปกรณ์)</option>`;
  pkgSelect.innerHTML = selectHtml;

  // Determine initial selected package
  let matchedPkg = null;
  if (initialPkgName) {
    matchedPkg = appPackages.find(p => (p.name || "").trim() === initialPkgName.trim()) || null;
  } else if (appPackages.length > 0) {
    // Unassigned stock (e.g. Disney+): pre-select best matching package for initial device, or first package
    const devLower = (initialDevice || "").toLowerCase();
    const wantsTv = /ทีวี|tv/.test(devLower) && !/มือถือ/.test(devLower);
    if (wantsTv) {
      matchedPkg = appPackages.find(p => /ทีวี|\btv\b/i.test(p.name || "") && !/มือถือ/i.test(p.name || "")) || appPackages[0];
    } else {
      matchedPkg = appPackages.find(p => !(/ทีวี|\btv\b/i.test(p.name || "") && !/มือถือ/i.test(p.name || ""))) || appPackages[0];
    }
  }

  const activePkgId = matchedPkg ? matchedPkg.id : "__CUSTOM__";
  pkgSelect.value = activePkgId;

  if (pkgChips) {
    if (appPackages.length > 0) {
      pkgChips.innerHTML = appPackages.map(pkg => {
        const isActive = pkg.id === activePkgId;
        const pDays = pkg.days || getPackageDays(pkg.name, pkg.app_id) || 30;
        const rawPrice = (pkg.price !== undefined && pkg.price !== null) ? pkg.price : 0;
        return `
          <button type="button" class="btn-send-bind-pkg-chip${isActive ? " active" : ""}" data-pkg-id="${escapeHtml(pkg.id)}" title="${escapeHtml(pkg.name)} (${rawPrice}฿ • ${pDays} วัน)">
            <span class="pkg-price-num">${escapeHtml(String(rawPrice))}</span><span class="pkg-price-currency">฿</span>
          </button>
        `;
      }).join("");
    } else {
      pkgChips.innerHTML = "";
    }
  }

  return matchedPkg;
}

function updateSendBindPkgUI(activePkgId) {
  const pkgSelect = document.getElementById("send-bind-pkg-select");
  if (pkgSelect && pkgSelect.value !== activePkgId) {
    const hasOpt = Array.from(pkgSelect.options).some(o => o.value === activePkgId);
    pkgSelect.value = hasOpt ? activePkgId : "__CUSTOM__";
  }
  const pkgChips = document.getElementById("send-bind-pkg-chips");
  if (pkgChips) {
    pkgChips.querySelectorAll(".btn-send-bind-pkg-chip").forEach(chip => {
      chip.classList.toggle("active", chip.dataset.pkgId === activePkgId);
    });
  }
}

function isPackageCompatibleWithDevice(pkgName, deviceVal, isDisney) {
  const n = (pkgName || "").toLowerCase();
  const d = (deviceVal || "").toLowerCase();
  if (!n || !d) return true;

  const pkgIsTvOnly = /สมาร์ททีวี|ทีวี|\btv\b/.test(n) && !/มือถือ/.test(n);
  const pkgIsComboNonTv = /มือถือ/.test(n) && !pkgIsTvOnly;

  if (isDisney) {
    if (d === "สมาร์ททีวี") return pkgIsTvOnly || /ทุกอุปกรณ์|all/.test(n);
    if (pkgIsTvOnly) return false;
    if (pkgIsComboNonTv) return true; // Covers มือถือ, ไอแพด, คอมพิวเตอร์
  } else {
    if (/ทุกอุปกรณ์|all/.test(d)) return true;
    if (/tv\s*\/\s*pc/.test(d)) return pkgIsTvOnly || /คอม|\bpc\b/.test(n) || /ทุกอุปกรณ์|all/.test(n);
    if (pkgIsTvOnly) return false;
  }
  return true;
}

function applySendBindSelectedPackage(pkgId, options = {}) {
  if (!currentSendBindContext) return;
  const { syncFields = true } = options;

  if (!pkgId || pkgId === "__CUSTOM__") {
    currentSendBindContext.selectedPkgId = "__CUSTOM__";
    currentSendBindContext.isExplicitPkgSelected = false;
    updateSendBindPkgUI("__CUSTOM__");
    const daysVal = document.getElementById("send-bind-days")?.value || 30;
    const devVal = document.getElementById("send-bind-device")?.value || "";
    syncSendBindPackageForDaysAndDevice(daysVal, devVal, { updatePrice: false });
    return;
  }

  const pkg = (rawPackages || []).find(p => String(p.id) === String(pkgId));
  if (!pkg) return;

  currentSendBindContext.selectedPkgId = pkg.id;
  currentSendBindContext.pkgName = pkg.name;
  currentSendBindContext.basePkgName = pkg.name;
  currentSendBindContext.isExplicitPkgSelected = true;

  updateSendBindPkgUI(pkg.id);

  const previewPkgEl = document.getElementById("send-bind-preview-pkg-name");
  if (previewPkgEl) {
    previewPkgEl.textContent = pkg.name;
  }

  if (syncFields) {
    const pkgDays = pkg.days || getPackageDays(pkg.name, pkg.app_id) || 30;
    const daysInput = document.getElementById("send-bind-days");
    if (daysInput) daysInput.value = pkgDays;
    updateQuickDayChips(pkgDays);
    syncSendBindExpiryFromDays(pkgDays);

    const priceInput = document.getElementById("send-bind-price");
    if (priceInput && pkg.price !== undefined && pkg.price !== null) {
      priceInput.value = pkg.price;
    }

    const deviceSelect = document.getElementById("send-bind-device");
    const { isDisney, isNetflix } = resolveAppFlagsForBind(currentSendBindContext.appName, currentSendBindContext.appId);
    const pLower = (pkg.name || "").toLowerCase();
    const pkgIsTvOnly = /สมาร์ททีวี|ทีวี|\btv\b/.test(pLower) && !/มือถือ/.test(pLower);

    if (deviceSelect) {
      const prevDev = deviceSelect.value || "";
      const pkgDevCfg = renderDeviceChipsForContainer("send-bind-device-chips", deviceSelect, isDisney, true, currentSendBindContext.appId, pkg.id);
      let nextDev = pkgDevCfg && pkgDevCfg.defaultDevice ? pkgDevCfg.defaultDevice : prevDev;
      if (pkgDevCfg && pkgDevCfg.source === "default") {
        if (isDisney) {
          if (pkgIsTvOnly) {
            nextDev = "สมาร์ททีวี";
          } else if (/ไอแพด|ipad/.test(pLower) && !/มือถือ/.test(pLower)) {
            nextDev = "ไอแพด";
          } else if ((/คอมพิวเตอร์/.test(pLower) || /คอม|\bpc\b/.test(pLower)) && !/มือถือ|ทีวี|tv/.test(pLower)) {
            nextDev = "คอมพิวเตอร์";
          } else if (prevDev === "สมาร์ททีวี" || !prevDev) {
            nextDev = "มือถือ";
          } else {
            nextDev = prevDev;
          }
        } else if (isNetflix) {
          if (pkgIsTvOnly) {
            nextDev = "TV / PC";
          } else if (/ทุกอุปกรณ์|all/.test(pLower)) {
            nextDev = "ทุกอุปกรณ์";
          } else {
            nextDev = "มือถือ/แท็บเล็ต/PC/iPad";
          }
        } else {
          nextDev = prevDev || "ทุกอุปกรณ์";
        }
      }

      if (pkgDevCfg && pkgDevCfg.buttons.length > 0 && !pkgDevCfg.buttons.some(b => b.value === nextDev)) {
        nextDev = pkgDevCfg.defaultDevice || pkgDevCfg.buttons[0].value;
      }
      if (nextDev) {
        deviceSelect.value = nextDev;
        updateSendBindDeviceUI(nextDev);
      }
    }
  }
}

function syncSendBindPackageForDaysAndDevice(daysVal, deviceVal, options = {}) {
  if (!currentSendBindContext) return;
  const { updatePrice = true } = options;
  const days = Math.max(1, parseInt(daysVal, 10) || 30);
  const isDisney = isDisneyAppObj(currentSendBindContext.appName);

  // If an explicit package is currently selected and ALREADY matches days + device category, preserve it!
  if (currentSendBindContext.isExplicitPkgSelected && currentSendBindContext.selectedPkgId && currentSendBindContext.selectedPkgId !== "__CUSTOM__") {
    const selectedPkg = (rawPackages || []).find(p => String(p.id) === String(currentSendBindContext.selectedPkgId));
    if (selectedPkg) {
      const selDays = Number(selectedPkg.days || getPackageDays(selectedPkg.name, selectedPkg.app_id) || 30);
      if (selDays === days && isPackageCompatibleWithDevice(selectedPkg.name, deviceVal, isDisney)) {
        currentSendBindContext.pkgName = selectedPkg.name;
        const previewPkgEl = document.getElementById("send-bind-preview-pkg-name");
        if (previewPkgEl) previewPkgEl.textContent = selectedPkg.name;
        updateSendBindPkgUI(selectedPkg.id);
        return;
      }
    }
  }

  const basePkg = currentSendBindContext.basePkgName ?? currentSendBindContext.pkgName;
  const resolved = resolvePackageForDaysAndDevice(
    currentSendBindContext.appId,
    currentSendBindContext.appName,
    basePkg,
    daysVal,
    deviceVal
  );

  currentSendBindContext.pkgName = resolved.pkgName;
  if (resolved.matchedPkg) {
    currentSendBindContext.selectedPkgId = resolved.matchedPkg.id;
    currentSendBindContext.basePkgName = resolved.matchedPkg.name;
    currentSendBindContext.isExplicitPkgSelected = true;
    updateSendBindPkgUI(resolved.matchedPkg.id);
  } else {
    updateSendBindPkgUI("__CUSTOM__");
  }

  const previewPkgEl = document.getElementById("send-bind-preview-pkg-name");
  if (previewPkgEl) {
    previewPkgEl.textContent = resolved.pkgName;
  }

  if (updatePrice && resolved.price !== null && resolved.price !== undefined) {
    const priceInput = document.getElementById("send-bind-price");
    if (priceInput) priceInput.value = resolved.price;
  }
}

function getSendBindResolvedExpiryDate(days) {
  const expInput = document.getElementById("send-bind-expiry");
  if (expInput && expInput.value) {
    const parsed = new Date(expInput.value);
    if (!isNaN(parsed.getTime())) return parsed;
  }
  const fallback = new Date();
  fallback.setDate(fallback.getDate() + Math.max(0, days - 1));
  fallback.setHours(23, 59, 0, 0);
  return fallback;
}

function updateSendBindDeviceUI(val) {
  const badge = document.getElementById("send-bind-device-badge");
  if (badge) badge.textContent = val;

  const container = document.getElementById("send-bind-device-chips");
  if (!container) return;
  container.querySelectorAll(".btn-device-chip").forEach(chip => {
    if (chip.dataset.device === val) {
      chip.classList.add("active");
    } else {
      chip.classList.remove("active");
    }
  });
}

function getAppDeliverySegments(app) {
  if (!app || !app.sales_script) return [];
  const text = (app.sales_script || '').trim();
  if (!text.startsWith('{') || !text.endsWith('}')) return [];
  try {
    const parsed = JSON.parse(text);
    const sections = [];

    // 1. ส่วนหัวสคริปต์ (คำโปรย / สโลแกน) - ควบคุมด้วย checkbox "header-show-delivery-chk" (แสดงในส่งมอบ)
    if (parsed.header_show_delivery === true && parsed.header && parsed.header.trim()) {
      sections.push(parsed.header.trim());
    }

    // 2. หัวข้อพิเศษเพิ่มเติม (Custom Topics) ที่ติ๊ก "แสดงในส่งมอบ"
    if (Array.isArray(parsed.customTopics)) {
      parsed.customTopics.forEach(item => {
        if (item && item.show_in_delivery === true) {
          const title = (item.topic || '').trim();
          const detail = (item.detail || '').trim();
          if (title && detail) {
            sections.push(`📌 *${title}*\n${detail}`);
          } else if (detail) {
            sections.push(detail);
          } else if (title) {
            sections.push(`📌 *${title}*`);
          }
        }
      });
    }

    // 3. รายละเอียดแอป / ข้อตกลง / กฎการใช้งาน (Details) - ควบคุมด้วย "details-show-delivery-chk"
    if (parsed.details_show_delivery === true && parsed.details && parsed.details.trim()) {
      sections.push(parsed.details.trim());
    }

    // 4. ส่วนท้ายสคริปต์ (Footer) - ควบคุมด้วย "footer-show-delivery-chk"
    if (parsed.footer_show_delivery === true && parsed.footer && parsed.footer.trim()) {
      let footerText = parsed.footer.trim();
      footerText = footerText.replace(/\[IF_SINGLE\](.*?)\[ELSE\].*?\[ENDIF\]/s, "$1")
                             .replace(/\[IF_SINGLE\](.*?)\[ENDIF\]/s, "$1");
      if (footerText) sections.push(footerText);
    }

    return sections;
  } catch (e) {
    console.error("Error parsing app sales_script:", e);
    return [];
  }
}

function buildUnifiedHandoverText(customerName, context, days, expiryDateObj, device) {
  const cleanId = (context.screenId && context.screenId !== "-" && context.screenId !== "undefined")
    ? String(context.screenId).trim().replace(/^#/, '')
    : "";
  const headerTitle = cleanId
    ? `🎬 *${(context.appName || '').toUpperCase()}* #${cleanId}`
    : `🎬 *${(context.appName || '').toUpperCase()}*`;

  const cleanScreenName = (context.screenName || "จอว่าง").trim();
  const formattedProfile = cleanScreenName.startsWith("🟢") ? cleanScreenName : `🟢 ${cleanScreenName}`;

  let pinDisplay = "ไม่มี PIN";
  if (context.pinCode && context.pinCode !== "-" && context.pinCode !== "undefined") {
    pinDisplay = `PIN: ${context.pinCode}`;
  } else if (context.pinTxt && !context.pinTxt.includes("ไม่มี")) {
    const rawPin = context.pinTxt.replace(/^[🔒🔓🔢\s:]+/, '').trim();
    pinDisplay = rawPin ? `PIN: ${rawPin}` : "ไม่มี PIN";
  }

  const expStr = formatDateThai(expiryDateObj);

  const isNetflix = (context.appName || '').toLowerCase().includes("netflix");
  const isWrongPassword = isNetflix && (
    context.isWrongPassword ||
    context.problemType === "wrong_password" ||
    context.targetAcc?.problemType === "wrong_password" ||
    (typeof context.password === "string" && (context.password.includes("OTP") || context.password.includes("แอดมิน")))
  );
  const passwordDisplay = isWrongPassword ? "เข้าระบบแบบ OTP ได้จากแอดมิน" : context.password;

  // ดึงส่วนการตั้งค่าประจำแต่ละแอป (div#app-form-panel ที่มีการติ๊ก "แสดงข้อมูลโปรไฟล์ / หน้าจอ" และ "แสดงข้อมูลรหัส PIN")
  const appObj = (rawApps && rawApps.length > 0)
    ? (rawApps.find(a => a.id === context.appId) ||
       rawApps.find(a => (a.name || '').toLowerCase() === (context.appName || '').toLowerCase()) ||
       rawApps.find(a => (a.display_name || '').toLowerCase() === (context.appName || '').toLowerCase()))
    : null;

  const showProfile = appObj ? (appObj.show_profile !== false && appObj.show_profile !== 0 && appObj.show_profile !== "0") : true;
  const showPin = appObj ? (appObj.show_pin !== false && appObj.show_pin !== 0 && appObj.show_pin !== "0") : true;

  // Check if user customized Delivery script in Script Studio
  const studioDelivery = renderStudioTemplateIfCustomized("delivery", appObj ? appObj.id : context.appId, {
    app_name: (context.appName || "").toUpperCase(),
    package_name: context.pkgName || `แพ็กเกจ ${days} วัน`,
    package_id: (context.selectedPkgId && context.selectedPkgId !== "__CUSTOM__") ? context.selectedPkgId : ((context.targetAcc && context.targetAcc.package_id) || ""),
    display_id: cleanId || "-",
    customer_name: customerName || "ลูกค้า",
    email: context.email || "-",
    password: passwordDisplay || "-",
    profile: cleanScreenName,
    pin: (context.pinCode && context.pinCode !== "-" && context.pinCode !== "undefined") ? context.pinCode : pinDisplay.replace(/^PIN:\s*/i, ""),
    device: device || "มือถือ / PC",
    expiry_date: expStr,
    otp_link: (context.targetAcc && context.targetAcc.cookie_data) || ""
  });
  if (studioDelivery) return studioDelivery;

  let script = `${headerTitle}\n`;
  script += `[${context.pkgName || `แพ็กเกจ ${days} วัน`}]\n`;
  script += `━━━━━━━━━━━━━━━━━━━━━\n`;
  script += `📧 อีเมล: ${context.email}\n`;
  script += `🔑 รหัสผ่าน: ${passwordDisplay}\n`;
  if (showProfile) {
    script += `👤 โปรไฟล์/จอ: ${formattedProfile}\n`;
  }
  if (showPin) {
    script += `🔢 ${pinDisplay}\n`;
  }
  script += `📱 อุปกรณ์: ${device}\n`;
  if (expStr !== "-") {
    script += `📅 วันหมดอายุ: ${expStr}\n`;
  }
  script += `━━━━━━━━━━━━━━━━━━━━━\n`;

  const deliverySections = getAppDeliverySegments(appObj);
  if (deliverySections.length > 0) {
    script += `\n${deliverySections.join("\n\n")}\n`;
    script += `━━━━━━━━━━━━━━━━━━━━━\n`;
  }

  script += `🙏 ขอบคุณที่ใช้บริการครับ เข้าใช้งานได้ทันทีเลยครับ ✨`;
  return script;
}

async function executeConfirmSendBind() {
  if (!currentSendBindContext) return;
  haptic();

  const nameInput = document.getElementById("send-bind-customer-name");
  const customerName = (nameInput.value || "").trim().toUpperCase();
  if (!customerName) {
    showToast("⚠️ โปรดระบุชื่อลูกค้าก่อนผูกสิทธิ์ (พิมพ์ชื่อลูกค้าเก่า หรือกดสุ่มชื่อใหม่)", "warning");
    nameInput.focus();
    return;
  }

  // Duplicate customer on the exact same screen guard
  const alreadyBoundSameScreen = (rawBindings || []).find(ob => {
    if (!ob || ob._isReverted || ob.reverted) return false;
    if ((ob.customer_name || "").trim().toUpperCase() !== customerName) return false;
    if (currentSendBindContext.accountId && ob.account_id && String(ob.account_id) === String(currentSendBindContext.accountId)) {
      return true;
    }
    return false;
  });
  if (alreadyBoundSameScreen) {
    const okSame = confirm(
      `⚠️ แจ้งเตือนชื่อลูกค้าซ้ำบนจอเดิม!\n\nคุณ ${customerName} มีสิทธิ์กำลังใช้งานอยู่บนจอ ${currentSendBindContext.screenName || ''} (${currentSendBindContext.email}) นี้อยู่แล้ว\n\nต้องการยืนยันผูกสิทธิ์ซ้ำอีกครั้งหรือไม่?`
    );
    if (!okSame) {
      showToast("🛡️ ยกเลิกการผูกสิทธิ์ซ้ำแล้ว");
      return;
    }
  }

  const days = parseInt(document.getElementById("send-bind-days").value, 10) || 30;
  const price = parseFloat(document.getElementById("send-bind-price").value) || 0;
  const { defaultsToAllDevices: sendBindDefaultAll } = resolveAppFlagsForBind(currentSendBindContext.appName, currentSendBindContext.appId);
  const device = document.getElementById("send-bind-device").value || (sendBindDefaultAll ? "ทุกอุปกรณ์" : "มือถือ/แท็บเล็ต/PC/iPad");
  syncSendBindPackageForDaysAndDevice(days, device, { updatePrice: false });

  const confirmBtn = document.getElementById("btn-confirm-send-bind");
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.innerHTML = `<span>⏳</span><span>กำลังผูกสิทธิ์ & บันทึกระบบ...</span>`;
  }

  try {
    const expiryDateObj = getSendBindResolvedExpiryDate(days);

    const pad = (num) => String(num).padStart(2, '0');
    const offsetHours = Math.abs(Math.floor(expiryDateObj.getTimezoneOffset() / 60));
    const offsetMinutes = Math.abs(expiryDateObj.getTimezoneOffset() % 60);
    const offsetSign = expiryDateObj.getTimezoneOffset() <= 0 ? "+" : "-";
    const formattedExpiry = `${expiryDateObj.getFullYear()}-${pad(expiryDateObj.getMonth() + 1)}-${pad(expiryDateObj.getDate())}T${pad(expiryDateObj.getHours())}:${pad(expiryDateObj.getMinutes())}:00${offsetSign}${pad(offsetHours)}:${pad(offsetMinutes)}`;

    const rawAccountData = `📧 อีเมล: ${currentSendBindContext.email}\n🔑 รหัสผ่าน: ${currentSendBindContext.password}` +
      `${currentSendBindContext.screenName ? `\n👤 โปรไฟล์: ${currentSendBindContext.screenName}` : ''}` +
      `${currentSendBindContext.pinCode ? `\n🔒 รหัส PIN: ${currentSendBindContext.pinCode}` : ''}`;

    const resolvedChatUrl = resolveBestChatUrlForBind(customerName, "send-bind-manual-chat-url");
    const shouldAutoOpenChat = isCompleteLineChatRoomUrl(resolvedChatUrl);

    // Pre-build & copy delivery script while user gesture/focus is still guaranteed
    const deliveryScript = buildUnifiedHandoverText(customerName, currentSendBindContext, days, expiryDateObj, device);
    await copyToClipboard(deliveryScript);

    const bindingPayload = {
      customer_name: customerName,
      chat_url: resolvedChatUrl,
      app_name: currentSendBindContext.appName || "App",
      package_name: currentSendBindContext.pkgName || `แพ็กเกจ ${days} วัน`,
      days: days,
      expiry_date: formattedExpiry,
      device_type: device,
      raw_account_data: rawAccountData,
      account_id: currentSendBindContext.accountId || null,
      price_paid: price,
      reverted: false
    };

    if (currentSendBindContext.targetAcc) {
      if (currentSendBindContext.targetAcc.supplier_order_id) {
        bindingPayload.supplier_order_id = currentSendBindContext.targetAcc.supplier_order_id;
      }
      if (currentSendBindContext.targetAcc.supplier_url) {
        bindingPayload.supplier_url = currentSendBindContext.targetAcc.supplier_url;
      }
    }

    // 1. Insert into customer_bindings
    await insertDatabase("customer_bindings", bindingPayload);

    // 2. Patch accounts row to 'used' (preserve master account's existing expiry date)
    if (currentSendBindContext.accountId) {
      const existingAcc = (currentSendBindContext.accountId ? allAccountsList.find(a => String(a.id) === String(currentSendBindContext.accountId)) : null) || currentSendBindContext.targetAcc;
      const accPatch = {
        status: "used",
        customer_id: customerName,
        sold_at: new Date().toISOString(),
        device_type: device
      };
      if (!existingAcc?.expiry_date) {
        accPatch.expiry_date = formattedExpiry;
      }
      await patchDatabase("accounts", currentSendBindContext.accountId, accPatch);
    }

    // 3. Re-copy handover message right before opening LINE chat
    await copyToClipboard(deliveryScript);

    // 4. Close modal, celebrate, and auto-open LINE OA chat if complete URL exists
    closeSendBindModal();
    if (shouldAutoOpenChat) {
      showToast(`🎉 ผูกสิทธิ์ & ก๊อปสคริปต์แล้ว! กำลังเปิดแชท LINE คุณ ${customerName}...`);
      loadData(true).catch(() => {});
      setTimeout(() => {
        openCustomerChatUrlAfterBind(resolvedChatUrl);
      }, 120);
    } else {
      showToast(`🎉 ผูกสิทธิ์คุณ ${customerName} สำเร็จ & คัดลอกสคริปต์ส่งมอบแล้ว!`);
      // 5. Seamlessly reload data to reflect the changes
      await loadData(true);
    }

  } catch (err) {
    console.error("Binding error:", err);
    showToast(`❌ ผูกสิทธิ์ล้มเหลว: ${err.message || 'โปรดตรวจสอบการเชื่อมต่อ'}`, "error");
  } finally {
    if (confirmBtn) {
      confirmBtn.disabled = false;
      updateConfirmBindButtonChatLabel("send-bind", customerName);
    }
  }
}

async function executeSendBindCopyOnly() {
  if (!currentSendBindContext) return;
  haptic();

  const nameInput = document.getElementById("send-bind-customer-name");
  const customerName = (nameInput.value || "").trim().toUpperCase() || "ลูกค้า";
  const days = parseInt(document.getElementById("send-bind-days").value, 10) || 30;
  const { defaultsToAllDevices: copyOnlyDefaultAll } = resolveAppFlagsForBind(currentSendBindContext.appName, currentSendBindContext.appId);
  const device = document.getElementById("send-bind-device").value || (copyOnlyDefaultAll ? "ทุกอุปกรณ์" : "มือถือ/แท็บเล็ต/PC/iPad");
  syncSendBindPackageForDaysAndDevice(days, device, { updatePrice: false });

  const expiryDateObj = getSendBindResolvedExpiryDate(days);

  const deliveryScript = buildUnifiedHandoverText(customerName, currentSendBindContext, days, expiryDateObj, device);
  await copyToClipboard(deliveryScript);

  closeSendBindModal();
  showToast(`📋 คัดลอกสคริปต์ส่งมอบเรียบร้อย (ไม่ได้ตัดสต็อก)`);
}

async function executeCopyCustomerName() {
  haptic();
  const nameInput = document.getElementById("send-bind-customer-name");
  const nameVal = (nameInput.value || "").trim().toUpperCase();
  if (!nameVal) {
    showToast("⚠️ โปรดพิมพ์ชื่อลูกค้า หรือกดสุ่มชื่อก่อน", "warning");
    nameInput.focus();
    return;
  }
  await copyToClipboard(nameVal);

  const btn = document.getElementById("btn-send-bind-copy-name");
  if (btn) {
    const origHtml = btn.innerHTML;
    btn.innerHTML = `<span>✅</span><span>คัดลอกชื่อแล้ว!</span>`;
    setTimeout(() => { btn.innerHTML = origHtml; }, 1500);
  }

  showToast(`📋 คัดลอกชื่อ "${nameVal}" เรียบร้อย! นำไปเปลี่ยนชื่อใน LINE OA ได้ทันที`);
}

function executeRandomizeCustomerName() {
  haptic();
  const newName = generateUniqueCustomerName(18);
  const nameInput = document.getElementById("send-bind-customer-name");
  if (nameInput) {
    nameInput.value = newName;
    updateCustomerNameStatusDisplay(newName);
    nameInput.focus();
  }
  showToast(`🎲 สุ่มชื่อใหม่ 18 หลัก: ${newName}`);
}

// ============================================================================
// Sales Script Generation & Management (Normal & Stock-based)
// ============================================================================

let currentSalesModalMode = "normal"; // "normal" | "stock"

function detectPackageDeviceType(pkgName = "") {
  if (!pkgName) return "";
  const lower = pkgName.toLowerCase();
  if (lower.includes("tv") || lower.includes("ทีวี")) {
    return "TV / PC";
  }
  if (lower.includes("มือถือ") || lower.includes("แท็บเล็ต") || lower.includes("ipad") || lower.includes("mobile") || lower.includes("pc")) {
    return "มือถือ/แท็บเล็ต/PC/iPad";
  }
  if (lower.includes("ทุกอุปกรณ์") || lower.includes("all device")) {
    return "ทุกอุปกรณ์";
  }
  return "";
}

function cleanDeviceSubName(name, devType) {
  if (!name) return "";
  let clean = name.trim();
  if (!devType) return clean;

  const lowerDev = devType.toLowerCase();
  if (lowerDev.includes("tv") || lowerDev.includes("ทีวี")) {
    clean = clean.replace(/🖥️/g, "").replace(/\b(?:smart\s*tv|tv|ทีวี)\b/gi, "").replace(/[(\[]\s*(?:tv|ทีวี)\s*[)\]]/gi, "").trim();
  }
  if (lowerDev.includes("มือถือ") || lowerDev.includes("แท็บเล็ต") || lowerDev.includes("ipad") || lowerDev.includes("pc")) {
    clean = clean.replace(/📱/g, "").replace(/💻/g, "")
      .replace(/มือถือ\s*\/\s*แท็บเล็ต\s*\/\s*pc\s*\/\s*ipad/gi, "")
      .replace(/มือถือ\s*\/\s*แท็บเล็ต/gi, "")
      .replace(/มือถือ\s*\/\s*pc/gi, "")
      .replace(/มือถือ/gi, "")
      .replace(/[(\[]\s*(?:มือถือ|แท็บเล็ต|pc|ipad)\s*[)\]]/gi, "")
      .trim();
  }
  if (lowerDev.includes("ทุกอุปกรณ์")) {
    clean = clean.replace(/🌐/g, "").replace(/ทุกอุปกรณ์/gi, "").replace(/[(\[]\s*ทุกอุปกรณ์\s*[)\]]/gi, "").trim();
  }

  // Clean stray symbols at start or end
  clean = clean.replace(/^[-\s/|•]+/, "").replace(/[-\s/|•]+$/, "").trim();
  return clean || name;
}

function cleanPackageSubName(pkgName, days) {
  if (!pkgName) return "";
  let name = pkgName.trim();

  // Strip common leading emojis
  const commonEmojis = ["🔹", "✅", "🍿", "🔥", "✨", "⭐", "🎬", "💰", "📱", "🔺", "🔴", "🤍", "📌", "▫️", "•"];
  for (const em of commonEmojis) {
    while (name.startsWith(em)) {
      name = name.substring(em.length).trim();
    }
  }

  if (days && days > 0) {
    const daysNumStr = (days % 365 === 0) ? `${days / 365}` : `${days}`;
    const unitStr = (days % 365 === 0) ? "ปี" : "วัน";

    // Patterns to remove redundant duration info matching group days
    const patterns = [
      new RegExp(`^แพ็กเกจ\\s*${daysNumStr}\\s*${unitStr}\\s*`, "gi"),
      new RegExp(`^${daysNumStr}\\s*${unitStr}\\s*`, "gi"),
      new RegExp(`\\(${daysNumStr}\\s*${unitStr}\\)`, "gi"),
      new RegExp(`\\[${daysNumStr}\\s*${unitStr}\\]`, "gi"),
      new RegExp(`\\(${daysNumStr}\\s*วัน\\)`, "gi"),
      new RegExp(`\\[${daysNumStr}\\s*วัน\\]`, "gi"),
      new RegExp(`\\b${daysNumStr}\\s*${unitStr}\\b`, "gi")
    ];

    for (const pat of patterns) {
      name = name.replace(pat, "").trim();
    }
  }

  // Clean leading/trailing symbols, empty brackets/parentheses
  name = name.replace(/^[-\s➔➔➜➔➞➪➯➔\u2794\u27a1\u279c\u279d\u279e\u279f\u27a2\u27a5\u27a6\u27a7()\\[\\]:-]+/, "").trim();
  name = name.replace(/[-()\\[\\]:-]+$/, "").trim();

  // Strip trailing prices or arrows
  name = name.replace(/(?:[-\s➔➔➜➔➞➪➯➔]|->|=>)+\(?\d+\s*(?:บาท|\.-|baht)?\)?\s*$/gi, "").trim();

  if (!name) {
    return pkgName;
  }
  return name;
}

function evaluateFooterTemplate(footerText, activePkgsCount) {
  if (!footerText) return "";
  const regex = /\[IF_SINGLE\]([\s\S]*?)(?:\[ELSE\]([\s\S]*?))?\[ENDIF\]/i;
  const match = footerText.match(regex);
  if (match) {
    const singleText = match[1].trim();
    const multiText = match[2] ? match[2].trim() : "";
    const evaluated = (activePkgsCount === 1) ? singleText : multiText;
    return footerText.replace(regex, evaluated).trim();
  }
  return footerText;
}

function autoFormatSingularText(text) {
  if (!text) return "";
  let clean = text;
  clean = clean.replace(/เลือกได้ตามใชชอบเลยจ้า/g, "นี้เลยจ้า");
  clean = clean.replace(/เลือกได้ตามใจชอบเลยจ้า/g, "นี้เลยจ้า");
  clean = clean.replace(/เลือกได้ตามใชชอบ/g, "นี้");
  clean = clean.replace(/เลือกได้ตามใจชอบ/g, "นี้");
  clean = clean.replace(/เลือกได้เลย/g, "รับได้เลย");
  clean = clean.replace(/([แเ][พภ][็า]?[คก]์?[เ๊๋]?[จช]์?)ไหน/g, "$1นี้");
  clean = clean.replace(/([แเ][พภ][็า]?[คก]์?[เ๊๋]?[จช]์?)ใด/g, "$1นี้");
  clean = clean.replace(/(สนใจรับ[\s\S]*?)ไหน/g, "$1นี้");
  return clean;
}

function parseSalesScriptConfig(salesScriptText) {
  const defaultHeader = "🎬 แพ็กเกจพรีเมียมพร้อมจัดส่งทันที!";
  const defaultDetails = "✨ คมชัดระดับสูงสุด Ultra HD / ไร้โฆษณาคั่น / ใช้งานได้เสถียรตลอดอายุการใช้งาน";
  const defaultFooter = "📱 [IF_SINGLE]สนใจรับแพ็กเกจนี้ แจ้งแอดมินเพื่อรับยอดโอนได้เลยน้า[ELSE]สนใจรับแพ็กเกจไหน พิมพ์แจ้งแอดมินเพื่อรับยอดโอนได้เลยน้า[ENDIF]";
  const defaultEmoji = "🔹";

  if (!salesScriptText) {
    return {
      header: defaultHeader,
      header_show_sales: true,
      details: defaultDetails,
      details_show_sales: true,
      footer: defaultFooter,
      footer_show_sales: true,
      emoji: defaultEmoji,
      customTopics: []
    };
  }

  const trimmed = salesScriptText.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(salesScriptText);
      return {
        header: parsed.header || defaultHeader,
        header_show_sales: parsed.header_show_sales !== false,
        details: parsed.details || defaultDetails,
        details_show_sales: parsed.details_show_sales !== false,
        footer: parsed.footer || defaultFooter,
        footer_show_sales: parsed.footer_show_sales !== false,
        emoji: parsed.emoji || defaultEmoji,
        customTopics: parsed.customTopics || []
      };
    } catch (e) {
      console.warn("Failed to parse sales_script as JSON, fallback to plaintext:", e);
    }
  }

  return {
    header: defaultHeader,
    header_show_sales: true,
    details: defaultDetails,
    details_show_sales: true,
    footer: defaultFooter,
    footer_show_sales: true,
    emoji: defaultEmoji,
    customTopics: []
  };
}

function formatGroupedPackagesList(activePkgsList, app, defaultEmoji, isSmartMode = false, stockMap = {}) {
  if (!activePkgsList || activePkgsList.length === 0) {
    return "";
  }

  const durationGroups = {};
  activePkgsList.forEach(pkg => {
    const days = pkg.days || getPackageDays(pkg.name, pkg.app_id) || 30;
    if (!durationGroups[days]) {
      durationGroups[days] = [];
    }
    durationGroups[days].push(pkg);
  });

  const sortedDaysKeys = Object.keys(durationGroups).map(Number).sort((a, b) => a - b);
  const groupBlocks = [];

  sortedDaysKeys.forEach(days => {
    const pkgsInGroup = durationGroups[days];
    const durationLabel = (days % 365 === 0) ? `${days / 365} ปี` : `${days} วัน`;
    const groupHeader = `🤍 แพ็กเกจ ${durationLabel}`;

    const devSubGroups = {};
    const devOrder = ["มือถือ/แท็บเล็ต/PC/iPad", "TV", "ทุกอุปกรณ์", "ทั่วไป"];

    pkgsInGroup.forEach(pkg => {
      let devType = pkg.device_type || detectPackageDeviceType(pkg.name) || "ทั่วไป";
      const lower = devType.toLowerCase();
      if (lower.includes("tv") || lower.includes("ทีวี")) devType = "TV";
      else if (lower.includes("มือถือ") || lower.includes("ipad") || lower.includes("แท็บเล็ต") || lower.includes("pc")) devType = "มือถือ/แท็บเล็ต/PC/iPad";
      else if (lower.includes("ทุกอุปกรณ์")) devType = "ทุกอุปกรณ์";

      if (!devSubGroups[devType]) devSubGroups[devType] = [];
      devSubGroups[devType].push(pkg);
    });

    const hasDeviceDifferentiation = Object.keys(devSubGroups).length > 1 || !devSubGroups["ทั่วไป"];
    const lines = [groupHeader];

    if (hasDeviceDifferentiation) {
      const sortedDevTypes = Object.keys(devSubGroups).sort((a, b) => {
        let idxA = devOrder.indexOf(a);
        let idxB = devOrder.indexOf(b);
        if (idxA === -1) idxA = 999;
        if (idxB === -1) idxB = 999;
        return idxA - idxB;
      });

      sortedDevTypes.forEach(devType => {
        let devHeader = `  📱 [${devType}]`;
        if (devType === "TV") devHeader = `  🖥️ [TV / สมาร์ททีวี]`;
        else if (devType === "มือถือ/แท็บเล็ต/PC/iPad") devHeader = `  📱 [มือถือ/แท็บเล็ต/PC/iPad]`;
        else if (devType === "ทุกอุปกรณ์") devHeader = `  🌐 [ทุกอุปกรณ์]`;
        else if (devType === "ทั่วไป") devHeader = `  🔹 [ทั่วไป]`;

        lines.push(devHeader);

        devSubGroups[devType].forEach(pkg => {
          const hasStock = isSmartMode ? ((stockMap[pkg.id] || 0) > 0) : true;
          let subName = cleanPackageSubName(pkg.name, days);
          subName = cleanDeviceSubName(subName, devType);
          const statusPrefix = hasStock ? "" : "🔴 [ปกติหมดชั่วคราว] ";
          lines.push(`  • ${statusPrefix}${subName} ➔ ${pkg.price}.-`);
        });
      });
    } else {
      pkgsInGroup.forEach(pkg => {
        const hasStock = isSmartMode ? ((stockMap[pkg.id] || 0) > 0) : true;
        const subName = cleanPackageSubName(pkg.name, days);
        const statusPrefix = hasStock ? "" : "🔴 [ปกติหมดชั่วคราว] ";
        lines.push(`• ${statusPrefix}${subName} ➔ ${pkg.price}.-`);
      });
    }

    groupBlocks.push(lines.join("\n"));
  });

  return groupBlocks.join("\n\n");
}

function generateNormalSalesScript(app) {
  if (!app) return "";
  const appPkgs = rawPackages.filter(p => p.app_id === app.id && !isPackageSaleDisabled(p));
  const segments = parseSalesScriptConfig(app.sales_script);
  const emoji = segments.emoji || "🔹";

  let packagesText = "";
  let activePkgsCount = 0;
  if (appPkgs.length === 0) {
    packagesText = "📍 ขณะนี้ยังไม่มีรายการแพ็กเกจราคาเปิดจำหน่าย ติดต่อแอดมินเพื่อเติมได้เลยค่า!";
  } else {
    const activePkgs = [...appPkgs];
    activePkgs.sort((a, b) => {
      const daysA = a.days || getPackageDays(a.name, a.app_id) || 30;
      const daysB = b.days || getPackageDays(b.name, b.app_id) || 30;
      if (daysA !== daysB) return daysA - daysB;
      return (a.price || 0) - (b.price || 0);
    });
    packagesText = formatGroupedPackagesList(activePkgs, app, emoji, false);
    activePkgsCount = activePkgs.length;
  }

  // Check if user customized Sales script in Script Studio
  const studioSales = renderStudioTemplateIfCustomized("sales", app.id, {
    app_name: (app.display_name || app.name || "").toUpperCase(),
    package_name: appPkgs[0] ? appPkgs[0].name : "แพ็กเกจพรีเมียม",
    packages_list: packagesText
  });
  if (studioSales) return studioSales;

  let evaluatedFooter = evaluateFooterTemplate(segments.footer, activePkgsCount);
  let finalHeader = segments.header;
  if (activePkgsCount === 1) {
    finalHeader = autoFormatSingularText(segments.header);
    evaluatedFooter = autoFormatSingularText(evaluatedFooter);
  }

  const parts = [];
  if (segments.header_show_sales !== false && finalHeader) parts.push(finalHeader);
  if (packagesText) parts.push(packagesText);

  if (segments.customTopics && Array.isArray(segments.customTopics)) {
    segments.customTopics.forEach(item => {
      if (item.show_in_sales && item.topic) {
        parts.push(`${item.topic}\n${item.detail || ""}`);
      }
    });
  }

  if (segments.details_show_sales !== false && segments.details) parts.push(segments.details);
  if (segments.footer_show_sales !== false && evaluatedFooter) parts.push(evaluatedFooter);

  const divLine = "───────────────────────";
  return parts.join(`\n${divLine}\n`);
}

function generateSalesScriptBasedOnStock(app) {
  if (!app) return "";
  const appPkgs = rawPackages.filter(p => p.app_id === app.id && !isPackageSaleDisabled(p));
  const segments = parseSalesScriptConfig(app.sales_script);
  const emoji = segments.emoji || "🔹";

  // Build stock map from rawAccounts (status === 'available')
  const stockMap = {};
  rawAccounts.forEach(acc => {
    if (acc.app_id === app.id && acc.status === "available") {
      if (acc.package_id) {
        stockMap[acc.package_id] = (stockMap[acc.package_id] || 0) + 1;
      }
    }
  });

  const inStockPkgs = appPkgs.filter(pkg => (stockMap[pkg.id] || 0) > 0);
  const allOutOfStock = appPkgs.length > 0 && inStockPkgs.length === 0;

  let packagesText = "";
  let activePkgsList = [];
  let activePkgsCount = 0;

  if (appPkgs.length === 0) {
    packagesText = "📍 ขณะนี้ยังไม่มีรายการแพ็กเกจราคาเปิดจำหน่าย ติดต่อแอดมินได้เลยค่า!";
  } else if (allOutOfStock) {
    activePkgsList = [...appPkgs];
    activePkgsList.sort((a, b) => {
      const daysA = a.days || getPackageDays(a.name, a.app_id) || 30;
      const daysB = b.days || getPackageDays(b.name, b.app_id) || 30;
      if (daysA !== daysB) return daysA - daysB;
      return (a.price || 0) - (b.price || 0);
    });
    packagesText = formatGroupedPackagesList(activePkgsList, app, emoji, true, stockMap);
    activePkgsCount = activePkgsList.length;
  } else {
    activePkgsList = [...inStockPkgs];
    activePkgsList.sort((a, b) => {
      const daysA = a.days || getPackageDays(a.name, a.app_id) || 30;
      const daysB = b.days || getPackageDays(b.name, b.app_id) || 30;
      if (daysA !== daysB) return daysA - daysB;
      return (a.price || 0) - (b.price || 0);
    });
    packagesText = formatGroupedPackagesList(activePkgsList, app, emoji, true, stockMap);
    activePkgsCount = activePkgsList.length;
  }

  let evaluatedFooter = evaluateFooterTemplate(segments.footer, activePkgsCount);
  let finalHeader = segments.header;
  if (activePkgsCount === 1) {
    finalHeader = autoFormatSingularText(segments.header);
    evaluatedFooter = autoFormatSingularText(evaluatedFooter);
  }

  const parts = [];
  if (segments.header_show_sales !== false && finalHeader) parts.push(finalHeader);
  if (packagesText) parts.push(packagesText);

  if (segments.customTopics && Array.isArray(segments.customTopics)) {
    segments.customTopics.forEach(item => {
      if (item.show_in_sales && item.topic) {
        parts.push(`${item.topic}\n${item.detail || ""}`);
      }
    });
  }

  if (segments.details_show_sales !== false && segments.details) parts.push(segments.details);
  if (segments.footer_show_sales !== false && evaluatedFooter) parts.push(evaluatedFooter);

  const divLine = "───────────────────────";
  return parts.join(`\n${divLine}\n`);
}

async function handleQuickCopySalesScript(appId, btnElement = null) {
  haptic();
  const app = rawApps.find(a => a.id === appId);
  if (!app) {
    showToast("⚠️ ไม่พบข้อมูลแอปนี้ในระบบ", "warning");
    return;
  }

  const script = generateNormalSalesScript(app);
  if (!script) {
    showToast("⚠️ ไม่มีข้อมูลบทเสนอขายสำหรับแอปนี้", "warning");
    return;
  }

  await copyToClipboard(script);

  if (btnElement) {
    const originalText = btnElement.innerHTML;
    btnElement.innerHTML = `✅ คัดลอกแล้ว!`;
    setTimeout(() => {
      btnElement.innerHTML = originalText;
    }, 1500);
  }

  showToast(`📢 คัดลอกบทเสนอขาย "${app.display_name || app.name}" เรียบร้อยแล้ว!`);
}

function openSalesScriptModal(preferredAppId = null) {
  haptic();
  const modal = document.getElementById("modal-sales-script");
  const appSelect = document.getElementById("sales-modal-app-select");
  if (!modal || !appSelect) return;

  // Populate app dropdown
  appSelect.innerHTML = "";
  const appsWithPkgs = rawApps.filter(app => {
    return rawPackages.some(pkg => pkg.app_id === app.id && !isPackageSaleDisabled(pkg)) || app.sales_script;
  });

  const listToRender = appsWithPkgs.length > 0 ? appsWithPkgs : rawApps;
  listToRender.forEach(app => {
    const opt = document.createElement("option");
    opt.value = app.id;
    opt.textContent = app.display_name || app.name;
    appSelect.appendChild(opt);
  });

  // Pick initial app
  if (preferredAppId && listToRender.some(a => a.id === preferredAppId)) {
    appSelect.value = preferredAppId;
  } else if (activeAppFilter !== "all" && listToRender.some(a => a.id === activeAppFilter)) {
    appSelect.value = activeAppFilter;
  } else if (listToRender.length > 0) {
    appSelect.value = listToRender[0].id;
  }

  currentSalesModalMode = "normal";
  updateSalesModalModeUI();
  updateSalesScriptModalPreview();

  modal.style.display = "flex";
}

function closeSalesScriptModal() {
  const modal = document.getElementById("modal-sales-script");
  if (modal) modal.style.display = "none";
}

function updateSalesModalModeUI() {
  const btnNormal = document.getElementById("btn-sales-mode-normal");
  const btnStock = document.getElementById("btn-sales-mode-stock");
  const badge = document.getElementById("sales-script-mode-badge");

  if (btnNormal && btnStock) {
    if (currentSalesModalMode === "normal") {
      btnNormal.className = "prem-btn prem-btn-primary";
      btnNormal.style.background = "";
      btnStock.className = "prem-btn prem-btn-secondary";
      btnStock.style.background = "";
      if (badge) {
        badge.textContent = "โหมดปกติ (แสดงทุกแพ็กเกจ)";
        badge.style.color = "#c084fc";
        badge.style.borderColor = "rgba(168, 85, 247, 0.3)";
      }
    } else {
      btnNormal.className = "prem-btn prem-btn-secondary";
      btnNormal.style.background = "";
      btnStock.className = "prem-btn prem-btn-primary";
      btnStock.style.background = "linear-gradient(135deg, #10b981, #059669)";
      if (badge) {
        badge.textContent = "โหมดตามสต็อกในคลัง (เฉพาะพร้อมส่ง)";
        badge.style.color = "#34d399";
        badge.style.borderColor = "rgba(16, 185, 129, 0.3)";
      }
    }
  }
}

function updateSalesScriptModalPreview() {
  const appSelect = document.getElementById("sales-modal-app-select");
  const previewArea = document.getElementById("sales-script-preview-area");
  if (!appSelect || !previewArea) return;

  const appId = appSelect.value;
  const app = rawApps.find(a => a.id === appId);
  if (!app) {
    previewArea.value = "⚠️ ไม่พบข้อมูลแอปที่เลือก";
    return;
  }

  let script = "";
  if (currentSalesModalMode === "stock") {
    script = generateSalesScriptBasedOnStock(app);
  } else {
    script = generateNormalSalesScript(app);
  }

  previewArea.value = script || "⚠️ ไม่มีข้อมูลบทเสนอขายสำหรับแอปนี้";
}

async function copySalesScriptFromModal() {
  haptic();
  const previewArea = document.getElementById("sales-script-preview-area");
  const text = (previewArea ? previewArea.value : "").trim();
  if (!text || text.startsWith("⚠️")) {
    showToast("⚠️ ไม่มีข้อความสคริปต์ให้คัดลอก", "warning");
    return;
  }

  await copyToClipboard(text);

  const btn = document.getElementById("btn-copy-sales-script-final");
  if (btn) {
    const origHtml = btn.innerHTML;
    btn.innerHTML = `<span>✅</span><span>คัดลอกบทเสนอขายแล้ว!</span>`;
    setTimeout(() => {
      btn.innerHTML = origHtml;
    }, 1500);
  }

  showToast("📋 คัดลอกบทเสนอขายเรียบร้อยแล้ว!");
}

// ============================================================================
// 🏰 DISNEY+ OVERLAY PANEL WIZARD (STOCK & EXTENSION COMPATIBLE)
// ============================================================================

const DEFAULT_DISNEY_GUIDE_PHONE_SCRIPT = `1️⃣ คัดลอกแล้ววาง เบอร์โทรศัพท์ ด้านบนลงในช่องของ Disney+
2️⃣ เลือกส่งรหัสทาง E-mail เท่านั้น (ห้ามส่งผ่านเบอร์เด็ดขาด)
🔴 ทักแชทพิมพ์บอกแอดว่า "ขอรหัส" ได้เลยครับ! (ต้องพิมพ์แจ้งน้า ไม่ทักแอดจะไม่รู้ แล้วจะส่ง OTP ให้ไม่ได้งับ 🥺🙏)`;

const DEFAULT_DISNEY_GUIDE_EMAIL_SCRIPT = `1️⃣ คัดลอกแล้ววาง E-mail ด้านบนลงในช่องของ Disney+
2️⃣ เลือกส่งรหัสทาง E-mail เท่านั้น
🔴 ทักแชทพิมพ์บอกแอดว่า "ขอรหัส" ได้เลยครับ! (ต้องพิมพ์แจ้งน้า ไม่ทักแอดจะไม่รู้ แล้วจะส่ง OTP ให้ไม่ได้งับ 🥺🙏)`;

const DEFAULT_DISNEY_OTP_SCRIPT = `🔐 OTP Code: {otp}\n\nเช็กความถูกต้องแล้วไปต่อกันได้เลยครับ\n\nพิมพ์ "ถูก" เพื่อรับข้อมูลโปรไฟล์เข้าใช้งาน\nถ้ายังไม่ใช่ กดส่งใหม่อีกครั้งทาง "อีเมล" (ย้ำว่า "อีเมล" เท่านั้น) แล้วพิมพ์ "ขอใหม่" ได้เลย ⚡️`;

const DEFAULT_DISNEY_TV_SCRIPT_1 = `รบกวนเปิด Disney+ บนทีวี แล้วถ่ายภาพหรือพิมพ์ ตัวเลข 8 หลัก ส่งมาให้หน่อยน้า พิมพ์ตัวเลขมาเลยยิ่งไวเลยครับ 📺✨\n\nถ้าหน้าจอไม่มีโค้ด 8 หลักขึ้น ลองลบแล้วลงแอปใหม่ดูอีกรอบนึงน้า จะได้อัปเดตเป็นเวอร์ชันล่าสุดด้วย 📲\n\nแต่ถ้าลงใหม่แล้วยังไม่มาเหมือนเดิม ส่งภาพหน้าจอล่าสุดมาให้ดูอีกทีได้เลย เดี๋ยวช่วยเช็กให้ต่อครับผม 🤝`;

const DEFAULT_DISNEY_TV_SCRIPT_2 = `รบกวนเปิดหน้าจอนี้ค้างไว้ก่อนน้า ระบบกำลังรันให้แบบอัตโนมัติ ✨\n\nถ้าสังเกตเห็นตัวเลข 8 หลักมีการขยับหรือเปลี่ยนไป สะกิดบอกแอดมินได้ทันทีเลยครับ 💬`;

const DEFAULT_DISNEY_NON_TV_SCRIPT = `รบกวนแคปหรือถ่ายภาพหน้าเข้าสู่ระบบของ Disney+ บนอุปกรณ์ที่ต้องการใช้งาน พร้อมบอกประเภทของอุปกรณ์ เช่น มือถือ, แท็บเล็ต/iPadหรือคอมพิวเตอร์ ส่งให้แอดมินหน่อยครับ`;

let disneyGuideScriptPhoneTemplate = (typeof localStorage !== "undefined" && localStorage.getItem("disneyGuideScriptPhoneTemplate")) || DEFAULT_DISNEY_GUIDE_PHONE_SCRIPT;
let disneyGuideScriptEmailTemplate = (typeof localStorage !== "undefined" && localStorage.getItem("disneyGuideScriptEmailTemplate")) || DEFAULT_DISNEY_GUIDE_EMAIL_SCRIPT;
let disneyOtpScriptTemplate = (typeof localStorage !== "undefined" && localStorage.getItem("disneyOtpScriptTemplate")) || DEFAULT_DISNEY_OTP_SCRIPT;
let disneyTvScript1Template = (typeof localStorage !== "undefined" && localStorage.getItem("disneyTvScript1Template")) || DEFAULT_DISNEY_TV_SCRIPT_1;
let disneyTvScript2Template = (typeof localStorage !== "undefined" && localStorage.getItem("disneyTvScript2Template")) || DEFAULT_DISNEY_TV_SCRIPT_2;
let disneyNonTvScriptTemplate = (typeof localStorage !== "undefined" && localStorage.getItem("disneyNonTvScriptTemplate")) || DEFAULT_DISNEY_NON_TV_SCRIPT;
let disneyLoginType = (typeof localStorage !== "undefined" && localStorage.getItem("disney_login_type")) || "phone";

let disneyWizardState = {
  appId: null,
  appName: "Disney+ Hotstar",
  accountId: null,
  email: "",
  password: "",
  phone: "",
  profile: "",
  pin: "",
  pinMail: "",
  screenId: "",
  pkgName: "",
  targetAcc: null
};

let currentDisneyWizardStep = 1;

function getDisneyApp() {
  if (!rawApps || !rawApps.length) return null;
  return rawApps.find(a => (a.name || '').toLowerCase().includes("disney") || (a.display_name || '').toLowerCase().includes("disney")) || null;
}

function loadDisneyScriptsFromAppsDb() {
  const disneyApp = getDisneyApp();
  if (disneyApp && disneyApp.instruction_text) {
    try {
      const parsed = JSON.parse(disneyApp.instruction_text);
      if (parsed.guidePhone) disneyGuideScriptPhoneTemplate = parsed.guidePhone;
      if (parsed.guideEmail) disneyGuideScriptEmailTemplate = parsed.guideEmail;
      if (parsed.otp) disneyOtpScriptTemplate = parsed.otp;
      if (parsed.tvScript1) disneyTvScript1Template = parsed.tvScript1;
      if (parsed.tvScript2) disneyTvScript2Template = parsed.tvScript2;
      if (parsed.nonTvScript) disneyNonTvScriptTemplate = parsed.nonTvScript;
    } catch (e) {}
  }
}

async function syncDisneyScriptsToSupabase(callback) {
  const disneyApp = getDisneyApp();
  if (!disneyApp || currentShop.type !== "supabase") {
    if (typeof callback === "function") callback(false);
    return;
  }
  try {
    const payloadData = {
      guide: (disneyLoginType === "email" ? disneyGuideScriptEmailTemplate : disneyGuideScriptPhoneTemplate) || DEFAULT_DISNEY_GUIDE_PHONE_SCRIPT,
      guidePhone: disneyGuideScriptPhoneTemplate || DEFAULT_DISNEY_GUIDE_PHONE_SCRIPT,
      guideEmail: disneyGuideScriptEmailTemplate || DEFAULT_DISNEY_GUIDE_EMAIL_SCRIPT,
      otp: disneyOtpScriptTemplate || DEFAULT_DISNEY_OTP_SCRIPT,
      tvScript1: disneyTvScript1Template || DEFAULT_DISNEY_TV_SCRIPT_1,
      tvScript2: disneyTvScript2Template || DEFAULT_DISNEY_TV_SCRIPT_2,
      nonTvScript: disneyNonTvScriptTemplate || DEFAULT_DISNEY_NON_TV_SCRIPT
    };
    await fetch(`${currentShop.url}/rest/v1/apps?id=eq.${disneyApp.id}`, {
      method: "PATCH",
      headers: {
        "apikey": currentShop.key,
        "Authorization": `Bearer ${currentShop.key}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ instruction_text: JSON.stringify(payloadData) })
    });
    if (typeof callback === "function") callback(true);
  } catch (err) {
    console.warn("Failed to sync Disney scripts to Supabase:", err);
    if (typeof callback === "function") callback(false);
  }
}

// ----------------------------------------------------------------------------
// Disney Wizard: Package Purchase Link & Sync Helpers
// ----------------------------------------------------------------------------

function findDisneyPackageByName(pkgName) {
  if (!pkgName || !rawPackages || !rawPackages.length) return null;
  const targetName = String(pkgName).trim().toLowerCase();
  if (!targetName) return null;

  // 1. Try matching within current Disney app if known
  if (disneyWizardState.appId) {
    const pkg = rawPackages.find(p => p.app_id === disneyWizardState.appId && (p.name || "").trim().toLowerCase() === targetName);
    if (pkg) return pkg;
  }

  // 2. Fallback to any package matching this name
  const fallback = rawPackages.find(p => (p.name || "").trim().toLowerCase() === targetName);
  if (fallback) return fallback;

  return null;
}

function getDisneyPackagePurchaseLink(pkg) {
  if (!pkg) return null;
  const rawLink = (pkg.profile_purchase_link || pkg.account_purchase_link || "").trim();
  if (!rawLink) return null;
  if (/^https?:\/\//i.test(rawLink)) return rawLink;
  return `https://${rawLink}`;
}

function updateDisneyWizardPackagePurchaseUI() {
  const pkgSelect = document.getElementById("disney-wizard-pkg-select");
  const purchaseBar = document.getElementById("disney-pkg-purchase-bar");
  const emptyBar = document.getElementById("disney-pkg-purchase-empty-bar");
  const btnBuy = document.getElementById("btn-disney-wizard-buy-pkg");
  const titleEl = document.getElementById("disney-pkg-purchase-main-title");
  const previewEl = document.getElementById("disney-pkg-purchase-url-preview");

  if (!pkgSelect || !purchaseBar || !emptyBar) return;

  const selectedName = (pkgSelect.value || "").trim();

  // If user selected "-- ออโต้ / ตามสต็อก --" (empty string)
  if (!selectedName) {
    purchaseBar.style.display = "none";
    emptyBar.style.display = "none";
    if (btnBuy) btnBuy.removeAttribute("data-href");
    return;
  }

  const pkg = findDisneyPackageByName(selectedName);
  const link = getDisneyPackagePurchaseLink(pkg);

  if (link) {
    // Show purchase button bar with smooth animation, hide empty state notice
    emptyBar.style.display = "none";
    purchaseBar.style.display = "flex";

    let domain = "เว็บสั่งซื้อ";
    try {
      const urlObj = new URL(link);
      domain = urlObj.hostname.replace(/^www\./i, "");
    } catch (e) {
      domain = link.replace(/^https?:\/\//i, "").split("/")[0] || "เว็บสั่งซื้อ";
    }

    if (titleEl) {
      titleEl.textContent = `สั่งซื้อแพ็กเกจ ${selectedName}`;
    }
    if (previewEl) {
      previewEl.textContent = `เปิดหน้าเว็บสั่งซื้อ (${domain}) ↗`;
    }
    if (btnBuy) {
      btnBuy.setAttribute("data-href", link);
      btnBuy.title = `คลิกเพื่อเปิดหน้าสั่งซื้อ: ${link}`;
    }
  } else {
    // Show empty notice that this package doesn't have a purchase link yet
    purchaseBar.style.display = "none";
    emptyBar.style.display = "flex";
    if (btnBuy) btnBuy.removeAttribute("data-href");
  }
}

function handleOpenDisneyPackagePurchaseLink(e) {
  if (e) e.preventDefault();
  haptic();

  const btnBuy = document.getElementById("btn-disney-wizard-buy-pkg");
  const link = btnBuy?.getAttribute("data-href");

  if (!link) {
    showToast("⚠️ ไม่พบลิงก์สั่งซื้อสำหรับแพ็กเกจนี้ กรุณาตั้งค่าในส่วนขยาย", "warning");
    return;
  }

  showToast("🛒 กำลังเปิดหน้าเว็บสั่งซื้อ...", "info");

  // Open smoothly in external window/tab
  try {
    const win = window.open(link, "_blank", "noopener,noreferrer");
    if (!win) {
      window.location.href = link;
    }
  } catch (err) {
    window.location.href = link;
  }
}

async function fetchFreshPackagesFromDb() {
  if (!currentShop || !currentShop.url) return rawPackages;
  if (currentShop.type === "supabase") {
    const headers = {
      "apikey": currentShop.key,
      "Authorization": `Bearer ${currentShop.key}`,
      "Content-Type": "application/json"
    };
    const res = await fetch(`${currentShop.url}/rest/v1/packages?select=*`, { headers, cache: "no-store" });
    if (!res.ok) throw new Error("Supabase Packages API error: " + res.status);
    return await res.json();
  } else {
    const headers = {
      "Authorization": `Bearer ${currentShop.key}`,
      "Content-Type": "application/json"
    };
    const res = await fetch(`${currentShop.url}/api/packages?cache=false`, { headers, cache: "no-store" });
    if (!res.ok) throw new Error("Worker Packages API error: " + res.status);
    return await res.json();
  }
}

async function syncDisneyPackagePurchaseLinks() {
  haptic();
  const syncBtn = document.getElementById("btn-sync-disney-pkg-links");
  const inlineSyncBtn = document.getElementById("btn-sync-disney-pkg-links-inline");

  if (syncBtn) syncBtn.classList.add("spinning");
  if (inlineSyncBtn) inlineSyncBtn.classList.add("spinning");

  showToast("🔄 กำลังซิงค์ข้อมูลลิงก์ซื้อจากส่วนขยาย/ระบบ...", "info");

  try {
    const freshPkgs = await fetchFreshPackagesFromDb();
    if (freshPkgs && Array.isArray(freshPkgs)) {
      rawPackages = freshPkgs;

      const pkgSelect = document.getElementById("disney-wizard-pkg-select");
      const currentVal = pkgSelect ? pkgSelect.value : "";

      // Re-populate package selector options (only sale-enabled packages)
      if (pkgSelect) {
        pkgSelect.innerHTML = `<option value="">-- ออโต้ / ตามสต็อก --</option>`;
        const matchingPkgs = rawPackages.filter(p => (!disneyWizardState.appId || p.app_id === disneyWizardState.appId) && !isPackageSaleDisabled(p));
        matchingPkgs.forEach(p => {
          const opt = document.createElement("option");
          opt.value = p.name;
          opt.textContent = p.name + (p.price ? ` (${p.price}฿)` : "");
          pkgSelect.appendChild(opt);
        });
        if (currentVal && matchingPkgs.some(p => p.name === currentVal)) {
          pkgSelect.value = currentVal;
        }
      }

      // Re-evaluate purchase button UI
      updateDisneyWizardPackagePurchaseUI();

      const selPkg = currentVal ? findDisneyPackageByName(currentVal) : null;
      const link = selPkg ? getDisneyPackagePurchaseLink(selPkg) : null;
      if (link) {
        showToast("✅ ซิงค์สำเร็จ! อัปเดตลิงก์สั่งซื้อพร้อมใช้งาน", "success");
      } else if (currentVal) {
        showToast("ℹ️ ซิงค์สำเร็จ แต่แพ็กเกจนี้ยังไม่มีลิงก์ซื้อ (ตั้งค่าในส่วนขยาย)", "info");
      } else {
        showToast("✅ ซิงค์ข้อมูลแพ็กเกจล่าสุดเรียบร้อยแล้ว", "success");
      }
    }
  } catch (err) {
    console.error("Sync Disney packages error:", err);
    showToast("⚠️ ซิงค์ข้อมูลไม่สำเร็จ: " + err.message, "error");
  } finally {
    setTimeout(() => {
      if (syncBtn) syncBtn.classList.remove("spinning");
      if (inlineSyncBtn) inlineSyncBtn.classList.remove("spinning");
    }, 600);
  }
}

function initDisneyOverlayEventListeners() {
  // Top toolbar button to open wizard
  const btnOpenWizard = document.getElementById("btn-open-disney-wizard");
  if (btnOpenWizard) {
    btnOpenWizard.addEventListener("click", () => openDisneyOverlayWizard());
  }

  // Close modal button
  const btnClose = document.getElementById("btn-close-disney-overlay");
  if (btnClose) {
    btnClose.addEventListener("click", closeDisneyOverlayWizard);
  }

  // Modal backdrop click
  const overlay = document.getElementById("disney-overlay-panel");
  if (overlay) {
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) closeDisneyOverlayWizard();
    });
  }

  // Stepper tabs
  const tab1 = document.getElementById("tab-disney-step-1");
  const tab2 = document.getElementById("tab-disney-step-2");
  if (tab1) tab1.addEventListener("click", () => switchDisneyWizardStep(1));
  if (tab2) tab2.addEventListener("click", () => switchDisneyWizardStep(2));

  // Device select change (shows/hides Smart TV box)
  const deviceSelect = document.getElementById("wizard-bind-device-select");
  if (deviceSelect) {
    deviceSelect.addEventListener("change", updateDisneyTvQuickScriptsVisibility);
  }

  // Package select change (shows purchase link button or empty notice)
  const pkgSelect = document.getElementById("disney-wizard-pkg-select");
  if (pkgSelect) {
    pkgSelect.addEventListener("change", updateDisneyWizardPackagePurchaseUI);
  }

  // Button to open external purchase link
  const btnBuyPkg = document.getElementById("btn-disney-wizard-buy-pkg");
  if (btnBuyPkg) {
    btnBuyPkg.addEventListener("click", handleOpenDisneyPackagePurchaseLink);
  }

  // Buttons to sync package purchase links
  const btnSyncPkgLinks = document.getElementById("btn-sync-disney-pkg-links");
  if (btnSyncPkgLinks) {
    btnSyncPkgLinks.addEventListener("click", syncDisneyPackagePurchaseLinks);
  }
  const btnSyncPkgLinksInline = document.getElementById("btn-sync-disney-pkg-links-inline");
  if (btnSyncPkgLinksInline) {
    btnSyncPkgLinksInline.addEventListener("click", syncDisneyPackagePurchaseLinks);
  }

  // Login Channel Selector (Phone vs Email)
  const loginTypeSelect = document.getElementById("wizard-disney-login-type-select");
  if (loginTypeSelect) {
    loginTypeSelect.value = disneyLoginType || "phone";
    loginTypeSelect.addEventListener("change", () => {
      disneyLoginType = loginTypeSelect.value;
      try {
        localStorage.setItem("disney_login_type", disneyLoginType);
      } catch (e) {}
      updateDisneyGuideEditPanelUI();
      haptic();
      showToast(disneyLoginType === "email" ? "📧 เลือกส่งสคริปต์ทาง E-mail" : "📞 เลือกส่งสคริปต์ทาง เบอร์โทรศัพท์");
    });
  }

  // Quick Stock Fetch button
  const btnQuickFetch = document.getElementById("btn-wizard-quick-stock-fetch");
  if (btnQuickFetch) {
    btnQuickFetch.addEventListener("click", handleDisneyQuickStockFetch);
  }

  // Select Screen in Stock modal button
  const btnOpenStockModal = document.getElementById("btn-wizard-open-stock-modal");
  if (btnOpenStockModal) {
    btnOpenStockModal.addEventListener("click", handleDisneySelectStockScreen);
  }

  // Raw paste textarea
  const rawPaste = document.getElementById("wizard-bind-raw-paste");
  if (rawPaste) {
    rawPaste.addEventListener("input", handleDisneyWizardRawPasteInput);
  }

  // Step 1: Copy Guide script button
  const btnStep1 = document.getElementById("btn-wizard-step1");
  if (btnStep1) {
    btnStep1.addEventListener("click", handleDisneyCopyStep1Guide);
  }

  // Guide script edit controls
  const btnEditGuide = document.getElementById("btn-edit-disney-guide-script");
  if (btnEditGuide) {
    btnEditGuide.addEventListener("click", toggleDisneyGuideScriptEditPanel);
  }
  const btnSaveGuide = document.getElementById("btn-save-disney-guide-script");
  if (btnSaveGuide) {
    btnSaveGuide.addEventListener("click", handleDisneySaveGuideScript);
  }
  const btnResetGuide = document.getElementById("btn-reset-disney-guide-script");
  if (btnResetGuide) {
    btnResetGuide.addEventListener("click", handleDisneyResetGuideScript);
  }

  // OTP Send & Resend buttons
  const btnSendOtp = document.getElementById("btn-wizard-send-otp");
  if (btnSendOtp) {
    btnSendOtp.addEventListener("click", handleDisneySendOtpAction);
  }
  const btnResendOtp = document.getElementById("btn-wizard-resend-otp");
  if (btnResendOtp) {
    btnResendOtp.addEventListener("click", handleDisneyResendOtpAction);
  }

  // OTP script edit controls
  const btnEditOtp = document.getElementById("btn-edit-disney-otp-script");
  if (btnEditOtp) {
    btnEditOtp.addEventListener("click", toggleDisneyOtpScriptEditPanel);
  }
  const btnSaveOtp = document.getElementById("btn-save-disney-otp-script");
  if (btnSaveOtp) {
    btnSaveOtp.addEventListener("click", handleDisneySaveOtpScript);
  }
  const btnResetOtp = document.getElementById("btn-reset-disney-otp-script");
  if (btnResetOtp) {
    btnResetOtp.addEventListener("click", handleDisneyResetOtpScript);
  }

  // Maily.space Mobile Helper controls
  const btnOpenMaily = document.getElementById("btn-open-maily-space");
  if (btnOpenMaily) {
    btnOpenMaily.addEventListener("click", handleOpenMailySpace);
  }
  const btnCopyMailyEmail = document.getElementById("btn-copy-maily-email");
  if (btnCopyMailyEmail) {
    btnCopyMailyEmail.addEventListener("click", handleCopyMailyEmail);
  }
  const btnCopyMailyPin = document.getElementById("btn-copy-maily-pin");
  if (btnCopyMailyPin) {
    btnCopyMailyPin.addEventListener("click", handleCopyMailyPin);
  }
  const btnFetchMailyOtp = document.getElementById("btn-fetch-maily-otp");
  if (btnFetchMailyOtp) {
    btnFetchMailyOtp.addEventListener("click", handleFetchMailyOtp);
  }

  // Smart TV Controls
  const btnTvScript1 = document.getElementById("btn-disney-tv-script-1");
  if (btnTvScript1) {
    btnTvScript1.addEventListener("click", () => handleDisneyCopyTvScript(1));
  }
  const btnTvScript2 = document.getElementById("btn-disney-tv-script-2");
  if (btnTvScript2) {
    btnTvScript2.addEventListener("click", () => handleDisneyCopyTvScript(2));
  }

  const tvCodeInput = document.getElementById("disney-tv-code-input");
  if (tvCodeInput) {
    tvCodeInput.addEventListener("input", (e) => {
      const val = (e.target.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      e.target.value = val;
      const countEl = document.getElementById("disney-tv-code-char-count");
      if (countEl) countEl.textContent = `${val.length}/8`;
    });
  }

  const btnCopyTvCode = document.getElementById("btn-copy-tv-code");
  if (btnCopyTvCode) {
    btnCopyTvCode.addEventListener("click", handleDisneyCopyTvCode);
  }

  const btnOpenTv = document.getElementById("btn-open-disney-tv");
  if (btnOpenTv) {
    btnOpenTv.addEventListener("click", () => {
      window.open("https://www.hotstar.com/th/activate", "_blank");
    });
  }

  const btnClearTv = document.getElementById("btn-clear-tv-code");
  if (btnClearTv) {
    btnClearTv.addEventListener("click", handleDisneyClearTvCode);
  }

  // TV Scripts Edit controls
  const btnEditTv = document.getElementById("btn-edit-disney-tv-scripts");
  if (btnEditTv) {
    btnEditTv.addEventListener("click", toggleDisneyTvScriptEditPanel);
  }
  const btnSaveTv = document.getElementById("btn-save-disney-tv-scripts");
  if (btnSaveTv) {
    btnSaveTv.addEventListener("click", handleDisneySaveTvScripts);
  }
  const btnResetTv = document.getElementById("btn-reset-disney-tv-scripts");
  if (btnResetTv) {
    btnResetTv.addEventListener("click", handleDisneyResetTvScripts);
  }

  // Step 2 Customer Randomize & Quick Days
  const btnRandomName = document.getElementById("btn-disney-wizard-random-name");
  if (btnRandomName) {
    btnRandomName.addEventListener("click", handleDisneyWizardRandomName);
  }

  document.querySelectorAll(".btn-disney-quick-day").forEach(btn => {
    btn.addEventListener("click", () => {
      haptic();
      const days = btn.dataset.days;
      const input = document.getElementById("disney-wizard-days");
      if (input) input.value = days;
      document.querySelectorAll(".btn-disney-quick-day").forEach(b => {
        b.classList.toggle("active", b.dataset.days === days);
        if (b.dataset.days === days) {
          b.style.borderColor = "#34d399";
          b.style.color = "#34d399";
        } else {
          b.style.borderColor = "";
          b.style.color = "";
        }
      });
    });
  });

  // Step 2 Final Complete button
  const btnStep2 = document.getElementById("btn-wizard-step2");
  if (btnStep2) {
    btnStep2.addEventListener("click", handleDisneyCompleteBindingStep2);
  }
}

function openDisneyOverlayWizard(appId = null) {
  haptic();
  loadDisneyScriptsFromAppsDb();

  const disneyApp = appId ? rawApps.find(a => a.id === appId) : getDisneyApp();
  if (disneyApp) {
    disneyWizardState.appId = disneyApp.id;
    disneyWizardState.appName = disneyApp.display_name || disneyApp.name || "Disney+ Hotstar";
  }

  // Populate Package Selector (only sale-enabled packages)
  const pkgSelect = document.getElementById("disney-wizard-pkg-select");
  if (pkgSelect) {
    pkgSelect.innerHTML = `<option value="">-- ออโต้ / ตามสต็อก --</option>`;
    const matchingPkgs = rawPackages.filter(p => (!disneyWizardState.appId || p.app_id === disneyWizardState.appId) && !isPackageSaleDisabled(p));
    matchingPkgs.forEach(p => {
      const opt = document.createElement("option");
      opt.value = p.name;
      opt.textContent = p.name + (p.price ? ` (${p.price}฿)` : '');
      pkgSelect.appendChild(opt);
    });
  }

  // Initialize Package Purchase UI based on current selection
  updateDisneyWizardPackagePurchaseUI();

  // Set Login Channel Selector
  const loginTypeSelect = document.getElementById("wizard-disney-login-type-select");
  if (loginTypeSelect) {
    loginTypeSelect.value = disneyLoginType || "phone";
  }

  // Update step and open modal
  switchDisneyWizardStep(1);
  updateDisneyTvQuickScriptsVisibility();
  updateDisneyGuideEditPanelUI();

  const modal = document.getElementById("disney-overlay-panel");
  if (modal) modal.style.display = "flex";
}

function closeDisneyOverlayWizard() {
  haptic();
  const modal = document.getElementById("disney-overlay-panel");
  if (modal) modal.style.display = "none";
}

function switchDisneyWizardStep(step) {
  haptic();
  currentDisneyWizardStep = step;
  const tab1 = document.getElementById("tab-disney-step-1");
  const tab2 = document.getElementById("tab-disney-step-2");
  const step1 = document.getElementById("disney-wizard-step-1");
  const step2 = document.getElementById("disney-wizard-step-2");

  if (step === 1) {
    if (tab1) {
      tab1.classList.add("active");
      tab1.style.background = "linear-gradient(135deg, #a855f7, #6366f1)";
      tab1.style.color = "#fff";
    }
    if (tab2) {
      tab2.classList.remove("active");
      tab2.style.background = "transparent";
      tab2.style.color = "#94a3b8";
    }
    if (step1) step1.style.display = "flex";
    if (step2) step2.style.display = "none";
  } else {
    if (tab2) {
      tab2.classList.add("active");
      tab2.style.background = "linear-gradient(135deg, #10b981, #059669)";
      tab2.style.color = "#fff";
    }
    if (tab1) {
      tab1.classList.remove("active");
      tab1.style.background = "transparent";
      tab1.style.color = "#94a3b8";
    }
    if (step1) step1.style.display = "none";
    if (step2) step2.style.display = "flex";
  }
}

function updateDisneyTvQuickScriptsVisibility() {
  const deviceSelect = document.getElementById("wizard-bind-device-select");
  const tvCard = document.getElementById("disney-tv-quick-scripts-card");
  const monitorCard = document.getElementById("disney-tv-code-monitor-card");
  const btnScript1 = document.getElementById("btn-disney-tv-script-1");
  const btnScript2 = document.getElementById("btn-disney-tv-script-2");
  const titleEl = document.getElementById("disney-tv-scripts-card-title");
  const btnGrid = document.getElementById("disney-tv-scripts-btn-grid");

  if (!tvCard) return;

  // The quick scripts card is always shown for all devices in Disney+ wizard
  tvCard.style.display = "flex";

  const currentDevice = (deviceSelect ? deviceSelect.value : (disneyWizardState.deviceType || "")) || "";
  const isTv = currentDevice === "สมาร์ททีวี" || currentDevice.toLowerCase().includes("tv") || currentDevice.includes("ทีวี");

  if (isTv) {
    // 📺 Device is Smart TV
    if (monitorCard) monitorCard.style.display = "flex";
    if (btnScript2) btnScript2.style.display = "flex";
    if (btnGrid) btnGrid.style.gridTemplateColumns = "1fr 1fr";
    if (titleEl) {
      titleEl.innerHTML = "<span>📺 สคริปต์ด่วน Smart TV (Disney+):</span>";
    }
    if (btnScript1) {
      btnScript1.innerHTML = "📺 พร้อมเข้า?";
      btnScript1.title = "คลิกเพื่อคัดลอกสคริปต์ขอเลข 8 หลัก";
    }
  } else {
    // 📱 Device is NOT TV (มือถือ, แท็บเล็ต/iPad, คอมพิวเตอร์)
    if (monitorCard) monitorCard.style.display = "none";
    if (btnScript2) btnScript2.style.display = "none";
    if (btnGrid) btnGrid.style.gridTemplateColumns = "1fr";
    if (titleEl) {
      const devLabel = currentDevice || "อุปกรณ์อื่น";
      titleEl.innerHTML = `<span>📱 สคริปต์ด่วน Disney+ (${devLabel}):</span>`;
    }
    if (btnScript1) {
      btnScript1.innerHTML = "📸 ขอภาพหน้าจอเข้าสู่ระบบ";
      btnScript1.title = "คลิกเพื่อคัดลอกสคริปต์ขอภาพหน้าจอเข้าสู่ระบบ";
    }
  }
}

function updateDisneyWizardBadgesUI() {
  const list = document.getElementById("wizard-bind-parsed-list");
  if (!list) return;

  const items = [];
  if (disneyWizardState.phone) {
    items.push(`
      <span class="parsed-badge" style="background: rgba(14, 165, 233, 0.2); border: 1px solid rgba(56, 189, 248, 0.4); color: #38bdf8; font-size: 11px; padding: 3px 8px; border-radius: 6px; cursor: pointer;" title="แตะเพื่อคัดลอกเบอร์" data-copy-val="${escapeHtml(disneyWizardState.phone)}">
        📞 ${escapeHtml(disneyWizardState.phone)}
      </span>
    `);
  }
  if (disneyWizardState.email) {
    items.push(`
      <span class="parsed-badge" style="background: rgba(168, 85, 247, 0.2); border: 1px solid rgba(192, 132, 252, 0.4); color: #c084fc; font-size: 11px; padding: 3px 8px; border-radius: 6px; cursor: pointer;" title="แตะเพื่อคัดลอกอีเมล" data-copy-val="${escapeHtml(disneyWizardState.email)}">
        📧 ${escapeHtml(disneyWizardState.email)}
      </span>
    `);
  }
  if (disneyWizardState.profile) {
    items.push(`
      <span class="parsed-badge" style="background: rgba(52, 211, 153, 0.2); border: 1px solid rgba(52, 211, 153, 0.4); color: #34d399; font-size: 11px; padding: 3px 8px; border-radius: 6px;">
        👤 ${escapeHtml(disneyWizardState.profile)}
      </span>
    `);
  }
  if (disneyWizardState.pin) {
    items.push(`
      <span class="parsed-badge" style="background: rgba(251, 191, 36, 0.2); border: 1px solid rgba(251, 191, 36, 0.4); color: #fbbf24; font-size: 11px; padding: 3px 8px; border-radius: 6px; cursor: pointer;" title="แตะเพื่อคัดลอก PIN จอ" data-copy-val="${escapeHtml(disneyWizardState.pin)}">
        🔒 PIN: ${escapeHtml(disneyWizardState.pin)}
      </span>
    `);
  }
  if (disneyWizardState.pinMail) {
    items.push(`
      <span class="parsed-badge" style="background: rgba(236, 72, 153, 0.2); border: 1px solid rgba(244, 114, 182, 0.45); color: #f472b6; font-size: 11px; padding: 3px 8px; border-radius: 6px; cursor: pointer;" title="แตะเพื่อคัดลอกพินเมล" data-copy-val="${escapeHtml(disneyWizardState.pinMail)}">
        🔑 พินเมล: ${escapeHtml(disneyWizardState.pinMail)}
      </span>
    `);
  }

  // Toggle Maily Pin Button visibility
  const btnCopyMailyPin = document.getElementById("btn-copy-maily-pin");
  if (btnCopyMailyPin) {
    btnCopyMailyPin.style.display = disneyWizardState.pinMail ? "inline-flex" : "none";
  }

  if (items.length > 0) {
    list.style.display = "flex";
    list.style.flexWrap = "wrap";
    list.innerHTML = items.join("");

    // Delegated click to copy badge values
    list.querySelectorAll(".parsed-badge[data-copy-val]").forEach(badge => {
      badge.onclick = (e) => {
        e.stopPropagation();
        const val = badge.dataset.copyVal;
        if (val) {
          copyToClipboard(val);
          showToast(`📋 คัดลอก: ${val}`);
          haptic();
        }
      };
    });
  } else {
    list.style.display = "none";
    list.innerHTML = "";
  }
}

function handleDisneyWizardRawPasteInput() {
  const textarea = document.getElementById("wizard-bind-raw-paste");
  if (!textarea) return;
  const text = textarea.value.trim();
  if (!text) {
    disneyWizardState.phone = "";
    disneyWizardState.email = "";
    disneyWizardState.profile = "";
    disneyWizardState.pin = "";
    disneyWizardState.pinMail = "";
    updateDisneyWizardBadgesUI();
    return;
  }

  // 1. Phone detection (08x, 09x, 06x, 9-10 digits)
  const phoneMatch = text.match(/(?:(?:\+66|0)[689]\d{8}|\b0\d{8,9}\b|\b0\d{1,2}[-\s]?\d{3}[-\s]?\d{4}\b)/);
  if (phoneMatch) {
    disneyWizardState.phone = phoneMatch[0].replace(/[-\s]/g, "");
  }

  // 2. Email detection
  const emailMatch = text.match(/[\w.-]+@[\w.-]+\.[a-zA-Z]{2,}/);
  if (emailMatch) {
    disneyWizardState.email = emailMatch[0].trim();
  }

  // 3. Profile / Screen detection
  const profileMatch = text.match(/(?:จอ|โปรไฟล์|profile|screen)\s*[:#-]?\s*([^\n,]+)/i);
  if (profileMatch) {
    disneyWizardState.profile = profileMatch[1].trim();
  }

  // 4. PIN detection (Profile PIN: 4 digits)
  const pinMatch = text.match(/(?:pinจอ|รหัสจอ|พินจอ|pin|รหัสพิน|พิน)\s*[:#-]?\s*(\d{4})\b/i);
  if (pinMatch) {
    disneyWizardState.pin = pinMatch[1].trim();
  }

  // 5. PIN Mail detection (พินเมล / พินเมลล์ / pinmail / pin mail / mail pin / mailypin / รหัสเมล / maily, or any 6-digit PIN)
  const pinMailMatch = text.match(/(?:พินเมล|พินเมลล์|pin\s*mail|pinmail|mail\s*pin|mailpin|maily\s*pin|mailypin|maily|รหัสเมล|รหัสเมลล์)[:\s\t\-=]*([^\s\n\r,]+)/i) ||
                       text.match(/(?:pin|พิน|code|รหัส)?\s*[:#-]?\s*(\b\d{6}\b)/i);
  if (pinMailMatch) {
    disneyWizardState.pinMail = (pinMailMatch[1] || pinMailMatch[0]).replace(/\D/g, "").slice(0, 6);
  } else {
    disneyWizardState.pinMail = "";
  }

  // Auto-detect login channel:
  // If email is present and NO phone is detected -> auto select email
  // If phone is detected -> default to phone
  const loginTypeSelect = document.getElementById("wizard-disney-login-type-select");
  if (loginTypeSelect) {
    if (disneyWizardState.email && !disneyWizardState.phone) {
      disneyLoginType = "email";
      loginTypeSelect.value = "email";
    } else if (disneyWizardState.phone) {
      disneyLoginType = "phone";
      loginTypeSelect.value = "phone";
    }
    try { localStorage.setItem("disney_login_type", disneyLoginType); } catch (e) {}
    updateDisneyGuideEditPanelUI();
  }

  updateDisneyWizardBadgesUI();
}

function handleDisneyQuickStockFetch() {
  haptic();
  // Look for available Disney accounts in rawAccounts
  const availableDisneyAccounts = rawAccounts.filter(a => 
    (a.app_name || '').toLowerCase().includes("disney") && a.status === "available"
  );

  if (!availableDisneyAccounts.length) {
    showToast("⚠️ ไม่พบบัญชี Disney+ ที่ว่างอยู่ในสต็อกขณะนี้", "warning");
    return;
  }

  // Pick first available screen
  const acc = availableDisneyAccounts[0];
  disneyWizardState.accountId = acc.id;
  disneyWizardState.targetAcc = acc;
  disneyWizardState.email = acc.email || "";
  disneyWizardState.password = acc.password || "";
  disneyWizardState.profile = acc.profile_name || "จอ 1";
  disneyWizardState.pin = acc.pin_code || "";
  disneyWizardState.screenId = acc.display_id || acc.id;
  disneyWizardState.pkgName = acc.package_name || "";

  // Check phone from email or supplier notes if any
  const phoneMatch = (acc.email || '').match(/(?:(?:\+66|0)[689]\d{8}|\b0\d{8,9}\b)/);
  if (phoneMatch) {
    disneyWizardState.phone = phoneMatch[0];
  } else {
    disneyWizardState.phone = "";
  }

  // Check pinMail from raw_account_data or notes if any
  const pinMailMatch = (acc.raw_account_data || acc.notes || '').match(/(?:พินเมล|พินเมลล์|pin\s*mail|pinmail)[:\s\t\-=]*([^\s\n\r,]+)/i);
  disneyWizardState.pinMail = pinMailMatch ? pinMailMatch[1].trim() : "";

  // Fill raw paste textarea
  const textarea = document.getElementById("wizard-bind-raw-paste");
  if (textarea) {
    let rawText = `อีเมล: ${acc.email}\nรหัสผ่าน: ${acc.password}\nจอ: ${acc.profile_name || 'จอ 1'}`;
    if (acc.pin_code) rawText += `\nPIN: ${acc.pin_code}`;
    if (disneyWizardState.pinMail) rawText += `\nพินเมล: ${disneyWizardState.pinMail}`;
    if (disneyWizardState.phone) rawText += `\nเบอร์: ${disneyWizardState.phone}`;
    textarea.value = rawText;
  }

  // Auto-detect login channel
  const loginTypeSelect = document.getElementById("wizard-disney-login-type-select");
  if (loginTypeSelect) {
    if (disneyWizardState.email && !disneyWizardState.phone) {
      disneyLoginType = "email";
      loginTypeSelect.value = "email";
    } else if (disneyWizardState.phone) {
      disneyLoginType = "phone";
      loginTypeSelect.value = "phone";
    }
    try { localStorage.setItem("disney_login_type", disneyLoginType); } catch (e) {}
    updateDisneyGuideEditPanelUI();
  }

  // Pre-fill Step 2 values
  const pkgSelect = document.getElementById("disney-wizard-pkg-select");
  if (pkgSelect && acc.package_name) {
    pkgSelect.value = acc.package_name;
  }
  updateDisneyWizardPackagePurchaseUI();

  updateDisneyWizardBadgesUI();
  showToast(`⚡ ดึงสต็อกว่างสำเร็จ: ${acc.email} (${acc.profile_name || 'จอว่าง'})`);
}

function handleDisneySelectStockScreen() {
  haptic();
  const availableDisneyAccounts = rawAccounts.filter(a => 
    (a.app_name || '').toLowerCase().includes("disney") && a.status === "available"
  );

  if (!availableDisneyAccounts.length) {
    showToast("⚠️ ไม่พบจอ Disney+ ที่ว่างอยู่ในสต็อก", "warning");
    return;
  }

  let promptText = "🎬 เลือกหมายเลขจอที่ต้องการดึงข้อมูล:\n";
  availableDisneyAccounts.slice(0, 15).forEach((a, idx) => {
    promptText += `${idx + 1}. ${a.email} [${a.profile_name || 'จอว่าง'}] (ID: ${a.display_id || a.id})\n`;
  });
  promptText += "\nพิมพ์หมายเลข (1-" + Math.min(15, availableDisneyAccounts.length) + "):";

  const choice = prompt(promptText, "1");
  if (!choice) return;
  const num = parseInt(choice, 10);
  if (isNaN(num) || num < 1 || num > availableDisneyAccounts.length) {
    showToast("⚠️ หมายเลขไม่ถูกต้อง", "warning");
    return;
  }

  const acc = availableDisneyAccounts[num - 1];
  disneyWizardState.accountId = acc.id;
  disneyWizardState.targetAcc = acc;
  disneyWizardState.email = acc.email || "";
  disneyWizardState.password = acc.password || "";
  disneyWizardState.profile = acc.profile_name || "จอ 1";
  disneyWizardState.pin = acc.pin_code || "";
  disneyWizardState.screenId = acc.display_id || acc.id;
  disneyWizardState.pkgName = acc.package_name || "";

  const phoneMatch = (acc.email || '').match(/(?:(?:\+66|0)[689]\d{8}|\b0\d{8,9}\b)/);
  disneyWizardState.phone = phoneMatch ? phoneMatch[0] : "";

  const selPinMailMatch = (acc.raw_account_data || acc.notes || '').match(/(?:พินเมล|พินเมลล์|pin\s*mail|pinmail)[:\s\t\-=]*([^\s\n\r,]+)/i);
  disneyWizardState.pinMail = selPinMailMatch ? selPinMailMatch[1].trim() : "";

  const textarea = document.getElementById("wizard-bind-raw-paste");
  if (textarea) {
    let rawText = `อีเมล: ${acc.email}\nรหัสผ่าน: ${acc.password}\nจอ: ${acc.profile_name || 'จอ 1'}`;
    if (acc.pin_code) rawText += `\nPIN: ${acc.pin_code}`;
    if (disneyWizardState.pinMail) rawText += `\nพินเมล: ${disneyWizardState.pinMail}`;
    if (disneyWizardState.phone) rawText += `\nเบอร์: ${disneyWizardState.phone}`;
    textarea.value = rawText;
  }

  const loginTypeSelect = document.getElementById("wizard-disney-login-type-select");
  if (loginTypeSelect) {
    if (disneyWizardState.email && !disneyWizardState.phone) {
      disneyLoginType = "email";
      loginTypeSelect.value = "email";
    } else if (disneyWizardState.phone) {
      disneyLoginType = "phone";
      loginTypeSelect.value = "phone";
    }
    try { localStorage.setItem("disney_login_type", disneyLoginType); } catch (e) {}
    updateDisneyGuideEditPanelUI();
  }

  const pkgSelect = document.getElementById("disney-wizard-pkg-select");
  if (pkgSelect && acc.package_name) {
    pkgSelect.value = acc.package_name;
  }
  updateDisneyWizardPackagePurchaseUI();

  updateDisneyWizardBadgesUI();
  showToast(`✅ เลือกจอสำเร็จ: ${acc.email} [${acc.profile_name || 'จอว่าง'}]`);
}

async function handleDisneyCopyStep1Guide() {
  haptic();
  const loginTypeSelect = document.getElementById("wizard-disney-login-type-select");
  const currentType = loginTypeSelect ? loginTypeSelect.value : (disneyLoginType || "phone");

  const tpl = (currentType === "email")
    ? (disneyGuideScriptEmailTemplate || DEFAULT_DISNEY_GUIDE_EMAIL_SCRIPT)
    : (disneyGuideScriptPhoneTemplate || DEFAULT_DISNEY_GUIDE_PHONE_SCRIPT);

  let scriptText = tpl
    .replace(/\{phone\}/g, disneyWizardState.phone || '-')
    .replace(/\{email\}/g, disneyWizardState.email || '-');

  const loginIdentifier = (currentType === "email")
    ? (disneyWizardState.email || '')
    : (disneyWizardState.phone || disneyWizardState.email || '');

  if (loginIdentifier) {
    scriptText = `${loginIdentifier}\n\n${scriptText}`;
  }

  await copyToClipboard(scriptText);

  const btn = document.getElementById("btn-wizard-step1");
  if (btn) {
    const origHtml = btn.innerHTML;
    btn.innerHTML = `<span>✅</span><span>คัดลอกคู่มือขอ OTP แล้ว!</span>`;
    setTimeout(() => { btn.innerHTML = origHtml; }, 1600);
  }

  showToast(`📋 คัดลอกคู่มือขอ OTP (${currentType === 'email' ? 'อีเมล' : 'เบอร์โทรศัพท์'}) เรียบร้อยแล้ว!`);
}

async function handleDisneySendOtpAction() {
  haptic();
  const input = document.getElementById("wizard-bind-otp");
  const otpVal = (input ? input.value : "").trim();
  if (!otpVal) {
    showToast("⚠️ กรุณากรอกรหัส OTP ก่อนคัดลอกส่งให้ลูกค้า", "warning");
    if (input) input.focus();
    return;
  }

  const script = (disneyOtpScriptTemplate || DEFAULT_DISNEY_OTP_SCRIPT).replace(/\{otp\}/g, otpVal);
  await copyToClipboard(script);

  const btn = document.getElementById("btn-wizard-send-otp");
  if (btn) {
    const origHtml = btn.innerHTML;
    btn.innerHTML = `<span>✅</span><span>คัดลอก OTP แล้ว!</span>`;
    setTimeout(() => { btn.innerHTML = origHtml; }, 1500);
  }

  showToast(`🔐 คัดลอกรหัส OTP: ${otpVal} พร้อมสคริปต์เรียบร้อย!`);
}

async function handleDisneyResendOtpAction() {
  haptic();
  const script = `ถ้ายังไม่ใช่หรือรหัสหมดอายุ กดส่งใหม่อีกครั้งทาง "อีเมล" (ย้ำว่า "อีเมล" เท่านั้น) แล้วทักบอกแอดมินว่า "ขอใหม่" ได้เลยครับ ⚡️`;
  await copyToClipboard(script);
  showToast("🔄 คัดลอกสคริปต์ขอ OTP ใหม่อีกครั้งแล้ว!");
}

async function handleOpenMailySpace() {
  haptic();
  const email = (disneyWizardState.email || "").trim();
  const pin = (disneyWizardState.pinMail || "").trim();

  if (email) {
    await copyToClipboard(email);
    showToast(`📋 คัดลอกอีเมล (${email}) แล้ว! กำลังเปิด Maily.space...`);
  } else {
    showToast("🌐 กำลังเปิด Maily.space...");
  }

  const mailyUrl = `https://maily.space/mailbox${email ? `#email=${encodeURIComponent(email)}` : ''}${pin ? `&pin=${encodeURIComponent(pin)}` : ''}&autoRefresh=true`;
  window.open(mailyUrl, "_blank");
}

async function handleCopyMailyEmail() {
  haptic();
  const email = (disneyWizardState.email || "").trim();
  if (!email) {
    showToast("⚠️ ยังไม่มีอีเมลให้คัดลอก (กรุณาวางหรือเลือกจอก่อน)", "warning");
    return;
  }
  await copyToClipboard(email);
  showToast(`📋 คัดลอกอีเมล: ${email}`);
}

async function handleCopyMailyPin() {
  haptic();
  const pin = (disneyWizardState.pinMail || "").trim();
  if (!pin) {
    showToast("⚠️ ไม่มีพินเมล", "warning");
    return;
  }
  await copyToClipboard(pin);
  showToast(`🔑 คัดลอกพินเมล: ${pin}`);
}

function extractDisneyOtpFromText(rawText) {
  if (!rawText) return null;

  // 1. Clean the text thoroughly:
  // - Strip all URLs (http/https) so tracking links, Amazon SES IDs (-000000), and query params are never matched
  // - Strip HTML tags & entities
  // - Strip email addresses and message IDs (<...>)
  // - Strip UUIDs / long hex IDs
  let clean = rawText
    .replace(/https?:\/\/[^\s"'<>\)]+/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/[\u00a0\r\n\t]/g, " ")
    .replace(/[’‘`]/g, "'")
    .replace(/[\w.-]+@[\w.-]+/g, " ")
    .replace(/[a-f0-9]{8,}(?:-[a-f0-9]{4,})+/gi, " ");

  // 2. MyDisney 6-digit near OTP keywords:
  // English: "Here’s your one-time passcode for Disney+ ... 122650"
  // Thai: "รหัสผ่านแบบใช้ครั้งเดียวของคุณสำหรับ Disney+ ... 122650"
  const myDisney6 = clean.match(/(?:รหัสผ่านแบบใช้ครั้งเดียว|one-time passcode|your passcode|passcode|รหัสยืนยัน)[\s\S]{0,350}?(?<![0-9a-zA-Z])([0-9]{6})(?![0-9a-zA-Z])/i);
  if (myDisney6) {
    const candidate = myDisney6[1];
    if (candidate !== "000000" && !/^(\d)\1{5}$/.test(candidate)) {
      return candidate;
    }
  }

  // 3. Explicit 4-digit (legacy Disney / Hotstar)
  const explicit4 = clean.match(/(?:รหัสผ่านแบบใช้ครั้งเดียว|one-time passcode|your passcode|passcode|รหัสยืนยัน|otp)[\s:]*([0-9]{4})\b/i);
  if (explicit4) {
    const candidate = explicit4[1];
    if (candidate !== "0000" && !/^(\d)\1{3}$/.test(candidate)) {
      return candidate;
    }
  }

  // 4. Standalone 6-digit number IF passcode context exists in the text (and not pure login notification)
  const hasPasscodeContext = /(?:รหัสผ่าน|ยืนยัน|passcode|code|otp|verify|one-time)/i.test(clean);
  const isPureNotification = /(?:เราพบการเข้าสู่ระบบใหม่|พบการเข้าสู่ระบบ|new sign-in|new login|sign-in alert|ยินดีต้อนรับ|welcome to)/i.test(clean) && !hasPasscodeContext;

  if (hasPasscodeContext && !isPureNotification) {
    const all6 = clean.match(/(?<![0-9a-zA-Z])([0-9]{6})(?![0-9a-zA-Z])/g);
    if (all6 && all6.length > 0) {
      for (const num of all6) {
        if (num !== "000000" && !/^(\d)\1{5}$/.test(num)) {
          return num;
        }
      }
    }
  }

  return null;
}

async function handleFetchMailyOtp() {
  haptic();
  const email = (disneyWizardState.email || "").trim();
  if (!email || !email.includes("@")) {
    showToast("⚠️ กรุณาวางหรือเลือกอีเมล Disney+ ก่อนดึง OTP", "warning");
    return;
  }

  const parts = email.split("@");
  const accountName = parts[0].trim();
  const domainId = parts[1].replace(/\./g, "").trim();
  const pinMail = (disneyWizardState.pinMail || "").trim();

  const btnFetch = document.getElementById("btn-fetch-maily-otp");
  if (btnFetch) {
    btnFetch.disabled = true;
    btnFetch.innerHTML = `<span>⏳ กำลังดึง...</span>`;
  }

  try {
    const headers = {};
    if (pinMail) {
      headers["X-Mailbox-Pin"] = pinMail;
    }

    const apiUrl = `https://api.maily.space/mail/public/mails?size=10&accountName=${encodeURIComponent(accountName)}&domainId=${encodeURIComponent(domainId)}`;
    const res = await fetch(apiUrl, { headers });

    if (!res.ok) {
      if (res.status === 403) {
        showToast("🔒 โดเมนต้องการพินเมล กรุณาระบุพินเมล หรือเปิดเว็บ Maily.space", "warning");
      } else if (res.status === 404) {
        showToast("⚠️ ไม่พบบัญชีเมลนี้ หรือยังไม่มีข้อความเข้าใน Maily.space", "warning");
      } else {
        showToast(`⚠️ เซิร์ฟเวอร์ Maily: ${res.statusText}`, "warning");
      }
      return;
    }

    const json = await res.json();
    const mails = json?.data?.mails || [];

    if (!mails.length) {
      showToast("📭 ยังไม่มีอีเมลเข้าในกล่องจดหมาย Maily.space", "warning");
      return;
    }

    let foundOtp = null;
    for (const mail of mails) {
      const from = (mail.from || "").toLowerCase();
      const subject = (mail.subject || "").toLowerCase();
      const snippet = (mail.snippet || "").toLowerCase();

      const isDisney = from.includes("disney") || subject.includes("disney") || subject.includes("mydisney") || snippet.includes("disney") || snippet.includes("mydisney");
      if (!isDisney) continue;

      // Filter out login alert notifications (e.g. "เราพบการเข้าสู่ระบบใหม่", "New sign-in to Disney+") which never have OTP codes
      const isLoginNotification = subject.includes("เราพบการเข้าสู่ระบบใหม่") || 
                                  subject.includes("พบการเข้าสู่ระบบ") || 
                                  subject.includes("new sign-in") || 
                                  subject.includes("new login") || 
                                  subject.includes("sign-in alert") || 
                                  subject.includes("ยินดีต้อนรับ") || 
                                  subject.includes("welcome to");
      if (isLoginNotification) continue;

      // Check subject + snippet
      foundOtp = extractDisneyOtpFromText((mail.subject || "") + " " + (mail.snippet || ""));

      // Fetch detail if needed
      if (!foundOtp && mail.id) {
        try {
          const detailUrl = `https://api.maily.space/mail/public/mails/${mail.id}?accountName=${encodeURIComponent(accountName)}&domainId=${encodeURIComponent(domainId)}&size=1`;
          const detailRes = await fetch(detailUrl, { headers });
          if (detailRes.ok) {
            const detailJson = await detailRes.json();
            const detailData = detailJson?.data;
            const fullText = (detailData?.text || "") + " " + (detailData?.html || "");
            foundOtp = extractDisneyOtpFromText(fullText);
          }
        } catch (e) {}
      }

      if (foundOtp) break;
    }

    if (foundOtp) {
      const otpInput = document.getElementById("wizard-bind-otp");
      if (otpInput) {
        otpInput.value = foundOtp;
      }
      showToast(`🎉 ดึงรหัส OTP สำเร็จ: ${foundOtp} (กรอกลงช่องแล้ว!)`);
      haptic();
    } else {
      showToast("⏳ ยังไม่พบอีเมล OTP ของ Disney+ ในกล่องจดหมาย ลองใหม่อีกครั้ง หรือเปิดดูใน Maily.space", "warning");
    }
  } catch (err) {
    console.warn("Direct Maily fetch error:", err);
    showToast(`⚠️ ดึงผ่าน API ไม่สำเร็จ กรุณากด 'เปิดเว็บ Maily.space'`, "warning");
  } finally {
    if (btnFetch) {
      btnFetch.disabled = false;
      btnFetch.innerHTML = `<span>⚡ ดึง OTP อัตโนมัติ</span>`;
    }
  }
}

async function handleDisneyCopyTvScript(num) {
  haptic();
  const deviceSelect = document.getElementById("wizard-bind-device-select");
  const currentDevice = (deviceSelect ? deviceSelect.value : (disneyWizardState.deviceType || "")) || "";
  const isTv = currentDevice === "สมาร์ททีวี" || currentDevice.toLowerCase().includes("tv") || currentDevice.includes("ทีวี");

  let script = "";
  if (isTv) {
    script = (num === 2)
      ? (disneyTvScript2Template || DEFAULT_DISNEY_TV_SCRIPT_2)
      : (disneyTvScript1Template || DEFAULT_DISNEY_TV_SCRIPT_1);
  } else {
    script = disneyNonTvScriptTemplate || DEFAULT_DISNEY_NON_TV_SCRIPT;
  }

  await copyToClipboard(script);

  const btnScript1 = document.getElementById("btn-disney-tv-script-1");
  const btnScript2 = document.getElementById("btn-disney-tv-script-2");
  const targetBtn = (num === 2) ? btnScript2 : btnScript1;

  if (targetBtn) {
    const origHtml = targetBtn.innerHTML;
    targetBtn.innerHTML = `<span>✅ คัดลอกแล้ว!</span>`;
    setTimeout(() => { targetBtn.innerHTML = origHtml; }, 1400);
  }

  if (isTv) {
    showToast(`📺 คัดลอกสคริปต์ TV ${num} เรียบร้อยแล้ว!`);
  } else {
    showToast(`📸 คัดลอกสคริปต์ขอภาพหน้าจอ Disney+ (${currentDevice || 'อุปกรณ์อื่น'}) เรียบร้อยแล้ว!`);
  }
}

async function handleDisneyCopyTvCode() {
  haptic();
  const input = document.getElementById("disney-tv-code-input");
  const code = (input ? input.value : "").trim();
  if (!code) {
    showToast("⚠️ ไม่มีรหัสทีวีให้คัดลอก", "warning");
    return;
  }
  await copyToClipboard(code);
  showToast(`📋 คัดลอกรหัสทีวี 8 หลัก: ${code}`);
}

function handleDisneyClearTvCode() {
  haptic();
  const input = document.getElementById("disney-tv-code-input");
  if (input) input.value = "";
  const countEl = document.getElementById("disney-tv-code-char-count");
  if (countEl) countEl.textContent = "0/8";
  showToast("🔄 เคลียร์รหัสทีวีแล้ว");
}

function updateDisneyGuideEditPanelUI() {
  const titleEl = document.getElementById("disney-guide-script-edit-title");
  const textarea = document.getElementById("disney-guide-script-textarea");
  if (!titleEl || !textarea) return;

  if (disneyLoginType === "email") {
    titleEl.textContent = "✏️ แก้ไขสคริปต์คู่มือขอ OTP (สำหรับ E-mail):";
    textarea.value = disneyGuideScriptEmailTemplate || DEFAULT_DISNEY_GUIDE_EMAIL_SCRIPT;
  } else {
    titleEl.textContent = "✏️ แก้ไขสคริปต์คู่มือขอ OTP (สำหรับเบอร์โทรศัพท์):";
    textarea.value = disneyGuideScriptPhoneTemplate || DEFAULT_DISNEY_GUIDE_PHONE_SCRIPT;
  }
}

function toggleDisneyGuideScriptEditPanel() {
  haptic();
  const panel = document.getElementById("disney-guide-script-edit-panel");
  if (!panel) return;
  const isHidden = panel.style.display === "none" || !panel.style.display;
  panel.style.display = isHidden ? "block" : "none";
  if (isHidden) {
    updateDisneyGuideEditPanelUI();
  }
}

function handleDisneySaveGuideScript() {
  haptic();
  const textarea = document.getElementById("disney-guide-script-textarea");
  if (!textarea) return;
  const val = textarea.value.trim();
  if (!val) {
    showToast("⚠️ ข้อความสคริปต์ว่างเปล่า", "warning");
    return;
  }

  if (disneyLoginType === "email") {
    disneyGuideScriptEmailTemplate = val;
    try { localStorage.setItem("disneyGuideScriptEmailTemplate", val); } catch (e) {}
  } else {
    disneyGuideScriptPhoneTemplate = val;
    try { localStorage.setItem("disneyGuideScriptPhoneTemplate", val); } catch (e) {}
  }

  syncDisneyScriptsToSupabase((synced) => {
    showToast(synced ? "💾 บันทึกและซิงค์สคริปต์คู่มือแล้ว!" : "💾 บันทึกสคริปต์คู่มือลงเครื่องแล้ว!");
  });

  const panel = document.getElementById("disney-guide-script-edit-panel");
  if (panel) panel.style.display = "none";
}

function handleDisneyResetGuideScript() {
  haptic();
  const textarea = document.getElementById("disney-guide-script-textarea");
  if (disneyLoginType === "email") {
    disneyGuideScriptEmailTemplate = DEFAULT_DISNEY_GUIDE_EMAIL_SCRIPT;
    try { localStorage.removeItem("disneyGuideScriptEmailTemplate"); } catch (e) {}
    if (textarea) textarea.value = DEFAULT_DISNEY_GUIDE_EMAIL_SCRIPT;
  } else {
    disneyGuideScriptPhoneTemplate = DEFAULT_DISNEY_GUIDE_PHONE_SCRIPT;
    try { localStorage.removeItem("disneyGuideScriptPhoneTemplate"); } catch (e) {}
    if (textarea) textarea.value = DEFAULT_DISNEY_GUIDE_PHONE_SCRIPT;
  }
  syncDisneyScriptsToSupabase(() => {
    showToast("🔄 คืนค่าสคริปต์คู่มือเป็นค่าเริ่มต้นแล้ว");
  });
}

function toggleDisneyOtpScriptEditPanel() {
  haptic();
  const panel = document.getElementById("disney-otp-script-edit-panel");
  const textarea = document.getElementById("disney-otp-script-textarea");
  if (!panel) return;
  const isHidden = panel.style.display === "none" || !panel.style.display;
  panel.style.display = isHidden ? "block" : "none";
  if (isHidden && textarea) {
    textarea.value = disneyOtpScriptTemplate || DEFAULT_DISNEY_OTP_SCRIPT;
  }
}

function handleDisneySaveOtpScript() {
  haptic();
  const textarea = document.getElementById("disney-otp-script-textarea");
  if (!textarea) return;
  const val = textarea.value.trim();
  if (!val) return;
  disneyOtpScriptTemplate = val;
  try { localStorage.setItem("disneyOtpScriptTemplate", val); } catch (e) {}
  syncDisneyScriptsToSupabase((synced) => {
    showToast(synced ? "💾 บันทึกและซิงค์สคริปต์ OTP แล้ว!" : "💾 บันทึกสคริปต์ OTP แล้ว!");
  });
  const panel = document.getElementById("disney-otp-script-edit-panel");
  if (panel) panel.style.display = "none";
}

function handleDisneyResetOtpScript() {
  haptic();
  disneyOtpScriptTemplate = DEFAULT_DISNEY_OTP_SCRIPT;
  try { localStorage.removeItem("disneyOtpScriptTemplate"); } catch (e) {}
  const textarea = document.getElementById("disney-otp-script-textarea");
  if (textarea) textarea.value = DEFAULT_DISNEY_OTP_SCRIPT;
  syncDisneyScriptsToSupabase(() => {
    showToast("🔄 คืนค่าสคริปต์ OTP เป็นค่าเริ่มต้นแล้ว");
  });
}

function toggleDisneyTvScriptEditPanel() {
  haptic();
  const panel = document.getElementById("disney-tv-scripts-edit-panel");
  const t1 = document.getElementById("disney-tv-script-1-textarea");
  const t2 = document.getElementById("disney-tv-script-2-textarea");
  const tNon = document.getElementById("disney-non-tv-script-textarea");
  if (!panel) return;
  const isHidden = panel.style.display === "none" || !panel.style.display;
  panel.style.display = isHidden ? "block" : "none";
  if (isHidden) {
    if (t1) t1.value = disneyTvScript1Template || DEFAULT_DISNEY_TV_SCRIPT_1;
    if (t2) t2.value = disneyTvScript2Template || DEFAULT_DISNEY_TV_SCRIPT_2;
    if (tNon) tNon.value = disneyNonTvScriptTemplate || DEFAULT_DISNEY_NON_TV_SCRIPT;
  }
}

function handleDisneySaveTvScripts() {
  haptic();
  const t1 = document.getElementById("disney-tv-script-1-textarea");
  const t2 = document.getElementById("disney-tv-script-2-textarea");
  const tNon = document.getElementById("disney-non-tv-script-textarea");
  if (t1 && t1.value.trim()) {
    disneyTvScript1Template = t1.value.trim();
    try { localStorage.setItem("disneyTvScript1Template", disneyTvScript1Template); } catch (e) {}
  }
  if (t2 && t2.value.trim()) {
    disneyTvScript2Template = t2.value.trim();
    try { localStorage.setItem("disneyTvScript2Template", disneyTvScript2Template); } catch (e) {}
  }
  if (tNon && tNon.value.trim()) {
    disneyNonTvScriptTemplate = tNon.value.trim();
    try { localStorage.setItem("disneyNonTvScriptTemplate", disneyNonTvScriptTemplate); } catch (e) {}
  }
  syncDisneyScriptsToSupabase((synced) => {
    showToast(synced ? "💾 บันทึกและซิงค์สคริปต์ Smart TV แล้ว!" : "💾 บันทึกสคริปต์ Smart TV แล้ว!");
  });
  const panel = document.getElementById("disney-tv-scripts-edit-panel");
  if (panel) panel.style.display = "none";
}

function handleDisneyResetTvScripts() {
  haptic();
  disneyTvScript1Template = DEFAULT_DISNEY_TV_SCRIPT_1;
  disneyTvScript2Template = DEFAULT_DISNEY_TV_SCRIPT_2;
  disneyNonTvScriptTemplate = DEFAULT_DISNEY_NON_TV_SCRIPT;
  try {
    localStorage.removeItem("disneyTvScript1Template");
    localStorage.removeItem("disneyTvScript2Template");
    localStorage.removeItem("disneyNonTvScriptTemplate");
  } catch (e) {}
  const t1 = document.getElementById("disney-tv-script-1-textarea");
  const t2 = document.getElementById("disney-tv-script-2-textarea");
  const tNon = document.getElementById("disney-non-tv-script-textarea");
  if (t1) t1.value = DEFAULT_DISNEY_TV_SCRIPT_1;
  if (t2) t2.value = DEFAULT_DISNEY_TV_SCRIPT_2;
  if (tNon) tNon.value = DEFAULT_DISNEY_NON_TV_SCRIPT;
  syncDisneyScriptsToSupabase(() => {
    showToast("🔄 คืนค่าสคริปต์ Smart TV เป็นค่าเริ่มต้นแล้ว");
  });
}

function handleDisneyWizardRandomName() {
  haptic();
  const newName = generateUniqueCustomerName(18);
  const nameInput = document.getElementById("disney-wizard-cust-name");
  if (nameInput) {
    nameInput.value = newName;
  }
  showToast(`🎲 สุ่มชื่อลูกค้าใหม่ 18 หลัก: ${newName}`);
}

async function handleDisneyCompleteBindingStep2() {
  haptic();
  const nameInput = document.getElementById("disney-wizard-cust-name");
  let customerName = (nameInput ? nameInput.value : "").trim().toUpperCase();
  if (!customerName) {
    customerName = generateUniqueCustomerName(18);
    if (nameInput) nameInput.value = customerName;
  }

  const days = parseInt(document.getElementById("disney-wizard-days")?.value, 10) || 30;
  const device = document.getElementById("wizard-bind-device-select")?.value || "สมาร์ททีวี";
  const pkgName = document.getElementById("disney-wizard-pkg-select")?.value || disneyWizardState.pkgName || "Disney+ Hotstar";

  // Calculate expiry date: Day 1 begins today, expires at (days - 1) days 23:59:00
  const expiryDateObj = new Date();
  expiryDateObj.setDate(expiryDateObj.getDate() + Math.max(0, days - 1));
  expiryDateObj.setHours(23, 59, 0, 0);

  const context = {
    accountId: disneyWizardState.accountId,
    appName: disneyWizardState.appName || "Disney+ Hotstar",
    appId: disneyWizardState.appId,
    email: disneyWizardState.email || "-",
    password: disneyWizardState.password || "-",
    screenName: disneyWizardState.profile || "จอ 1",
    pinTxt: disneyWizardState.pin ? `🔒 PIN: ${disneyWizardState.pin}` : "🔓 ไม่มี PIN",
    pinCode: disneyWizardState.pin || "",
    screenId: disneyWizardState.screenId || "",
    pkgName: pkgName,
    deviceType: device,
    targetAcc: disneyWizardState.targetAcc
  };

  const deliveryScript = buildUnifiedHandoverText(customerName, context, days, expiryDateObj, device);
  await copyToClipboard(deliveryScript);

  // If we have an account in stock, save binding into database
  if (disneyWizardState.accountId) {
    try {
      const formattedExpiry = expiryDateObj.toISOString();
      const rawAccountData = `📧 อีเมล: ${context.email}\n🔑 รหัสผ่าน: ${context.password}\n👤 หน้าจอ: ${context.screenName}${context.pinCode ? `\n🔒 รหัส PIN: ${context.pinCode}` : ''}`;
      
      const bindingPayload = {
        customer_name: customerName,
        chat_url: "https://chat.line.biz/",
        app_name: context.appName,
        package_name: context.pkgName,
        days: days,
        expiry_date: formattedExpiry,
        device_type: device,
        raw_account_data: rawAccountData,
        account_id: disneyWizardState.accountId,
        price_paid: 0,
        reverted: false
      };

      if (disneyWizardState.targetAcc) {
        if (disneyWizardState.targetAcc.supplier_order_id) {
          bindingPayload.supplier_order_id = disneyWizardState.targetAcc.supplier_order_id;
        }
        if (disneyWizardState.targetAcc.supplier_url) {
          bindingPayload.supplier_url = disneyWizardState.targetAcc.supplier_url;
        }
      }

      await insertDatabase("customer_bindings", bindingPayload);
      const existingAcc = (disneyWizardState.accountId ? allAccountsList.find(a => String(a.id) === String(disneyWizardState.accountId)) : null) || disneyWizardState.targetAcc;
      const accPatch = {
        status: "used",
        customer_id: customerName,
        sold_at: new Date().toISOString()
      };
      if (!existingAcc?.expiry_date) {
        accPatch.expiry_date = formattedExpiry;
      }
      await patchDatabase("accounts", disneyWizardState.accountId, accPatch);

      closeDisneyOverlayWizard();
      showToast(`🎉 ผูกสิทธิ์คุณ ${customerName} สำเร็จ & คัดลอกสคริปต์ส่งมอบแล้ว!`);
      await loadData(true);
      return;
    } catch (err) {
      console.warn("Database binding save warning:", err);
    }
  }

  closeDisneyOverlayWizard();
  showToast(`📋 คัดลอกสคริปต์ส่งมอบ Disney+ (${customerName}) เรียบร้อยแล้ว!`);
}

// ============================================================================
// 🛠️ RESOLVE BROKEN ACCOUNT MODAL (WITH QUICK-PASTE & STATUS RECOVERY)
// ============================================================================

function handleToggleGroupBroken(email, appId, isBroken) {
  haptic();
  if (!email) return;

  if (isBroken) {
    openResolveBrokenModal(email, appId);
  } else {
    if (confirm(`คุณต้องการติดสถานะ 'มีปัญหา' สำหรับบัญชี ${email} ใช่หรือไม่?\n\n(ทุกจอในกลุ่มนี้จะถูกปรับเป็นสถานะ 'มีปัญหา')`)) {
      markGroupBrokenInDb(email, appId);
    }
  }
}

async function markGroupBrokenInDb(email, appId) {
  try {
    showToast(`⏳ กำลังเปลี่ยนสถานะบัญชี ${email} เป็น 'มีปัญหา'...`);
    const targetAccounts = allAccountsList.filter(a =>
      (a.email || '').trim().toLowerCase() === email.trim().toLowerCase() &&
      (!appId || a.app_id === appId)
    );

    if (!targetAccounts.length) {
      showToast("⚠️ ไม่พบบัญชีในระบบ", "warning");
      return;
    }

    for (const a of targetAccounts) {
      await patchDatabase("accounts", a.id, { status: "broken" });
    }

    showToast(`⚠️ เปลี่ยนสถานะบัญชี ${email} เป็น 'มีปัญหา' สำเร็จ!`);
    await loadData(true);
  } catch (err) {
    console.error("Mark broken error:", err);
    showToast(`❌ เกิดข้อผิดพลาด: ${err.message}`, "error");
  }
}

function handleSendGroupToPendingVerify(email, appId, triggerBtn = null) {
  haptic();
  if (!email) return;

  const targetEmailLower = email.trim().toLowerCase();
  const targetAccounts = (allAccountsList || []).filter(a =>
    (a.email || "").trim().toLowerCase() === targetEmailLower &&
    (!appId || String(a.app_id) === String(appId))
  );

  if (!targetAccounts.length) {
    showToast("⚠️ ไม่พบบัญชีในระบบ", "warning");
    return;
  }

  const usedRows = targetAccounts.filter(a => a.status === "used");
  const alreadyPendingRows = targetAccounts.filter(a => a.status === "pending_verify");
  const eligibleRows = targetAccounts.filter(a => a.status !== "used" && a.status !== "pending_verify");

  if (eligibleRows.length === 0) {
    if (alreadyPendingRows.length > 0) {
      showToast("⏳ บัญชีนี้อยู่ในคิวรอตรวจเช็คอยู่แล้ว");
    } else {
      showToast("⚠️ บัญชีนี้ถูกใช้งานครบทุกจอแล้ว ไม่สามารถส่งไปรอตรวจเช็คได้", "warning");
    }
    return;
  }

  const usedNote = usedRows.length > 0
    ? `\n(คงสถานะ 'ใช้แล้ว' ไว้ ${usedRows.length} จอ ไม่กระทบลูกค้าที่ใช้งานอยู่)`
    : "";
  const ok = confirm(
    `⏳ ส่งบัญชี ${email} กลับไปที่คิว "รอตรวจเช็ค" ใช่หรือไม่?\n\nจะเปลี่ยนสถานะ ${eligibleRows.length} จอเป็น 'รอตรวจเช็ค' และซ่อนออกจากสต็อกพร้อมขายชั่วคราว${usedNote}`
  );
  if (!ok) return;

  sendGroupToPendingVerifyInDb(email, eligibleRows, triggerBtn);
}

async function sendGroupToPendingVerifyInDb(email, eligibleRows, triggerBtn = null) {
  const prevHtml = triggerBtn ? triggerBtn.innerHTML : "";
  try {
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.innerHTML = `<span>⏳</span><span>กำลังส่ง...</span>`;
    }
    showToast(`⏳ กำลังส่งบัญชี ${email} (${eligibleRows.length} จอ) ไปที่คิวรอตรวจเช็ค...`);

    await Promise.all(
      eligibleRows.map(a => patchDatabase("accounts", a.id, { status: "pending_verify" }))
    );

    showToast(`⏳ ส่งบัญชี ${email} (${eligibleRows.length} จอ) กลับไปรอตรวจเช็คสำเร็จ!`);
    await loadData(true);
  } catch (err) {
    console.error("Send to pending_verify error:", err);
    showToast(`❌ ส่งไปรอตรวจเช็คไม่สำเร็จ: ${err.message || err}`, "error");
    if (triggerBtn && document.contains(triggerBtn)) {
      triggerBtn.disabled = false;
      triggerBtn.innerHTML = prevHtml;
    }
  }
}

function openResolveBrokenModal(email, appId) {
  haptic();
  if (!email) return;

  const existingModal = document.getElementById("prem-resolve-broken-modal");
  if (existingModal) existingModal.remove();

  const groupAccounts = allAccountsList.filter(a =>
    (a.email || '').trim().toLowerCase() === email.trim().toLowerCase() &&
    (!appId || a.app_id === appId)
  );

  const firstAcc = groupAccounts[0] || {};
  const expiryDateVal = firstAcc.expiry_date;
  const expiryDisplay = expiryDateVal ? formatDateThai(new Date(expiryDateVal)) : "ไม่มีกำหนดวันหมดอายุ";
  const oldPassword = firstAcc.password || "";

  const appObj = rawApps.find(a => a.id === appId) || {};
  const appName = appObj.display_name || appObj.name || firstAcc.app_name || "App";

  const boundCustomers = [];
  groupAccounts.forEach(acc => {
    const binds = (rawBindings || []).filter(b => !b.reverted && b.account_id === acc.id);
    binds.forEach(b => {
      boundCustomers.push({
        bindingId: b.id,
        accountId: acc.id,
        profileName: acc.profile_name || `จอ ${acc.display_id || ''}`,
        customerName: b.customer_name,
        chatUrl: b.chat_url
      });
    });
    if (binds.length === 0 && acc.customer_id) {
      boundCustomers.push({
        bindingId: null,
        accountId: acc.id,
        profileName: acc.profile_name || `จอ ${acc.display_id || ''}`,
        customerName: acc.customer_id,
        chatUrl: null
      });
    }
  });

  const overlay = document.createElement("div");
  overlay.id = "prem-resolve-broken-modal";
  overlay.className = "modal-overlay";
  overlay.style.display = "flex";

  const customersChipsHtml = boundCustomers.length > 0
    ? boundCustomers.map(c => `
        <div class="prem-res-chip" style="display: inline-flex; align-items: center; gap: 4px; background: rgba(167, 139, 250, 0.12); border: 1px solid rgba(167, 139, 250, 0.28); border-radius: 6px; padding: 3px 7px; font-size: 10px; line-height: 1.2;">
          <span style="color: #c084fc; font-weight: 700;">👤 ${escapeHtml(c.profileName)}</span>
          <span style="color: #ffffff; font-weight: 600; font-family: monospace;">${escapeHtml(c.customerName)}</span>
          ${c.chatUrl ? `<a href="${escapeHtml(c.chatUrl)}" target="_blank" style="text-decoration: none; font-size: 10px; margin-left: 2px;" title="เปิดห้องแชท LINE">💬</a>` : ''}
        </div>
      `).join('')
    : '<div style="font-size: 10.5px; color: #94a3b8; font-style: italic; padding: 4px 0;">ไม่มีลูกค้าผูกสิทธิ์อยู่ในขณะนี้</div>';

  overlay.innerHTML = `
    <div class="prem-res-card">
      <!-- Header -->
      <div class="prem-res-header">
        <div class="prem-res-title-area">
          <div class="prem-res-header-icon">
            <svg viewBox="0 0 24 24" style="width: 18px; height: 18px; fill: #fbbf24;"><path d="M22.7 19l-9.1-9.1c.9-2.3.4-5-1.5-6.9-2-2-5-2.4-7.4-1.3L9 6 6 9 1.6 4.7C.4 7.1.9 10.1 2.9 12.1c1.9 1.9 4.6 2.4 6.9 1.5l9.1 9.1c.4.4 1 .4 1.4 0l2.3-2.3c.5-.4.5-1.1.1-1.4z"/></svg>
          </div>
          <div>
            <div class="prem-res-title">คืนสถานะบัญชีเป็นปกติ / จัดการปัญหา</div>
            <div class="prem-res-subtitle">เลือกรูปแบบการกู้คืนสถานะเพื่อนำกลับมาใช้งานในระบบ</div>
          </div>
        </div>
        <button type="button" class="btn-close-resolve-modal modal-close-btn" title="ปิดหน้าต่าง">✕</button>
      </div>

      <!-- Account Snapshot Card -->
      <div class="prem-res-snapshot">
        <!-- Row 1: Email & App tag -->
        <div class="prem-res-snap-row">
          <div style="font-size: 11px; color: #94a3b8;">
            <span>📧 บัญชีเดิม:</span>
          </div>
          <div style="display: flex; align-items: center; gap: 6px; min-width: 0;">
            <span style="background: rgba(56, 189, 248, 0.15); border: 1px solid rgba(56, 189, 248, 0.35); color: #38bdf8; font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px;">${escapeHtml(appName)}</span>
            <div style="display: flex; align-items: center; gap: 4px; background: rgba(0,0,0,0.3); padding: 2px 6px; border-radius: 6px;">
              <span style="color: #fff; font-weight: 600; font-size: 11px;">${escapeHtml(email)}</span>
            </div>
          </div>
        </div>

        <!-- Row 2: Expiry & Old Password -->
        <div class="prem-res-snap-row">
          <div style="font-size: 11px; color: #94a3b8;">
            <span>📅 วันหมดอายุเดิม:</span>
          </div>
          <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 2px;">
            <div style="display: flex; align-items: center; gap: 6px;">
              <span style="font-size: 11px; color: #34d399; font-weight: 600;">${expiryDisplay}</span>
              ${oldPassword ? `
                <div style="display: flex; align-items: center; gap: 4px; background: rgba(255,255,255,0.06); padding: 2px 6px; border-radius: 6px;">
                  <span style="font-size: 10px; color: #94a3b8;">🔑 รหัสเดิม:</span>
                  <span style="font-size: 10.5px; font-family: monospace; color: #cbd5e1;">${escapeHtml(oldPassword)}</span>
                </div>
              ` : ''}
            </div>
            ${getMasterAccountUpdatedHtml(firstAcc, "font-size: 9.5px;")}
          </div>
        </div>

        <!-- Row 3: Bound Customers -->
        <div style="display: flex; flex-direction: column; gap: 4px; border-top: 1px solid rgba(255,255,255,0.06); padding-top: 6px;">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <span style="font-size: 10.5px; color: #94a3b8; font-weight: 600;">👥 ลูกค้าที่ผูกสิทธิ์อยู่ (${boundCustomers.length} ท่าน):</span>
            <span style="font-size: 10px; color: #34d399; font-weight: 600;">🛡️ สิทธิ์คงเดิม ไม่หลุด</span>
          </div>
          <div style="display: flex; flex-wrap: wrap; gap: 4px; max-height: 80px; overflow-y: auto;">
            ${customersChipsHtml}
          </div>
        </div>
      </div>

      <!-- Mode Selection Tabs -->
      <div class="prem-res-tabs-wrapper">
        <button type="button" id="tab-mode-new-creds" class="prem-res-tab active">
          <span>⚡ เปลี่ยนเป็นข้อมูลใหม่</span>
        </button>
        <button type="button" id="tab-mode-orig-creds" class="prem-res-tab">
          <span>🔄 ใช้ข้อมูลเดิม</span>
        </button>
      </div>

      <!-- Pane 1: New Credentials Mode -->
      <div id="pane-new-creds" style="display: flex; flex-direction: column; gap: 10px;">
        <!-- Notice Callout -->
        <div class="prem-res-notice-box blue">
          <span style="font-size: 14px;">💡</span>
          <div>
            <div style="font-weight: 700; color: #fff; font-size: 11px;">เปลี่ยนอีเมล &amp; รหัสผ่านใหม่</div>
            <div style="font-size: 10px; color: #cbd5e1; line-height: 1.4;">
              ระบบจะล้าง PIN จอเป็นค่าว่างทันที คงวันหมดอายุเดิม และคงการผูกสิทธิ์ลูกค้าทุกคนไว้
            </div>
          </div>
        </div>

        <!-- Quick Paste Area for Auto Extraction (textarea#acc-quick-paste) -->
        <div>
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 3px;">
            <label style="font-size: 11px; font-weight: 600; color: #cbd5e1;" for="acc-quick-paste">
              <span>📋 วางข้อความดิบ (สกัดอีเมล &amp; รหัสผ่านอัตโนมัติ)</span>
            </label>
            <span style="font-size: 10px; color: #38bdf8; font-weight: 600;">⚡ แยกอีเมล:รหัสผ่าน</span>
          </div>
          <textarea id="acc-quick-paste" class="prem-input parser-success-flash" style="height: 52px; font-size: 11px; resize: none; width: 100%; padding: 8px 10px; background: rgba(15, 23, 42, 0.7); border: 1px solid rgba(56, 189, 248, 0.35); border-radius: 8px; color: #ffffff; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; line-height: 1.4; outline: none; margin-bottom: 0;" placeholder="📋 วางชุดข้อความที่นี่ เช่น user@gmail.com:pass1234 หรือ ข้อความจัดส่ง..."></textarea>
        </div>

        <!-- Input New Email -->
        <div>
          <label style="font-size: 11px; font-weight: 600; color: #cbd5e1; display: block; margin-bottom: 3px;" for="input-new-email">
            <span>อีเมลบัญชีใหม่</span> <span style="color: #f87171;">*</span>
          </label>
          <div style="position: relative;">
            <span style="position: absolute; left: 10px; top: 50%; transform: translateY(-50%); font-size: 12px; pointer-events: none; opacity: 0.7;">✉️</span>
            <input type="email" id="input-new-email" class="prem-input" style="padding-left: 30px; margin-bottom: 0; font-size: 12px;" placeholder="กรอกอีเมลใหม่ เช่น new@email.com" autocomplete="off" spellcheck="false">
          </div>
        </div>

        <!-- Input New Password -->
        <div>
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 3px;">
            <label style="font-size: 11px; font-weight: 600; color: #cbd5e1;" for="input-new-password">
              <span>รหัสผ่านใหม่</span> <span style="color: #f87171;">*</span>
            </label>
            <button type="button" id="btn-modal-random-pw" class="prem-btn prem-btn-secondary" style="font-size: 10px; padding: 2px 7px; height: 22px; min-height: unset; margin: 0;">
              🎲 สุ่มรหัส
            </button>
          </div>
          <div style="position: relative;">
            <span style="position: absolute; left: 10px; top: 50%; transform: translateY(-50%); font-size: 12px; pointer-events: none; opacity: 0.7;">🔑</span>
            <input type="text" id="input-new-password" class="prem-input" style="padding-left: 30px; padding-right: 34px; margin-bottom: 0; font-size: 12px;" placeholder="กรอกรหัสผ่านใหม่" autocomplete="off" spellcheck="false">
            <button type="button" id="btn-toggle-pw-visibility" style="position: absolute; right: 6px; top: 50%; transform: translateY(-50%); background: none; border: none; font-size: 13px; cursor: pointer; color: #94a3b8;" title="ซ่อน/แสดงรหัสผ่าน">👁️</button>
          </div>
        </div>

        <!-- Checklist -->
        <div class="prem-res-checklist">
          <div class="prem-res-check-item success">
            <span>✓</span>
            <span>ปรับ PIN ทุกจอเป็นค่าว่างทันที (PIN ว่าง) พร้อมให้ลูกค้าตั้งใหม่</span>
          </div>
          <div class="prem-res-check-item cyan">
            <span>✓</span>
            <span>วันหมดอายุคงเดิม (${expiryDisplay})</span>
          </div>
          <div class="prem-res-check-item purple">
            <span>✓</span>
            <span>สิทธิ์ลูกค้าเดิม (${boundCustomers.length} ท่าน) ยังคงผูกอยู่เหมือนเดิม ไม่หลุด</span>
          </div>
        </div>

        <!-- Actions -->
        <div class="prem-res-actions-row">
          <button type="button" id="btn-confirm-new-creds" class="prem-res-btn-submit green">
            ⚡ ยืนยันเปลี่ยนข้อมูลใหม่ &amp; คืนสถานะปกติ
          </button>
          <button type="button" class="btn-cancel-resolve-modal prem-res-btn-cancel">
            ยกเลิก
          </button>
        </div>
      </div>

      <!-- Pane 2: Original Credentials Mode -->
      <div id="pane-orig-creds" style="display: none; flex-direction: column; gap: 10px;">
        <div class="prem-res-notice-box amber">
          <span style="font-size: 14px;">🔄</span>
          <div>
            <div style="font-weight: 700; color: #fff; font-size: 11px;">คืนสถานะด้วยข้อมูลเดิม</div>
            <div style="font-size: 10px; color: #cbd5e1; line-height: 1.4;">
              ใช้สำหรับกรณีแก้ไขหรือตรวจสอบบัญชีเดิมเสร็จสิ้นแล้ว โดยใช้อีเมลและรหัสผ่านเดิมต่อไป
            </div>
          </div>
        </div>

        <div class="prem-res-checklist">
          <div class="prem-res-check-item purple">
            <span>✓</span>
            <span>จอที่ผูกสิทธิ์ลูกค้า (${boundCustomers.length} จอ) ➔ คืนเป็นสถานะ <b>"ขายแล้ว"</b></span>
          </div>
          <div class="prem-res-check-item success">
            <span>✓</span>
            <span>จอที่ไม่มีลูกค้า ➔ คืนเป็นสถานะ <b>"ว่าง"</b> พร้อมจำหน่าย</span>
          </div>
          <div class="prem-res-check-item cyan">
            <span>✓</span>
            <span>คงวันหมดอายุและรหัสผ่านเดิมไว้ทั้งหมด</span>
          </div>
        </div>

        <div class="prem-res-actions-row">
          <button type="button" id="btn-confirm-orig-creds" class="prem-res-btn-submit blue">
            🔄 ยืนยันคืนสถานะ (ใช้ข้อมูลเดิม)
          </button>
          <button type="button" class="btn-cancel-resolve-modal prem-res-btn-cancel">
            ยกเลิก
          </button>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  const closeModal = () => {
    overlay.remove();
  };

  overlay.querySelector(".btn-close-resolve-modal").onclick = closeModal;
  overlay.querySelectorAll(".btn-cancel-resolve-modal").forEach(btn => {
    btn.onclick = closeModal;
  });

  overlay.onclick = (e) => {
    if (e.target === overlay) closeModal();
  };

  const tabNew = overlay.querySelector("#tab-mode-new-creds");
  const tabOrig = overlay.querySelector("#tab-mode-orig-creds");
  const paneNew = overlay.querySelector("#pane-new-creds");
  const paneOrig = overlay.querySelector("#pane-orig-creds");
  const inputNewEmail = overlay.querySelector("#input-new-email");
  const inputNewPassword = overlay.querySelector("#input-new-password");

  tabNew.onclick = () => {
    tabNew.classList.add("active");
    tabOrig.classList.remove("active");
    paneNew.style.display = "flex";
    paneOrig.style.display = "none";
  };

  tabOrig.onclick = () => {
    tabOrig.classList.add("active");
    tabNew.classList.remove("active");
    paneOrig.style.display = "flex";
    paneNew.style.display = "none";
  };

  // Auto-focus and quick paste extraction
  const quickPasteInput = overlay.querySelector("#acc-quick-paste");
  setTimeout(() => {
    if (quickPasteInput) quickPasteInput.focus();
    else if (inputNewEmail) inputNewEmail.focus();
  }, 80);

  if (quickPasteInput) {
    quickPasteInput.addEventListener("input", () => {
      const text = (quickPasteInput.value || "").trim();
      if (!text) return;

      let extractedEmail = "";
      let extractedPassword = "";

      const comboMatch = text.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})[:|\s/]+([^\s\n\r]+)/);
      if (comboMatch) {
        extractedEmail = comboMatch[1].trim();
        extractedPassword = comboMatch[2].trim();
      } else {
        const emailMatch = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
        if (emailMatch) extractedEmail = emailMatch[0].trim();

        const passMatch = text.match(/(?:pass(?:word)?|รหัส(?:ผ่าน)?|pwd)\s*[:=]\s*([^\s\n\r]+)/i);
        if (passMatch) {
          extractedPassword = passMatch[1].trim();
        } else if (extractedEmail) {
          const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
          for (const line of lines) {
            if (!line.includes(extractedEmail) && line.length >= 4 && !line.includes("@")) {
              extractedPassword = line.replace(/^[🔑🔒\s:]+/, '').trim();
              break;
            }
          }
        }
      }

      let updated = false;
      if (extractedEmail && inputNewEmail) {
        inputNewEmail.value = extractedEmail;
        updated = true;
      }
      if (extractedPassword && inputNewPassword) {
        inputNewPassword.value = extractedPassword;
        updated = true;
      }

      if (updated) {
        quickPasteInput.classList.remove("parser-success-flash");
        void quickPasteInput.offsetWidth;
        quickPasteInput.classList.add("parser-success-flash");
        showToast(`✨ สกัดข้อมูลสำเร็จ: ${extractedEmail || ''} ${extractedPassword ? '🔑' : ''}`);
      }
    });
  }

  // Random Password Generator
  const btnRandomPw = overlay.querySelector("#btn-modal-random-pw");
  if (btnRandomPw && inputNewPassword) {
    btnRandomPw.onclick = () => {
      const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
      let pwd = "";
      for (let i = 0; i < 8; i++) pwd += chars.charAt(Math.floor(Math.random() * chars.length));
      inputNewPassword.value = pwd;
      inputNewPassword.focus();
      copyToClipboard(pwd);
      showToast(`🎲 สุ่มรหัสผ่าน: ${pwd} (คัดลอกแล้ว)`);
    };
  }

  // Toggle Password Visibility
  const btnTogglePw = overlay.querySelector("#btn-toggle-pw-visibility");
  if (btnTogglePw && inputNewPassword) {
    let isVisible = true;
    btnTogglePw.onclick = () => {
      isVisible = !isVisible;
      inputNewPassword.type = isVisible ? "text" : "password";
      btnTogglePw.innerText = isVisible ? "👁️" : "🙈";
    };
  }

  // Confirm Original Credentials Mode
  const btnConfirmOrig = overlay.querySelector("#btn-confirm-orig-creds");
  if (btnConfirmOrig) {
    btnConfirmOrig.onclick = async () => {
      btnConfirmOrig.disabled = true;
      btnConfirmOrig.textContent = "⏳ กำลังดำเนินการ...";
      try {
        for (const a of groupAccounts) {
          const hasActiveBinding = (rawBindings || []).some(b => !b.reverted && b.account_id === a.id);
          const hasCust = !!(a.customer_id && a.customer_id.trim() !== "");
          const newStatus = (hasActiveBinding || hasCust) ? "used" : "available";
          await patchDatabase("accounts", a.id, { status: newStatus });
        }
        closeModal();
        showToast(`🟢 คืนสถานะบัญชี ${email} เป็นปกติเรียบร้อย!`);
        await loadData(true);
      } catch (err) {
        console.error("Resolve original error:", err);
        showToast(`❌ ล้มเหลว: ${err.message}`, "error");
        btnConfirmOrig.disabled = false;
        btnConfirmOrig.textContent = "🔄 ยืนยันคืนสถานะ (ใช้ข้อมูลเดิม)";
      }
    };
  }

  // Confirm New Credentials Mode
  const btnConfirmNew = overlay.querySelector("#btn-confirm-new-creds");
  if (btnConfirmNew) {
    btnConfirmNew.onclick = async () => {
      const newEmail = (inputNewEmail ? inputNewEmail.value : "").trim();
      const newPassword = (inputNewPassword ? inputNewPassword.value : "").trim();

      if (!newEmail || !newPassword) {
        showToast("⚠️ กรุณากรอกอีเมลและรหัสผ่านใหม่ให้ครบถ้วน", "warning");
        return;
      }

      btnConfirmNew.disabled = true;
      btnConfirmNew.textContent = "⏳ กำลังดำเนินการ...";

      try {
        for (const a of groupAccounts) {
          const hasActiveBinding = (rawBindings || []).some(b => !b.reverted && b.account_id === a.id);
          const hasCust = !!(a.customer_id && a.customer_id.trim() !== "");
          const newStatus = (hasActiveBinding || hasCust) ? "used" : "available";
          await patchDatabase("accounts", a.id, {
            email: newEmail,
            password: newPassword,
            pin_code: null,
            status: newStatus
          });
        }

        closeModal();
        showToast(`🎉 เปลี่ยนข้อมูลบัญชีเป็น ${newEmail} และคืนสถานะปกติเรียบร้อย!`);
        await loadData(true);
      } catch (err) {
        console.error("Resolve new creds error:", err);
        showToast(`❌ ล้มเหลว: ${err.message}`, "error");
        btnConfirmNew.disabled = false;
        btnConfirmNew.textContent = "⚡ ยืนยันเปลี่ยนข้อมูลใหม่ & คืนสถานะปกติ";
      }
    };
  }
}

// ============================================================================
// Smart Fetch & Candidate Sorting Engine (Anti-Clustering & Co-Sharer Load Balancing)
// ============================================================================

let smartFetchState = {
  appId: null,
  pkgId: null,
  selectedCandidate: null,
  candidateAccs: [],
  isUsedFallback: false
};

function getAccountRemainingDays(expiryDateStr) {
  if (!expiryDateStr) return 0;
  const expDate = new Date(expiryDateStr);
  const now = new Date();
  const diffMs = expDate.getTime() - now.getTime();
  if (diffMs <= 0) return 0;
  return diffMs / (1000 * 60 * 60 * 24);
}

function getAccountActiveSharers(acc) {
  if (!acc || !acc.id || !rawBindings || !Array.isArray(rawBindings)) return 0;
  return rawBindings.filter(b => !b.reverted && !b._isReverted && b.account_id === acc.id).length;
}

function getAccountEmailSharersCount(acc) {
  if (!acc || !acc.email || !allAccountsList || !rawBindings) return 0;
  const emailLower = (acc.email || "").toLowerCase().trim();
  const sameEmailAccIds = new Set(
    allAccountsList
      .filter(a => (a.email || "").toLowerCase().trim() === emailLower && (a.app_id === acc.app_id || a.app_name === acc.app_name))
      .map(a => a.id)
  );
  return rawBindings.filter(b => !b.reverted && !b._isReverted && b.account_id && sameEmailAccIds.has(b.account_id)).length;
}

function getAccountLastSharedTimestamp(acc) {
  if (!acc) return 0;
  let maxTime = 0;
  if (acc.sold_at) {
    const soldMs = new Date(acc.sold_at).getTime();
    if (!isNaN(soldMs)) maxTime = Math.max(maxTime, soldMs);
  }
  if (acc.id && rawBindings && Array.isArray(rawBindings)) {
    rawBindings.forEach(b => {
      if (!b.reverted && !b._isReverted && b.account_id === acc.id && (b.created_at || b.updated_at)) {
        const bindMs = new Date(b.created_at || b.updated_at).getTime();
        if (!isNaN(bindMs)) maxTime = Math.max(maxTime, bindMs);
      }
    });
  }
  return maxTime;
}

function isAccountDateCompatible(acc, pkgOrDays) {
  if (!acc) return false;
  const remainingDays = getAccountRemainingDays(acc.expiry_date);
  if (remainingDays <= 0) return false;
  let pkgDays = 30;
  let pkgName = "";
  if (typeof pkgOrDays === "number") {
    pkgDays = pkgOrDays;
  } else if (typeof pkgOrDays === "string") {
    pkgName = pkgOrDays;
    pkgDays = getPackageDays(pkgName, acc.app_id) || 30;
  } else if (pkgOrDays && typeof pkgOrDays === "object") {
    pkgName = pkgOrDays.name || "";
    pkgDays = getPackageDays(pkgName, pkgOrDays.app_id) || (pkgOrDays.days || 30);
  }
  const isNetflix = (pkgName && pkgName.toLowerCase().includes("netflix")) || 
                    (acc.app_name && acc.app_name.toLowerCase().includes("netflix"));
  if (isNetflix) {
    return Math.ceil(remainingDays) >= pkgDays;
  }
  if (pkgDays === 30) {
    return remainingDays >= 20 && remainingDays <= 32;
  } else if (pkgDays >= 90) {
    return remainingDays >= pkgDays;
  } else {
    return remainingDays >= pkgDays;
  }
}

function sortCandidateAccountsForSmartFetch(candidateAccs, activePkg, isUsedFallback = false) {
  if (!Array.isArray(candidateAccs) || candidateAccs.length <= 1) return candidateAccs;

  return candidateAccs.slice().sort((x, y) => {
    // 1. Prioritize Date Compatibility (Sufficient days for package duration)
    const xCompat = isAccountDateCompatible(x, activePkg) ? 1 : 0;
    const yCompat = isAccountDateCompatible(y, activePkg) ? 1 : 0;
    if (xCompat !== yCompat) {
      return yCompat - xCompat; // 1 (compatible) comes before 0
    }

    // If fallback or either is used, load balance
    const xIsUsed = x.status === 'used' || isUsedFallback;
    const yIsUsed = y.status === 'used' || isUsedFallback;

    if (xIsUsed || yIsUsed) {
      // Available before used
      if (x.status !== y.status) {
        if (x.status === 'available') return -1;
        if (y.status === 'available') return 1;
      }

      // 2. Active Co-Sharers on this specific Screen / Account ID (Lowest first: 0, 1, 2...)
      const xSharers = getAccountActiveSharers(x);
      const ySharers = getAccountActiveSharers(y);
      if (xSharers !== ySharers) {
        return xSharers - ySharers;
      }

      // 3. Total Active Sharers across the entire Email (Lowest master email load first)
      const xEmailSharers = getAccountEmailSharersCount(x);
      const yEmailSharers = getAccountEmailSharersCount(y);
      if (xEmailSharers !== yEmailSharers) {
        return xEmailSharers - yEmailSharers;
      }

      // 4. Least Recently Used / Shared (Oldest timestamp first)
      const xLastUsed = getAccountLastSharedTimestamp(x);
      const yLastUsed = getAccountLastSharedTimestamp(y);
      if (xLastUsed !== yLastUsed) {
        return xLastUsed - yLastUsed;
      }
    }

    // 5. Remaining Days Comparison: Prefer account with MORE days if difference >= 5
    const xDays = getAccountRemainingDays(x.expiry_date);
    const yDays = getAccountRemainingDays(y.expiry_date);
    const daysDiff = Math.ceil(yDays) - Math.ceil(xDays);
    if (Math.abs(daysDiff) >= 5) {
      return daysDiff;
    }

    // 6. Natural order / tie breaker
    const emailComp = (x.email || "").localeCompare(y.email || "");
    if (emailComp !== 0) return emailComp;

    const xNum = parseInt((x.profile_name || "").replace(/\D/g, "")) || 0;
    const yNum = parseInt((y.profile_name || "").replace(/\D/g, "")) || 0;
    return xNum - yNum;
  });
}

function renderSmartCandidatesCarousel(containerEl, candidateAccs, selectedAccId, onSelectCallback) {
  if (!containerEl) return;
  if (!candidateAccs || candidateAccs.length === 0) {
    containerEl.innerHTML = `
      <div style="padding: 16px; text-align: center; color: #94a3b8; font-size: 12px; width: 100%;">
        📭 ไม่พบบัญชีที่ตรงเงื่อนไข
      </div>
    `;
    return;
  }

  let html = "";
  candidateAccs.forEach((acc, idx) => {
    const isSelected = String(acc.id) === String(selectedAccId);
    const rank = idx + 1;
    const rankLabel = rank === 1 ? "★ แนะนำ" : `#${rank}`;
    const rankClass = rank === 1 ? "best" : "";

    const sharers = getAccountActiveSharers(acc);
    const sharerText = sharers === 0 ? "ว่าง" : `แชร์ ${sharers}`;
    const sharerClass = sharers === 0 ? "cand-sharer-free" : "cand-sharer-shared";

    const rawRemaining = getAccountRemainingDays(acc.expiry_date);
    const remainingDays = Math.max(0, Math.ceil(rawRemaining));
    const isExpiredCand = Boolean(acc.expiry_date) && rawRemaining <= 0;
    const daysText = isExpiredCand ? "หมดอายุ" : `${remainingDays}วัน`;
    const daysClass = isExpiredCand ? "cand-days-pill is-expired" : "cand-days-pill";

    const cleanId = (acc.display_id && acc.display_id !== "-" && acc.display_id !== "undefined") ? String(acc.display_id).trim().replace(/^#/, '') : "";
    const slotName = acc.profile_name || "จอว่าง";

    html += `
      <div class="smart-candidate-card ${isSelected ? 'active' : ''}" data-acc-id="${escapeHtml(acc.id)}">
        <div class="cand-top-row">
          <div class="cand-slot-inline">
            <span class="cand-rank-badge ${rankClass}">${rankLabel}</span>
            <span class="cand-slot-title">${escapeHtml(slotName)}${cleanId ? ` <span class="cand-slot-id">#${escapeHtml(cleanId)}</span>` : ''}</span>
          </div>
          <div class="cand-check-circle">
            ${isSelected ? '✓' : ''}
          </div>
        </div>
        <div class="cand-bottom-row">
          <div class="cand-email-sub" title="${escapeHtml(acc.email || '')}">${escapeHtml(acc.email || '-')}</div>
          <div class="cand-meta-inline">
            <span class="cand-meta-pill ${sharerClass}">${sharerText}</span>
            <span class="cand-meta-pill ${daysClass}">${daysText}</span>
          </div>
        </div>
      </div>
    `;
  });

  containerEl.innerHTML = html;

  containerEl.querySelectorAll(".smart-candidate-card").forEach(card => {
    card.addEventListener("click", () => {
      haptic();
      const accId = card.dataset.accId;
      const found = candidateAccs.find(a => String(a.id) === String(accId));
      if (found && typeof onSelectCallback === "function") {
        onSelectCallback(found);
      }
    });
  });
}

function openSmartFetchModal(preselectedAppId = null) {
  haptic();
  const modal = document.getElementById("modal-smart-fetch");
  if (!modal) return;

  // 1. Determine selected app
  if (preselectedAppId) {
    smartFetchState.appId = preselectedAppId;
  } else if (!smartFetchState.appId && rawApps && rawApps.length > 0) {
    smartFetchState.appId = rawApps[0].id;
  }

  // 2. Render App chips
  renderSmartFetchAppChips();

  // 3. Render Package chips for selected App
  renderSmartFetchPkgChips();

  // 4. Update candidates list and UI
  updateSmartFetchModalCandidates();

  // 5. Initialize customer name & quick days
  const nameInput = document.getElementById("smart-fetch-customer-name");
  if (nameInput && !nameInput.value) {
    const newName = generateUniqueCustomerName(18);
    nameInput.value = newName;
    updateSmartFetchCustomerNameStatus(newName);
  }

  modal.style.display = "flex";
}

function closeSmartFetchModal() {
  const modal = document.getElementById("modal-smart-fetch");
  if (modal) modal.style.display = "none";
}

function renderSmartFetchAppChips() {
  const container = document.getElementById("smart-fetch-app-chips");
  if (!container) return;

  if (!rawApps || rawApps.length === 0) {
    container.innerHTML = `<span style="font-size: 11px; color: #94a3b8;">ไม่มีรายการแอป</span>`;
    return;
  }

  let html = "";
  rawApps.forEach(app => {
    const isActive = String(app.id) === String(smartFetchState.appId);
    const theme = getAppTheme(app.display_name || app.name || "", app.name || "");
    html += `
      <button type="button" class="smart-app-chip ${isActive ? 'active' : ''}" data-app-id="${escapeHtml(app.id)}">
        <span class="chip-app-icon">${theme.icon || '🎬'}</span>
        <span>${escapeHtml(app.display_name || app.name)}</span>
      </button>
    `;
  });

  container.innerHTML = html;

  container.querySelectorAll(".smart-app-chip").forEach(chip => {
    chip.addEventListener("click", () => {
      haptic();
      smartFetchState.appId = chip.dataset.appId;
      smartFetchState.pkgId = null; // Reset package when app changes
      renderSmartFetchAppChips();
      renderSmartFetchPkgChips();
      updateSmartFetchModalCandidates();
    });
  });
}

function renderSmartFetchPkgChips() {
  const container = document.getElementById("smart-fetch-pkg-chips");
  if (!container) return;

  const appPkgs = (rawPackages || []).filter(p => (!smartFetchState.appId || p.app_id === smartFetchState.appId) && !isPackageSaleDisabled(p));
  if (smartFetchState.pkgId && !appPkgs.some(p => String(p.id) === String(smartFetchState.pkgId))) {
    smartFetchState.pkgId = null;
  }

  let html = `
    <button type="button" class="smart-pkg-chip ${!smartFetchState.pkgId ? 'active' : ''}" data-pkg-id="">
      <span>🌐 อัตโนมัติ (ทุกแพ็กเกจ)</span>
    </button>
  `;

  appPkgs.forEach(pkg => {
    const isActive = String(pkg.id) === String(smartFetchState.pkgId);
    html += `
      <button type="button" class="smart-pkg-chip ${isActive ? 'active' : ''}" data-pkg-id="${escapeHtml(pkg.id)}" data-pkg-name="${escapeHtml(pkg.name)}" data-pkg-days="${pkg.days || 30}" data-pkg-price="${pkg.price || 0}">
        <span>${escapeHtml(pkg.name)}</span>
        ${pkg.days ? `<span style="font-size: 10px; opacity: 0.8;">(${pkg.days} วัน)</span>` : ''}
      </button>
    `;
  });

  container.innerHTML = html;

  container.querySelectorAll(".smart-pkg-chip").forEach(chip => {
    chip.addEventListener("click", () => {
      haptic();
      smartFetchState.pkgId = chip.dataset.pkgId || null;
      renderSmartFetchPkgChips();

      // If package has days/price, update inputs
      if (chip.dataset.pkgDays) {
        const d = parseInt(chip.dataset.pkgDays, 10);
        const daysInput = document.getElementById("smart-fetch-days");
        if (daysInput && d) {
          daysInput.value = d;
          updateSmartFetchQuickDayChips(d);
        }
      }
      if (chip.dataset.pkgPrice) {
        const p = parseFloat(chip.dataset.pkgPrice);
        const priceInput = document.getElementById("smart-fetch-price");
        if (priceInput && !isNaN(p)) {
          priceInput.value = p;
        }
      }

      updateSmartFetchModalCandidates();
    });
  });
}

function updateSmartFetchModalCandidates(options = {}) {
  const statusBanner = document.getElementById("smart-fetch-status-banner");
  const statusDot = document.getElementById("smart-fetch-status-dot");
  const statusText = document.getElementById("smart-fetch-status-text");
  const statusBadge = document.getElementById("smart-fetch-status-badge");
  const candidatesSection = document.getElementById("smart-fetch-candidates-section");
  const candidatesCountBadge = document.getElementById("smart-fetch-candidates-count");
  const candidatesList = document.getElementById("smart-fetch-candidates-list");
  const previewCard = document.getElementById("smart-fetch-active-card-preview");

  // Get active package object
  const activePkg = smartFetchState.pkgId ? (rawPackages || []).find(p => p.id === smartFetchState.pkgId) : null;
  const activeAppObj = smartFetchState.appId ? (rawApps || []).find(a => a.id === smartFetchState.appId) : null;
  const prevSmartFetchDev = document.getElementById("smart-fetch-device-badge")?.textContent?.trim() || "";
  const isDisneySmartFetch = isDisneyAppObj(activeAppObj) || isDisneyAppObj(activePkg?.name || "");
  const isNetflixSmartFetch = isNetflixAppObj(activeAppObj) || isNetflixAppObj(activePkg?.name || "");
  renderDeviceChipsForContainer("smart-fetch-device-chips", null, isDisneySmartFetch, false);
  const sfChipsContainer = document.getElementById("smart-fetch-device-chips");
  const canPreserveSfDev = Boolean(
    options && options.preserveDevice && prevSmartFetchDev && sfChipsContainer &&
    Array.from(sfChipsContainer.querySelectorAll(".btn-device-chip")).some(c => c.dataset.device === prevSmartFetchDev)
  );
  if (canPreserveSfDev) {
    updateSmartFetchDeviceUI(prevSmartFetchDev);
  } else if (isDisneySmartFetch) {
    const pkgNameLower = (activePkg?.name || "").toLowerCase();
    const defaultDisneyDev = /tv|ทีวี/i.test(pkgNameLower)
      ? "สมาร์ททีวี"
      : (/ipad|ไอแพด|แท็บเล็ต|tablet/i.test(pkgNameLower)
        ? "ไอแพด"
        : (/pc|คอม|computer|mac|notebook/i.test(pkgNameLower) ? "คอมพิวเตอร์" : "มือถือ"));
    updateSmartFetchDeviceUI(defaultDisneyDev);
  } else if (isNetflixSmartFetch) {
    const pkgNameLower = (activePkg?.name || "").toLowerCase();
    const isTvPkg = /สมาร์ททีวี|ทีวี|\btv\b/i.test(pkgNameLower) && !/มือถือ/i.test(pkgNameLower);
    updateSmartFetchDeviceUI(isTvPkg ? "TV / PC" : "มือถือ/แท็บเล็ต/PC/iPad");
  } else {
    updateSmartFetchDeviceUI("ทุกอุปกรณ์");
  }
  const daysVal = parseInt(document.getElementById("smart-fetch-days")?.value, 10) || (activePkg?.days || 30);
  const pkgMatcher = activePkg || daysVal;

  // Filter accounts belonging to current appId (or all)
  const pool = (allAccountsList || []).filter(a => {
    if (smartFetchState.appId && a.app_id !== smartFetchState.appId) return false;
    if (a.status === "broken" || a.hasBroken) return false;
    return true;
  });

  // Prefer non-expired accounts; fallback only if none remain
  const nonExpiredPool = pool.filter(a => !a.expiry_date || getAccountRemainingDays(a.expiry_date) > 0);
  const effectivePool = nonExpiredPool.length > 0 ? nonExpiredPool : pool;

  // Separate available vs used
  let availables = effectivePool.filter(a => a.status === "available");
  let isUsedFallback = false;
  let candidates = [];

  if (availables.length > 0) {
    candidates = availables;
    isUsedFallback = false;
  } else {
    // Fallback: used accounts for co-sharing
    candidates = effectivePool.filter(a => a.status === "used");
    isUsedFallback = true;
  }

  // Sort candidates using intelligent engine
  candidates = sortCandidateAccountsForSmartFetch(candidates, pkgMatcher, isUsedFallback);
  smartFetchState.candidateAccs = candidates;
  smartFetchState.isUsedFallback = isUsedFallback;

  if (candidates.length > 0) {
    // Select first (best) if current selected candidate is not in list
    const foundStill = smartFetchState.selectedCandidate ? candidates.find(c => c.id === smartFetchState.selectedCandidate.id) : null;
    smartFetchState.selectedCandidate = foundStill || candidates[0];

    if (statusBanner) statusBanner.style.display = "flex";
    if (candidatesSection) candidatesSection.style.display = "block";
    if (previewCard) previewCard.style.display = "block";

    if (!isUsedFallback) {
      if (statusBanner) statusBanner.className = "smart-fetch-status-banner available";
      if (statusDot) statusDot.style.background = "#10b981";
      if (statusText) statusText.textContent = "✨ มีจอว่างในคลัง (พร้อมส่งมอบทันที)";
      if (statusBadge) statusBadge.textContent = `${candidates.length} จอว่าง`;
    } else {
      if (statusBanner) statusBanner.className = "smart-fetch-status-banner warning";
      if (statusDot) statusDot.style.background = "#f59e0b";
      if (statusText) statusText.textContent = "⚡ คัดสรรจอแชร์ที่ดีที่สุด (สต็อกรหัสว่างหมดคลัง)";
      if (statusBadge) statusBadge.textContent = `${candidates.length} จอแชร์`;
    }

    if (candidatesCountBadge) {
      candidatesCountBadge.textContent = `${candidates.length} รายการ`;
    }

    // Render carousel
    const onSelectCard = (selected) => {
      smartFetchState.selectedCandidate = selected;
      renderSmartCandidatesCarousel(candidatesList, candidates, selected.id, onSelectCard);
      updateSmartFetchPreview(selected);
    };

    renderSmartCandidatesCarousel(candidatesList, candidates, smartFetchState.selectedCandidate.id, onSelectCard);

    updateSmartFetchPreview(smartFetchState.selectedCandidate);

  } else {
    smartFetchState.selectedCandidate = null;
    if (statusBanner) {
      statusBanner.style.display = "flex";
      statusBanner.className = "smart-fetch-status-banner error";
    }
    if (statusDot) statusDot.style.background = "#ef4444";
    if (statusText) statusText.textContent = "❌ ไม่พบจอที่ตรงตามเงื่อนไขในขณะนี้";
    if (statusBadge) statusBadge.textContent = "0 จอ";

    if (candidatesSection) candidatesSection.style.display = "none";
    if (previewCard) {
      previewCard.style.display = "block";
      previewCard.innerHTML = `
        <div style="padding: 16px; text-align: center; color: #94a3b8; font-size: 12px;">
          📭 ไม่พบบัญชีสำหรับแอปหรือแพ็กเกจที่เลือก โปรดเพิ่มสต็อกหรือเลือกแอปอื่น
        </div>
      `;
    }
  }
}

function updateSmartFetchPreview(acc) {
  const previewEl = document.getElementById("smart-fetch-active-card-preview");
  if (!previewEl || !acc) return;

  const appTheme = getAppTheme(acc.app_name || "");
  const cleanId = (acc.display_id && acc.display_id !== "-" && acc.display_id !== "undefined") ? String(acc.display_id).trim().replace(/^#/, '') : "";
  const pinTxt = acc.pin_code ? `🔒 PIN: ${acc.pin_code}` : '🔓 ไม่มี PIN';
  const sharers = getAccountActiveSharers(acc);
  const remainingDays = Math.max(0, Math.ceil(getAccountRemainingDays(acc.expiry_date)));

  previewEl.innerHTML = `
    <div class="send-bind-screen-header">
      <span class="send-bind-app-tag" style="color: ${appTheme.color || '#38bdf8'};">
        <span class="send-bind-app-icon-pill">${getAppLogoHtml(acc.app_name || 'App', "md", appTheme)}</span>
        <span>${escapeHtml(cleanAppDisplayName(acc.app_name || 'App'))}</span>
      </span>
      <div class="send-bind-screen-badges">
        <span class="send-bind-badge slot">📺 ${escapeHtml(acc.profile_name || 'จอว่าง')}</span>
        ${cleanId ? `<span class="send-bind-badge id">🆔 #${escapeHtml(cleanId)}</span>` : ''}
        ${sharers > 0 ? `<span class="send-bind-badge" style="background: rgba(245,158,11,0.2); color: #fbbf24; border: 1px solid rgba(245,158,11,0.4);">👥 แชร์ ${sharers} คน</span>` : '<span class="send-bind-badge" style="background: rgba(16,185,129,0.2); color: #34d399; border: 1px solid rgba(16,185,129,0.4);">✨ ว่าง</span>'}
      </div>
    </div>
    <div class="send-bind-screen-details">
      <div class="detail-row">
        <span>📧 อีเมล:</span>
        <span class="detail-val">${escapeHtml(acc.email || '-')}</span>
      </div>
      <div class="detail-row">
        <span>🔑 รหัสผ่าน:</span>
        <span class="detail-val">${escapeHtml(acc.password || '-')}</span>
      </div>
      <div class="detail-row">
        <span>${pinTxt.includes('PIN') ? '🔒' : '🔓'}</span>
        <span class="detail-val">${escapeHtml(pinTxt)}</span>
      </div>
      <div class="detail-row">
        <span>⏱️ วันใช้งาน:</span>
        <span style="color: #38bdf8; font-weight: 700;">เหลือ ${remainingDays} วัน</span>
      </div>
      ${acc.package_name ? `
        <div class="detail-row">
          <span>📦 แพ็กเกจ:</span>
          <span style="color: #cbd5e1; font-weight: 600;">${escapeHtml(acc.package_name)}</span>
        </div>
      ` : ''}
    </div>
  `;
}

function updateSmartFetchCustomerNameStatus(name) {
  const statusEl = document.getElementById("smart-fetch-name-status");
  if (!statusEl) return;
  const status = checkCustomerNameStatus(name);
  statusEl.textContent = status.message;
  statusEl.style.color = status.color;
  renderSmartCustomerSuggestions(
    "smart-fetch-customer-suggestions",
    "smart-fetch-customer-name",
    name,
    updateSmartFetchCustomerNameStatus
  );
  const sfAppObj = (smartFetchState && smartFetchState.appId && Array.isArray(rawApps))
    ? rawApps.find(a => String(a.id) === String(smartFetchState.appId))
    : null;
  renderExistingCustomerDetailsCard("smart-fetch-customer-details", name, sfAppObj ? (sfAppObj.display_name || sfAppObj.name) : "");
  updateConfirmBindButtonChatLabel("smart-fetch", name);
}

function updateSmartFetchQuickDayChips(selectedDays) {
  const container = document.getElementById("smart-fetch-quick-day-chips");
  if (!container) return;
  container.querySelectorAll(".btn-quick-day-chip").forEach(chip => {
    const chipDays = parseInt(chip.dataset.days, 10);
    if (chipDays === parseInt(selectedDays, 10)) {
      chip.classList.add("active");
    } else {
      chip.classList.remove("active");
    }
  });
}

function updateSmartFetchDeviceUI(val) {
  const badge = document.getElementById("smart-fetch-device-badge");
  if (badge) badge.textContent = val;

  const container = document.getElementById("smart-fetch-device-chips");
  if (!container) return;
  container.querySelectorAll(".btn-device-chip").forEach(chip => {
    if (chip.dataset.device === val) {
      chip.classList.add("active");
    } else {
      chip.classList.remove("active");
    }
  });
}

function executeSmartFetchRandomName() {
  haptic();
  const newName = generateUniqueCustomerName(18);
  const nameInput = document.getElementById("smart-fetch-customer-name");
  if (nameInput) {
    nameInput.value = newName;
    updateSmartFetchCustomerNameStatus(newName);
    nameInput.focus();
  }
  showToast(`🎲 สุ่มชื่อใหม่ 18 หลัก: ${newName}`);
}

async function executeSmartFetchCopyName() {
  haptic();
  const nameInput = document.getElementById("smart-fetch-customer-name");
  const name = (nameInput ? nameInput.value : "").trim();
  if (!name) {
    showToast("⚠️ ไม่มีชื่อลูกค้าที่จะคัดลอก กรุณากดสุ่มชื่อใหม่ก่อน", "warning");
    return;
  }
  await copyToClipboard(name);
  showToast(`📋 คัดลอกชื่อ "${name}" เรียบร้อย! นำไปเปลี่ยนชื่อใน LINE OA ได้ทันที`);
}

async function executeConfirmSmartFetch(copyOnly = false) {
  haptic();
  if (!smartFetchState.selectedCandidate) {
    showToast("⚠️ ไม่พบบัญชีที่เลือก กรุณาเลือกแอปและแพ็กเกจที่มีจอว่างหรือจอแชร์", "warning");
    return;
  }

  const candidate = smartFetchState.selectedCandidate;
  const nameInput = document.getElementById("smart-fetch-customer-name");
  const customerName = (nameInput?.value || "").trim().toUpperCase();

  if (!customerName) {
    showToast("⚠️ โปรดระบุชื่อลูกค้าก่อน (พิมพ์ชื่อ หรือกดสุ่มชื่อใหม่ 18 หลัก)", "warning");
    if (nameInput) nameInput.focus();
    return;
  }

  const days = parseInt(document.getElementById("smart-fetch-days")?.value, 10) || 30;
  const price = parseFloat(document.getElementById("smart-fetch-price")?.value) || 0;
  const { defaultsToAllDevices: sfDefaultAll } = resolveAppFlagsForBind(candidate.app_name || "", candidate.app_id || smartFetchState.appId);
  const device = document.getElementById("smart-fetch-device-badge")?.textContent?.trim() || (sfDefaultAll ? "ทุกอุปกรณ์" : "มือถือ/แท็บเล็ต/PC/iPad");

  const confirmBtn = document.getElementById("btn-smart-fetch-confirm");
  if (!copyOnly && confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.innerHTML = `<span>⏳</span><span>กำลังผูกสิทธิ์ & ตัดสต็อก...</span>`;
  }

  try {
    const expiryDateObj = getSendBindResolvedExpiryDate(days);

    const pad = (num) => String(num).padStart(2, '0');
    const offsetHours = Math.abs(Math.floor(expiryDateObj.getTimezoneOffset() / 60));
    const offsetMinutes = Math.abs(expiryDateObj.getTimezoneOffset() % 60);
    const offsetSign = expiryDateObj.getTimezoneOffset() <= 0 ? "+" : "-";
    const formattedExpiry = `${expiryDateObj.getFullYear()}-${pad(expiryDateObj.getMonth() + 1)}-${pad(expiryDateObj.getDate())}T${pad(expiryDateObj.getHours())}:${pad(expiryDateObj.getMinutes())}:00${offsetSign}${pad(offsetHours)}:${pad(offsetMinutes)}`;

    const rawAccountData = `📧 อีเมล: ${candidate.email}\n🔑 รหัสผ่าน: ${candidate.password}` +
      `${candidate.profile_name ? `\n👤 โปรไฟล์: ${candidate.profile_name}` : ''}` +
      `${candidate.pin_code ? `\n🔒 รหัส PIN: ${candidate.pin_code}` : ''}`;

    const resolvedChatUrl = resolveBestChatUrlForBind(customerName, "smart-fetch-manual-chat-url");
    const shouldAutoOpenChat = isCompleteLineChatRoomUrl(resolvedChatUrl);

    const pkgName = candidate.package_name || (smartFetchState.pkgId ? (rawPackages.find(p => p.id === smartFetchState.pkgId)?.name) : `แพ็กเกจ ${days} วัน`);

    const context = {
      accountId: candidate.id,
      appName: candidate.app_name || "App",
      appId: candidate.app_id || smartFetchState.appId,
      email: candidate.email,
      password: candidate.password,
      screenName: candidate.profile_name,
      pinTxt: candidate.pin_code ? `🔒 PIN: ${candidate.pin_code}` : '🔓 ไม่มี PIN',
      pinCode: candidate.pin_code,
      expiry: candidate.expiry_date,
      screenId: candidate.display_id || candidate.id,
      pkgName: pkgName,
      deviceType: device,
      targetAcc: candidate
    };

    const deliveryScript = buildUnifiedHandoverText(customerName, context, days, expiryDateObj, device);
    await copyToClipboard(deliveryScript);

    if (copyOnly) {
      showToast(`📋 คัดลอกสคริปต์ส่งมอบเรียบร้อย (ไม่ได้ตัดสต็อก)`);
      return;
    }

    const bindingPayload = {
      customer_name: customerName,
      chat_url: resolvedChatUrl,
      app_name: context.appName,
      package_name: pkgName,
      days: days,
      expiry_date: formattedExpiry,
      device_type: device,
      raw_account_data: rawAccountData,
      account_id: candidate.id || null,
      price_paid: price,
      reverted: false
    };

    if (candidate.supplier_order_id) {
      bindingPayload.supplier_order_id = candidate.supplier_order_id;
    }
    if (candidate.supplier_url) {
      bindingPayload.supplier_url = candidate.supplier_url;
    }

    // 1. Insert into customer_bindings
    await insertDatabase("customer_bindings", bindingPayload);

    // 2. Patch accounts row to 'used' (preserve master account's existing expiry date)
    if (candidate.id) {
      const existingAcc = allAccountsList.find(a => String(a.id) === String(candidate.id)) || candidate;
      const accPatch = {
        status: "used",
        customer_id: customerName,
        sold_at: new Date().toISOString(),
        device_type: device
      };
      if (!existingAcc?.expiry_date) {
        accPatch.expiry_date = formattedExpiry;
      }
      await patchDatabase("accounts", candidate.id, accPatch);
    }

    closeSmartFetchModal();
    if (shouldAutoOpenChat) {
      showToast(`🎉 ผูกสิทธิ์ & ก๊อปสคริปต์แล้ว! กำลังเปิดแชท LINE คุณ ${customerName}...`);
      loadData(true).catch(() => {});
      setTimeout(() => {
        openCustomerChatUrlAfterBind(resolvedChatUrl);
      }, 120);
    } else {
      showToast(`🎉 ผูกสิทธิ์คุณ ${customerName} สำเร็จ & คัดลอกสคริปต์ส่งมอบแล้ว!`);
      await loadData(true);
    }

  } catch (err) {
    console.error("Smart fetch confirm error:", err);
    showToast(`❌ ดำเนินการล้มเหลว: ${err.message || 'โปรดตรวจสอบการเชื่อมต่อ'}`, "error");
  } finally {
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.innerHTML = `<span>🚀</span><span>ยืนยันผูกสิทธิ์ & ตัดสต็อก (พร้อมคัดลอกสคริปต์)</span>`;
    }
  }
}

// ============================================================================
// 💬 RECENT MESSAGES & MULTI-APP UPSELL CONTROL HUB
// div#recent-msg-modal-overlay.recent-msg-modal-overlay.open
// ============================================================================

let isRecentMessagesModalOpen = false;
let currentRecentMessagesTab = "multi"; // Default to "multi" as requested / shown in screenshot
let manualSelectedAppIds = [];
let multiAppPackageSelections = {};
let recentMessagesScanDepth = 8;
let autoPopupOnNewMatch = false;

// Simulated/recent chat messages for testing chat detection tab
let simulatedChatMessages = [
  "สนใจ HBO Go กับ WeTV VIP ครับ มีโปรคู่ไหม",
  "Netflix พรีเมียม 1 เดือน พร้อมโอนค่ะ",
  "Canva Pro กับ iQIYI รายปีคิดราคารวมเท่าไหร่ครับ",
  "มี Bilibili กับ YOUKU ไหมครับ",
  "MonoMax กับ ONE D มีแบบกี่เดือนบ้างครับ",
  "GagaOOLala มีจอว่างไหมคะ",
  "แจ้งปัญหาจอ Netflix เข้าไม่ได้ค่ะ",
  "ขอบคุณมากครับ โอนเงินเรียบร้อยแล้ว"
];

function getRecentModalApps() {
  const result = [];
  const seenKeys = new Set();

  function norm(str) {
    return (str || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function getBaseKey(str, fallback = "") {
    const rawLower = `${str || ""} ${fallback || ""}`.toLowerCase();
    const s = norm(`${str || ""} ${fallback || ""}`);
    if (s.includes("netflix")) return "netflix";
    if (s.includes("mono")) return "monomax";
    if (s.includes("hbo") || s.includes("max")) return "hbo";
    if (s.includes("bilibili") || s.includes("bili")) return "bilibili";
    if (s.includes("wetv")) return "wetv";
    if (s.includes("iqiyi") || /\biq\b/.test(rawLower) || rawLower.includes("อ้ายฉีอี้")) return "iqiyi";
    if (s.includes("canva")) return "canva";
    if (s.includes("youku")) return "youku";
    if (s.includes("oned")) return "oned";
    if (s.includes("gaga")) return "gagaoolala";
    if (s.includes("disney") || s.includes("hotstar")) return "disney";
    if (s.includes("prime") || s.includes("amazon")) return "prime";
    if (s.includes("viu")) return "viu";
    if (s.includes("youtube")) return "youtube";
    if (s.includes("spotify")) return "spotify";
    return s;
  }

  // Count currently available (non-expired, non-broken) screens per app_id
  const availCountByAppId = new Map();
  (allAccountsList || []).forEach(acc => {
    if (!acc || acc.status !== "available" || acc.hasBroken) return;
    if (acc.expiry_date && getAccountRemainingDays(acc.expiry_date) <= 0) return;
    const keyId = String(acc.app_id || "");
    if (!keyId) return;
    availCountByAppId.set(keyId, (availCountByAppId.get(keyId) || 0) + 1);
  });

  // 1. Default presets (matched cleanly against rawApps using BOTH display_name and name)
  const presets = [
    { id: "netflix", name: "Netflix UHD 4K", display_name: "Netflix UHD 4K", theme_color: "#ef4444", keywords: "netflix,เน็ตฟลิก,เนตฟลิก,nf" },
    { id: "disney", name: "Disney+ Hotstar", display_name: "Disney+ Hotstar", theme_color: "#3b82f6", keywords: "disney,hotstar,ดิสนีย์" },
    { id: "iqiyi", name: "IQIYI", display_name: "IQIYI", theme_color: "#22c55e", keywords: "iqiyi,iq,อ้ายฉีอี้" },
    { id: "wetv", name: "WeTV VIP", display_name: "WeTV VIP", theme_color: "#10b981", keywords: "wetv,we tv,วีทีวี" },
    { id: "prime", name: "Prime Video", display_name: "Prime Video", theme_color: "#0284c7", keywords: "prime,amazon,ไพรม์" },
    { id: "hbo", name: "HBO Go / MAX", display_name: "HBO Go / MAX", theme_color: "#a855f7", keywords: "hbo,max,เอชบีโอ" },
    { id: "viu", name: "Viu", display_name: "Viu", theme_color: "#f59e0b", keywords: "viu,วิว" },
    { id: "bilibili", name: "Bilibili", display_name: "Bilibili", theme_color: "#38bdf8", keywords: "bilibili,bili,บิลิ" },
    { id: "canva", name: "Canva Pro", display_name: "Canva Pro", theme_color: "#06b6d4", keywords: "canva,แคนวา" },
    { id: "youku", name: "YOUKU", display_name: "YOUKU", theme_color: "#f43f5e", keywords: "youku,โยวคู่" },
    { id: "monomax", name: "MonoMax", display_name: "MonoMax", theme_color: "#f97316", keywords: "monomax,mono,โมโน" },
    { id: "oned", name: "ONE D", display_name: "ONE D", theme_color: "#ec4899", keywords: "one d,oned,วันดี" },
    { id: "gagaoolala", name: "GagaOOLala", display_name: "GagaOOLala", theme_color: "#a855f7", keywords: "gagaoolala,gaga,กาก้า" }
  ];

  presets.forEach(p => {
    const key = getBaseKey(p.display_name, p.name);
    seenKeys.add(key);

    const foundInDb = (rawApps || []).find(a => getBaseKey(a.display_name, a.name) === key);
    const resolvedId = foundInDb ? String(foundInDb.id) : p.id;
    const cleanLabel = cleanAppDisplayName((foundInDb && (foundInDb.display_name || foundInDb.name)) || p.display_name);
    result.push({
      id: resolvedId,
      name: (foundInDb && foundInDb.name) || p.name,
      display_name: cleanLabel || p.display_name,
      theme_color: (foundInDb && foundInDb.theme_color) || getAppTheme(cleanLabel, foundInDb?.name || p.name).color || p.theme_color,
      keywords: [p.keywords, foundInDb?.keywords].filter(Boolean).join(","),
      availCount: availCountByAppId.get(resolvedId) || 0,
      dbApp: foundInDb || null
    });
  });

  // 2. Add any additional apps from rawApps not already matched in presets
  if (rawApps && rawApps.length > 0) {
    rawApps.forEach(app => {
      const key = getBaseKey(app.display_name, app.name);
      if (key && !seenKeys.has(key)) {
        seenKeys.add(key);
        const resolvedId = String(app.id);
        const cleanLabel = cleanAppDisplayName(app.display_name || app.name || "App");
        result.push({
          id: resolvedId,
          name: app.name || app.display_name || "App",
          display_name: cleanLabel,
          theme_color: app.theme_color || getAppTheme(cleanLabel, app.name || "").color || "#a855f7",
          keywords: app.keywords || "",
          availCount: availCountByAppId.get(resolvedId) || 0,
          dbApp: app
        });
      }
    });
  }

  // Sort apps with available stock first (highest stock first), then remaining apps in preset order
  result.sort((a, b) => {
    const aHas = a.availCount > 0 ? 1 : 0;
    const bHas = b.availCount > 0 ? 1 : 0;
    if (aHas !== bHas) return bHas - aHas;
    if (aHas && bHas && a.availCount !== b.availCount) return b.availCount - a.availCount;
    return 0;
  });

  return result;
}

function getPackagesForModalApp(app) {
  let pkgs = [];
  let hasConfiguredDbPkgs = false;
  if (rawPackages && rawPackages.length > 0) {
    const matchedDbPkgs = rawPackages.filter(p => {
      if (p.app_id && (String(p.app_id) === String(app.id) || String(p.app_id) === app.name)) return true;
      if (p.app_name && p.app_name.toLowerCase() === app.name.toLowerCase()) return true;
      return false;
    });
    if (matchedDbPkgs.length > 0) {
      hasConfiguredDbPkgs = true;
      pkgs = matchedDbPkgs.filter(p => !isPackageSaleDisabled(p));
    }
  }

  if (hasConfiguredDbPkgs) {
    return pkgs;
  }

  if (pkgs.length === 0) {
    const foundPkgNames = new Set();
    (allAccountsList || []).forEach(acc => {
      const matchApp = (acc.app_id && String(acc.app_id) === String(app.id)) ||
                       (acc.app_name && acc.app_name.toLowerCase() === app.name.toLowerCase());
      if (matchApp && acc.package_name && !foundPkgNames.has(acc.package_name)) {
        foundPkgNames.add(acc.package_name);
        pkgs.push({
          id: `pkg_${app.id}_${acc.package_name}`,
          app_id: app.id,
          name: acc.package_name,
          price: acc.price || 89
        });
      }
    });
  }

  if (pkgs.length === 0) {
    pkgs = [
      { id: `pkg_${app.id}_1m`, app_id: app.id, name: "1 เดือน (30 วัน)", price: 89 },
      { id: `pkg_${app.id}_3m`, app_id: app.id, name: "3 เดือน (90 วัน)", price: 239 },
      { id: `pkg_${app.id}_1y`, app_id: app.id, name: "1 ปี (365 วัน)", price: 690 }
    ];
  }

  return pkgs;
}

function generateMultiAppSalesOfferScript(selectedApps) {
  if (!selectedApps || selectedApps.length === 0) return "";
  const blocks = selectedApps.map(app => {
    const dbApp = app.dbApp || (rawApps || []).find(a => String(a.id) === String(app.id)) || null;
    if (dbApp) {
      const stockScript = typeof generateSalesScriptBasedOnStock === "function"
        ? generateSalesScriptBasedOnStock(dbApp)
        : "";
      if (stockScript && stockScript.trim()) return stockScript.trim();
      const normalScript = typeof generateNormalSalesScript === "function"
        ? generateNormalSalesScript(dbApp)
        : "";
      if (normalScript && normalScript.trim()) return normalScript.trim();
    }
    const pkgs = getPackagesForModalApp(app);
    const pkgLines = pkgs.map(p => `🔹 ${p.name} — ${p.price || 0} บาท`).join("\n");
    return `🎬 *${(app.display_name || app.name || "").toUpperCase()}*\n${pkgLines}`;
  }).filter(Boolean);

  if (blocks.length === 1) return blocks[0];
  return `✨ *รายการเสนอขายแพ็กเกจ (${blocks.length} แอป)* ✨\n\n` + blocks.join("\n\n═══════════════════\n\n");
}

function generateMultiAppPaymentScript(appPackagePairs) {
  if (!appPackagePairs || appPackagePairs.length === 0) return "";

  let totalPrice = 0;
  let itemsText = "";

  appPackagePairs.forEach((item, index) => {
    totalPrice += item.price;
    let itemPkgName = item.pkg.name || "แพ็กเกจมาตรฐาน";
    if (item.isClearance) {
      itemPkgName = item.clearanceLabel || `${itemPkgName} (⚡️ โละเคลียร์สต็อก เหลือ ${item.clearanceDays || 0} วัน)`;
    }
    itemsText += `${index + 1}. 📱 *${item.app.display_name || item.app.name}*\n` +
      `   📦 แพ็กเกจ: ${itemPkgName}\n` +
      `   💵 ราคา: *${item.price} บาท*\n\n`;
  });

  let script = `🛍️ *สรุปรายการสั่งซื้อร่วมกัน (${appPackagePairs.length} แอป)*\n` +
    `───────────────────\n` +
    itemsText.trim() + `\n` +
    `───────────────────\n` +
    `💰 *ยอดชำระรวมทั้งหมด: ${totalPrice} บาท*\n` +
    `───────────────────\n` +
    `🏦 *ช่องทางชำระเงินหลัก (โอนเงินผ่านธนาคาร)* ✿♡\n` +
    `───────────────────\n` +
    `🏛️ ธนาคารกสิกรไทย (KBANK)\n` +
    `เลขบัญชี: \`1231634114\` (แตะคัดลอกเลขบัญชีได้เลย)\n` +
    `👤 ชื่อบัญชี: สมิตานัน\n` +
    `───────────────────\n` +
    `🍤 โอนเงินเรียบร้อยแล้ว แจ้งสลิปด้วยนะคะ ขอบคุณค่ะ 🍤`;

  return script;
}

function classifyMessageIntent(text = "") {
  const lower = text.toLowerCase();
  const buyKeywords = ["สนใจ", "ซื้อ", "ราคา", "กี่บาท", "สั่ง", "รับ", "แพ็ก", "จอ", "โปร", "พร้อมโอน", "มีไหม"];
  const problemKeywords = ["เข้าไม่ได้", "พัง", "รหัสผิด", "ดูไม่ได้", "หลุด", "เมลดับ", "หมดอายุ", "เคลม", "แจ้งปัญหา"];
  const askKeywords = ["ถาม", "สอบถาม", "ยังอยู่ไหม", "ว่างไหม"];

  if (problemKeywords.some(k => lower.includes(k))) {
    return { tag: "🔧 แจ้งปัญหา", bg: "rgba(239, 68, 68, 0.2)", color: "#f87171", border: "rgba(239, 68, 68, 0.4)", class: "broken" };
  }
  if (buyKeywords.some(k => lower.includes(k))) {
    return { tag: "🛒 สนใจสั่งซื้อ", bg: "rgba(16, 185, 129, 0.2)", color: "#34d399", border: "rgba(16, 185, 129, 0.4)", class: "buy" };
  }
  if (askKeywords.some(k => lower.includes(k))) {
    return { tag: "❓ สอบถาม", bg: "rgba(56, 189, 248, 0.2)", color: "#38bdf8", border: "rgba(56, 189, 248, 0.4)", class: "ask" };
  }
  return null;
}

function isAppKeywordMatched(text = "", app) {
  if (!text || !app) return false;
  const lower = text.toLowerCase();
  const names = [app.name, app.display_name, ...(app.keywords ? app.keywords.split(',') : [])].filter(Boolean);
  return names.some(n => {
    const cleaned = n.trim().toLowerCase();
    return cleaned && lower.includes(cleaned);
  });
}

function openRecentMessagesModal(defaultTab = "multi") {
  currentRecentMessagesTab = defaultTab;
  const overlay = document.getElementById("recent-msg-modal-overlay");
  if (!overlay) return;

  overlay.classList.add("open");
  isRecentMessagesModalOpen = true;

  overlay.querySelectorAll(".recent-msg-modal-tab-btn").forEach(btn => {
    if (btn.getAttribute("data-tab") === currentRecentMessagesTab) {
      btn.classList.add("active");
    } else {
      btn.classList.remove("active");
    }
  });

  renderRecentMessagesModalContent();
}

function closeRecentMessagesModal() {
  const overlay = document.getElementById("recent-msg-modal-overlay");
  if (overlay) overlay.classList.remove("open");
  isRecentMessagesModalOpen = false;
}

function renderRecentMessagesModalContent() {
  const overlay = document.getElementById("recent-msg-modal-overlay");
  if (!overlay) return;

  const bodyEl = document.getElementById("recent-msg-modal-body");
  const footerEl = document.getElementById("recent-msg-modal-footer");
  if (!bodyEl || !footerEl) return;

  bodyEl.innerHTML = "";
  footerEl.innerHTML = "";

  const allApps = getRecentModalApps();

  if (currentRecentMessagesTab === "multi") {
    renderRecentMessagesMultiTab(bodyEl, footerEl, allApps);
  } else if (currentRecentMessagesTab === "bubbles") {
    renderRecentMessagesBubblesTab(bodyEl, footerEl, allApps);
  } else if (currentRecentMessagesTab === "settings") {
    renderRecentMessagesSettingsTab(bodyEl, footerEl);
  }
}

// ----------------------------------------------------------------------------
// Tab 2: 📁 เลือกหลายแอป (Multi-App Upsell & Combined Payment)
// ----------------------------------------------------------------------------
function renderRecentMessagesMultiTab(bodyEl, footerEl, allApps) {
  // Keep only valid app IDs that still exist in allApps
  const validIdsSet = new Set(allApps.map(a => a.id));
  manualSelectedAppIds = manualSelectedAppIds.filter(id => validIdsSet.has(id));
  const inStockAppsCount = allApps.filter(a => a.availCount > 0).length;

  bodyEl.innerHTML = `
    <div style="display: flex; flex-direction: column; gap: 10px;">
      <div class="multi-section-bar">
        <span class="multi-section-title">📁 1. แตะเลือกแอปที่ต้องการเสนอขาย</span>
        <div class="multi-section-actions">
          ${inStockAppsCount > 0 ? `<button id="modal-btn-select-instock" class="prem-btn-mini-pill is-emerald" type="button" title="เลือกเฉพาะแอปที่มีจอว่างพร้อมขายตอนนี้">🟢 พร้อมขาย (${inStockAppsCount})</button>` : ''}
          <button id="modal-btn-select-all" class="prem-btn-mini-pill" type="button">✔ ทั้งหมด</button>
          <button id="modal-btn-clear-all" class="prem-btn-mini-pill is-danger" type="button">✕ ล้าง</button>
        </div>
      </div>

      <div class="manual-multi-app-grid" id="modal-multi-apps-container">
        ${allApps.map(app => {
          const isChecked = manualSelectedAppIds.includes(app.id);
          const theme = getAppTheme(app.display_name, app.name);
          const hasStock = app.availCount > 0;
          return `
            <label class="manual-app-chip-item ${isChecked ? 'active' : ''} ${hasStock ? 'has-stock' : 'no-stock'}" data-app-id="${escapeHtml(app.id)}" style="--chip-brand: ${theme.color || app.theme_color};">
              <input type="checkbox" class="modal-app-chk" data-app-id="${escapeHtml(app.id)}" ${isChecked ? 'checked' : ''}>
              <span class="multi-chip-logo">${getAppLogoHtml(app.display_name, "sm", theme)}</span>
              <span class="multi-chip-name">${escapeHtml(app.display_name)}</span>
              <span class="multi-chip-stock ${hasStock ? 'in' : 'out'}">${hasStock ? `${app.availCount}` : '0'}</span>
              <span class="multi-chip-check" aria-hidden="true">✓</span>
            </label>
          `;
        }).join('')}
      </div>

      <!-- Package Selection & Combined Payment Section -->
      <div id="modal-multi-pkg-section" class="multi-pkg-section">
        <div class="multi-pkg-section-head">
          <span class="multi-pkg-section-title">📦 2. แตะเลือกแพ็กเกจย่อยของแต่ละแอป</span>
          <span id="modal-multi-pkg-summary-badge" class="multi-pkg-total-badge">ยอดรวม: ฿0</span>
        </div>
        <div id="modal-multi-pkg-list" class="multi-pkg-list">
          <!-- Dynamic Package Rows -->
        </div>
      </div>
    </div>
  `;

  function syncAppTileStates() {
    const selectedSet = new Set(manualSelectedAppIds);
    bodyEl.querySelectorAll(".modal-app-chk").forEach(chk => {
      const id = chk.getAttribute("data-app-id");
      const checked = selectedSet.has(id);
      chk.checked = checked;
      const label = chk.closest(".manual-app-chip-item");
      if (label) label.classList.toggle("active", checked);
    });
  }

  // Dynamic UI update for 1-tap package selection and total amount
  function updateMultiAppPackageUI() {
    const listEl = bodyEl.querySelector("#modal-multi-pkg-list");
    const badgeEl = bodyEl.querySelector("#modal-multi-pkg-summary-badge");
    const footerCountEl = document.getElementById("modal-footer-count");
    const sendPaymentBtn = document.getElementById("modal-send-multi-payment-btn");
    const copyOfferBtn = document.getElementById("modal-submit-multi-btn");

    if (!listEl) return;

    const checkedChks = bodyEl.querySelectorAll(".modal-app-chk:checked");
    const checkedAppIds = Array.from(checkedChks).map(c => c.getAttribute("data-app-id"));
    manualSelectedAppIds = checkedAppIds;

    if (footerCountEl) footerCountEl.textContent = checkedAppIds.length;

    if (checkedAppIds.length === 0) {
      listEl.innerHTML = `
        <div class="multi-pkg-empty-hint">
          💡 แตะเลือกแอปด้านบนเพื่อเลือกแพ็กเกจ 1-Tap และคัดลอกสคริปต์เสนอขาย / ชำระเงินรวมได้ทันที
        </div>
      `;
      if (badgeEl) badgeEl.textContent = "ยอดรวม: ฿0";
      if (sendPaymentBtn) {
        sendPaymentBtn.disabled = true;
        sendPaymentBtn.innerHTML = "💳 คัดลอกสคริปต์ชำระเงินรวม";
      }
      if (copyOfferBtn) {
        copyOfferBtn.disabled = true;
        copyOfferBtn.innerHTML = "📢 คัดลอกบทเสนอขายรวม";
      }
      return;
    }

    if (sendPaymentBtn) sendPaymentBtn.disabled = false;
    if (copyOfferBtn) copyOfferBtn.disabled = false;

    let totalSum = 0;
    listEl.innerHTML = "";

    checkedAppIds.forEach(appId => {
      const app = allApps.find(a => a.id === appId);
      if (!app) return;

      const appPackages = getPackagesForModalApp(app);
      if (appPackages.length === 0) return;

      let selectedVal = multiAppPackageSelections[app.id];
      let activeOpt = appPackages.find(p => String(p.id) === String(selectedVal));
      if (!activeOpt) {
        activeOpt = appPackages[0];
        selectedVal = activeOpt ? activeOpt.id : "";
        multiAppPackageSelections[app.id] = selectedVal;
      }

      const itemPrice = activeOpt ? (Number(activeOpt.price) || 0) : 0;
      totalSum += itemPrice;

      const theme = getAppTheme(app.display_name, app.name);
      const row = document.createElement("div");
      row.className = "modal-pkg-row";

      const pillsHtml = appPackages.map(p => {
        const isSel = String(p.id) === String(selectedVal);
        const priceNum = Number(p.price) || 0;
        return `
          <button type="button" class="multi-pkg-pill-btn ${isSel ? 'active' : ''}" data-app-id="${escapeHtml(app.id)}" data-pkg-id="${escapeHtml(p.id)}" title="${escapeHtml(p.name)} (${priceNum} บาท)">
            <span class="multi-pkg-pill-name">${escapeHtml(p.name)}</span>
            <span class="multi-pkg-pill-price">${priceNum}฿</span>
          </button>
        `;
      }).join('');

      row.innerHTML = `
        <div class="modal-pkg-row-head">
          <div class="modal-pkg-row-app">
            <span class="multi-chip-logo">${getAppLogoHtml(app.display_name, "sm", theme)}</span>
            <span class="app-name" title="${escapeHtml(app.display_name)}">${escapeHtml(app.display_name)}</span>
          </div>
          <div class="modal-pkg-row-head-right">
            <span class="modal-pkg-price">฿${itemPrice}</span>
            <button type="button" class="modal-pkg-remove-btn" data-remove-app-id="${escapeHtml(app.id)}" title="นำ ${escapeHtml(app.display_name)} ออก">✕</button>
          </div>
        </div>
        <div class="multi-pkg-pills-wrap">
          ${pillsHtml}
        </div>
      `;

      row.querySelectorAll(".multi-pkg-pill-btn").forEach(btn => {
        btn.addEventListener("click", () => {
          haptic();
          multiAppPackageSelections[app.id] = btn.getAttribute("data-pkg-id");
          updateMultiAppPackageUI();
        });
      });

      const removeBtn = row.querySelector(".modal-pkg-remove-btn");
      if (removeBtn) {
        removeBtn.addEventListener("click", () => {
          haptic();
          manualSelectedAppIds = manualSelectedAppIds.filter(id => id !== app.id);
          syncAppTileStates();
          updateMultiAppPackageUI();
        });
      }

      listEl.appendChild(row);
    });

    if (badgeEl) badgeEl.textContent = `ยอดรวม: ฿${totalSum}`;
    if (sendPaymentBtn) {
      sendPaymentBtn.innerHTML = `💳 สคริปต์ชำระเงิน (${checkedAppIds.length} แอป • ฿${totalSum})`;
    }
    if (copyOfferBtn) {
      copyOfferBtn.innerHTML = `📢 คัดลอกบทเสนอขาย (${checkedAppIds.length} แอป)`;
    }
  }

  // Bind checkbox clicks
  bodyEl.querySelectorAll(".modal-app-chk").forEach(chk => {
    chk.addEventListener("change", () => {
      haptic();
      const label = chk.closest(".manual-app-chip-item");
      if (label) label.classList.toggle("active", chk.checked);
      updateMultiAppPackageUI();
    });
  });

  // Select in-stock, select all & clear all buttons
  const btnSelectInStock = bodyEl.querySelector("#modal-btn-select-instock");
  if (btnSelectInStock) {
    btnSelectInStock.addEventListener("click", () => {
      haptic();
      manualSelectedAppIds = allApps.filter(a => a.availCount > 0).map(a => a.id);
      syncAppTileStates();
      updateMultiAppPackageUI();
    });
  }

  const btnSelectAll = bodyEl.querySelector("#modal-btn-select-all");
  if (btnSelectAll) {
    btnSelectAll.addEventListener("click", () => {
      haptic();
      manualSelectedAppIds = allApps.map(a => a.id);
      syncAppTileStates();
      updateMultiAppPackageUI();
    });
  }

  const btnClearAll = bodyEl.querySelector("#modal-btn-clear-all");
  if (btnClearAll) {
    btnClearAll.addEventListener("click", () => {
      haptic();
      manualSelectedAppIds = [];
      syncAppTileStates();
      updateMultiAppPackageUI();
    });
  }

  // Footer Actions
  footerEl.innerHTML = `
    <div class="recent-msg-modal-footer-inner">
      <div class="modal-footer-top-row">
        <div class="modal-footer-count-box">
          เลือกแล้ว <span style="color: #c084fc; font-weight: 800;" id="modal-footer-count">${manualSelectedAppIds.length}</span> แอป
        </div>
        <button id="modal-close-footer-btn" class="prem-btn-secondary modal-footer-close-btn" type="button">✕ ปิด</button>
      </div>
      <div class="modal-footer-actions-row">
        <button id="modal-send-multi-payment-btn" class="prem-btn modal-btn-send-payment" type="button">💳 คัดลอกสคริปต์ชำระเงินรวม</button>
        <button id="modal-submit-multi-btn" class="prem-btn modal-btn-submit-offer" type="button">📢 คัดลอกบทเสนอขายรวม</button>
      </div>
    </div>
  `;

  function flashButtonCopied(btnEl, successText) {
    if (!btnEl) return;
    const prev = btnEl.innerHTML;
    btnEl.innerHTML = successText;
    btnEl.classList.add("is-copied");
    setTimeout(() => {
      btnEl.classList.remove("is-copied");
      if (document.body.contains(btnEl)) {
        btnEl.innerHTML = prev;
      }
    }, 1400);
  }

  const sendPaymentBtn = footerEl.querySelector("#modal-send-multi-payment-btn");
  if (sendPaymentBtn) {
    sendPaymentBtn.addEventListener("click", async () => {
      haptic();
      const checkedChks = bodyEl.querySelectorAll(".modal-app-chk:checked");
      const selectedPairs = [];

      checkedChks.forEach(chk => {
        const appId = chk.getAttribute("data-app-id");
        const app = allApps.find(a => a.id === appId);
        if (!app) return;

        const appPackages = getPackagesForModalApp(app);
        const selVal = multiAppPackageSelections[app.id] || (appPackages[0] ? appPackages[0].id : null);
        const pkg = appPackages.find(p => String(p.id) === String(selVal)) || appPackages[0];

        if (pkg) {
          selectedPairs.push({
            app,
            pkg,
            price: Number(pkg.price) || 0
          });
        }
      });

      if (selectedPairs.length === 0) {
        showToast("⚠️ โปรดเลือกแอปอย่างน้อย 1 แอป");
        return;
      }

      const script = generateMultiAppPaymentScript(selectedPairs);
      await copyToClipboard(script);
      const totalSum = selectedPairs.reduce((acc, curr) => acc + curr.price, 0);
      flashButtonCopied(sendPaymentBtn, `✅ คัดลอกแล้ว (฿${totalSum})`);
      showToast(`🟢 คัดลอกสคริปต์ชำระเงินรวม ${selectedPairs.length} แอป (฿${totalSum}) เรียบร้อยแล้ว! 🚀`);
    });
  }

  const submitMultiBtn = footerEl.querySelector("#modal-submit-multi-btn");
  if (submitMultiBtn) {
    submitMultiBtn.addEventListener("click", async () => {
      haptic();
      const checkedChks = bodyEl.querySelectorAll(".modal-app-chk:checked");
      const selectedIds = Array.from(checkedChks).map(c => c.getAttribute("data-app-id"));

      if (selectedIds.length === 0) {
        showToast("⚠️ โปรดเลือกแอปอย่างน้อย 1 แอป");
        return;
      }

      manualSelectedAppIds = selectedIds;
      const selectedApps = selectedIds.map(id => allApps.find(a => a.id === id)).filter(Boolean);
      const offerScript = generateMultiAppSalesOfferScript(selectedApps);
      if (offerScript) {
        await copyToClipboard(offerScript);
      }

      flashButtonCopied(submitMultiBtn, `✅ คัดลอกแล้ว (${selectedApps.length} แอป)`);
      showToast(`📢 คัดลอกบทเสนอขายรวม ${selectedApps.length} แอปเรียบร้อย! ✨`);
    });
  }

  const closeFooterBtn = footerEl.querySelector("#modal-close-footer-btn");
  if (closeFooterBtn) {
    closeFooterBtn.addEventListener("click", () => {
      haptic();
      closeRecentMessagesModal();
    });
  }

  // Initial trigger to calculate
  updateMultiAppPackageUI();
}

// ----------------------------------------------------------------------------
// Tab 1: 💬 แชทล่าสุด (Recent Messages & Intent Detector)
// ----------------------------------------------------------------------------
function renderRecentMessagesBubblesTab(bodyEl, footerEl, allApps) {
  bodyEl.innerHTML = `
    <div style="display: flex; flex-direction: column; gap: 10px;">
      <!-- Quick Chat Input Tester -->
      <div style="background: rgba(30, 41, 59, 0.4); padding: 10px 12px; border-radius: 12px; border: 1px solid rgba(255,255,255,0.08);">
        <div style="font-size: 11px; font-weight: 700; color: #38bdf8; margin-bottom: 6px;">💬 ทดสอบวิเคราะห์ข้อความลูกค้า (พิมพ์หรือวางแชท):</div>
        <div style="display: flex; gap: 6px;">
          <input type="text" id="modal-test-chat-input" class="prem-input" style="margin-bottom: 0; font-size: 11.5px; height: 32px; flex: 1;" placeholder="เช่น: สนใจ HBO กับ WeTV รายเดือน พร้อมโอนครับ...">
          <button type="button" id="modal-btn-add-chat-test" class="prem-btn" style="padding: 0 12px; height: 32px; font-size: 11px; margin: 0; background: linear-gradient(135deg, #38bdf8, #0284c7);">⚡ ตรวจจับ</button>
        </div>
      </div>

      <!-- Messages List -->
      <div id="modal-recent-bubbles-list" style="display: flex; flex-direction: column; gap: 8px; max-height: 280px; overflow-y: auto; padding-right: 2px;">
        <!-- Injected Below -->
      </div>
    </div>
  `;

  const bubblesContainer = bodyEl.querySelector("#modal-recent-bubbles-list");
  const testInput = bodyEl.querySelector("#modal-test-chat-input");
  const testAddBtn = bodyEl.querySelector("#modal-btn-add-chat-test");

  function renderBubblesRows() {
    if (!bubblesContainer) return;
    bubblesContainer.innerHTML = "";

    const visibleMsgs = simulatedChatMessages.slice(0, recentMessagesScanDepth || 8);

    visibleMsgs.forEach(msgText => {
      const row = document.createElement("div");
      row.className = "recent-msg-row";

      const intent = classifyMessageIntent(msgText);
      const intentBadge = intent
        ? `<span class="prem-badge ${intent.class === 'broken' ? 'pulse' : ''}" style="background: ${intent.bg}; border: 1px solid ${intent.border}; color: ${intent.color}; font-size: 9px; padding: 2px 6px; border-radius: 4px; font-weight: 700; margin-right: 6px; flex-shrink: 0;">${intent.tag}</span>`
        : "";

      const matchedApps = allApps.filter(app => isAppKeywordMatched(msgText, app));

      let matchedBadgesHtml = "";
      if (matchedApps.length > 0) {
        matchedBadgesHtml = matchedApps.map(app => `
          <button type="button" class="matched-badge btn-select-matched-app" data-app-id="${app.id}" title="แตะเพื่อเลือกแอปนี้ไปเสนอขาย" style="cursor: pointer; border: 1px solid rgba(62, 207, 142, 0.4); background: rgba(62, 207, 142, 0.15);">
            <span style="width: 6px; height: 6px; border-radius: 50%; background: ${app.theme_color}; display: inline-block;"></span>
            <span>+ ${app.display_name}</span>
          </button>
        `).join('');
      } else {
        matchedBadgesHtml = `<span style="font-size: 10px; color: rgba(255,255,255,0.4);">-</span>`;
      }

      row.innerHTML = `
        <div style="display: flex; align-items: center; min-width: 0; flex: 1; overflow: hidden; gap: 4px;">
          ${intentBadge}
          <span style="font-size: 11.5px; color: #ffffff; text-overflow: ellipsis; overflow: hidden; white-space: nowrap; font-weight: 500;" title="${msgText}">💬 "${msgText}"</span>
        </div>
        <div style="display: flex; gap: 4px; flex-wrap: wrap; align-items: center; flex-shrink: 0;">
          ${matchedBadgesHtml}
        </div>
      `;

      // Click matched badge to select app and jump to multi tab
      row.querySelectorAll(".btn-select-matched-app").forEach(btn => {
        btn.addEventListener("click", () => {
          haptic();
          const appId = btn.getAttribute("data-app-id");
          if (appId && !manualSelectedAppIds.includes(appId)) {
            manualSelectedAppIds.push(appId);
          }
          openRecentMessagesModal("multi");
          showToast(`✨ เพิ่มแอปไปที่โหมดเสนอขายหลายแอปแล้ว!`);
        });
      });

      bubblesContainer.appendChild(row);
    });
  }

  if (testAddBtn && testInput) {
    const handleAdd = () => {
      const val = testInput.value.trim();
      if (!val) return;
      haptic();
      simulatedChatMessages.unshift(val);
      testInput.value = "";
      renderBubblesRows();
      showToast(`🟢 วิเคราะห์ข้อความแชทใหม่เรียบร้อย`);
    };
    testAddBtn.addEventListener("click", handleAdd);
    testInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") handleAdd();
    });
  }

  renderBubblesRows();

  // Footer for bubbles
  footerEl.innerHTML = `
    <div class="recent-msg-modal-footer-inner">
      <div class="modal-footer-top-row">
        <div class="modal-footer-count-box">
          แสดง <span style="color: #38bdf8; font-weight: 800;">${Math.min(simulatedChatMessages.length, recentMessagesScanDepth || 8)}</span> ข้อความล่าสุด
        </div>
        <button id="modal-close-footer-btn" class="prem-btn-secondary modal-footer-close-btn" type="button">✕ ปิดหน้าต่าง</button>
      </div>
      <div class="modal-footer-actions-row">
        <button id="modal-bubbles-goto-multi" class="prem-btn modal-btn-submit-offer" type="button">📁 ไปที่โหมดเสนอขายหลายแอป</button>
      </div>
    </div>
  `;

  const gotoMultiBtn = footerEl.querySelector("#modal-bubbles-goto-multi");
  if (gotoMultiBtn) {
    gotoMultiBtn.addEventListener("click", () => {
      haptic();
      openRecentMessagesModal("multi");
    });
  }

  const closeFooterBtn = footerEl.querySelector("#modal-close-footer-btn");
  if (closeFooterBtn) {
    closeFooterBtn.addEventListener("click", () => {
      haptic();
      closeRecentMessagesModal();
    });
  }
}

// ----------------------------------------------------------------------------
// Tab 3: ⚙️ ตั้งค่าตรวจจับ (Detection Settings)
// ----------------------------------------------------------------------------
function renderRecentMessagesSettingsTab(bodyEl, footerEl) {
  bodyEl.innerHTML = `
    <div style="display: flex; flex-direction: column; gap: 14px;">
      <div style="background: rgba(30, 41, 59, 0.4); padding: 14px; border-radius: 12px; border: 1px solid rgba(255,255,255,0.08);">
        <div style="font-size: 12.5px; font-weight: 700; color: #38bdf8; margin-bottom: 6px;">🔍 ความลึกในการสแกนข้อความแชท (Scan Depth)</div>
        <div style="font-size: 11px; color: rgba(255,255,255,0.6); margin-bottom: 12px; line-height: 1.4;">เลือกจำนวนข้อความย้อนหลังที่ต้องการให้ระบบวิเคราะห์คำสำคัญสินค้าและเจตนาของลูกค้า</div>
        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
          ${[5, 8, 12, 20].map(depth => `
            <button type="button" class="scan-depth-pill ${recentMessagesScanDepth === depth ? 'active' : ''}" data-depth="${depth}">
              ${depth} ข้อความ ${depth === 8 ? '(แนะนำ)' : ''}
            </button>
          `).join('')}
        </div>
      </div>

      <div style="background: rgba(30, 41, 59, 0.4); padding: 14px; border-radius: 12px; border: 1px solid rgba(255,255,255,0.08); display: flex; align-items: center; justify-content: space-between; gap: 12px;">
        <div>
          <div style="font-size: 12.5px; font-weight: 700; color: #3ecf8e; margin-bottom: 4px;">⚡ เด้งป๊อปอัพอัตโนมัติเมื่อพบแอปใหม่ (Auto Popup)</div>
          <div style="font-size: 11px; color: rgba(255,255,255,0.6); line-height: 1.4;">เปิดหน้าต่างป๊อปอัพขึ้นมาโดยอัตโนมัติทันทีเมื่อตรวจพบชื่อสินค้าในแชท</div>
        </div>
        <label class="prem-switch" style="cursor: pointer; flex-shrink: 0;">
          <input type="checkbox" id="modal-auto-popup-toggle" ${autoPopupOnNewMatch ? 'checked' : ''}>
          <span class="prem-slider"></span>
        </label>
      </div>
    </div>
  `;

  bodyEl.querySelectorAll(".scan-depth-pill").forEach(btn => {
    btn.addEventListener("click", () => {
      haptic();
      recentMessagesScanDepth = parseInt(btn.getAttribute("data-depth"));
      renderRecentMessagesModalContent();
      showToast(`🟢 ตั้งค่าความลึกสแกนเป็น ${recentMessagesScanDepth} ข้อความแล้ว`);
    });
  });

  const autoPopupChk = bodyEl.querySelector("#modal-auto-popup-toggle");
  if (autoPopupChk) {
    autoPopupChk.addEventListener("change", () => {
      haptic();
      autoPopupOnNewMatch = autoPopupChk.checked;
      showToast(`🟢 Auto Popup: ${autoPopupOnNewMatch ? 'เปิดใช้งาน' : 'ปิดใช้งาน'}`);
    });
  }

  footerEl.innerHTML = `
    <div class="recent-msg-modal-footer-inner">
      <div class="modal-footer-top-row">
        <div class="modal-footer-count-box">
          ⚙️ บันทึกการตั้งค่าลงหน่วยความจำอัตโนมัติ
        </div>
        <button id="modal-close-footer-btn" class="prem-btn-secondary modal-footer-close-btn" type="button">✕ ปิดหน้าต่าง</button>
      </div>
    </div>
  `;

  const closeFooterBtn = footerEl.querySelector("#modal-close-footer-btn");
  if (closeFooterBtn) {
    closeFooterBtn.addEventListener("click", () => {
      haptic();
      closeRecentMessagesModal();
    });
  }
}

// ============================================================================
// 🧹 Bulk Cleanup Expired Accounts Modal
// ============================================================================
function openCleanupExpiredAccountsModal() {
  const existing = document.getElementById("boss-cleanup-expired-modal");
  if (existing) existing.remove();

  const overlay = document.createElement("div");
  overlay.id = "boss-cleanup-expired-modal";
  overlay.style.cssText = "position: fixed; inset: 0; z-index: 99999; background: rgba(2, 6, 23, 0.82); backdrop-filter: blur(5px); display: flex; align-items: center; justify-content: center; padding: 14px;";

  const appsOptionsHtml = [`<option value="all">🌐 ทุกแอปพลิเคชัน</option>`]
    .concat((rawApps || []).map(a => `<option value="${a.id}">${escapeHtml(a.display_name || a.name || a.id)}</option>`))
    .join("");

  overlay.innerHTML = `
    <div style="width: 100%; max-width: 460px; background: #0f172a; border: 1px solid rgba(239, 68, 68, 0.42); border-radius: 16px; box-shadow: 0 24px 60px rgba(0,0,0,0.7); overflow: hidden; color: #f8fafc;">
      <div style="display: flex; align-items: center; justify-content: space-between; padding: 14px 16px; background: linear-gradient(135deg, rgba(239, 68, 68, 0.22), rgba(15, 23, 42, 0.96)); border-bottom: 1px solid rgba(239, 68, 68, 0.25);">
        <div style="display: flex; align-items: center; gap: 8px;">
          <span style="font-size: 20px;">🧹</span>
          <div>
            <div style="font-weight: 800; font-size: 15px; color: #fca5a5;">ล้างบัญชีที่หมดอายุแล้ว</div>
            <div style="font-size: 11px; color: #94a3b8;">ลบข้อมูลบัญชีเก่าออกจากฐานข้อมูลเพื่อลดการอ่านข้อมูล</div>
          </div>
        </div>
        <button type="button" id="boss-cleanup-close-btn" style="background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.14); color: #cbd5e1; border-radius: 9px; width: 32px; height: 32px; cursor: pointer; font-size: 15px;">✕</button>
      </div>

      <div style="padding: 14px 16px; display: flex; flex-direction: column; gap: 12px; max-height: 72vh; overflow-y: auto;">
        <div>
          <div style="font-size: 12px; font-weight: 700; color: #cbd5e1; margin-bottom: 6px;">⏳ เลือกลบบัญชีที่หมดอายุเกินกี่วัน:</div>
          <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-bottom: 8px;">
            <button type="button" class="boss-cleanup-preset-btn" data-days="0" style="padding: 8px 4px; font-size: 11.5px; font-weight: 700; border-radius: 9px; border: 1px solid rgba(148,163,184,0.28); background: rgba(30,41,59,0.8); color: #cbd5e1; cursor: pointer;">หมดอายุทั้งหมด</button>
            <button type="button" class="boss-cleanup-preset-btn" data-days="7" style="padding: 8px 4px; font-size: 11.5px; font-weight: 700; border-radius: 9px; border: 1px solid rgba(148,163,184,0.28); background: rgba(30,41,59,0.8); color: #cbd5e1; cursor: pointer;">เกิน 7 วัน</button>
            <button type="button" class="boss-cleanup-preset-btn" data-days="15" style="padding: 8px 4px; font-size: 11.5px; font-weight: 700; border-radius: 9px; border: 1px solid rgba(148,163,184,0.28); background: rgba(30,41,59,0.8); color: #cbd5e1; cursor: pointer;">เกิน 15 วัน</button>
            <button type="button" class="boss-cleanup-preset-btn" data-days="30" style="padding: 8px 4px; font-size: 11.5px; font-weight: 700; border-radius: 9px; border: 1px solid rgba(239,68,68,0.65); background: rgba(239,68,68,0.22); color: #fca5a5; cursor: pointer;">เกิน 30 วัน</button>
            <button type="button" class="boss-cleanup-preset-btn" data-days="60" style="padding: 8px 4px; font-size: 11.5px; font-weight: 700; border-radius: 9px; border: 1px solid rgba(148,163,184,0.28); background: rgba(30,41,59,0.8); color: #cbd5e1; cursor: pointer;">เกิน 60 วัน</button>
            <button type="button" class="boss-cleanup-preset-btn" data-days="90" style="padding: 8px 4px; font-size: 11.5px; font-weight: 700; border-radius: 9px; border: 1px solid rgba(148,163,184,0.28); background: rgba(30,41,59,0.8); color: #cbd5e1; cursor: pointer;">เกิน 90 วัน</button>
          </div>
          <div style="display: flex; align-items: center; gap: 8px;">
            <label for="boss-cleanup-days-input" style="font-size: 12px; color: #94a3b8; white-space: nowrap;">กำหนดเอง (วัน):</label>
            <input type="number" id="boss-cleanup-days-input" min="0" value="30" style="flex: 1; padding: 8px 10px; border-radius: 9px; border: 1px solid rgba(148,163,184,0.35); background: #020617; color: #f8fafc; font-size: 13px; font-weight: 700;">
          </div>
        </div>

        <div>
          <label for="boss-cleanup-app-filter" style="display: block; font-size: 12px; font-weight: 700; color: #cbd5e1; margin-bottom: 5px;">🎬 กรองตามแอป (ไม่บังคับ):</label>
          <select id="boss-cleanup-app-filter" style="width: 100%; padding: 8px 10px; border-radius: 9px; border: 1px solid rgba(148,163,184,0.35); background: #020617; color: #f8fafc; font-size: 12.5px;">
            ${appsOptionsHtml}
          </select>
        </div>

        <div style="padding: 12px; border-radius: 12px; background: rgba(2, 6, 23, 0.7); border: 1px solid rgba(239, 68, 68, 0.35); display: flex; flex-direction: column; gap: 6px;">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <span style="font-size: 12.5px; color: #cbd5e1;">จำนวนแถว/โปรไฟล์ที่จะลบ:</span>
            <span id="boss-cleanup-row-count" style="font-size: 19px; font-weight: 800; color: #f87171;">0 รายการ</span>
          </div>
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <span style="font-size: 12px; color: #94a3b8;">จำนวนอีเมล (บัญชีหลัก):</span>
            <span id="boss-cleanup-email-count" style="font-size: 13.5px; font-weight: 700; color: #fbbf24;">0 บัญชี</span>
          </div>
          <div id="boss-cleanup-cutoff-text" style="font-size: 11px; color: #94a3b8; border-top: 1px solid rgba(148,163,184,0.15); padding-top: 6px;"></div>
          <div id="boss-cleanup-app-breakdown" style="display: flex; flex-wrap: wrap; gap: 5px; margin-top: 2px;"></div>
        </div>

        <div style="font-size: 11.5px; color: #94a3b8; background: rgba(56, 189, 248, 0.08); border: 1px solid rgba(56, 189, 248, 0.22); border-radius: 9px; padding: 8px 10px; line-height: 1.45;">
          🔒 ระบบจะปลด <code style="color:#38bdf8;">account_id</code> ในประวัติลูกค้า (<code style="color:#38bdf8;">customer_bindings</code>) เป็นค่าว่างให้อัตโนมัติ โดย <b>ไม่ลบประวัติการซื้อของลูกค้า</b>
        </div>

        <div id="boss-cleanup-progress-wrap" style="display: none; flex-direction: column; gap: 5px;">
          <div style="display: flex; justify-content: space-between; font-size: 11.5px; color: #fca5a5; font-weight: 700;">
            <span id="boss-cleanup-progress-label">⏳ กำลังลบข้อมูล...</span>
            <span id="boss-cleanup-progress-pct">0%</span>
          </div>
          <div style="width: 100%; height: 8px; border-radius: 999px; background: rgba(148,163,184,0.2); overflow: hidden;">
            <div id="boss-cleanup-progress-bar" style="width: 0%; height: 100%; background: linear-gradient(90deg, #ef4444, #f97316); transition: width 0.2s ease;"></div>
          </div>
        </div>
      </div>

      <div style="display: flex; gap: 8px; padding: 12px 16px; border-top: 1px solid rgba(148,163,184,0.15); background: rgba(2, 6, 23, 0.55);">
        <button type="button" id="boss-cleanup-cancel-btn" style="flex: 0.4; padding: 10px 12px; border-radius: 10px; border: 1px solid rgba(148,163,184,0.3); background: rgba(30,41,59,0.85); color: #cbd5e1; font-weight: 700; font-size: 13px; cursor: pointer;">ยกเลิก</button>
        <button type="button" id="boss-cleanup-confirm-btn" style="flex: 1; padding: 10px 12px; border-radius: 10px; border: none; background: linear-gradient(135deg, #dc2626, #b91c1c); color: #ffffff; font-weight: 800; font-size: 13px; cursor: pointer;">🗑️ ยืนยันลบ</button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  const daysInput = overlay.querySelector("#boss-cleanup-days-input");
  const appFilterSelect = overlay.querySelector("#boss-cleanup-app-filter");
  const rowCountEl = overlay.querySelector("#boss-cleanup-row-count");
  const emailCountEl = overlay.querySelector("#boss-cleanup-email-count");
  const cutoffTextEl = overlay.querySelector("#boss-cleanup-cutoff-text");
  const breakdownEl = overlay.querySelector("#boss-cleanup-app-breakdown");
  const confirmBtn = overlay.querySelector("#boss-cleanup-confirm-btn");
  const cancelBtn = overlay.querySelector("#boss-cleanup-cancel-btn");
  const closeBtn = overlay.querySelector("#boss-cleanup-close-btn");
  const presetBtns = Array.from(overlay.querySelectorAll(".boss-cleanup-preset-btn"));
  const progressWrap = overlay.querySelector("#boss-cleanup-progress-wrap");
  const progressLabel = overlay.querySelector("#boss-cleanup-progress-label");
  const progressPct = overlay.querySelector("#boss-cleanup-progress-pct");
  const progressBar = overlay.querySelector("#boss-cleanup-progress-bar");

  let isRunning = false;
  let currentMatches = [];

  const closeModal = () => {
    if (isRunning) return;
    overlay.remove();
  };

  closeBtn.addEventListener("click", closeModal);
  cancelBtn.addEventListener("click", closeModal);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeModal();
  });

  const getMatchingAccounts = () => {
    const days = Math.max(0, parseInt(daysInput.value, 10) || 0);
    const selectedApp = appFilterSelect.value || "all";
    const cutoffMs = Date.now() - (days * 24 * 60 * 60 * 1000);
    const sourceList = (Array.isArray(allAccountsList) && allAccountsList.length > 0) ? allAccountsList : (rawAccounts || []);

    return {
      days,
      cutoffMs,
      matches: sourceList.filter(a => {
        if (!a || !a.expiry_date) return false;
        if (selectedApp !== "all" && String(a.app_id) !== String(selectedApp)) return false;
        const expMs = new Date(a.expiry_date).getTime();
        return !isNaN(expMs) && expMs < cutoffMs;
      })
    };
  };

  const updatePreview = () => {
    const { days, cutoffMs, matches } = getMatchingAccounts();
    currentMatches = matches;

    presetBtns.forEach(b => {
      const isActive = String(b.dataset.days) === String(days);
      b.style.borderColor = isActive ? "rgba(239,68,68,0.65)" : "rgba(148,163,184,0.28)";
      b.style.background = isActive ? "rgba(239,68,68,0.22)" : "rgba(30,41,59,0.8)";
      b.style.color = isActive ? "#fca5a5" : "#cbd5e1";
    });

    const uniqueEmails = new Set(matches.map(a => (a.email || a.id || "").trim().toLowerCase()).filter(Boolean));
    rowCountEl.textContent = `${matches.length.toLocaleString()} รายการ`;
    rowCountEl.style.color = matches.length > 0 ? "#f87171" : "#64748b";
    emailCountEl.textContent = `${uniqueEmails.size.toLocaleString()} บัญชี`;

    const cutoffDateStr = new Date(cutoffMs).toLocaleDateString("th-TH", { day: "2-digit", month: "short", year: "numeric" });
    cutoffTextEl.textContent = days === 0
      ? `เงื่อนไข: บัญชีที่หมดอายุแล้วทั้งหมด (ก่อน ${cutoffDateStr})`
      : `เงื่อนไข: บัญชีที่หมดอายุก่อนวันที่ ${cutoffDateStr} (เกิน ${days} วัน)`;

    const appCounts = new Map();
    matches.forEach(a => {
      const appObj = (rawApps || []).find(ap => ap.id === a.app_id);
      const appName = appObj ? (appObj.display_name || appObj.name) : (a.app_name || "ไม่ระบุแอป");
      appCounts.set(appName, (appCounts.get(appName) || 0) + 1);
    });

    if (appCounts.size > 0) {
      breakdownEl.innerHTML = Array.from(appCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([name, cnt]) => `<span style="font-size: 11px; padding: 2px 8px; border-radius: 999px; background: rgba(239, 68, 68, 0.14); border: 1px solid rgba(239, 68, 68, 0.28); color: #fca5a5;">${escapeHtml(name)}: <b>${cnt}</b></span>`)
        .join("");
    } else {
      breakdownEl.innerHTML = `<span style="font-size: 11.5px; color: #34d399;">✨ ไม่พบบัญชีที่หมดอายุตามเงื่อนไขนี้</span>`;
    }

    confirmBtn.disabled = matches.length === 0;
    confirmBtn.style.opacity = matches.length === 0 ? "0.45" : "1";
    confirmBtn.style.cursor = matches.length === 0 ? "not-allowed" : "pointer";
    confirmBtn.textContent = matches.length > 0
      ? `🗑️ ยืนยันลบ ${matches.length.toLocaleString()} รายการ (${uniqueEmails.size.toLocaleString()} บัญชี)`
      : "ไม่มีรายการให้ลบ";
  };

  presetBtns.forEach(btn => {
    btn.addEventListener("click", () => {
      haptic();
      daysInput.value = btn.dataset.days;
      updatePreview();
    });
  });

  daysInput.addEventListener("input", updatePreview);
  appFilterSelect.addEventListener("change", updatePreview);

  confirmBtn.addEventListener("click", async () => {
    if (isRunning || currentMatches.length === 0) return;

    const days = Math.max(0, parseInt(daysInput.value, 10) || 0);
    const uniqueEmails = new Set(currentMatches.map(a => (a.email || a.id || "").trim().toLowerCase()).filter(Boolean));
    const condMsg = days === 0 ? "หมดอายุแล้วทั้งหมด" : `หมดอายุเกิน ${days} วัน`;

    if (!confirm(`⚠️ ยืนยันการลบข้อมูลถาวร?\n\n• เงื่อนไข: ${condMsg}\n• จำนวนที่จะลบ: ${currentMatches.length.toLocaleString()} รายการ (${uniqueEmails.size.toLocaleString()} บัญชี)\n\nการดำเนินการนี้ไม่สามารถย้อนคืนได้ (ประวัติลูกค้าจะยังคงอยู่)`)) {
      return;
    }

    isRunning = true;
    confirmBtn.disabled = true;
    cancelBtn.disabled = true;
    closeBtn.disabled = true;
    daysInput.disabled = true;
    appFilterSelect.disabled = true;
    presetBtns.forEach(b => (b.disabled = true));
    progressWrap.style.display = "flex";

    const targetIds = currentMatches.map(a => a.id).filter(Boolean);
    const CHUNK_SIZE = 25;
    let deletedTotal = 0;
    let failedChunks = 0;

    const baseHeaders = {
      "apikey": currentShop.key,
      "Authorization": `Bearer ${currentShop.key}`,
      "Content-Type": "application/json"
    };

    try {
      for (let i = 0; i < targetIds.length; i += CHUNK_SIZE) {
        const chunk = targetIds.slice(i, i + CHUNK_SIZE);
        const inParam = encodeURIComponent(`in.(${chunk.join(",")})`);

        progressLabel.textContent = `⏳ กำลังล้างข้อมูล... (${Math.min(i + chunk.length, targetIds.length)} / ${targetIds.length})`;
        const pct = Math.round((i / targetIds.length) * 100);
        progressPct.textContent = `${pct}%`;
        progressBar.style.width = `${pct}%`;

        // 1. Unbind customer_bindings.account_id = null
        try {
          await fetch(`${currentShop.url}/rest/v1/customer_bindings?account_id=${inParam}`, {
            method: "PATCH",
            headers: baseHeaders,
            body: JSON.stringify({ account_id: null })
          });
        } catch (unbindErr) {
          console.warn("[CleanupExpired] Unbind chunk warning:", unbindErr);
        }

        // 2. Delete expired rows from accounts
        const delRes = await fetch(`${currentShop.url}/rest/v1/accounts?id=${inParam}`, {
          method: "DELETE",
          headers: baseHeaders
        });

        if (delRes.ok) {
          deletedTotal += chunk.length;
        } else {
          failedChunks++;
          console.error("[CleanupExpired] Delete chunk failed:", delRes.status, await delRes.text().catch(() => ""));
        }
      }

      progressPct.textContent = "100%";
      progressBar.style.width = "100%";
      progressLabel.textContent = "✅ ล้างข้อมูลเสร็จสิ้น!";

      haptic();
      if (failedChunks === 0) {
        showToast(`🧹 ลบบัญชีที่หมดอายุแล้ว ${deletedTotal.toLocaleString()} รายการ (${uniqueEmails.size.toLocaleString()} บัญชี) เรียบร้อย!`);
      } else {
        showToast(`⚠️ ลบสำเร็จ ${deletedTotal.toLocaleString()} รายการ (ผิดพลาด ${failedChunks} ชุด โปรดลองรีเฟรช)`);
      }

      isRunning = false;
      setTimeout(async () => {
        overlay.remove();
        if (typeof loadData === "function") {
          await loadData(true);
        }
      }, 500);
    } catch (err) {
      console.error("[CleanupExpired] Error:", err);
      showToast("❌ เกิดข้อผิดพลาดระหว่างลบ: " + (err.message || err));
      isRunning = false;
      cancelBtn.disabled = false;
      closeBtn.disabled = false;
      daysInput.disabled = false;
      appFilterSelect.disabled = false;
      presetBtns.forEach(b => (b.disabled = false));
      updatePreview();
    }
  });

  updatePreview();
}



// ============================================================================
// 🎨 SCRIPT STUDIO (Phase 1: Modular Block Editor + LINE Preview + D1 Packages)
// ============================================================================
const SCRIPT_STUDIO_STORAGE_KEY = "boss_script_studio_templates_v1";
const SCRIPT_STUDIO_D1_ROW_ID = "__boss_script_studio_templates_v1__";
const SCRIPT_STUDIO_D1_ROW_TITLE = "__SYSTEM_SCRIPT_STUDIO_TEMPLATES__";
let cachedStudioTemplatesMap = null;

function loadAllStudioTemplates() {
  if (cachedStudioTemplatesMap && typeof cachedStudioTemplatesMap === "object") {
    return cachedStudioTemplatesMap;
  }
  try {
    const raw = localStorage.getItem(SCRIPT_STUDIO_STORAGE_KEY);
    cachedStudioTemplatesMap = raw ? JSON.parse(raw) : {};
    return cachedStudioTemplatesMap;
  } catch (e) {
    cachedStudioTemplatesMap = {};
    return cachedStudioTemplatesMap;
  }
}

function saveAllStudioTemplates(map) {
  cachedStudioTemplatesMap = map || {};
  try {
    localStorage.setItem(SCRIPT_STUDIO_STORAGE_KEY, JSON.stringify(cachedStudioTemplatesMap));
  } catch (e) {
    console.warn("[ScriptStudio] Save localStorage error:", e);
  }
}

async function syncScriptStudioTemplatesFromD1() {
  try {
    if (!currentShop || !currentShop.url) return;
    const headers = {
      "apikey": currentShop.key,
      "Authorization": `Bearer ${currentShop.key}`
    };
    const res = await fetch(`${currentShop.url}/rest/v1/quick_replies?id=eq.${encodeURIComponent(SCRIPT_STUDIO_D1_ROW_ID)}&cache=false`, { headers });
    if (!res.ok) return;
    const rows = await res.json();
    if (Array.isArray(rows) && rows.length > 0 && rows[0].message) {
      const parsed = JSON.parse(rows[0].message);
      if (parsed && typeof parsed === "object") {
        saveAllStudioTemplates(parsed);
        console.log("[ScriptStudio] ☁️ Synced templates from Cloudflare D1");
      }
    } else {
      saveAllStudioTemplates({});
    }
  } catch (e) {
    console.warn("[ScriptStudio] D1 sync skipped:", e.message || e);
  }
}

// ============================================================================
// ⚙️ CENTRAL D1 SHOP SETTINGS LAYER (Phase 1 — Unified with Chrome Extension)
//    Stores shop-level settings (payment channels, package compat/floor/order,
//    sourcing rules, Disney+ scripts, FAQ metadata) in Cloudflare D1 row
//    __boss_shop_settings_v1__ so Webapp & Extension stay 100% in sync.
// ============================================================================
const SHOP_SETTINGS_STORAGE_KEY_PREFIX = "boss_central_shop_settings_v1::";
const SHOP_SETTINGS_D1_ROW_ID = "__boss_shop_settings_v1__";
const SHOP_SETTINGS_D1_ROW_TITLE = "__SYSTEM_SHOP_SETTINGS_V1__";
const SHOP_SETTINGS_SCHEMA_VERSION = 1;
let cachedCentralShopSettings = null;

function getShopSettingsLocalKey() {
  const sid = (currentShop && (currentShop.id || currentShop.url)) ? String(currentShop.id || currentShop.url) : "default";
  return `${SHOP_SETTINGS_STORAGE_KEY_PREFIX}${sid}`;
}

function createDefaultCentralShopSettings() {
  return {
    schemaVersion: SHOP_SETTINGS_SCHEMA_VERSION,
    updatedAt: "",
    updatedBy: "",
    paymentChannels: null,
    packageCompatibilities: {},
    packageFloorPrices: {},
    packageOrderCache: {},
    appScriptStylesMap: {},
    packageDeviceTypesMap: {},
    packageMaxDevicesMap: {},
    appMaxDevicesMap: {},
    packageSourcingTypesMap: {},
    appCategorySourcingMap: {},
    pkgMappingRules: {},
    disneyScripts: {},
    faqMetadata: {},
    faqCategories: [],
    faqCategoryKeywords: {},
    appApiFetchSettingsMap: {},
    deliveryDeviceConfig: { customDevices: [], byApp: {}, byPackage: {} }
  };
}

function normalizeCentralShopSettings(raw) {
  const base = createDefaultCentralShopSettings();
  if (!raw || typeof raw !== "object") return base;
  return {
    schemaVersion: Number(raw.schemaVersion || SHOP_SETTINGS_SCHEMA_VERSION),
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
    updatedBy: typeof raw.updatedBy === "string" ? raw.updatedBy : "",
    paymentChannels: (raw.paymentChannels && typeof raw.paymentChannels === "object") ? raw.paymentChannels : null,
    packageCompatibilities: (raw.packageCompatibilities && typeof raw.packageCompatibilities === "object") ? raw.packageCompatibilities : {},
    packageFloorPrices: (raw.packageFloorPrices && typeof raw.packageFloorPrices === "object") ? raw.packageFloorPrices : {},
    packageOrderCache: (raw.packageOrderCache && typeof raw.packageOrderCache === "object") ? raw.packageOrderCache : {},
    appScriptStylesMap: (raw.appScriptStylesMap && typeof raw.appScriptStylesMap === "object") ? raw.appScriptStylesMap : {},
    packageDeviceTypesMap: (raw.packageDeviceTypesMap && typeof raw.packageDeviceTypesMap === "object") ? raw.packageDeviceTypesMap : {},
    packageMaxDevicesMap: (raw.packageMaxDevicesMap && typeof raw.packageMaxDevicesMap === "object") ? raw.packageMaxDevicesMap : {},
    appMaxDevicesMap: (raw.appMaxDevicesMap && typeof raw.appMaxDevicesMap === "object") ? raw.appMaxDevicesMap : {},
    packageSourcingTypesMap: (raw.packageSourcingTypesMap && typeof raw.packageSourcingTypesMap === "object") ? raw.packageSourcingTypesMap : {},
    appCategorySourcingMap: (raw.appCategorySourcingMap && typeof raw.appCategorySourcingMap === "object") ? raw.appCategorySourcingMap : {},
    pkgMappingRules: (raw.pkgMappingRules && typeof raw.pkgMappingRules === "object") ? raw.pkgMappingRules : {},
    disneyScripts: (raw.disneyScripts && typeof raw.disneyScripts === "object") ? raw.disneyScripts : {},
    faqMetadata: (raw.faqMetadata && typeof raw.faqMetadata === "object") ? raw.faqMetadata : {},
    faqCategories: Array.isArray(raw.faqCategories) ? raw.faqCategories : [],
    faqCategoryKeywords: (raw.faqCategoryKeywords && typeof raw.faqCategoryKeywords === "object") ? raw.faqCategoryKeywords : {},
    appApiFetchSettingsMap: (raw.appApiFetchSettingsMap && typeof raw.appApiFetchSettingsMap === "object") ? raw.appApiFetchSettingsMap : {},
    deliveryDeviceConfig: normalizeDeliveryDeviceConfig(raw.deliveryDeviceConfig)
  };
}

// --- Unified Delivery Device Picker Config (Synced via D1 __boss_shop_settings_v1__) ---
const BUILTIN_DELIVERY_DEVICES = [
  { name: "มือถือ", icon: "📱" },
  { name: "ไอโฟน", icon: "🍎" },
  { name: "ไอแพด", icon: "📲" },
  { name: "แท็บเล็ต", icon: "📟" },
  { name: "คอมพิวเตอร์", icon: "💻" },
  { name: "PC", icon: "🖥️" },
  { name: "TV", icon: "📺" },
  { name: "สมาร์ททีวี", icon: "📺" },
  { name: "ทุกอุปกรณ์", icon: "🌐" }
];

const DELIVERY_DEVICE_PRESET_COMBOS = [
  { label: "ทุกอุปกรณ์", icon: "🌐", members: ["ทุกอุปกรณ์"] },
  { label: "มือถือ/ไอโฟน/ไอแพด/แท็บเล็ต", icon: "📱", members: ["มือถือ", "ไอโฟน", "ไอแพด", "แท็บเล็ต"] },
  { label: "มือถือ/แท็บเล็ต/PC/iPad", icon: "📱", members: ["มือถือ", "แท็บเล็ต", "PC", "iPad"] },
  { label: "TV/PC", icon: "📺", members: ["TV", "PC"] },
  { label: "สมาร์ททีวี", icon: "📺", members: ["สมาร์ททีวี"] }
];

function guessDeliveryDeviceIcon(label = "") {
  const s = String(label || "").toLowerCase();
  if (!s) return "📱";
  if (/ทุกอุปกรณ์|all/i.test(s)) return "🌐";
  const hasTv = /ทีวี|\btv\b|โทรทัศน์|apple\s*tv|กล่อง/i.test(s);
  const hasMob = /มือถือ|ไอโฟน|iphone|phone|mobile|แท็บเล็ต|tablet/i.test(s);
  const hasIpad = /ไอแพด|ipad/i.test(s);
  const hasPc = /คอม|\bpc\b|mac|notebook|laptop/i.test(s);
  if (hasTv && !hasMob) return "📺";
  if (hasIpad && !hasMob && !hasTv && !hasPc) return "📲";
  if (hasPc && !hasMob && !hasTv) return "💻";
  if (/ไอโฟน|iphone/i.test(s) && !/มือถือ|แท็บเล็ต/i.test(s)) return "🍎";
  return "📱";
}

function normalizeDeliveryDeviceButton(btn, idx = 0) {
  if (!btn) return null;
  if (typeof btn === "string") {
    const label = btn.trim();
    if (!label) return null;
    return {
      id: `devbtn_${idx}`,
      label,
      value: label,
      icon: guessDeliveryDeviceIcon(label),
      members: label.split(/\s*\/\s*/).map(x => x.trim()).filter(Boolean)
    };
  }
  const label = String(btn.label || btn.value || "").trim();
  if (!label) return null;
  const members = Array.isArray(btn.members) && btn.members.length > 0
    ? btn.members.map(m => String(m || "").trim()).filter(Boolean)
    : label.split(/\s*\/\s*/).map(x => x.trim()).filter(Boolean);
  return {
    id: String(btn.id || `devbtn_${idx}`),
    label,
    value: String(btn.value || label).trim(),
    icon: String(btn.icon || guessDeliveryDeviceIcon(label)).trim() || "📱",
    members
  };
}

function normalizeDeliveryDeviceScopeEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  const rawBtns = Array.isArray(entry.buttons) ? entry.buttons : [];
  const seen = new Set();
  const buttons = [];
  rawBtns.forEach((b, idx) => {
    const norm = normalizeDeliveryDeviceButton(b, idx);
    if (!norm) return;
    const key = norm.value.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    buttons.push(norm);
  });
  const defaultDevice = typeof entry.defaultDevice === "string" ? entry.defaultDevice.trim() : "";
  if (buttons.length === 0 && !defaultDevice) return null;
  return { buttons, defaultDevice };
}

function normalizeDeliveryDeviceConfig(raw) {
  const out = { customDevices: [], byApp: {}, byPackage: {} };
  if (!raw || typeof raw !== "object") return out;
  if (Array.isArray(raw.customDevices)) {
    const seen = new Set();
    raw.customDevices.forEach(item => {
      const name = (typeof item === "string" ? item : (item && item.name)) || "";
      const clean = String(name).trim();
      if (!clean || seen.has(clean.toLowerCase())) return;
      seen.add(clean.toLowerCase());
      out.customDevices.push({
        name: clean,
        icon: (typeof item === "object" && item && item.icon) ? String(item.icon).trim() : guessDeliveryDeviceIcon(clean)
      });
    });
  }
  if (raw.byApp && typeof raw.byApp === "object") {
    Object.entries(raw.byApp).forEach(([k, v]) => {
      const norm = normalizeDeliveryDeviceScopeEntry(v);
      if (k && norm) out.byApp[String(k)] = norm;
    });
  }
  if (raw.byPackage && typeof raw.byPackage === "object") {
    Object.entries(raw.byPackage).forEach(([k, v]) => {
      const norm = normalizeDeliveryDeviceScopeEntry(v);
      if (k && norm) out.byPackage[String(k)] = norm;
    });
  }
  return out;
}

function getDeliveryDeviceCatalog() {
  const cfg = loadCentralShopSettings().deliveryDeviceConfig || { customDevices: [] };
  const map = new Map();
  BUILTIN_DELIVERY_DEVICES.forEach(d => map.set(d.name.toLowerCase(), { ...d, isCustom: false }));
  (cfg.customDevices || []).forEach(d => {
    const k = d.name.toLowerCase();
    if (!map.has(k)) map.set(k, { name: d.name, icon: d.icon || guessDeliveryDeviceIcon(d.name), isCustom: true });
  });
  return Array.from(map.values());
}

function buildBuiltinDeliveryDeviceFallback(appObj, pkgObj) {
  const appNameStr = String((appObj && (appObj.name || appObj.display_name)) || "").toLowerCase();
  const pkgNameStr = String((pkgObj && pkgObj.name) || "").toLowerCase();
  const isDisney = appNameStr.includes("disney");
  const isNetflix = appNameStr.includes("netflix");
  const pkgIsTvOnly = /สมาร์ททีวี|ทีวี|\btv\b/.test(pkgNameStr) && !/มือถือ/.test(pkgNameStr);

  if (isDisney) {
    let def = "มือถือ";
    if (pkgIsTvOnly) def = "สมาร์ททีวี";
    else if (/ไอแพด|ipad/.test(pkgNameStr) && !/มือถือ/.test(pkgNameStr)) def = "ไอแพด";
    else if ((/คอมพิวเตอร์/.test(pkgNameStr) || /คอม|\bpc\b/.test(pkgNameStr)) && !/มือถือ|ทีวี|tv/.test(pkgNameStr)) def = "คอมพิวเตอร์";
    return {
      buttons: [
        normalizeDeliveryDeviceButton({ label: "มือถือ", icon: "📱" }, 0),
        normalizeDeliveryDeviceButton({ label: "สมาร์ททีวี", icon: "📺" }, 1),
        normalizeDeliveryDeviceButton({ label: "ไอแพด", icon: "📲" }, 2),
        normalizeDeliveryDeviceButton({ label: "คอมพิวเตอร์", icon: "💻" }, 3)
      ],
      defaultDevice: def
    };
  }

  const stdButtons = [
    normalizeDeliveryDeviceButton({ label: "มือถือ/แท็บเล็ต/PC/iPad", icon: "📱" }, 0),
    normalizeDeliveryDeviceButton({ label: "TV / PC", icon: "📺" }, 1),
    normalizeDeliveryDeviceButton({ label: "ทุกอุปกรณ์", icon: "🌐" }, 2)
  ];
  if (isNetflix) {
    const def = pkgIsTvOnly ? "TV / PC" : (/ทุกอุปกรณ์|all/.test(pkgNameStr) ? "ทุกอุปกรณ์" : "มือถือ/แท็บเล็ต/PC/iPad");
    return { buttons: stdButtons, defaultDevice: def };
  }
  return { buttons: stdButtons, defaultDevice: "ทุกอุปกรณ์" };
}

function resolveDeliveryDeviceConfig(appOrId, pkgOrId = null) {
  const appObj = (appOrId && typeof appOrId === "object")
    ? appOrId
    : ((appOrId && Array.isArray(rawApps)) ? rawApps.find(a => String(a.id) === String(appOrId)) : null);
  const pkgObj = (pkgOrId && typeof pkgOrId === "object")
    ? pkgOrId
    : ((pkgOrId && Array.isArray(rawPackages)) ? rawPackages.find(p => String(p.id) === String(pkgOrId)) : null);

  const appId = appObj ? String(appObj.id || "") : (typeof appOrId === "string" ? appOrId : "");
  const pkgId = pkgObj ? String(pkgObj.id || "") : (typeof pkgOrId === "string" ? pkgOrId : "");

  const settings = loadCentralShopSettings();
  const cfg = normalizeDeliveryDeviceConfig(settings.deliveryDeviceConfig);
  const pkgEntry = pkgId ? (cfg.byPackage[pkgId] || null) : null;
  const appEntry = appId ? (cfg.byApp[appId] || null) : null;
  const fallback = buildBuiltinDeliveryDeviceFallback(appObj, pkgObj);

  const buttons = (pkgEntry && pkgEntry.buttons.length > 0)
    ? pkgEntry.buttons
    : ((appEntry && appEntry.buttons.length > 0) ? appEntry.buttons : fallback.buttons);

  const hasBtn = (val) => Boolean(val && buttons.some(b => b.value === val));
  let defaultDevice = "";
  if (pkgEntry && hasBtn(pkgEntry.defaultDevice)) {
    defaultDevice = pkgEntry.defaultDevice;
  } else if (appEntry && hasBtn(appEntry.defaultDevice)) {
    defaultDevice = appEntry.defaultDevice;
  } else if (hasBtn(fallback.defaultDevice)) {
    defaultDevice = fallback.defaultDevice;
  } else if (buttons.length > 0) {
    defaultDevice = buttons[0].value;
  }

  return {
    buttons,
    defaultDevice: defaultDevice || "ทุกอุปกรณ์",
    source: (pkgEntry && (pkgEntry.buttons.length > 0 || pkgEntry.defaultDevice))
      ? "package"
      : ((appEntry && (appEntry.buttons.length > 0 || appEntry.defaultDevice)) ? "app" : "default")
  };
}

function openDeliveryDeviceConfigModal(initialAppId = null, initialPkgId = null) {
  const existing = document.getElementById("boss-device-config-modal");
  if (existing) existing.remove();

  const appsList = Array.isArray(rawApps) ? rawApps : [];
  if (appsList.length === 0) {
    showToast("⚠️ ยังไม่มีรายชื่อแอปในระบบครับ", "warning");
    return;
  }

  let draftConfig = JSON.parse(JSON.stringify(
    normalizeDeliveryDeviceConfig(loadCentralShopSettings().deliveryDeviceConfig)
  ));
  let selectedAppId = (initialAppId && appsList.some(a => String(a.id) === String(initialAppId)))
    ? String(initialAppId)
    : String(appsList[0].id);
  let scopeMode = initialPkgId ? "package" : "app"; // "app" | "package"
  let selectedPkgId = initialPkgId ? String(initialPkgId) : "";
  let pickedCatalogDevices = [];
  let customLabelDraft = "";

  const getAppObj = () => appsList.find(a => String(a.id) === String(selectedAppId)) || appsList[0];
  const getAppPkgs = () => (Array.isArray(rawPackages) ? rawPackages : [])
    .filter(p => String(p.app_id) === String(selectedAppId))
    .sort((a, b) => (Number(a.price) || 0) - (Number(b.price) || 0));

  const ensureSelectedPkg = () => {
    const pkgs = getAppPkgs();
    if (pkgs.length === 0) {
      selectedPkgId = "";
      return null;
    }
    if (!selectedPkgId || !pkgs.some(p => String(p.id) === String(selectedPkgId))) {
      selectedPkgId = String(pkgs[0].id);
    }
    return pkgs.find(p => String(p.id) === String(selectedPkgId)) || pkgs[0];
  };

  const getCurrentWorkingEntry = () => {
    const appObj = getAppObj();
    if (scopeMode === "package") {
      const pkgObj = ensureSelectedPkg();
      if (pkgObj && draftConfig.byPackage[pkgObj.id]) {
        return { entry: draftConfig.byPackage[pkgObj.id], isCustom: true, isInherited: false };
      }
      if (draftConfig.byApp[selectedAppId]) {
        return { entry: JSON.parse(JSON.stringify(draftConfig.byApp[selectedAppId])), isCustom: false, isInherited: true };
      }
      const fb = buildBuiltinDeliveryDeviceFallback(appObj, pkgObj);
      return { entry: fb, isCustom: false, isInherited: true };
    }
    if (draftConfig.byApp[selectedAppId]) {
      return { entry: draftConfig.byApp[selectedAppId], isCustom: true, isInherited: false };
    }
    const fb = buildBuiltinDeliveryDeviceFallback(appObj, null);
    return { entry: fb, isCustom: false, isInherited: true };
  };

  const ensureMutableEntry = () => {
    const appObj = getAppObj();
    if (scopeMode === "package") {
      const pkgObj = ensureSelectedPkg();
      if (!pkgObj) return null;
      if (!draftConfig.byPackage[pkgObj.id]) {
        const seed = draftConfig.byApp[selectedAppId]
          ? JSON.parse(JSON.stringify(draftConfig.byApp[selectedAppId]))
          : buildBuiltinDeliveryDeviceFallback(appObj, pkgObj);
        draftConfig.byPackage[pkgObj.id] = seed;
      }
      return draftConfig.byPackage[pkgObj.id];
    }
    if (!draftConfig.byApp[selectedAppId]) {
      draftConfig.byApp[selectedAppId] = buildBuiltinDeliveryDeviceFallback(appObj, null);
    }
    return draftConfig.byApp[selectedAppId];
  };

  const getCatalogList = () => {
    const map = new Map();
    BUILTIN_DELIVERY_DEVICES.forEach(d => map.set(d.name.toLowerCase(), { ...d, isCustom: false }));
    (draftConfig.customDevices || []).forEach(d => {
      const k = d.name.toLowerCase();
      if (!map.has(k)) map.set(k, { name: d.name, icon: d.icon || guessDeliveryDeviceIcon(d.name), isCustom: true });
    });
    return Array.from(map.values());
  };

  const overlay = document.createElement("div");
  overlay.id = "boss-device-config-modal";
  overlay.className = "devcfg-overlay";
  document.body.appendChild(overlay);

  const addButtonToCurrentScope = (labelRaw, membersArr = null) => {
    const cleanLabel = String(labelRaw || "").trim();
    if (!cleanLabel) {
      showToast("⚠️ กรุณาเลือกอุปกรณ์หรือพิมพ์ชื่อปุ่มก่อนครับ", "warning");
      return;
    }
    const target = ensureMutableEntry();
    if (!target) return;
    const exists = target.buttons.some(b => b.value.toLowerCase() === cleanLabel.toLowerCase());
    if (exists) {
      showToast(`ℹ️ มีปุ่ม "${cleanLabel}" อยู่แล้วครับ`, "warning");
      return;
    }
    const newBtn = normalizeDeliveryDeviceButton({
      id: `devbtn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: cleanLabel,
      value: cleanLabel,
      icon: guessDeliveryDeviceIcon(cleanLabel),
      members: Array.isArray(membersArr) && membersArr.length > 0 ? membersArr : cleanLabel.split(/\s*\/\s*/).filter(Boolean)
    });
    target.buttons.push(newBtn);
    if (!target.defaultDevice || !target.buttons.some(b => b.value === target.defaultDevice)) {
      target.defaultDevice = newBtn.value;
    }
    pickedCatalogDevices = [];
    customLabelDraft = "";
    renderModal();
  };

  const renderModal = () => {
    const appObj = getAppObj();
    const pkgs = getAppPkgs();
    const activePkgObj = scopeMode === "package" ? ensureSelectedPkg() : null;
    const { entry, isCustom, isInherited } = getCurrentWorkingEntry();
    const activeBtns = Array.isArray(entry.buttons) ? entry.buttons : [];
    const activeDefault = (entry.defaultDevice && activeBtns.some(b => b.value === entry.defaultDevice))
      ? entry.defaultDevice
      : (activeBtns[0] ? activeBtns[0].value : "");

    const catalog = getCatalogList();
    const combinedPreview = customLabelDraft || pickedCatalogDevices.join("/");

    const appPillsHtml = appsList.map(a => {
      const aid = String(a.id);
      const hasCfg = Boolean(draftConfig.byApp[aid] || (rawPackages || []).some(p => String(p.app_id) === aid && draftConfig.byPackage[p.id]));
      const cleanName = String(a.display_name || a.name || "App").replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, "").trim() || a.name;
      return `
        <button type="button" class="devcfg-app-pill ${aid === selectedAppId ? "active" : ""}" data-devcfg-app="${escapeHtml(aid)}">
          <span>${escapeHtml(cleanName)}</span>
          ${hasCfg ? `<span class="devcfg-dot-custom" title="มีการตั้งค่าปุ่มอุปกรณ์เฉพาะแล้ว"></span>` : ""}
        </button>
      `;
    }).join("");

    const pkgSelectHtml = pkgs.length === 0
      ? `<div style="font-size:11.5px; color:#94a3b8;">แอปนี้ยังไม่มีแพ็กเกจ</div>`
      : `
        <div class="devcfg-pkg-row">
          <select id="devcfg-pkg-select" class="devcfg-pkg-select">
            ${pkgs.map(p => {
              const hasOverride = Boolean(draftConfig.byPackage[p.id]);
              return `<option value="${escapeHtml(p.id)}" ${String(p.id) === String(selectedPkgId) ? "selected" : ""}>${hasOverride ? "★ " : ""}${escapeHtml(p.name)} (฿${Number(p.price || 0).toLocaleString()})</option>`;
            }).join("")}
          </select>
          ${activePkgObj && draftConfig.byPackage[activePkgObj.id] ? `
            <button type="button" id="devcfg-reset-pkg-btn" class="devcfg-add-btn is-secondary" style="height:34px; font-size:11px;">↩️ ใช้ค่าเดียวกับแอป</button>
          ` : ""}
        </div>
      `;

    const activeListHtml = activeBtns.length === 0
      ? `<div style="font-size:11.5px; color:#fca5a5; padding:8px; text-align:center;">กรุณาเพิ่มปุ่มอุปกรณ์อย่างน้อย 1 ปุ่มด้านล่างครับ</div>`
      : activeBtns.map((b, idx) => {
          const isDef = b.value === activeDefault;
          return `
            <div class="devcfg-btn-row ${isDef ? "is-default" : ""}">
              <div class="devcfg-btn-main">
                <span style="font-size:15px;">${escapeHtml(b.icon || "📱")}</span>
                <span class="devcfg-btn-label">${escapeHtml(b.label)}</span>
              </div>
              <div class="devcfg-btn-actions">
                <button type="button" class="devcfg-star-btn ${isDef ? "is-default" : ""}" data-set-default="${idx}" title="ตั้งเป็นอุปกรณ์เริ่มต้นตอนเปิดหน้าส่งมอบ">
                  ${isDef ? "★ ค่าเริ่มต้น" : "☆ ตั้งค่าเริ่มต้น"}
                </button>
                <button type="button" class="devcfg-mini-ico-btn" data-move-up="${idx}" ${idx === 0 ? "disabled" : ""} title="เลื่อนขึ้น">↑</button>
                <button type="button" class="devcfg-mini-ico-btn" data-move-down="${idx}" ${idx === activeBtns.length - 1 ? "disabled" : ""} title="เลื่อนลง">↓</button>
                <button type="button" class="devcfg-mini-ico-btn is-del" data-remove-btn="${idx}" title="ลบปุ่มนี้">✕</button>
              </div>
            </div>
          `;
        }).join("");

    const catalogHtml = catalog.map(d => {
      const isPicked = pickedCatalogDevices.includes(d.name);
      return `
        <button type="button" class="devcfg-cat-chip ${isPicked ? "is-picked" : ""}" data-cat-dev="${escapeHtml(d.name)}" title="แตะเพื่อเลือก (เลือกหลายตัวเพื่อรวมเป็นปุ่มเดียว)">
          <span>${escapeHtml(d.icon || "📱")}</span>
          <span>${escapeHtml(d.name)}</span>
          ${d.isCustom ? `<span class="devcfg-cat-del" data-del-custom-dev="${escapeHtml(d.name)}" title="ลบอุปกรณ์นี้ออกจากคลัง">×</span>` : ""}
        </button>
      `;
    }).join("");

    const presetsHtml = DELIVERY_DEVICE_PRESET_COMBOS.map(p => `
      <button type="button" class="devcfg-preset-pill" data-preset-label="${escapeHtml(p.label)}">
        + ${escapeHtml(p.icon)} ${escapeHtml(p.label)}
      </button>
    `).join("");

    const previewChipsHtml = activeBtns.map(b => `
      <span class="devcfg-preview-chip ${b.value === activeDefault ? "is-default" : ""}">
        <span>${escapeHtml(b.icon || "📱")}</span>
        <span>${escapeHtml(b.label)}</span>
        ${b.value === activeDefault ? `<span style="color:#fde68a; font-size:10px;">★</span>` : ""}
      </span>
    `).join("");

    const statusBadgeText = scopeMode === "package"
      ? (isCustom ? "★ กำหนดเฉพาะแพ็กเกจนี้" : "ใช้ค่าเดียวกับแอป (แก้เพื่อแยกเฉพาะแพ็กเกจ)")
      : (isCustom ? "✓ ตั้งค่าเฉพาะแอปนี้แล้ว" : "ใช้ค่ามาตรฐานระบบ (แก้เพื่อปรับแต่ง)");

    overlay.innerHTML = `
      <div class="devcfg-shell">
        <div class="devcfg-header">
          <div class="devcfg-title-group">
            <div class="devcfg-icon-badge">📱</div>
            <div>
              <div class="devcfg-title">ตั้งค่าปุ่มอุปกรณ์ & อุปกรณ์เริ่มต้น</div>
              <div class="devcfg-sub">ตั้งค่าจุดเดียวบน Webapp — ซิงค์ทันทีทั้งหน้าส่งมอบ Webapp และปุ่มส่งมอบใต้บอลลูนในส่วนขยาย</div>
            </div>
          </div>
          <button type="button" id="devcfg-close-btn" class="studio-close-btn" title="ปิด">✕</button>
        </div>

        <div class="devcfg-body">
          <!-- 1. App & Scope Selector -->
          <div class="devcfg-card">
            <div class="devcfg-card-title">
              <span>1️⃣ เลือกแอปและระดับการตั้งค่า</span>
              <span class="devcfg-status-pill ${isInherited ? "is-inherited" : ""}">${escapeHtml(statusBadgeText)}</span>
            </div>
            <div class="devcfg-app-strip">${appPillsHtml}</div>
            <div class="devcfg-scope-tabs">
              <button type="button" class="devcfg-scope-btn ${scopeMode === "app" ? "active" : ""}" data-devcfg-scope="app">📱 ค่าเริ่มต้นของแอป (${escapeHtml(appObj.display_name || appObj.name)})</button>
              <button type="button" class="devcfg-scope-btn ${scopeMode === "package" ? "active" : ""}" data-devcfg-scope="package">📦 เจาะจงรายแพ็กเกจ (${pkgs.length})</button>
            </div>
            ${scopeMode === "package" ? pkgSelectHtml : ""}
          </div>

          <!-- 2. Active Delivery Buttons & Default Star -->
          <div class="devcfg-card">
            <div class="devcfg-card-title">
              <span>2️⃣ ปุ่มอุปกรณ์ที่จะแสดงตอนส่งมอบ (${activeBtns.length} ปุ่ม)</span>
              ${scopeMode === "app" && draftConfig.byApp[selectedAppId] ? `<button type="button" id="devcfg-reset-app-btn" class="devcfg-mini-ico-btn" style="width:auto; padding:0 8px; font-size:10px;">↩️ คืนค่าเริ่มต้น</button>` : ""}
            </div>
            <div class="devcfg-active-list">${activeListHtml}</div>
            <div style="font-size:10.5px; color:#94a3b8;">👁️ ตัวอย่างปุ่มที่จะขึ้นตอนกดส่งมอบ (ดาว ★ คืออุปกรณ์ที่ถูกเลือกให้อัตโนมัติ):</div>
            <div class="devcfg-preview-strip">${previewChipsHtml || '<span style="font-size:11px; color:#64748b;">ยังไม่มีปุ่ม</span>'}</div>
          </div>

          <!-- 3. Build Single or Combined Device Button + Add Custom Device -->
          <div class="devcfg-card">
            <div class="devcfg-card-title">
              <span>3️⃣ เพิ่มปุ่มเดี่ยว หรือ ติ๊กหลายอุปกรณ์เพื่อรวมในปุ่มเดียว</span>
              ${pickedCatalogDevices.length > 0 ? `<button type="button" id="devcfg-clear-picked" class="devcfg-mini-ico-btn" style="width:auto; padding:0 8px; font-size:10px;">ล้างที่เลือก (${pickedCatalogDevices.length})</button>` : ""}
            </div>
            <div class="devcfg-catalog-chips">${catalogHtml}</div>

            <div class="devcfg-builder-bar">
              <input type="text" id="devcfg-combined-label-input" class="devcfg-input" value="${escapeHtml(combinedPreview)}" placeholder="แตะอุปกรณ์ด้านบนเพื่อรวม (เช่น มือถือ/ไอโฟน/ไอแพด/แท็บเล็ต) หรือพิมพ์ชื่อปุ่มเอง...">
              <button type="button" id="devcfg-add-built-btn" class="devcfg-add-btn">
                ${pickedCatalogDevices.length >= 2 ? `➕ เพิ่มปุ่มรวม (${pickedCatalogDevices.length})` : "➕ เพิ่มปุ่มนี้"}
              </button>
            </div>

            <div style="font-size:10.5px; color:#94a3b8;">⚡ ปุ่มรวมยอดนิยม (แตะเพื่อเพิ่มทันที):</div>
            <div class="devcfg-presets-row">${presetsHtml}</div>

            <div style="border-top: 1px dashed rgba(148,163,184,0.2); padding-top: 10px; margin-top: 2px;">
              <div style="font-size:11px; font-weight:700; color:#cbd5e1; margin-bottom:6px;">✨ เพิ่มอุปกรณ์ใหม่เข้าคลัง (ใช้ได้กับทุกแอปและทุกแพ็กเกจ)</div>
              <div class="devcfg-builder-bar">
                <input type="text" id="devcfg-new-custom-dev-input" class="devcfg-input" placeholder="เช่น Apple TV, กล่องแอนดรอยด์, PlayStation, MacBook...">
                <button type="button" id="devcfg-add-custom-dev-btn" class="devcfg-add-btn is-secondary">➕ เพิ่มเข้าคลัง</button>
              </div>
            </div>
          </div>
        </div>

        <div class="devcfg-footer">
          <span style="font-size:11px; color:#94a3b8;">☁️ บันทึกลง Cloudflare D1 • ส่วนขยายซิงค์อัตโนมัติ</span>
          <div style="display:flex; gap:8px;">
            <button type="button" id="devcfg-cancel-btn" class="studio-footer-btn">ปิด</button>
            <button type="button" id="devcfg-save-btn" class="studio-footer-btn primary">💾 บันทึก & ซิงค์ทั้งหมด</button>
          </div>
        </div>
      </div>
    `;

    // Bindings
    overlay.querySelector("#devcfg-close-btn")?.addEventListener("click", () => overlay.remove());
    overlay.querySelector("#devcfg-cancel-btn")?.addEventListener("click", () => overlay.remove());
    overlay.addEventListener("click", (e) => { if (e.target === overlay) overlay.remove(); });

    overlay.querySelectorAll("[data-devcfg-app]").forEach(btn => {
      btn.addEventListener("click", () => {
        haptic();
        selectedAppId = btn.dataset.devcfgApp;
        selectedPkgId = "";
        pickedCatalogDevices = [];
        customLabelDraft = "";
        renderModal();
      });
    });

    overlay.querySelectorAll("[data-devcfg-scope]").forEach(btn => {
      btn.addEventListener("click", () => {
        haptic();
        scopeMode = btn.dataset.devcfgScope;
        pickedCatalogDevices = [];
        customLabelDraft = "";
        renderModal();
      });
    });

    overlay.querySelector("#devcfg-pkg-select")?.addEventListener("change", (e) => {
      selectedPkgId = e.target.value;
      pickedCatalogDevices = [];
      customLabelDraft = "";
      renderModal();
    });

    overlay.querySelector("#devcfg-reset-pkg-btn")?.addEventListener("click", () => {
      if (activePkgObj && draftConfig.byPackage[activePkgObj.id]) {
        delete draftConfig.byPackage[activePkgObj.id];
        showToast("↩️ คืนค่าแพ็กเกจนี้ให้ใช้ปุ่มเดียวกับแอปแล้ว");
        renderModal();
      }
    });

    overlay.querySelector("#devcfg-reset-app-btn")?.addEventListener("click", () => {
      if (draftConfig.byApp[selectedAppId]) {
        delete draftConfig.byApp[selectedAppId];
        showToast("↩️ คืนค่าเริ่มต้นของแอปนี้แล้ว");
        renderModal();
      }
    });

    overlay.querySelectorAll("[data-set-default]").forEach(btn => {
      btn.addEventListener("click", () => {
        haptic();
        const idx = parseInt(btn.dataset.setDefault, 10);
        const target = ensureMutableEntry();
        if (target && target.buttons[idx]) {
          target.defaultDevice = target.buttons[idx].value;
          renderModal();
        }
      });
    });

    overlay.querySelectorAll("[data-move-up]").forEach(btn => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.dataset.moveUp, 10);
        const target = ensureMutableEntry();
        if (target && idx > 0 && idx < target.buttons.length) {
          const tmp = target.buttons[idx - 1];
          target.buttons[idx - 1] = target.buttons[idx];
          target.buttons[idx] = tmp;
          renderModal();
        }
      });
    });

    overlay.querySelectorAll("[data-move-down]").forEach(btn => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.dataset.moveDown, 10);
        const target = ensureMutableEntry();
        if (target && idx >= 0 && idx < target.buttons.length - 1) {
          const tmp = target.buttons[idx + 1];
          target.buttons[idx + 1] = target.buttons[idx];
          target.buttons[idx] = tmp;
          renderModal();
        }
      });
    });

    overlay.querySelectorAll("[data-remove-btn]").forEach(btn => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.dataset.removeBtn, 10);
        const target = ensureMutableEntry();
        if (!target || !target.buttons[idx]) return;
        if (target.buttons.length <= 1) {
          showToast("⚠️ ต้องมีปุ่มอุปกรณ์อย่างน้อย 1 ปุ่มครับ", "warning");
          return;
        }
        const removed = target.buttons.splice(idx, 1)[0];
        if (removed && target.defaultDevice === removed.value) {
          target.defaultDevice = target.buttons[0] ? target.buttons[0].value : "";
        }
        renderModal();
      });
    });

    overlay.querySelectorAll("[data-del-custom-dev]").forEach(delEl => {
      delEl.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const delName = delEl.dataset.delCustomDev;
        draftConfig.customDevices = (draftConfig.customDevices || []).filter(d => d.name !== delName);
        pickedCatalogDevices = pickedCatalogDevices.filter(n => n !== delName);
        renderModal();
      });
    });

    overlay.querySelectorAll("[data-cat-dev]").forEach(chip => {
      chip.addEventListener("click", () => {
        haptic();
        const devName = chip.dataset.catDev;
        if (pickedCatalogDevices.includes(devName)) {
          pickedCatalogDevices = pickedCatalogDevices.filter(n => n !== devName);
        } else {
          pickedCatalogDevices.push(devName);
        }
        customLabelDraft = pickedCatalogDevices.join("/");
        renderModal();
      });
    });

    overlay.querySelector("#devcfg-clear-picked")?.addEventListener("click", () => {
      pickedCatalogDevices = [];
      customLabelDraft = "";
      renderModal();
    });

    const combinedInput = overlay.querySelector("#devcfg-combined-label-input");
    combinedInput?.addEventListener("input", () => {
      customLabelDraft = combinedInput.value;
    });
    combinedInput?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        addButtonToCurrentScope(combinedInput.value, pickedCatalogDevices);
      }
    });

    overlay.querySelector("#devcfg-add-built-btn")?.addEventListener("click", () => {
      haptic();
      const val = combinedInput ? combinedInput.value : combinedPreview;
      addButtonToCurrentScope(val, pickedCatalogDevices);
    });

    overlay.querySelectorAll("[data-preset-label]").forEach(btn => {
      btn.addEventListener("click", () => {
        haptic();
        addButtonToCurrentScope(btn.dataset.presetLabel);
      });
    });

    const newCustomInput = overlay.querySelector("#devcfg-new-custom-dev-input");
    const doAddCustomCatalogDevice = () => {
      const val = (newCustomInput ? newCustomInput.value : "").trim();
      if (!val) return;
      const catalogNow = getCatalogList();
      if (!catalogNow.some(d => d.name.toLowerCase() === val.toLowerCase())) {
        draftConfig.customDevices.push({ name: val, icon: guessDeliveryDeviceIcon(val) });
      }
      if (!pickedCatalogDevices.includes(val)) pickedCatalogDevices.push(val);
      customLabelDraft = pickedCatalogDevices.join("/");
      renderModal();
    };
    overlay.querySelector("#devcfg-add-custom-dev-btn")?.addEventListener("click", () => {
      haptic();
      doAddCustomCatalogDevice();
    });
    newCustomInput?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        doAddCustomCatalogDevice();
      }
    });

    overlay.querySelector("#devcfg-save-btn")?.addEventListener("click", async (e) => {
      const saveBtn = e.currentTarget;
      saveBtn.disabled = true;
      saveBtn.textContent = "⏳ กำลังซิงค์ลง D1...";
      const ok = await saveCentralShopSettingsToD1({ deliveryDeviceConfig: draftConfig }, { updatedBy: "webapp" });
      if (ok) {
        showToast("✅ บันทึกตั้งค่าอุปกรณ์ลง D1 สำเร็จ! (ซิงค์ทั้ง Webapp & ส่วนขยายแล้ว)");
        // Live-refresh open Send-Bind modal if currently visible
        const sendBindModal = document.getElementById("modal-send-bind-screen");
        if (sendBindModal && sendBindModal.style.display !== "none" && currentSendBindContext) {
          const curPkgId = (currentSendBindContext.selectedPkgId && currentSendBindContext.selectedPkgId !== "__CUSTOM__")
            ? currentSendBindContext.selectedPkgId
            : null;
          const devSel = document.getElementById("send-bind-device");
          const resolvedNow = renderDeviceChipsForContainer(
            "send-bind-device-chips",
            devSel,
            isDisneyAppObj(currentSendBindContext.appName),
            true,
            currentSendBindContext.appId,
            curPkgId
          );
          if (devSel && resolvedNow && resolvedNow.defaultDevice) {
            devSel.value = resolvedNow.defaultDevice;
            updateSendBindDeviceUI(resolvedNow.defaultDevice);
          }
        }
        overlay.remove();
      } else {
        saveBtn.disabled = false;
        saveBtn.textContent = "💾 บันทึก & ซิงค์ทั้งหมด";
        showToast("⚠️ บันทึกในเครื่องแล้ว แต่ซิงค์ D1 ไม่สำเร็จ ลองกดอีกครั้งครับ", "warning");
      }
    });
  };

  renderModal();
}

function loadCentralShopSettings() {
  if (cachedCentralShopSettings && typeof cachedCentralShopSettings === "object") {
    return cachedCentralShopSettings;
  }
  try {
    const raw = localStorage.getItem(getShopSettingsLocalKey());
    cachedCentralShopSettings = normalizeCentralShopSettings(raw ? JSON.parse(raw) : null);
    return cachedCentralShopSettings;
  } catch (e) {
    cachedCentralShopSettings = createDefaultCentralShopSettings();
    return cachedCentralShopSettings;
  }
}

function saveCentralShopSettingsLocal(settingsObj) {
  cachedCentralShopSettings = normalizeCentralShopSettings(settingsObj);
  try {
    localStorage.setItem(getShopSettingsLocalKey(), JSON.stringify(cachedCentralShopSettings));
  } catch (e) {
    console.warn("[ShopSettings] localStorage save error:", e);
  }
  return cachedCentralShopSettings;
}

async function syncCentralShopSettingsFromD1() {
  try {
    if (!currentShop || !currentShop.url) return null;
    const headers = {
      "apikey": currentShop.key,
      "Authorization": `Bearer ${currentShop.key}`
    };
    const res = await fetch(`${currentShop.url}/rest/v1/quick_replies?id=eq.${encodeURIComponent(SHOP_SETTINGS_D1_ROW_ID)}&cache=false`, { headers });
    if (!res.ok) return loadCentralShopSettings();
    const rows = await res.json();
    if (Array.isArray(rows) && rows.length > 0 && rows[0].message) {
      const parsed = JSON.parse(rows[0].message);
      if (parsed && typeof parsed === "object") {
        const normalized = saveCentralShopSettingsLocal(parsed);
        console.log("[ShopSettings] ☁️ Synced central shop settings from Cloudflare D1");
        return normalized;
      }
    }
    return loadCentralShopSettings();
  } catch (e) {
    console.warn("[ShopSettings] D1 sync skipped:", e.message || e);
    return loadCentralShopSettings();
  }
}

async function saveCentralShopSettingsToD1(partialOrFullObj, opts = {}) {
  const current = loadCentralShopSettings();
  const merged = saveCentralShopSettingsLocal({
    ...(opts.replace ? {} : current),
    ...(partialOrFullObj && typeof partialOrFullObj === "object" ? partialOrFullObj : {}),
    schemaVersion: SHOP_SETTINGS_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    updatedBy: opts.updatedBy || "webapp"
  });
  if (!currentShop || !currentShop.url) return false;
  const headers = {
    "apikey": currentShop.key,
    "Authorization": `Bearer ${currentShop.key}`,
    "Content-Type": "application/json"
  };
  const payloadStr = JSON.stringify(merged);
  try {
    const patchRes = await fetch(`${currentShop.url}/rest/v1/quick_replies?id=eq.${encodeURIComponent(SHOP_SETTINGS_D1_ROW_ID)}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({
        title: SHOP_SETTINGS_D1_ROW_TITLE,
        message: payloadStr
      })
    });
    if (patchRes.ok) {
      const updated = await patchRes.json().catch(() => []);
      if (Array.isArray(updated) && updated.length > 0) return true;
    }
    const postRes = await fetch(`${currentShop.url}/rest/v1/quick_replies`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        id: SHOP_SETTINGS_D1_ROW_ID,
        title: SHOP_SETTINGS_D1_ROW_TITLE,
        message: payloadStr
      })
    });
    return postRes.ok;
  } catch (e) {
    console.warn("[ShopSettings] D1 save error:", e);
    return false;
  }
}

async function saveScriptStudioTemplatesToD1(map) {
  saveAllStudioTemplates(map);
  if (!currentShop || !currentShop.url) return false;
  const headers = {
    "apikey": currentShop.key,
    "Authorization": `Bearer ${currentShop.key}`,
    "Content-Type": "application/json"
  };
  const payloadStr = JSON.stringify(map || {});
  try {
    // 1. Try PATCH existing system row first
    const patchRes = await fetch(`${currentShop.url}/rest/v1/quick_replies?id=eq.${encodeURIComponent(SCRIPT_STUDIO_D1_ROW_ID)}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({
        title: SCRIPT_STUDIO_D1_ROW_TITLE,
        message: payloadStr
      })
    });
    if (patchRes.ok) {
      const updated = await patchRes.json().catch(() => []);
      if (Array.isArray(updated) && updated.length > 0) {
        return true;
      }
    }
    // 2. If not yet created, INSERT system row
    const postRes = await fetch(`${currentShop.url}/rest/v1/quick_replies`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        id: SCRIPT_STUDIO_D1_ROW_ID,
        title: SCRIPT_STUDIO_D1_ROW_TITLE,
        message: payloadStr
      })
    });
    return postRes.ok;
  } catch (e) {
    console.warn("[ScriptStudio] D1 save error:", e);
    return false;
  }
}

const STUDIO_PKG_CONDITION_MODES = [
  { key: "all", icon: "📦", label: "ทุกแพ็กเกจ", shortLabel: "ทุกแพ็กเกจ", hint: "แสดงบล็อกนี้กับทุกประเภทแพ็กเกจ" },
  { key: "shared", icon: "👥", label: "เฉพาะแบบหาร / แชร์จอ", shortLabel: "เฉพาะแบบหาร", hint: "จับอัตโนมัติ: แพ็กเกจหาร, แชร์จอ, 1 จอ, จอส่วนตัว, จอชน / จอไม่ชน (ไม่รวมบัญชีส่วนตัว/ยกแอค)" },
  { key: "private", icon: "👑", label: "เฉพาะบัญชีส่วนตัว / ยกบัญชี", shortLabel: "เฉพาะบัญชีส่วนตัว", hint: "จับอัตโนมัติจากคำว่า บัญชีส่วนตัว, แอคส่วนตัว, ยกแอค, ยกบัญชี, ยกบ้าน, เมลลูกค้า, เหมา, ส่วนตัว (แยกจาก จอส่วนตัว)" },
  { key: "conflict", icon: "⚡", label: "เฉพาะแบบมีจอชน", shortLabel: "เฉพาะมีจอชน", hint: "จับอัตโนมัติจากคำว่า จอชน, รอคิว, ชนบ้าง (ไม่รวม จอไม่ชน)" },
  { key: "no_conflict", icon: "🛡️", label: "เฉพาะแบบจอไม่ชน", shortLabel: "เฉพาะจอไม่ชน", hint: "จับอัตโนมัติจากคำว่า ไม่ชน, จอส่วนตัว, โปรไฟล์ส่วนตัว, ดูได้ยาวๆ" },
  { key: "specific", icon: "🎯", label: "เจาะจงแพ็กเกจ / คีย์เวิร์ด", shortLabel: "เจาะจงแพ็กเกจ", hint: "แสดงเฉพาะแพ็กเกจที่ติ๊กเลือก หรือแพ็กเกจที่มีคีย์เวิร์ดตรงตามที่ระบุ" }
];

const STUDIO_PREVIEW_PKG_PRESETS = [
  { value: "__PRESET__:shared_conflict", label: "👥 แบบหาร (มีจอชน) — ตัวอย่าง", name: "90 วัน (หาร 4 มีโอกาสจอชน) 🔥" },
  { value: "__PRESET__:shared_noconflict", label: "🛡️ แบบหาร (จอไม่ชน) — ตัวอย่าง", name: "30 วัน (หาร จอไม่ชน ดูได้ยาวๆ)" },
  { value: "__PRESET__:private", label: "👑 บัญชีส่วนตัว / ยกบัญชี — ตัวอย่าง", name: "บัญชีส่วนตัว 30 วัน (ยกบัญชี ดูได้หลายอุปกรณ์)" }
];

function classifyStudioPackage(pkgName = "", pkgObj = null) {
  const rawName = String(pkgName || (pkgObj && pkgObj.name) || "").trim();
  const lower = rawName.toLowerCase();

  // Explicit private / full account terms (always private even if other words appear)
  const hasExplicitPrivateAcc = /บัญชีส่วนตัว|แอคส่วนตัว|แอคเคา[ท์ต]ส่วนตัว|ยกแอค|ยกบัญชี|ยกบ้าน|ยกเมล|ทั้งบัญชี|ทั้งแอค|ทั้งบ้าน|เหมาบ้าน|เหมาจอ|เหมาบัญชี|เหมาแอค|เมลลูกค้า|เมลตัวเอง|เมลส่วนตัว|private\s*acc|full\s*acc|whole\s*acc/i.test(lower);

  // Shared screen/profile markers so "จอส่วนตัว" / "โปรไฟล์ส่วนตัว" is NOT misclassified as a full private account
  const hasSharedScreenMarker = /หาร|แชร์|จอชน|จอส่วนตัว|โปรไฟล์ส่วนตัว|โปรไฟล์แยก|แบ่งจอ|1\s*จอ|share/i.test(lower);

  // Generic private/family keywords when not marked as shared single-screen
  const hasGenericPrivate = /(ส่วนตัว|private|แฟมิลี่|family|ครอบครัว)/i.test(lower) && !hasSharedScreenMarker;

  const isPrivate = hasExplicitPrivateAcc || hasGenericPrivate;
  const isShared = !isPrivate;

  const isNoConflict = /ไม่ชน|จอส่วนตัว|โปรไฟล์ส่วนตัว|ดูได้ยาว|ดูยาว|ไม่สะดุด|ลื่นไหล/i.test(lower);
  const isConflict = !isNoConflict && /จอชน|รอคิว|มีโอกาสชน|ชนบ้าง/i.test(lower);

  return {
    name: rawName,
    id: pkgObj && pkgObj.id ? String(pkgObj.id) : "",
    isPrivate,
    isShared,
    isConflict,
    isNoConflict
  };
}

function isStudioBlockVisibleForApp(block, appId) {
  if (!block || block.enabled === false) return false;
  if (!Array.isArray(block.targetApps) || block.targetApps.length === 0) return true;
  if (!appId) return true;
  const isMatched = block.targetApps.some(id => String(id) === String(appId));
  return block.targetAppsMode === "exclude" ? !isMatched : isMatched;
}

function isStudioBlockVisibleForPackage(block, pkgCtx = null) {
  if (!block) return false;
  const mode = block.targetPkgMode || "all";
  if (mode === "all") return true;

  const pkgName = typeof pkgCtx === "string" ? pkgCtx : (pkgCtx && pkgCtx.name ? String(pkgCtx.name) : "");
  const pkgId = (pkgCtx && typeof pkgCtx === "object" && pkgCtx.id) ? String(pkgCtx.id) : "";
  if (!pkgName && !pkgId) return true;

  const cls = classifyStudioPackage(pkgName, typeof pkgCtx === "object" ? pkgCtx : null);

  if (mode === "shared") return cls.isShared;
  if (mode === "private") return cls.isPrivate;
  if (mode === "conflict") return cls.isConflict;
  if (mode === "no_conflict") return cls.isNoConflict;
  if (mode === "specific") {
    const ids = Array.isArray(block.targetPkgIds) ? block.targetPkgIds.map(String).filter(Boolean) : [];
    const keywords = String(block.targetPkgKeywords || "")
      .split(/[,|\n]+/)
      .map(s => s.trim().toLowerCase())
      .filter(Boolean);
    if (ids.length === 0 && keywords.length === 0) return true;

    const idMatch = Boolean(pkgId && ids.includes(pkgId));
    const nameLower = cls.name.toLowerCase();
    const idNameMatch = !idMatch && ids.length > 0 && nameLower && Array.isArray(rawPackages) && ids.some(tid => {
      const pObj = rawPackages.find(p => String(p.id) === tid);
      return pObj && (pObj.name || "").trim().toLowerCase() === nameLower;
    });
    const kwMatch = Boolean(keywords.length > 0 && nameLower && keywords.some(kw => nameLower.includes(kw)));
    return Boolean(idMatch || idNameMatch || kwMatch);
  }
  return true;
}

function isStudioBlockVisible(block, appId, pkgCtx = null) {
  if (!isStudioBlockVisibleForApp(block, appId)) return false;
  return isStudioBlockVisibleForPackage(block, pkgCtx);
}

function resolveStudioBlockContent(rawContent, vars, appObj = null) {
  const showProfile = appObj ? (appObj.show_profile !== false && appObj.show_profile !== 0 && appObj.show_profile !== "0") : true;
  const showPin = appObj ? (appObj.show_pin !== false && appObj.show_pin !== 0 && appObj.show_pin !== "0") : true;
  const lines = String(rawContent || "").split("\n");

  const keptLines = lines.filter(line => {
    if (!showProfile && line.includes("{{profile}}")) return false;
    if (!showPin && line.includes("{{pin}}")) return false;
    if (line.includes("{{otp_link}}") && (!vars || !String(vars.otp_link || "").trim())) return false;
    return true;
  });

  return keptLines
    .map(line => line.replace(/\{\{(\w+)\}\}/g, (_, k) => (vars && vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : "")))
    .join("\n")
    .trim();
}

// Render saved Script Studio template if user customized this tab (app-specific first, then global)
function renderStudioTemplateIfCustomized(tabKey, appId, vars) {
  const map = loadAllStudioTemplates();
  if (!map || typeof map !== "object") return null;

  const appKey = appId ? `${tabKey}::${appId}` : null;
  const globalKey = `${tabKey}::global`;
  const blocks = (appKey && Array.isArray(map[appKey]))
    ? map[appKey]
    : (Array.isArray(map[globalKey]) ? map[globalKey] : null);

  if (!blocks) return null;

  const appObj = appId ? (rawApps || []).find(a => String(a.id) === String(appId)) : null;
  const pkgCtx = tabKey === "sales" ? null : {
    id: (vars && vars.package_id) ? String(vars.package_id) : "",
    name: (vars && vars.package_name) ? String(vars.package_name) : ""
  };
  const enabledBlocks = blocks.filter(b => isStudioBlockVisible(b, appId, pkgCtx) && (b.content || "").trim().length > 0);
  if (enabledBlocks.length === 0) return null;

  return enabledBlocks
    .map(b => resolveStudioBlockContent(b.content, vars, appObj))
    .filter(Boolean)
    .join("\n\n")
    .trim();
}

const SCRIPT_STUDIO_TABS = [
  { key: "delivery", icon: "📦", label: "ส่งมอบบัญชี" },
  { key: "claim", icon: "🔄", label: "เคลมจอ" },
  { key: "sales", icon: "📢", label: "เสนอขาย" },
  { key: "renewal", icon: "⏰", label: "แจ้งเตือนต่ออายุ" }
];

const SCRIPT_STUDIO_VARIABLES = [
  { token: "{{app_name}}", icon: "🎬", short: "ชื่อแอป", label: "🎬 ชื่อแอป", bg: "rgba(168,85,247,0.22)", border: "rgba(192,132,252,0.55)", color: "#f3e8ff" },
  { token: "{{package_name}}", icon: "📦", short: "แพ็กเกจ", label: "📦 แพ็กเกจ", bg: "rgba(99,102,241,0.22)", border: "rgba(129,140,248,0.55)", color: "#e0e7ff" },
  { token: "{{display_id}}", icon: "🆔", short: "ID จอ", label: "🆔 ID จอ", bg: "rgba(245,158,11,0.2)", border: "rgba(251,191,36,0.55)", color: "#fef3c7" },
  { token: "{{customer_name}}", icon: "🙋", short: "ชื่อลูกค้า", label: "🙋 ชื่อลูกค้า", bg: "rgba(16,185,129,0.2)", border: "rgba(52,211,153,0.55)", color: "#d1fae5" },
  { token: "{{email}}", icon: "✉️", short: "อีเมล", label: "✉️ อีเมล", bg: "rgba(14,165,233,0.2)", border: "rgba(56,189,248,0.55)", color: "#e0f2fe" },
  { token: "{{password}}", icon: "🔑", short: "รหัสผ่าน", label: "🔑 รหัสผ่าน", bg: "rgba(6,182,212,0.2)", border: "rgba(34,211,238,0.55)", color: "#cffafe" },
  { token: "{{profile}}", icon: "👤", short: "โปรไฟล์", label: "👤 โปรไฟล์", bg: "rgba(20,184,166,0.2)", border: "rgba(45,212,191,0.55)", color: "#ccfbf1" },
  { token: "{{pin}}", icon: "🔢", short: "PIN", label: "🔢 PIN", bg: "rgba(249,115,22,0.2)", border: "rgba(251,146,60,0.55)", color: "#ffedd5" },
  { token: "{{device}}", icon: "📱", short: "อุปกรณ์", label: "📱 อุปกรณ์", bg: "rgba(59,130,246,0.2)", border: "rgba(96,165,250,0.55)", color: "#dbeafe" },
  { token: "{{expiry_date}}", icon: "📅", short: "วันหมดอายุ", label: "📅 วันหมดอายุ", bg: "rgba(244,63,94,0.2)", border: "rgba(251,113,133,0.55)", color: "#ffe4e6" },
  { token: "{{otp_link}}", icon: "🌐", short: "ลิงก์ OTP", label: "🌐 ลิงก์ OTP", bg: "rgba(56,189,248,0.2)", border: "rgba(125,211,252,0.55)", color: "#e0f2fe" },
  { token: "{{packages_list}}", icon: "💰", short: "รายการแพ็กเกจ", label: "💰 รายการแพ็กเกจ", bg: "rgba(16,185,129,0.24)", border: "rgba(52,211,153,0.65)", color: "#a7f3d0" },
  { token: "━━━━━━━━━━━━━━━━━━━━━", icon: "━━", short: "เส้นคั่น", label: "━━ เส้นคั่น", isRawText: true }
];

const SCRIPT_STUDIO_VAR_MAP = new Map(
  SCRIPT_STUDIO_VARIABLES.filter(v => !v.isRawText).map(v => [v.token, v])
);

const SCRIPT_STUDIO_DECOR_CATEGORIES = [
  {
    key: "dividers",
    label: "📏 เส้นคั่น",
    wide: true,
    items: [
      "━━━━━━━━━━━━━━━━━━━━━",
      "─────────────────────",
      "═════════════════════",
      "✦ ━━━━━━━ ✦ ━━━━━━━ ✦",
      "• • • • • • • • • • • • •",
      "★ ★ ★ ★ ★ ★ ★ ★ ★ ★",
      "❖ ═════════════════ ❖",
      "〰〰〰〰〰〰〰〰〰〰",
      "━━━━━━━━ ✨ ━━━━━━━━"
    ]
  },
  {
    key: "frames",
    label: "✨ กรอบ/หัวข้อ",
    wide: true,
    items: [
      "【 หัวข้อ 】",
      "『 ข้อความ 』",
      "❝ ไฮไลต์ ❞",
      "▸ ",
      "▹ ",
      "🔹 ",
      "🔸 ",
      "▪️ ",
      "➤ ",
      "✦ ",
      "✧ ",
      "❖ ",
      "★ ",
      "☆ ",
      "• "
    ]
  },
  {
    key: "promo",
    label: "🔥 ขายดี/โปร",
    wide: false,
    items: ["🔥", "⚡", "💥", "💎", "👑", "🎁", "🎉", "🎊", "✨", "🌟", "💯", "🏆", "💰", "💸", "🏷️", "📢", "📣", "🛒", "💳", "🚀"]
  },
  {
    key: "account",
    label: "🔐 บัญชี/แอป",
    wide: false,
    items: ["🎬", "🍿", "📺", "📱", "💻", "🖥️", "🎧", "📧", "🔑", "🔒", "🔓", "🆔", "🔢", "👤", "👥", "🌐", "📅", "⏰", "⏳", "🔄"]
  },
  {
    key: "care",
    label: "✅ สถานะ/ดูแล",
    wide: false,
    items: ["✅", "🟢", "🟡", "🔴", "⚠️", "❗", "📌", "📍", "💡", "📝", "📋", "🙏", "💖", "❤️", "💙", "💚", "💜", "🫶", "😊", "🙌", "👍", "📩", "💬"]
  }
];

function buildStudioDecorDrawerHtml(activeCatKey = "dividers") {
  const activeCat = SCRIPT_STUDIO_DECOR_CATEGORIES.find(c => c.key === activeCatKey) || SCRIPT_STUDIO_DECOR_CATEGORIES[0];
  return `
    <div class="studio-decor-tabs">
      ${SCRIPT_STUDIO_DECOR_CATEGORIES.map(c => `
        <button type="button" class="studio-decor-tab-btn ${c.key === activeCat.key ? 'active' : ''}" data-decor-cat="${c.key}">${c.label}</button>
      `).join("")}
    </div>
    <div class="studio-decor-grid">
      ${activeCat.items.map(sym => `
        <button type="button" class="studio-decor-item-btn ${activeCat.wide ? 'is-wide' : ''}" data-decor-insert="${escapeHtml(sym)}" title="แตะเพื่อแทรก">${escapeHtml(sym)}</button>
      `).join("")}
    </div>
  `;
}

function createStudioTokenPillHtml(token) {
  const meta = SCRIPT_STUDIO_VAR_MAP.get(token);
  const icon = meta ? meta.icon : "⚡";
  const text = meta ? meta.short : token.replace(/^\{\{|\}\}$/g, "");
  const styleAttr = meta
    ? `--pill-bg:${meta.bg}; --pill-border:${meta.border}; --pill-color:${meta.color};`
    : "";
  return `<span class="studio-token-pill" contenteditable="false" data-token="${escapeHtml(token)}" style="${styleAttr}"><span class="studio-token-pill-icon">${icon}</span><span class="studio-token-pill-text">${escapeHtml(text)}</span><button type="button" class="studio-token-pill-del" tabindex="-1" title="ลบตัวแปรนี้">×</button></span>`;
}

function renderTemplateToRichHtml(templateText) {
  const raw = String(templateText || "");
  if (!raw) return "";
  const parts = raw.split(/(\{\{\w+\}\})/g);
  return parts.map(part => {
    if (/^\{\{\w+\}\}$/.test(part)) {
      return createStudioTokenPillHtml(part);
    }
    return escapeHtml(part).replace(/\n/g, "<br>");
  }).join("");
}

function serializeRichEditorToTemplate(editorEl) {
  if (!editorEl) return "";
  const walk = (node, isTopBlock = false) => {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.textContent || "").replace(/\u00A0/g, " ");
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    if (node.classList && node.classList.contains("studio-token-pill")) {
      return node.getAttribute("data-token") || "";
    }
    const tag = node.tagName;
    if (tag === "BR") return "\n";
    let inner = "";
    node.childNodes.forEach(child => {
      inner += walk(child, false);
    });
    if (tag === "DIV" || tag === "P") {
      return (isTopBlock ? "\n" : "") + inner;
    }
    return inner;
  };

  let out = "";
  const children = Array.from(editorEl.childNodes);
  children.forEach((child, idx) => {
    const isBlockAfterSomething = idx > 0 && child.nodeType === Node.ELEMENT_NODE && (child.tagName === "DIV" || child.tagName === "P");
    out += walk(child, isBlockAfterSomething);
  });
  return out.replace(/\r/g, "").replace(/\n+$/, (m) => m.length > 1 ? "\n" : "");
}

function getDefaultStudioBlocks(tabKey) {
  if (tabKey === "delivery") {
    return [
      { id: "blk_header", title: "หัวข้อส่งมอบ", enabled: true, content: "✨ *ข้อมูลการใช้งาน {{app_name}}* #{{display_id}}\n[{{package_name}}]\n━━━━━━━━━━━━━━━━━━━━━" },
      { id: "blk_creds", title: "ข้อมูลล็อกอินบัญชี", enabled: true, content: "👤 คุณ: *{{customer_name}}*\n📧 อีเมล: {{email}}\n🔑 รหัสผ่าน: {{password}}\n🆔 ID จอ: #{{display_id}}\n👤 โปรไฟล์/จอ: {{profile}}\n🔢 รหัส PIN: {{pin}}\n📱 อุปกรณ์: {{device}}\n📅 วันหมดอายุ: {{expiry_date}}\n━━━━━━━━━━━━━━━━━━━━━" },
      { id: "blk_rules", title: "กติกา & คำแนะนำ", enabled: true, content: "📌 *ข้อควรระวัง:*\n• ใช้งานเฉพาะโปรไฟล์ที่ได้รับเท่านั้น\n• ห้ามเปลี่ยนรหัสผ่านหรือแก้ไขข้อมูลบัญชี\n• หากติดปัญหาทักแจ้งแอดมินได้ตลอดครับ" },
      { id: "blk_footer", title: "ข้อความปิดท้าย", enabled: true, content: "━━━━━━━━━━━━━━━━━━━━━\n🙏 ขอบคุณที่ใช้บริการครับ ✨" }
    ];
  }
  if (tabKey === "claim") {
    return [
      { id: "blk_claim_head", title: "หัวข้อแจ้งเคลมจอใหม่", enabled: true, content: "🔄 *แจ้งเปลี่ยนบัญชี / เคลมจอใหม่ {{app_name}}*\nขออภัยในความไม่สะดวกครับ 🙏 แอดมินจัดส่งรหัสใหม่ให้เรียบร้อยแล้วครับ\n━━━━━━━━━━━━━━━━━━━━━" },
      { id: "blk_claim_creds", title: "ข้อมูลบัญชีใหม่", enabled: true, content: "👤 คุณ: *{{customer_name}}*\n🆔 ID จอใหม่: #{{display_id}}\n📧 อีเมลใหม่: {{email}}\n🔑 รหัสผ่านใหม่: {{password}}\n👤 โปรไฟล์/จอ: {{profile}}\n🔢 รหัส PIN: {{pin}}\n📅 วันหมดอายุเดิม: {{expiry_date}}\n━━━━━━━━━━━━━━━━━━━━━" },
      { id: "blk_claim_foot", title: "ข้อความปิดท้าย", enabled: true, content: "รบกวนออกจากระบบบัญชีเดิมแล้วล็อกอินด้วยรหัสใหม่ได้เลยนะครับ ✨" }
    ];
  }
  if (tabKey === "sales") {
    return [
      { id: "blk_sales_head", title: "หัวข้อเสนอขาย", enabled: true, content: "🔥 *{{app_name}} พรีเมียม พร้อมส่งทันที!* 🔥\nดูชัด Full HD / 4K ไม่มีโฆษณา รับประกันตลอดอายุการใช้งาน ✨\n━━━━━━━━━━━━━━━━━━━━━" },
      { id: "blk_sales_pkgs", title: "ตารางแพ็กเกจ & ราคา (ดึงอัตโนมัติจาก D1)", enabled: true, content: "💰 *แพ็กเกจและราคา:*\n{{packages_list}}\n━━━━━━━━━━━━━━━━━━━━━" },
      { id: "blk_sales_foot", title: "ปิดการขาย & ช่องทางสั่งซื้อ", enabled: true, content: "✅ มีจอว่างพร้อมส่งมอบทันทีหลังโอน\n✅ แอดมินดูแลตลอดการใช้งาน\n📩 สนใจแพ็กเกจไหนแจ้งแอดมินได้เลยครับ 💖" }
    ];
  }
  // renewal
  return [
    { id: "blk_ren_head", title: "ทักทายแจ้งเตือน", enabled: true, content: "สวัสดีครับคุณ {{customer_name}} 🙏✨\nแจ้งเตือนสิทธิ์การใช้งาน *{{app_name}}* [{{package_name}}]\n━━━━━━━━━━━━━━━━━━━━━" },
    { id: "blk_ren_info", title: "รายละเอียดสิทธิ์เดิม", enabled: true, content: "👤 โปรไฟล์/จอ: {{profile}}\n📧 บัญชี: {{email}}\n🆔 ID จอ: #{{display_id}}\n⏰ วันครบกำหนด: *{{expiry_date}}*\n━━━━━━━━━━━━━━━━━━━━━" },
    { id: "blk_ren_foot", title: "ข้อความชวนต่ออายุ", enabled: true, content: "หากคุณลูกค้าต้องการต่ออายุการใช้งานต่อเนื่อง สามารถแจ้งแอดมินได้เลยนะครับ ขอบคุณครับ 💖" }
  ];
}

function openScriptStudioModal(initialTab = "delivery", initialAppId = null) {
  const existing = document.getElementById("boss-script-studio-modal");
  if (existing) existing.remove();

  const allTemplates = loadAllStudioTemplates();
  let activeTab = SCRIPT_STUDIO_TABS.some(t => t.key === initialTab) ? initialTab : "delivery";
  let activeScopeAppId = initialAppId || (activeAppFilter !== "all" ? activeAppFilter : "global");
  let previewTestAppId = (activeScopeAppId !== "global") ? activeScopeAppId : ((rawApps && rawApps[0]) ? rawApps[0].id : "");
  let previewTestPkgValue = "";
  let openAppsDrawerBlockId = null;
  let openPkgDrawerBlockId = null;
  let quickEditBlockId = null;
  let quickEditAppsOpen = false;
  let quickEditPkgOpen = false;
  let previewDataMode = "sample"; // "sample" | "real"
  let mobilePane = "preview"; // "preview" (WYSIWYG default!) | "editor"
  let focusedBlockId = null;
  let lastFocusedEditor = null;
  let lastSavedRange = null;
  let studioDraftPackages = []; // Unsaved cloned rows inside Script Studio (saved to D1 on 💾)

  const getTemplateKey = (tab, scopeId) => `${tab}::${scopeId || "global"}`;

  const getActiveBlocks = () => {
    const key = getTemplateKey(activeTab, activeScopeAppId);
    if (!allTemplates[key]) {
      const globalKey = getTemplateKey(activeTab, "global");
      allTemplates[key] = JSON.parse(JSON.stringify(allTemplates[globalKey] || getDefaultStudioBlocks(activeTab)));
    }
    return allTemplates[key];
  };

  const overlay = document.createElement("div");
  overlay.id = "boss-script-studio-modal";
  overlay.className = "script-studio-overlay";

  const appOptionsHtml = [`<option value="global">🌐 เทมเพลตกลาง (ทุกแอป)</option>`]
    .concat((rawApps || []).map(a => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.display_name || a.name)}</option>`))
    .join("");

  overlay.innerHTML = `
    <div class="script-studio-shell">
      <div class="studio-header">
        <div class="studio-title-group">
          <div class="studio-logo-badge">🎨</div>
          <div>
            <div class="studio-title">Script Studio — ศูนย์พรีวิว & ปรับแต่งสคริปต์</div>
            <div class="studio-subtitle">ปรับแต่งบล็อกสคริปต์ได้อิสระ • แทรกตัวแปร 1-Tap • แก้ชื่อและราคาแพ็กเกจลง D1 ทันที</div>
          </div>
        </div>
        <button type="button" id="studio-close-btn" class="studio-close-btn" title="ปิดหน้าต่าง">✕</button>
      </div>

      <div class="studio-toolbar">
        <div class="studio-tabs" id="studio-tabs">
          ${SCRIPT_STUDIO_TABS.map(t => `
            <button type="button" class="studio-tab-btn ${t.key === activeTab ? 'active' : ''}" data-studio-tab="${t.key}">
              <span>${t.icon}</span><span>${t.label}</span>
            </button>
          `).join("")}
        </div>
        <div class="studio-scope-controls">
          <select id="studio-app-scope" class="studio-app-select" title="เลือกแอปสำหรับปรับแต่งและแก้ไขราคาแพ็กเกจ">
            ${appOptionsHtml}
          </select>
        </div>
      </div>

      <div class="studio-mobile-view-switch" id="studio-mobile-switch">
        <button type="button" class="studio-mobile-switch-btn active" data-pane="preview">💬 พรีวิว & แตะแก้ทันที</button>
        <button type="button" class="studio-mobile-switch-btn" data-pane="editor">✏️ จัดการทุกบล็อก & ราคา</button>
      </div>

      <div class="studio-workspace" id="studio-workspace" data-mobile-pane="preview">
        <!-- Left Pane: Modular Editor & Packages -->
        <div class="studio-editor-pane" id="studio-editor-pane">
          <div class="studio-vars-box">
            <div class="studio-vars-title">
              <span>⚡ ตัวแปรอัจฉริยะ (แตะเพื่อแทรกลงช่องที่กำลังแก้ไข)</span>
              <span style="font-size: 10px; color: #94a3b8;">Smart Chips</span>
            </div>
            <div class="studio-vars-chips" id="studio-vars-chips">
              ${SCRIPT_STUDIO_VARIABLES.map(v => `
                <button type="button" class="studio-var-chip" data-token="${escapeHtml(v.token)}">${v.label}</button>
              `).join("")}
            </div>
          </div>

          <div id="studio-packages-container"></div>

          <div class="studio-blocks-list" id="studio-blocks-list"></div>

          <button type="button" id="studio-add-block-btn" class="studio-add-block-btn">
            ➕ เพิ่มบล็อกข้อความใหม่
          </button>
        </div>

        <!-- Right Pane: Live LINE Chat Preview -->
        <div class="studio-preview-pane">
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap;">
            <span style="font-size: 12px; font-weight: 800; color: #34d399;">💬 พรีวิวแชท LINE (Real-time)</span>
            <div style="display: flex; gap: 4px; align-items: center; flex-wrap: wrap;">
              <select id="studio-preview-app-select" class="studio-app-select" style="padding: 3px 8px; font-size: 11px; max-width: 155px;" title="เลือกแอปเพื่อทดสอบดูบล็อกที่แสดงในแอปนั้น">
                ${(rawApps || []).map(a => `<option value="${escapeHtml(a.id)}">👁️ ${escapeHtml(a.display_name || a.name)}</option>`).join("")}
              </select>
              <button type="button" class="studio-var-chip" id="studio-data-sample-btn" style="border-color: #34d399; color: #6ee7b7;">✨ ตัวอย่าง</button>
              <button type="button" class="studio-var-chip" id="studio-data-real-btn">📦 จริง</button>
            </div>
          </div>

          <div class="studio-preview-pkg-bar" id="studio-preview-pkg-bar">
            <span class="studio-preview-pkg-label">📦 พรีวิวแพ็กเกจ:</span>
            <select id="studio-preview-pkg-select" class="studio-app-select studio-preview-pkg-select" title="สลับแพ็กเกจเพื่อทดสอบเงื่อนไขสคริปต์แบบ Real-time (แบบหาร / บัญชีส่วนตัว / แพ็กเกจจริง)"></select>
            <span id="studio-preview-pkg-type-pill" class="studio-preview-pkg-type-pill"></span>
          </div>

          <div class="studio-line-phone">
            <div class="studio-line-topbar">
              <span>◀ ลูกค้า (LINE OA)</span>
              <span id="studio-preview-app-badge" style="font-size: 10.5px; color: #38bdf8;">🌐 เทมเพลตกลาง</span>
            </div>
            <div class="studio-line-chat-bg" id="studio-line-chat-bg">
              <div style="text-align: center; font-size: 10.5px; color: #94a3b8; background: rgba(15, 23, 42, 0.55); border: 1px solid rgba(148,163,184,0.16); padding: 4px 10px; border-radius: 999px; align-self: center;">
                💡 แตะที่ท่อนข้อความในกล่องสีเขียวเพื่อแก้ไขได้ทันที
              </div>
              <div class="studio-line-msg-row">
                <div class="studio-line-meta">
                  <div>อ่านแล้ว</div>
                  <div id="studio-preview-time">23:15</div>
                </div>
                <div class="studio-line-bubble" id="studio-line-bubble"></div>
              </div>
              <div class="studio-preview-quick-actions" id="studio-preview-quick-actions"></div>
            </div>
          </div>
        </div>
      </div>

      <!-- ✨ Slide-up WYSIWYG Quick-Edit Bottom Sheet (edits any tapped preview block in-place) -->
      <div class="studio-quick-edit-sheet" id="studio-quick-edit-sheet"></div>

      <div class="studio-footer">
        <button type="button" id="studio-reset-btn" class="studio-footer-btn">↩️ คืนค่าเริ่มต้น</button>
        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
          <button type="button" id="studio-copy-test-btn" class="studio-footer-btn success">📋 คัดลอกทดสอบ</button>
          <button type="button" id="studio-save-template-btn" class="studio-footer-btn primary">💾 บันทึกเทมเพลต</button>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  const scopeSelect = overlay.querySelector("#studio-app-scope");
  if (scopeSelect) scopeSelect.value = activeScopeAppId;
  const previewAppSelect = overlay.querySelector("#studio-preview-app-select");
  if (previewAppSelect && previewTestAppId) previewAppSelect.value = previewTestAppId;
  const previewPkgBar = overlay.querySelector("#studio-preview-pkg-bar");
  const previewPkgSelect = overlay.querySelector("#studio-preview-pkg-select");
  const previewPkgTypePill = overlay.querySelector("#studio-preview-pkg-type-pill");

  const blocksListEl = overlay.querySelector("#studio-blocks-list");
  const pkgsContainerEl = overlay.querySelector("#studio-packages-container");
  const bubbleEl = overlay.querySelector("#studio-line-bubble");
  const previewQuickActionsEl = overlay.querySelector("#studio-preview-quick-actions");
  const quickEditSheetEl = overlay.querySelector("#studio-quick-edit-sheet");
  const previewAppBadge = overlay.querySelector("#studio-preview-app-badge");
  const previewTimeEl = overlay.querySelector("#studio-preview-time");
  const workspaceEl = overlay.querySelector("#studio-workspace");

  if (previewTimeEl) {
    const now = new Date();
    previewTimeEl.textContent = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  }

  const getSelectedAppObj = () => {
    const targetId = activeScopeAppId !== "global" ? activeScopeAppId : previewTestAppId;
    if (targetId) {
      const found = (rawApps || []).find(a => String(a.id) === String(targetId));
      if (found) return found;
    }
    return (rawApps && rawApps[0]) || null;
  };

  const getAppPackagesSorted = (appObj) => {
    if (!appObj || !Array.isArray(rawPackages)) return [];
    return rawPackages
      .filter(p => String(p.app_id) === String(appObj.id))
      .sort((a, b) => (Number(a.price) || 0) - (Number(b.price) || 0));
  };

  const getPreviewPackageContext = () => {
    if (activeTab === "sales") return null;
    if (previewTestPkgValue && previewTestPkgValue.startsWith("__PRESET__:")) {
      const preset = STUDIO_PREVIEW_PKG_PRESETS.find(p => p.value === previewTestPkgValue);
      if (preset) return { id: "", name: preset.name, isPreset: true };
    }
    const appObj = getSelectedAppObj();
    const appPkgs = getAppPackagesSorted(appObj);
    if (previewTestPkgValue) {
      const matched = appPkgs.find(p => String(p.id) === String(previewTestPkgValue));
      if (matched) return { id: String(matched.id), name: matched.name || "", pkgObj: matched, isPreset: false };
    }
    if (appPkgs.length > 0) {
      return { id: String(appPkgs[0].id), name: appPkgs[0].name || "", pkgObj: appPkgs[0], isPreset: false };
    }
    return { id: "", name: STUDIO_PREVIEW_PKG_PRESETS[0].name, isPreset: true };
  };

  const syncPreviewPkgSelect = () => {
    if (!previewPkgBar || !previewPkgSelect) return;
    if (activeTab === "sales") {
      previewPkgBar.style.display = "none";
      return;
    }
    previewPkgBar.style.display = "flex";
    const appObj = getSelectedAppObj();
    const appPkgs = getAppPackagesSorted(appObj);

    const validValues = new Set(STUDIO_PREVIEW_PKG_PRESETS.map(p => p.value));
    appPkgs.forEach(p => validValues.add(String(p.id)));

    if (!previewTestPkgValue || !validValues.has(String(previewTestPkgValue))) {
      previewTestPkgValue = appPkgs.length > 0 ? String(appPkgs[0].id) : STUDIO_PREVIEW_PKG_PRESETS[0].value;
    }

    let optHtml = "";
    if (appPkgs.length > 0) {
      optHtml += `<optgroup label="📦 แพ็กเกจจริง (${escapeHtml(appObj ? (appObj.display_name || appObj.name) : "")})">`;
      appPkgs.forEach(p => {
        const cls = classifyStudioPackage(p.name, p);
        const typeIcon = cls.isPrivate ? "👑" : "👥";
        const priceTxt = (p.price !== undefined && p.price !== null) ? ` (${p.price}฿)` : "";
        const offTag = isPackageSaleDisabled(p) ? " [ปิดขาย]" : "";
        optHtml += `<option value="${escapeHtml(p.id)}">${typeIcon} ${escapeHtml(p.name)}${priceTxt}${offTag}</option>`;
      });
      optHtml += `</optgroup>`;
    }
    optHtml += `<optgroup label="🧪 ทดสอบตามประเภทแพ็กเกจ">`;
    STUDIO_PREVIEW_PKG_PRESETS.forEach(pr => {
      optHtml += `<option value="${escapeHtml(pr.value)}">${escapeHtml(pr.label)}</option>`;
    });
    optHtml += `</optgroup>`;

    previewPkgSelect.innerHTML = optHtml;
    previewPkgSelect.value = previewTestPkgValue;

    if (previewPkgTypePill) {
      const ctx = getPreviewPackageContext();
      const cls = classifyStudioPackage(ctx ? ctx.name : "");
      if (cls.isPrivate) {
        previewPkgTypePill.className = "studio-preview-pkg-type-pill is-private";
        previewPkgTypePill.textContent = "👑 บัญชีส่วนตัว";
      } else {
        previewPkgTypePill.className = "studio-preview-pkg-type-pill is-shared";
        previewPkgTypePill.textContent = cls.isConflict ? "👥 แบบหาร • จอชน" : (cls.isNoConflict ? "👥 แบบหาร • ไม่ชน" : "👥 แบบหาร");
      }
    }
  };

  const getEditorPackagesForApp = (appObj) => {
    if (!appObj) return [];
    const savedPkgs = (rawPackages || [])
      .filter(p => String(p.app_id) === String(appObj.id))
      .sort((a, b) => (Number(a.price) || 0) - (Number(b.price) || 0));
    const appDrafts = studioDraftPackages.filter(d => String(d.app_id) === String(appObj.id));
    if (appDrafts.length === 0) return savedPkgs;

    const result = [...savedPkgs];
    appDrafts.forEach(draft => {
      const afterIdx = draft._afterPkgId
        ? result.findIndex(item => String(item.id) === String(draft._afterPkgId))
        : -1;
      if (afterIdx >= 0) {
        result.splice(afterIdx + 1, 0, draft);
      } else {
        result.push(draft);
      }
    });
    return result;
  };

  const buildPackagesListText = (appObj) => {
    if (!appObj) return "• แพ็กเกจ 30 วัน — 99 บาท\n• แพ็กเกจ 90 วัน — 279 บาท";
    const allAppPkgs = getEditorPackagesForApp(appObj)
      .slice()
      .sort((a, b) => (Number(a.price) || 0) - (Number(b.price) || 0));
    const appPkgs = allAppPkgs.filter(p => !isPackageSaleDisabled(p));
    if (allAppPkgs.length === 0) return "• (ยังไม่มีแพ็กเกจสำหรับแอปนี้ — เพิ่มได้ในกล่องด้านบน)";
    if (appPkgs.length === 0) return "• (ปิดการขายแพ็กเกจทั้งหมดของแอปนี้อยู่ชั่วคราว)";
    return appPkgs.map(p => {
      const daysTxt = p.days ? ` (${p.days} วัน)` : "";
      const screensTxt = p.screens ? ` • ${p.screens} จอ` : "";
      return `🔸 ${p.name}${daysTxt}${screensTxt} — *${Number(p.price || 0).toLocaleString()} บาท*`;
    }).join("\n");
  };

  const getPreviewVariables = () => {
    const appObj = getSelectedAppObj();
    const appName = appObj ? (appObj.display_name || appObj.name) : "Netflix UHD 4K";
    const appPkgs = getAppPackagesSorted(appObj);
    const previewPkgCtx = getPreviewPackageContext();
    const resolvedPkgName = (previewPkgCtx && previewPkgCtx.name) ? previewPkgCtx.name : (appPkgs[0] ? appPkgs[0].name : "หาร 30 วัน (จอส่วนตัว)");
    const resolvedPkgId = (previewPkgCtx && previewPkgCtx.id) ? previewPkgCtx.id : "";

    const previewPkgObj = previewPkgCtx ? (previewPkgCtx.pkgObj || (resolvedPkgId ? { id: resolvedPkgId, name: resolvedPkgName } : { name: resolvedPkgName })) : null;
    const previewDefaultDev = (typeof resolveDeliveryDeviceConfig === "function")
      ? resolveDeliveryDeviceConfig(appObj, previewPkgObj).defaultDevice
      : "ทุกอุปกรณ์";

    if (previewDataMode === "real") {
      const sourceAccs = (allAccountsList && allAccountsList.length > 0) ? allAccountsList : (rawAccounts || []);
      const appAccs = sourceAccs.filter(a => !appObj || String(a.app_id) === String(appObj.id));
      const matchedRealAcc = (resolvedPkgId ? appAccs.find(a => String(a.package_id) === String(resolvedPkgId)) : null)
        || (resolvedPkgName ? appAccs.find(a => (a.package_name || "").trim().toLowerCase() === resolvedPkgName.trim().toLowerCase()) : null)
        || appAccs[0]
        || sourceAccs[0];
      if (matchedRealAcc) {
        const expStr = matchedRealAcc.expiry_date ? formatDateThai(new Date(matchedRealAcc.expiry_date)) : "25 ธ.ค. 2569";
        return {
          app_name: (matchedRealAcc.app_name || appName).toUpperCase(),
          package_name: resolvedPkgName,
          package_id: resolvedPkgId,
          display_id: String(matchedRealAcc.display_id || "6465"),
          customer_name: "คุณสมชาย (ตัวอย่าง)",
          email: matchedRealAcc.email || "demo@example.com",
          password: matchedRealAcc.password || "Pass1234",
          profile: matchedRealAcc.profile_name || "จอ 1",
          pin: matchedRealAcc.pin_code || "1111",
          device: previewDefaultDev,
          expiry_date: expStr,
          otp_link: matchedRealAcc.cookie_data || "https://code.varinzxify.com/",
          packages_list: buildPackagesListText(appObj)
        };
      }
    }

    return {
      app_name: appName.toUpperCase(),
      package_name: resolvedPkgName,
      package_id: resolvedPkgId,
      display_id: "6465",
      customer_name: "คุณลูกค้า VIP",
      email: "premium.vip@example.com",
      password: "Boss@2026",
      profile: "จอ 1",
      pin: "1111",
      device: previewDefaultDev,
      expiry_date: "26 ธ.ค. 2569",
      otp_link: "https://code.varinzxify.com/",
      packages_list: buildPackagesListText(appObj)
    };
  };

  const resolveTemplateText = (rawText, vars, appObj = null) => {
    return resolveStudioBlockContent(rawText, vars, appObj);
  };

  const renderPreview = () => {
    syncPreviewPkgSelect();
    const blocks = getActiveBlocks();
    const vars = getPreviewVariables();
    const appObj = getSelectedAppObj();
    const previewPkgCtx = getPreviewPackageContext();
    if (previewAppBadge) {
      const autoFlags = [];
      if (appObj) {
        if (appObj.show_profile === false || appObj.show_profile === 0 || appObj.show_profile === "0") autoFlags.push("ซ่อนโปรไฟล์");
        if (appObj.show_pin === false || appObj.show_pin === 0 || appObj.show_pin === "0") autoFlags.push("ซ่อน PIN");
      }
      if (previewPkgCtx && activeTab !== "sales") {
        const cls = classifyStudioPackage(previewPkgCtx.name);
        autoFlags.push(cls.isPrivate ? "👑 ส่วนตัว" : "👥 แบบหาร");
      }
      const autoNote = autoFlags.length > 0 ? ` • ${autoFlags.join("/")}` : "";
      previewAppBadge.textContent = activeScopeAppId === "global"
        ? `🌐 เทมเพลตกลาง (${appObj ? (appObj.display_name || appObj.name) : "ทั่วไป"}${autoNote})`
        : `🎬 ${appObj ? (appObj.display_name || appObj.name) : ""}${autoNote}`;
    }

    const previewAppId = appObj ? appObj.id : null;
    const enabledBlocks = blocks.filter(b => isStudioBlockVisible(b, previewAppId, previewPkgCtx));
    const hiddenBlocks = blocks.filter(b => !isStudioBlockVisible(b, previewAppId, previewPkgCtx));

    if (enabledBlocks.length === 0) {
      bubbleEl.innerHTML = `<span style="opacity: 0.65;">(ยังไม่มีบล็อกที่แสดงในแอปนี้ — แตะด้านล่างเพื่อเพิ่มหรือเปิดบล็อก)</span>`;
    } else {
      bubbleEl.innerHTML = enabledBlocks.map(b => {
        const resolved = resolveTemplateText(b.content, vars, appObj);
        if (!resolved) return "";
        const isHi = (focusedBlockId && focusedBlockId === b.id) || (quickEditBlockId && quickEditBlockId === b.id);
        return `<div class="studio-preview-seg ${isHi ? 'is-highlighted' : ''}" data-preview-block="${escapeHtml(b.id)}" title="แตะเพื่อแก้ไข: ${escapeHtml(b.title || 'บล็อกข้อความ')}">${escapeHtml(resolved)}</div>`;
      }).filter(Boolean).join("\n");
    }

    if (previewQuickActionsEl) {
      const hiddenChipsHtml = hiddenBlocks.map(hb => `
        <button type="button" class="studio-preview-hidden-chip" data-open-hidden-block="${escapeHtml(hb.id)}" title="แตะเพื่อเปิดหรือแก้ไขบล็อกนี้">
          <span>🙈</span><span>${escapeHtml(hb.title || "บล็อกที่ซ่อน")}</span>
        </button>
      `).join("");
      const pkgShortcutHtml = activeTab === "sales"
        ? `<button type="button" class="studio-preview-action-chip" id="studio-preview-goto-pkgs" style="border-color: rgba(52,211,153,0.55); background: rgba(16,185,129,0.16); color: #6ee7b7;">💰 แก้ชื่อ/ราคาแพ็กเกจ</button>`
        : "";
      previewQuickActionsEl.innerHTML = `
        ${hiddenChipsHtml}
        ${pkgShortcutHtml}
        <button type="button" class="studio-preview-action-chip" id="studio-preview-add-block-btn">➕ เพิ่มบล็อกใหม่</button>
      `;

      previewQuickActionsEl.querySelectorAll("[data-open-hidden-block]").forEach(btn => {
        btn.addEventListener("click", () => {
          haptic();
          openQuickEditSheet(btn.dataset.openHiddenBlock);
        });
      });

      const gotoPkgsBtn = previewQuickActionsEl.querySelector("#studio-preview-goto-pkgs");
      if (gotoPkgsBtn) {
        gotoPkgsBtn.addEventListener("click", () => {
          haptic();
          closeQuickEditSheet();
          mobilePane = "editor";
          workspaceEl.setAttribute("data-mobile-pane", "editor");
          overlay.querySelectorAll(".studio-mobile-switch-btn").forEach(b => b.classList.toggle("active", b.dataset.pane === "editor"));
          pkgsContainerEl.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      }

      const addFromPreviewBtn = previewQuickActionsEl.querySelector("#studio-preview-add-block-btn");
      if (addFromPreviewBtn) {
        addFromPreviewBtn.addEventListener("click", () => {
          haptic();
          const blocksArr = getActiveBlocks();
          const newId = `blk_custom_${Date.now()}`;
          blocksArr.push({ id: newId, title: `ส่วนเพิ่มเติม #${blocksArr.length + 1}`, enabled: true, content: "" });
          renderBlocksEditor();
          renderPreview();
          openQuickEditSheet(newId);
        });
      }
    }
  };

  const getPlainRenderedScript = () => {
    const appObj = getSelectedAppObj();
    const previewAppId = appObj ? appObj.id : null;
    const previewPkgCtx = getPreviewPackageContext();
    const blocks = getActiveBlocks().filter(b => isStudioBlockVisible(b, previewAppId, previewPkgCtx));
    const vars = getPreviewVariables();
    return blocks.map(b => resolveTemplateText(b.content, vars, appObj)).filter(Boolean).join("\n\n").trim();
  };

  const renderPackagesEditor = () => {
    if (activeTab !== "sales") {
      pkgsContainerEl.innerHTML = "";
      return;
    }

    const appObj = getSelectedAppObj();
    if (!appObj) {
      pkgsContainerEl.innerHTML = "";
      return;
    }

    const appPkgs = getEditorPackagesForApp(appObj);

    const computeSaleSummaryHtml = () => {
      const savedOnly = appPkgs.filter(p => !p._isDraft);
      const draftCount = appPkgs.length - savedOnly.length;
      const openCount = savedOnly.filter(p => !isPackageSaleDisabled(p)).length;
      const closedCount = savedOnly.length - openCount;
      if (appPkgs.length === 0) return "";
      return `
        <span class="studio-pkg-sale-summary ${closedCount > 0 ? "has-closed" : ""}">
          <span>🟢 เปิดขาย ${openCount}/${savedOnly.length}</span>
          ${closedCount > 0 ? `<span class="studio-pkg-sale-summary-closed">• 🔴 ปิด ${closedCount}</span>` : ""}
          ${draftCount > 0 ? `<span class="studio-pkg-sale-summary-draft">• ✨ รอบันทึก ${draftCount}</span>` : ""}
        </span>
      `;
    };

    pkgsContainerEl.innerHTML = `
      <div class="studio-packages-section">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;">
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            <div style="font-size: 12px; font-weight: 800; color: #34d399;">
              💰 จัดการชื่อ & ราคาแพ็กเกจ: ${escapeHtml(appObj.display_name || appObj.name)} (ซิงค์ D1)
            </div>
            <span id="studio-pkg-sale-summary-slot">${computeSaleSummaryHtml()}</span>
          </div>
          <button type="button" id="studio-add-pkg-btn" style="padding: 5px 10px; border-radius: 8px; border: 1px solid rgba(52, 211, 153, 0.45); background: rgba(16, 185, 129, 0.16); color: #6ee7b7; font-size: 11px; font-weight: 700; cursor: pointer;">
            ➕ เพิ่มแพ็กเกจใหม่
          </button>
        </div>
        <div style="font-size: 10.5px; color: #94a3b8;">
          สลับสวิตช์ เปิด/ปิดขาย เพื่อซ่อนแพ็กเกจทันที (ซิงค์ D1 อัตโนมัติ) — แตะ 📋 เพื่อคัดลอกแถว หรือแก้ชื่อ / ราคา / วัน / จอ แล้วกด 💾 เพื่อบันทึก
        </div>
        ${appPkgs.length > 0 ? `
          <div class="studio-pkg-head-row">
            <span>ชื่อแพ็กเกจ</span>
            <span>ราคา (฿)</span>
            <span>วัน</span>
            <span>จอ</span>
            <span style="text-align: right;">เปิดขาย / จัดการ</span>
          </div>
        ` : ""}
        <div id="studio-pkg-rows" style="display: flex; flex-direction: column; gap: 6px;">
          ${appPkgs.length === 0 ? `<div style="font-size: 11.5px; color: #94a3b8; padding: 6px;">ยังไม่มีแพ็กเกจในแอปนี้ กด "➕ เพิ่มแพ็กเกจใหม่" ได้เลย</div>` : appPkgs.map(pkg => {
            const isSaleOff = isPackageSaleDisabled(pkg);
            const isDraft = Boolean(pkg._isDraft);
            return `
            <div class="studio-pkg-row ${isSaleOff ? "is-sale-off" : ""} ${isDraft ? "is-draft" : ""}" data-pkg-id="${escapeHtml(pkg.id)}" data-is-draft="${isDraft ? "1" : "0"}">
              <div class="studio-pkg-name-wrap">
                <input type="text" class="studio-pkg-input studio-pkg-name" value="${escapeHtml(pkg.name || "")}" placeholder="ชื่อแพ็กเกจ">
                ${isDraft ? `<span class="studio-pkg-draft-badge" title="สำเนาใหม่ที่ยังไม่บันทึกลง D1 — แก้ไขแล้วกด 💾 เพื่อบันทึก">✨ สำเนาใหม่ • กด 💾 บันทึก</span>` : ""}
              </div>
              <input type="number" class="studio-pkg-input studio-pkg-price" value="${Number(pkg.price || 0)}" placeholder="ราคา (฿)" min="0">
              <input type="number" class="studio-pkg-input studio-pkg-days" value="${pkg.days || 30}" placeholder="วัน" min="1" title="จำนวนวัน">
              <input type="number" class="studio-pkg-input studio-pkg-screens" value="${pkg.screens || 1}" placeholder="จอ" min="1" title="จำนวนจอ">
              <div class="studio-pkg-row-actions">
                <label class="studio-toggle-switch studio-pkg-sale-switch" title="${isSaleOff ? "ปิดการขายอยู่ — แตะเพื่อเปิดขาย" : "เปิดการขายอยู่ — แตะเพื่อปิดขาย"}">
                  <input type="checkbox" class="studio-pkg-sale-toggle" ${isSaleOff ? "" : "checked"}>
                  <span class="studio-toggle-slider"></span>
                </label>
                <span class="studio-pkg-sale-pill ${isSaleOff ? "is-off" : "is-on"}">${isSaleOff ? "ปิดขาย" : "เปิดขาย"}</span>
                <button type="button" class="studio-icon-mini-btn studio-pkg-dup-btn" title="📋 คัดลอกแถวแพ็กเกจนี้เพื่อสร้างแพ็กเกจใหม่">📋</button>
                <button type="button" class="studio-icon-mini-btn studio-pkg-save-btn ${isDraft ? "is-draft-save" : ""}" title="${isDraft ? "💾 บันทึกแพ็กเกจใหม่นี้ลง D1" : "💾 บันทึกแพ็กเกจนี้ลง D1"}" style="border-color: rgba(52,211,153,0.45); color: #34d399;">💾</button>
                <button type="button" class="studio-icon-mini-btn danger studio-pkg-del-btn" title="${isDraft ? "✕ ยกเลิกสำเนาที่ยังไม่บันทึก" : "🗑️ ลบแพ็กเกจนี้"}">${isDraft ? "✕" : "🗑️"}</button>
              </div>
            </div>
            `;
          }).join("")}
        </div>
      </div>
    `;

    const d1Headers = {
      "apikey": currentShop.key,
      "Authorization": `Bearer ${currentShop.key}`,
      "Content-Type": "application/json"
    };

    const refreshSaleSummarySlot = () => {
      const slot = pkgsContainerEl.querySelector("#studio-pkg-sale-summary-slot");
      if (slot) slot.innerHTML = computeSaleSummaryHtml();
    };

    // Live input sync to preview
    pkgsContainerEl.querySelectorAll(".studio-pkg-row").forEach(row => {
      const pkgId = row.dataset.pkgId;
      const isDraft = row.dataset.isDraft === "1";
      const pkgObj = isDraft
        ? studioDraftPackages.find(p => String(p.id) === String(pkgId))
        : rawPackages.find(p => String(p.id) === String(pkgId));
      if (!pkgObj) return;

      const nameEl = row.querySelector(".studio-pkg-name");
      const priceEl = row.querySelector(".studio-pkg-price");
      const daysEl = row.querySelector(".studio-pkg-days");
      const screensEl = row.querySelector(".studio-pkg-screens");
      const saleToggleEl = row.querySelector(".studio-pkg-sale-toggle");
      const saleSwitchWrap = row.querySelector(".studio-pkg-sale-switch");
      const salePillEl = row.querySelector(".studio-pkg-sale-pill");

      const syncLocalPkg = () => {
        pkgObj.name = nameEl.value.trim();
        pkgObj.price = Number(priceEl.value) || 0;
        pkgObj.days = parseInt(daysEl.value, 10) || 30;
        pkgObj.screens = parseInt(screensEl.value, 10) || 1;
        renderPreview();
      };

      [nameEl, priceEl, daysEl, screensEl].forEach(inp => inp.addEventListener("input", syncLocalPkg));

      // Duplicate row inline as a ready-to-edit draft right below the source row
      const dupBtn = row.querySelector(".studio-pkg-dup-btn");
      if (dupBtn) {
        dupBtn.addEventListener("click", () => {
          syncLocalPkg();
          haptic();
          const draftId = `draft_pkg_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
          const clonedDraft = {
            id: draftId,
            app_id: appObj.id,
            name: pkgObj.name || "",
            price: Number(pkgObj.price) || 0,
            days: parseInt(pkgObj.days, 10) || 30,
            screens: parseInt(pkgObj.screens, 10) || 1,
            details: pkgObj.details ?? null,
            _isDraft: true,
            _afterPkgId: String(pkgId)
          };
          studioDraftPackages.push(clonedDraft);
          renderPackagesEditor();
          renderPreview();

          const newRow = pkgsContainerEl.querySelector(`.studio-pkg-row[data-pkg-id="${CSS.escape(draftId)}"]`);
          if (newRow) {
            newRow.scrollIntoView({ behavior: "smooth", block: "nearest" });
            const newNameInp = newRow.querySelector(".studio-pkg-name");
            if (newNameInp) {
              newNameInp.focus();
              newNameInp.select();
            }
          }
          showToast(`📋 คัดลอก "${clonedDraft.name || "แพ็กเกจ"}" แล้ว — แก้ชื่อ / ราคา / วัน / จอ แล้วกด 💾 เพื่อบันทึกลง D1`);
        });
      }

      // Instant Sale Enable/Disable Toggle (local-only for unsaved drafts; immediate D1 PATCH for saved packages)
      if (saleToggleEl) {
        saleToggleEl.addEventListener("change", async () => {
          const prevDetails = pkgObj.details;
          const nextDisabled = !saleToggleEl.checked;
          const nextDetails = buildPackageDetailsWithSaleFlag(pkgObj.details, nextDisabled);

          const applyRowSaleVisual = (disabledFlag) => {
            row.classList.toggle("is-sale-off", disabledFlag);
            if (salePillEl) {
              salePillEl.className = `studio-pkg-sale-pill ${disabledFlag ? "is-off" : "is-on"}`;
              salePillEl.textContent = disabledFlag ? "ปิดขาย" : "เปิดขาย";
            }
            if (saleSwitchWrap) {
              saleSwitchWrap.title = disabledFlag
                ? "ปิดการขายอยู่ — แตะเพื่อเปิดขาย"
                : "เปิดการขายอยู่ — แตะเพื่อปิดขาย";
            }
          };

          pkgObj.details = nextDetails;
          applyRowSaleVisual(nextDisabled);
          refreshSaleSummarySlot();
          renderPreview();

          if (isDraft) {
            haptic();
            return;
          }

          saleToggleEl.disabled = true;

          try {
            const res = await fetch(`${currentShop.url}/rest/v1/packages?id=eq.${encodeURIComponent(pkgId)}`, {
              method: "PATCH",
              headers: d1Headers,
              body: JSON.stringify({ details: nextDetails })
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            haptic();
            if (typeof syncAccAppCustomSelect === "function") syncAccAppCustomSelect();
            if (typeof updateStockFormPackages === "function") updateStockFormPackages();
            if (typeof populateStockRestockPkgDropdown === "function") populateStockRestockPkgDropdown();
            showToast(
              nextDisabled
                ? `🔴 ปิดการขาย "${pkgObj.name}" แล้ว — ซ่อนจากหน้าขายและผูกสิทธิ์ (ซิงค์ D1)`
                : `🟢 เปิดการขาย "${pkgObj.name}" เรียบร้อยแล้ว (ซิงค์ D1)`
            );
          } catch (err) {
            pkgObj.details = prevDetails;
            const revertedDisabled = isPackageSaleDisabled(pkgObj);
            saleToggleEl.checked = !revertedDisabled;
            applyRowSaleVisual(revertedDisabled);
            refreshSaleSummarySlot();
            renderPreview();
            showToast("❌ อัปเดตสถานะเปิด/ปิดขายล้มเหลว: " + err.message);
          } finally {
            saleToggleEl.disabled = false;
          }
        });
      }

      // Save to Cloudflare D1 (POST for cloned draft row, PATCH for existing saved row)
      row.querySelector(".studio-pkg-save-btn").addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        syncLocalPkg();
        if (!pkgObj.name) {
          showToast("❌ กรุณาระบุชื่อแพ็กเกจ");
          nameEl.focus();
          return;
        }
        btn.disabled = true;
        btn.textContent = "⏳";
        try {
          if (isDraft) {
            const res = await fetch(`${currentShop.url}/rest/v1/packages`, {
              method: "POST",
              headers: d1Headers,
              body: JSON.stringify({
                app_id: pkgObj.app_id,
                name: pkgObj.name,
                price: pkgObj.price,
                days: pkgObj.days,
                screens: pkgObj.screens,
                details: pkgObj.details ?? null
              })
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const created = await res.json();
            const createdPkg = Array.isArray(created) ? created[0] : created;
            studioDraftPackages = studioDraftPackages.filter(d => String(d.id) !== String(pkgId));
            if (createdPkg) {
              rawPackages.push(createdPkg);
              studioDraftPackages.forEach(d => {
                if (String(d._afterPkgId) === String(pkgId)) {
                  d._afterPkgId = String(createdPkg.id);
                }
              });
            }
            haptic();
            if (typeof syncAccAppCustomSelect === "function") syncAccAppCustomSelect();
            if (typeof updateStockFormPackages === "function") updateStockFormPackages();
            if (typeof populateStockRestockPkgDropdown === "function") populateStockRestockPkgDropdown();
            showToast(`✅ สร้างแพ็กเกจใหม่ "${pkgObj.name}" (${pkgObj.price} ฿) ลง D1 เรียบร้อย!`);
            renderPackagesEditor();
            renderPreview();
            return;
          }

          const res = await fetch(`${currentShop.url}/rest/v1/packages?id=eq.${encodeURIComponent(pkgId)}`, {
            method: "PATCH",
            headers: d1Headers,
            body: JSON.stringify({
              name: pkgObj.name,
              price: pkgObj.price,
              days: pkgObj.days,
              screens: pkgObj.screens,
              details: pkgObj.details ?? null
            })
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          haptic();
          if (typeof syncAccAppCustomSelect === "function") syncAccAppCustomSelect();
          if (typeof updateStockFormPackages === "function") updateStockFormPackages();
          if (typeof populateStockRestockPkgDropdown === "function") populateStockRestockPkgDropdown();
          showToast(`✅ บันทึกแพ็กเกจ "${pkgObj.name}" (${pkgObj.price} ฿) ลง D1 เรียบร้อย!`);
          btn.textContent = "✅";
          setTimeout(() => { btn.textContent = "💾"; btn.disabled = false; }, 1200);
        } catch (err) {
          showToast("❌ บันทึกแพ็กเกจล้มเหลว: " + err.message);
          btn.textContent = "💾";
          btn.disabled = false;
        }
      });

      // Delete from Cloudflare D1 (or discard unsaved cloned draft immediately)
      row.querySelector(".studio-pkg-del-btn").addEventListener("click", async () => {
        if (isDraft) {
          haptic();
          studioDraftPackages = studioDraftPackages.filter(d => String(d.id) !== String(pkgId));
          showToast(`🗑️ ยกเลิกสำเนา "${pkgObj.name || "แพ็กเกจใหม่"}" แล้ว`);
          renderPackagesEditor();
          renderPreview();
          return;
        }
        if (!confirm(`⚠️ ต้องการลบแพ็กเกจ "${pkgObj.name}" ออกจากฐานข้อมูล D1 ใช่หรือไม่?`)) return;
        try {
          const res = await fetch(`${currentShop.url}/rest/v1/packages?id=eq.${encodeURIComponent(pkgId)}`, {
            method: "DELETE",
            headers: d1Headers
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          rawPackages = rawPackages.filter(p => String(p.id) !== String(pkgId));
          haptic();
          if (typeof syncAccAppCustomSelect === "function") syncAccAppCustomSelect();
          if (typeof updateStockFormPackages === "function") updateStockFormPackages();
          if (typeof populateStockRestockPkgDropdown === "function") populateStockRestockPkgDropdown();
          showToast(`🗑️ ลบแพ็กเกจ "${pkgObj.name}" เรียบร้อย!`);
          renderPackagesEditor();
          renderPreview();
        } catch (err) {
          showToast("❌ ลบแพ็กเกจล้มเหลว: " + err.message);
        }
      });
    });

    // Add new package to D1
    const addPkgBtn = pkgsContainerEl.querySelector("#studio-add-pkg-btn");
    if (addPkgBtn) {
      addPkgBtn.addEventListener("click", async () => {
        const newName = prompt(`➕ ชื่อแพ็กเกจใหม่สำหรับ ${appObj.display_name || appObj.name}:`, "หาร 30 วัน");
        if (!newName || !newName.trim()) return;
        const newPriceRaw = prompt("💰 ราคา (บาท):", "99");
        if (newPriceRaw === null) return;
        const newPrice = Number(newPriceRaw) || 0;
        const newDays = parseInt(prompt("📅 จำนวนวัน:", "30") || "30", 10) || 30;
        const newScreens = parseInt(prompt("👥 จำนวนจอ:", "1") || "1", 10) || 1;

        try {
          const res = await fetch(`${currentShop.url}/rest/v1/packages`, {
            method: "POST",
            headers: d1Headers,
            body: JSON.stringify({
              app_id: appObj.id,
              name: newName.trim(),
              price: newPrice,
              days: newDays,
              screens: newScreens
            })
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const created = await res.json();
          const createdPkg = Array.isArray(created) ? created[0] : created;
          if (createdPkg) rawPackages.push(createdPkg);
          haptic();
          showToast(`✅ เพิ่มแพ็กเกจ "${newName.trim()}" (${newPrice} ฿) ลง D1 เรียบร้อย!`);
          renderPackagesEditor();
          renderPreview();
        } catch (err) {
          showToast("❌ เพิ่มแพ็กเกจล้มเหลว: " + err.message);
        }
      });
    }
  };

  const computeBlockStatsText = (content) => {
    const str = String(content || "");
    const varCount = (str.match(/\{\{\w+\}\}/g) || []).length;
    return `${varCount} ตัวแปร • ${str.length} ตัวอักษร`;
  };

  const insertContentIntoRichEditor = (editorEl, tokenOrText) => {
    if (!editorEl) return;
    editorEl.focus();
    const sel = window.getSelection();
    let range = null;

    if (lastSavedRange && editorEl.contains(lastSavedRange.commonAncestorContainer)) {
      range = lastSavedRange.cloneRange();
    } else if (sel && sel.rangeCount > 0 && editorEl.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      range = sel.getRangeAt(0);
    } else {
      range = document.createRange();
      range.selectNodeContents(editorEl);
      range.collapse(false);
    }

    range.deleteContents();
    let insertedNode;
    if (/^\{\{\w+\}\}$/.test(tokenOrText)) {
      const tmp = document.createElement("span");
      tmp.innerHTML = createStudioTokenPillHtml(tokenOrText);
      insertedNode = tmp.firstElementChild;
    } else {
      insertedNode = document.createTextNode(tokenOrText);
    }

    range.insertNode(insertedNode);
    const afterSpace = document.createTextNode(/^\{\{\w+\}\}$/.test(tokenOrText) ? " " : "");
    if (afterSpace.textContent) {
      insertedNode.after(afterSpace);
      range.setStartAfter(afterSpace);
    } else {
      range.setStartAfter(insertedNode);
    }
    range.collapse(true);
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
    lastSavedRange = range.cloneRange();
    editorEl.dispatchEvent(new Event("input", { bubbles: true }));
  };

  const formatBlockAppsSummary = (blk) => {
    if (!Array.isArray(blk.targetApps) || blk.targetApps.length === 0) {
      return { isFiltered: false, isExcluded: false, text: "🌐 แสดงทุกแอป" };
    }
    const names = blk.targetApps
      .map(id => {
        const a = (rawApps || []).find(x => String(x.id) === String(id));
        return a ? (a.display_name || a.name) : null;
      })
      .filter(Boolean);
    if (names.length === 0) return { isFiltered: false, isExcluded: false, text: "🌐 แสดงทุกแอป" };
    const previewNames = names.slice(0, 3).join(", ") + (names.length > 3 ? ` +${names.length - 3}` : "");
    if (blk.targetAppsMode === "exclude") {
      return { isFiltered: false, isExcluded: true, text: `🚫 ยกเว้น ${names.length} แอป: ${previewNames}` };
    }
    return { isFiltered: true, isExcluded: false, text: `🎯 เฉพาะ ${names.length} แอป: ${previewNames}` };
  };

  const formatBlockPkgSummary = (blk) => {
    const mode = blk.targetPkgMode || "all";
    if (mode === "shared") return { isFiltered: true, variantClass: "is-pkg-shared", text: "👥 เฉพาะแบบหาร" };
    if (mode === "private") return { isFiltered: true, variantClass: "is-pkg-private", text: "👑 เฉพาะบัญชีส่วนตัว" };
    if (mode === "conflict") return { isFiltered: true, variantClass: "is-pkg-conflict", text: "⚡ เฉพาะมีจอชน" };
    if (mode === "no_conflict") return { isFiltered: true, variantClass: "is-pkg-noconflict", text: "🛡️ เฉพาะจอไม่ชน" };
    if (mode === "specific") {
      const ids = Array.isArray(blk.targetPkgIds) ? blk.targetPkgIds.filter(Boolean) : [];
      const kws = String(blk.targetPkgKeywords || "").split(/[,|\n]+/).map(s => s.trim()).filter(Boolean);
      const parts = [];
      if (ids.length > 0) parts.push(`${ids.length} แพ็กเกจ`);
      if (kws.length > 0) parts.push(`คำ: ${kws.slice(0, 2).join(", ")}${kws.length > 2 ? ` +${kws.length - 2}` : ""}`);
      return {
        isFiltered: true,
        variantClass: "is-pkg-specific",
        text: parts.length > 0 ? `🎯 ${parts.join(" • ")}` : "🎯 เจาะจงแพ็กเกจ (ยังไม่ระบุ)"
      };
    }
    return { isFiltered: false, variantClass: "", text: "📦 ทุกแพ็กเกจ" };
  };

  const buildBlockPkgDrawerHtml = (blk, scopePrefix = "card") => {
    const mode = blk.targetPkgMode || "all";
    const activeModeMeta = STUDIO_PKG_CONDITION_MODES.find(m => m.key === mode) || STUDIO_PKG_CONDITION_MODES[0];
    const selectedPkgIds = new Set((Array.isArray(blk.targetPkgIds) ? blk.targetPkgIds : []).map(String));
    const appObj = getSelectedAppObj();
    const appPkgs = getAppPackagesSorted(appObj);
    const extraSelectedPkgs = (Array.isArray(rawPackages) ? rawPackages : []).filter(
      p => selectedPkgIds.has(String(p.id)) && !appPkgs.some(ap => String(ap.id) === String(p.id))
    );
    const displayPkgs = [...appPkgs, ...extraSelectedPkgs];

    return `
      <div class="studio-pkg-mode-chips">
        ${STUDIO_PKG_CONDITION_MODES.map(m => `
          <button type="button" class="studio-pkg-mode-chip ${m.key === mode ? 'active' : ''} mode-${m.key}" data-${scopePrefix}-pkg-mode="${m.key}">
            <span>${m.icon}</span><span>${escapeHtml(m.label)}</span>
          </button>
        `).join("")}
      </div>
      <div class="studio-pkg-mode-hint">💡 ${escapeHtml(activeModeMeta.hint)}</div>
      ${mode === "specific" ? `
        <div class="studio-pkg-specific-box">
          <div class="studio-pkg-specific-sub">ติ๊กเลือกแพ็กเกจของ ${escapeHtml(appObj ? (appObj.display_name || appObj.name) : "แอปนี้")} (หรือใช้คำค้นหาด้านล่าง):</div>
          <div class="studio-block-apps-chips">
            ${displayPkgs.length === 0
              ? `<span style="font-size: 10.5px; color: #94a3b8;">(แอปนี้ยังไม่มีแพ็กเกจใน D1 — ระบุคีย์เวิร์ดด้านล่างแทนได้)</span>`
              : displayPkgs.map(p => {
                  const isSel = selectedPkgIds.has(String(p.id));
                  const cls = classifyStudioPackage(p.name, p);
                  const priceTxt = (p.price !== undefined && p.price !== null) ? ` • ${p.price}฿` : "";
                  const offTag = isPackageSaleDisabled(p) ? " (ปิดขาย)" : "";
                  return `
                    <button type="button" class="studio-app-target-chip studio-pkg-target-chip ${isSel ? 'selected' : ''}" data-${scopePrefix}-pkg-id="${escapeHtml(p.id)}" ${isPackageSaleDisabled(p) ? 'style="opacity: 0.65;"' : ""}>
                      <span>${isSel ? '✓' : (cls.isPrivate ? '👑' : '👥')}</span>
                      <span>${escapeHtml(p.name)}${priceTxt}${offTag}</span>
                    </button>
                  `;
                }).join("")}
          </div>
          <input type="text" class="studio-pkg-kw-input" data-${scopePrefix}-pkg-kw="1" value="${escapeHtml(blk.targetPkgKeywords || "")}" placeholder="🔎 หรือพิมพ์คีย์เวิร์ดในชื่อแพ็กเกจ (คั่นด้วย , เช่น ยกแอค, ส่วนตัว, 4 จอ)">
        </div>
      ` : ""}
    `;
  };

  const duplicateStudioBlock = (blocks, idx, openInSheet = false) => {
    const src = blocks[idx];
    if (!src) return;
    haptic();
    const cloned = JSON.parse(JSON.stringify(src));
    cloned.id = `blk_copy_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    cloned.enabled = true;

    const srcMode = src.targetPkgMode || "all";
    const baseTitle = String(src.title || `บล็อก ${idx + 1}`)
      .replace(/\s*\((แบบหาร|บัญชีส่วนตัว|มีจอชน|จอไม่ชน|สำเนา)\)\s*$/g, "")
      .trim();

    let toastDetail = "ปรับข้อความและเงื่อนไขได้เลย";
    if (activeTab !== "sales" && srcMode === "shared") {
      cloned.targetPkgMode = "private";
      cloned.title = `${baseTitle} (บัญชีส่วนตัว)`;
      toastDetail = "สลับเงื่อนไขเป็น 👑 บัญชีส่วนตัว ให้อัตโนมัติ";
    } else if (activeTab !== "sales" && srcMode === "private") {
      cloned.targetPkgMode = "shared";
      cloned.title = `${baseTitle} (แบบหาร)`;
      toastDetail = "สลับเงื่อนไขเป็น 👥 แบบหาร ให้อัตโนมัติ";
    } else if (activeTab !== "sales" && srcMode === "conflict") {
      cloned.targetPkgMode = "no_conflict";
      cloned.title = `${baseTitle} (จอไม่ชน)`;
      toastDetail = "สลับเงื่อนไขเป็น 🛡️ จอไม่ชน ให้อัตโนมัติ";
    } else if (activeTab !== "sales" && srcMode === "no_conflict") {
      cloned.targetPkgMode = "conflict";
      cloned.title = `${baseTitle} (มีจอชน)`;
      toastDetail = "สลับเงื่อนไขเป็น ⚡ มีจอชน ให้อัตโนมัติ";
    } else {
      cloned.title = `${baseTitle} (สำเนา)`;
    }

    blocks.splice(idx + 1, 0, cloned);
    focusedBlockId = cloned.id;
    openAppsDrawerBlockId = null;
    openPkgDrawerBlockId = activeTab !== "sales" ? cloned.id : null;
    renderBlocksEditor();
    renderPreview();

    if (openInSheet) {
      quickEditAppsOpen = false;
      quickEditPkgOpen = activeTab !== "sales";
      openQuickEditSheet(cloned.id);
    } else {
      const clonedCard = blocksListEl.querySelector(`[data-block-id="${CSS.escape(cloned.id)}"]`);
      if (clonedCard) clonedCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    showToast(`📋 ทำซ้ำ "${cloned.title}" แล้ว — ${toastDetail}`);
  };

  const renderBlocksEditor = () => {
    const blocks = getActiveBlocks();
    const previewAppObj = getSelectedAppObj();
    const previewAppId = previewAppObj ? previewAppObj.id : null;
    const previewPkgCtx = getPreviewPackageContext();
    const showPkgControls = activeTab !== "sales";

    blocksListEl.innerHTML = blocks.map((blk, idx) => {
      const appSummary = formatBlockAppsSummary(blk);
      const pkgSummary = formatBlockPkgSummary(blk);
      const isDrawerOpen = openAppsDrawerBlockId === blk.id;
      const isPkgDrawerOpen = showPkgControls && openPkgDrawerBlockId === blk.id;
      const hiddenByApp = blk.enabled !== false && !isStudioBlockVisibleForApp(blk, previewAppId);
      const hiddenByPkg = blk.enabled !== false && showPkgControls && !hiddenByApp && !isStudioBlockVisibleForPackage(blk, previewPkgCtx);
      const selectedSet = new Set((Array.isArray(blk.targetApps) ? blk.targetApps : []).map(String));
      const isAllSelected = selectedSet.size === 0;
      const isExcludeMode = blk.targetAppsMode === "exclude";

      return `
      <div class="studio-block-card ${blk.enabled === false ? 'is-disabled' : ''} ${focusedBlockId === blk.id ? 'is-focused' : ''}" data-block-id="${escapeHtml(blk.id)}">
        <div class="studio-block-head">
          <input type="text" class="studio-block-title-input" value="${escapeHtml(blk.title || `บล็อก ${idx + 1}`)}" placeholder="ชื่อส่วนข้อความ...">
          <div class="studio-block-actions">
            <label class="studio-toggle-switch" title="เปิด/ปิดส่วนนี้">
              <input type="checkbox" class="studio-block-toggle" ${blk.enabled !== false ? 'checked' : ''}>
              <span class="studio-toggle-slider"></span>
            </label>
            <button type="button" class="studio-icon-mini-btn studio-dup-block" title="ทำซ้ำบล็อกนี้ (คัดลอกมาแยกเงื่อนไขแบบหาร / บัญชีส่วนตัวได้ทันที)">📋</button>
            <button type="button" class="studio-icon-mini-btn studio-move-up" title="เลื่อนขึ้น" ${idx === 0 ? 'disabled style="opacity:0.35;"' : ''}>⬆️</button>
            <button type="button" class="studio-icon-mini-btn studio-move-down" title="เลื่อนลง" ${idx === blocks.length - 1 ? 'disabled style="opacity:0.35;"' : ''}>⬇️</button>
            <button type="button" class="studio-icon-mini-btn danger studio-del-block" title="ลบบล็อกนี้">🗑️</button>
          </div>
        </div>
        <div class="studio-block-apps-bar">
          <div class="studio-block-filter-triggers">
            <button type="button" class="studio-block-apps-trigger ${appSummary.isExcluded ? 'is-excluded' : (appSummary.isFiltered ? 'is-filtered' : '')}" title="คลิกเพื่อเลือกว่าบล็อกนี้จะแสดงหรือซ่อนในแอปอะไรบ้าง">
              <span>${escapeHtml(appSummary.text)}</span>
              <span style="opacity: 0.75;">${isDrawerOpen ? '▴' : '▾'}</span>
            </button>
            ${showPkgControls ? `
              <button type="button" class="studio-block-pkg-trigger ${pkgSummary.variantClass}" title="คลิกเพื่อตั้งเงื่อนไขแสดงบล็อกนี้ตามประเภทแพ็กเกจ (แบบหาร / บัญชีส่วนตัว / เจาะจง)">
                <span class="studio-pkg-trigger-text">${escapeHtml(pkgSummary.text)}</span>
                <span style="opacity: 0.75;">${isPkgDrawerOpen ? '▴' : '▾'}</span>
              </button>
            ` : ''}
          </div>
          ${hiddenByApp
            ? `<span class="studio-block-hidden-pill" title="บล็อกนี้ถูกซ่อนในแอปที่กำลังพรีวิวอยู่">🙈 ซ่อนใน ${escapeHtml(previewAppObj ? (previewAppObj.display_name || previewAppObj.name) : 'แอปนี้')}</span>`
            : (hiddenByPkg
              ? `<span class="studio-block-hidden-pill is-pkg-hidden" title="ไม่ตรงกับแพ็กเกจที่กำลังพรีวิว (${escapeHtml(previewPkgCtx ? previewPkgCtx.name : '')})">🙈 ซ่อนในแพ็กเกจนี้</span>`
              : '')}
        </div>
        <div class="studio-block-apps-drawer ${isDrawerOpen ? 'is-open' : ''}">
          <div class="studio-apps-mode-row">
            <button type="button" class="studio-apps-mode-btn mode-include ${!isExcludeMode ? 'active' : ''}" data-apps-mode="include">🎯 แสดงเฉพาะที่เลือก</button>
            <button type="button" class="studio-apps-mode-btn mode-exclude ${isExcludeMode ? 'active' : ''}" data-apps-mode="exclude">🚫 ซ่อนในแอปที่เลือก (ยกเว้น)</button>
          </div>
          <div class="studio-block-apps-chips">
            <button type="button" class="studio-app-target-chip all-chip ${isAllSelected ? 'selected' : ''}" data-target-app="ALL">
              <span>${isAllSelected ? '✓' : ''}</span><span>🌐 ทุกแอป</span>
            </button>
            ${(rawApps || []).map(a => {
              const isSel = selectedSet.has(String(a.id));
              const theme = getAppTheme(a.display_name || a.name);
              return `
                <button type="button" class="studio-app-target-chip ${isSel ? 'selected' : ''} ${isSel && isExcludeMode ? 'is-exclude-mode' : ''}" data-target-app="${escapeHtml(a.id)}">
                  <span>${isSel ? (isExcludeMode ? '✕' : '✓') : theme.icon}</span>
                  <span>${escapeHtml(a.display_name || a.name)}</span>
                </button>
              `;
            }).join("")}
          </div>
        </div>
        ${showPkgControls ? `
          <div class="studio-block-pkg-drawer ${isPkgDrawerOpen ? 'is-open' : ''}">
            ${buildBlockPkgDrawerHtml(blk, "card")}
          </div>
        ` : ''}
        <div class="studio-rich-editor-wrap">
          <div class="studio-rich-editor" contenteditable="true" spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="off" data-placeholder="พิมพ์ข้อความสคริปต์ในส่วนนี้ หรือแตะป้ายตัวแปรด้านบน...">${renderTemplateToRichHtml(blk.content || "")}</div>
          <div class="studio-block-mini-bar">
            <div class="studio-mini-format-btns">
              <button type="button" class="studio-mini-fmt-btn" data-insert="*ข้อความตัวหนา*" title="แทรกตัวหนา LINE"><b>B</b></button>
              <button type="button" class="studio-mini-fmt-btn" data-insert="━━━━━━━━━━━━━━━━━━━━━" title="แทรกเส้นคั่น">━━</button>
              <button type="button" class="studio-mini-fmt-btn" data-insert="✨">✨</button>
              <button type="button" class="studio-mini-fmt-btn" data-insert="🔥">🔥</button>
              <button type="button" class="studio-mini-fmt-btn" data-insert="✅">✅</button>
              <button type="button" class="studio-mini-fmt-btn" data-insert="📌">📌</button>
              <button type="button" class="studio-mini-fmt-btn" data-insert="🙏">🙏</button>
              <button type="button" class="studio-mini-fmt-btn" data-insert="💖">💖</button>
              <button type="button" class="studio-mini-fmt-btn studio-decor-toggle-btn" style="border-color: rgba(192,132,252,0.45); color: #e9d5ff;" title="เปิดคลังอีโมจิ & สัญลักษณ์ตกแต่งสคริปต์">🎨 ตกแต่ง+</button>
            </div>
            <span class="studio-block-stats">${computeBlockStatsText(blk.content)}</span>
          </div>
          <div class="studio-decor-drawer"></div>
        </div>
      </div>
    `;
    }).join("");

    blocksListEl.querySelectorAll(".studio-block-card").forEach((card, idx) => {
      const blk = blocks[idx];
      const titleInput = card.querySelector(".studio-block-title-input");
      const toggleInput = card.querySelector(".studio-block-toggle");
      const editorEl = card.querySelector(".studio-rich-editor");
      const statsEl = card.querySelector(".studio-block-stats");

      const saveCurrentSelection = () => {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0 && editorEl.contains(sel.getRangeAt(0).commonAncestorContainer)) {
          lastSavedRange = sel.getRangeAt(0).cloneRange();
        }
      };

      const syncFromEditor = () => {
        blk.content = serializeRichEditorToTemplate(editorEl);
        if (statsEl) statsEl.textContent = computeBlockStatsText(blk.content);
        renderPreview();
      };

      titleInput.addEventListener("input", () => {
        blk.title = titleInput.value;
      });

      toggleInput.addEventListener("change", () => {
        blk.enabled = toggleInput.checked;
        card.classList.toggle("is-disabled", !blk.enabled);
        renderPreview();
      });

      editorEl.addEventListener("focus", () => {
        focusedBlockId = blk.id;
        lastFocusedEditor = editorEl;
        blocksListEl.querySelectorAll(".studio-block-card").forEach(c => c.classList.remove("is-focused"));
        card.classList.add("is-focused");
        saveCurrentSelection();
        renderPreview();
      });

      editorEl.addEventListener("keyup", saveCurrentSelection);
      editorEl.addEventListener("mouseup", saveCurrentSelection);
      editorEl.addEventListener("input", () => {
        saveCurrentSelection();
        syncFromEditor();
      });

      // Handle clicking the tiny × button on any variable pill
      editorEl.addEventListener("click", (e) => {
        const delBtn = e.target.closest(".studio-token-pill-del");
        if (delBtn) {
          e.preventDefault();
          e.stopPropagation();
          const pill = delBtn.closest(".studio-token-pill");
          if (pill) {
            haptic();
            pill.remove();
            syncFromEditor();
          }
        }
      });

      // Clean plain-text paste (auto-converts pasted {{var}} into rich pills!)
      editorEl.addEventListener("paste", (e) => {
        e.preventDefault();
        const plain = (e.clipboardData || window.clipboardData).getData("text/plain") || "";
        if (!plain) return;
        const parts = plain.split(/(\{\{\w+\}\})/g);
        parts.forEach(p => {
          if (p) insertContentIntoRichEditor(editorEl, p);
        });
      });

      // Mini formatting toolbar buttons + Decoration & Emoji Picker Drawer
      card.querySelectorAll(".studio-mini-fmt-btn[data-insert]").forEach(fmtBtn => {
        fmtBtn.addEventListener("click", () => {
          haptic();
          lastFocusedEditor = editorEl;
          insertContentIntoRichEditor(editorEl, fmtBtn.dataset.insert || "");
        });
      });

      const cardDecorDrawer = card.querySelector(".studio-decor-drawer");
      const cardDecorToggle = card.querySelector(".studio-decor-toggle-btn");
      if (cardDecorDrawer && cardDecorToggle) {
        bindStudioDecorDrawer(cardDecorToggle, cardDecorDrawer, editorEl);
      }

      // Per-block App Targeting Drawer & Chips
      const appsTrigger = card.querySelector(".studio-block-apps-trigger");
      if (appsTrigger) {
        appsTrigger.addEventListener("click", () => {
          haptic();
          openAppsDrawerBlockId = (openAppsDrawerBlockId === blk.id) ? null : blk.id;
          if (openAppsDrawerBlockId === blk.id) openPkgDrawerBlockId = null;
          renderBlocksEditor();
        });
      }

      // Per-block Package Condition Drawer & Controls
      const pkgTrigger = card.querySelector(".studio-block-pkg-trigger");
      if (pkgTrigger) {
        pkgTrigger.addEventListener("click", () => {
          haptic();
          openPkgDrawerBlockId = (openPkgDrawerBlockId === blk.id) ? null : blk.id;
          if (openPkgDrawerBlockId === blk.id) openAppsDrawerBlockId = null;
          renderBlocksEditor();
        });
      }

      card.querySelectorAll("[data-card-pkg-mode]").forEach(mBtn => {
        mBtn.addEventListener("click", () => {
          haptic();
          const nextMode = mBtn.dataset.cardPkgMode || "all";
          blk.targetPkgMode = nextMode === "all" ? undefined : nextMode;
          renderBlocksEditor();
          renderPreview();
        });
      });

      card.querySelectorAll("[data-card-pkg-id]").forEach(pChip => {
        pChip.addEventListener("click", () => {
          haptic();
          const pid = String(pChip.dataset.cardPkgId || "");
          const list = Array.isArray(blk.targetPkgIds) ? [...blk.targetPkgIds].map(String) : [];
          const eIdx = list.indexOf(pid);
          if (eIdx >= 0) list.splice(eIdx, 1);
          else list.push(pid);
          blk.targetPkgIds = list.length > 0 ? list : undefined;
          renderBlocksEditor();
          renderPreview();
        });
      });

      const cardPkgKwInput = card.querySelector("[data-card-pkg-kw]");
      if (cardPkgKwInput) {
        cardPkgKwInput.addEventListener("input", () => {
          blk.targetPkgKeywords = cardPkgKwInput.value;
          const summary = formatBlockPkgSummary(blk);
          const textSpan = card.querySelector(".studio-pkg-trigger-text");
          if (textSpan) textSpan.textContent = summary.text;
          renderPreview();
        });
      }

      const dupBtn = card.querySelector(".studio-dup-block");
      if (dupBtn) {
        dupBtn.addEventListener("click", () => {
          duplicateStudioBlock(blocks, idx, false);
        });
      }

      card.querySelectorAll(".studio-apps-mode-btn").forEach(mBtn => {
        mBtn.addEventListener("click", () => {
          haptic();
          blk.targetAppsMode = mBtn.dataset.appsMode === "exclude" ? "exclude" : "include";
          renderBlocksEditor();
          renderPreview();
        });
      });

      card.querySelectorAll(".studio-app-target-chip").forEach(chip => {
        chip.addEventListener("click", () => {
          haptic();
          const targetId = chip.dataset.targetApp;
          if (targetId === "ALL") {
            blk.targetApps = null;
          } else {
            const list = Array.isArray(blk.targetApps) ? [...blk.targetApps] : [];
            const existsIdx = list.findIndex(x => String(x) === String(targetId));
            if (existsIdx >= 0) {
              list.splice(existsIdx, 1);
            } else {
              list.push(targetId);
            }
            blk.targetApps = list.length > 0 ? list : null;
          }
          renderBlocksEditor();
          renderPreview();
        });
      });

      card.querySelector(".studio-move-up").addEventListener("click", () => {
        if (idx <= 0) return;
        haptic();
        moveBlockWithFlipAnimation(blocks, idx, idx - 1, blk.id, false);
      });

      card.querySelector(".studio-move-down").addEventListener("click", () => {
        if (idx >= blocks.length - 1) return;
        haptic();
        moveBlockWithFlipAnimation(blocks, idx, idx + 1, blk.id, false);
      });

      card.querySelector(".studio-del-block").addEventListener("click", () => {
        if (blocks.length <= 1) {
          showToast("⚠️ ต้องมีอย่างน้อย 1 บล็อกครับ");
          return;
        }
        haptic();
        blocks.splice(idx, 1);
        renderBlocksEditor();
        renderPreview();
      });
    });
  };

  const bindStudioDecorDrawer = (toggleBtn, drawerEl, targetEditorEl) => {
    let activeDecorCat = "dividers";
    const renderDrawer = () => {
      drawerEl.innerHTML = buildStudioDecorDrawerHtml(activeDecorCat);
      const decorTabsEl = drawerEl.querySelector(".studio-decor-tabs");
      if (decorTabsEl) enableHorizontalDragScroll(decorTabsEl);
      drawerEl.querySelectorAll(".studio-decor-tab-btn").forEach(tabBtn => {
        tabBtn.addEventListener("click", () => {
          haptic();
          activeDecorCat = tabBtn.dataset.decorCat;
          renderDrawer();
        });
      });
      drawerEl.querySelectorAll(".studio-decor-item-btn").forEach(itemBtn => {
        itemBtn.addEventListener("click", () => {
          haptic();
          lastFocusedEditor = targetEditorEl;
          insertContentIntoRichEditor(targetEditorEl, itemBtn.dataset.decorInsert || "");
        });
      });
    };

    toggleBtn.addEventListener("click", () => {
      haptic();
      const willOpen = !drawerEl.classList.contains("is-open");
      drawerEl.classList.toggle("is-open", willOpen);
      if (willOpen) renderDrawer();
    });
  };

  // ✨ Smooth FLIP Animation for moving blocks UP/DOWN in both LINE Preview & Editor
  const moveBlockWithFlipAnimation = (blocks, fromIdx, toIdx, movedBlockId, reopenSheet = false) => {
    // 1. FIRST: Record current Y positions of all preview segments and editor cards
    const prevPreviewTops = new Map();
    bubbleEl.querySelectorAll(".studio-preview-seg[data-preview-block]").forEach(el => {
      prevPreviewTops.set(el.dataset.previewBlock, el.getBoundingClientRect().top);
    });
    const prevCardTops = new Map();
    blocksListEl.querySelectorAll(".studio-block-card[data-block-id]").forEach(el => {
      prevCardTops.set(el.dataset.blockId, el.getBoundingClientRect().top);
    });

    // 2. SWAP & RE-RENDER
    [blocks[fromIdx], blocks[toIdx]] = [blocks[toIdx], blocks[fromIdx]];
    renderBlocksEditor();
    if (reopenSheet) {
      openQuickEditSheet(movedBlockId);
    } else {
      renderPreview();
    }

    // 3. LAST + INVERT + PLAY (Smooth spring glide + highlight flash on moved block!)
    const applyFlip = (selector, attrName, prevMap) => {
      const container = selector.includes("preview") ? bubbleEl : blocksListEl;
      container.querySelectorAll(selector).forEach(el => {
        const id = el.getAttribute(attrName);
        const oldTop = prevMap.get(id);
        if (oldTop === undefined) return;
        const newTop = el.getBoundingClientRect().top;
        const dy = oldTop - newTop;
        if (Math.abs(dy) < 1) return;

        el.style.transition = "none";
        el.style.transform = `translateY(${dy}px)`;
        void el.offsetHeight; // force reflow

        requestAnimationFrame(() => {
          el.style.transition = "transform 0.42s cubic-bezier(0.22, 1, 0.36, 1)";
          el.style.transform = "translateY(0)";
          if (id === movedBlockId) {
            el.classList.remove("is-just-moved");
            void el.offsetWidth;
            el.classList.add("is-just-moved");
            setTimeout(() => el.classList.remove("is-just-moved"), 620);
          }
          setTimeout(() => {
            el.style.transition = "";
            el.style.transform = "";
          }, 450);
        });
      });
    };

    applyFlip(".studio-preview-seg[data-preview-block]", "data-preview-block", prevPreviewTops);
    applyFlip(".studio-block-card[data-block-id]", "data-block-id", prevCardTops);
  };

  const closeQuickEditSheet = () => {
    quickEditBlockId = null;
    quickEditAppsOpen = false;
    quickEditPkgOpen = false;
    if (quickEditSheetEl) {
      quickEditSheetEl.classList.remove("is-open");
      quickEditSheetEl.innerHTML = "";
    }
    renderPreview();
  };

  const openQuickEditSheet = (blockId) => {
    if (!quickEditSheetEl) return;
    const blocks = getActiveBlocks();
    const idx = blocks.findIndex(b => b.id === blockId);
    if (idx === -1) {
      closeQuickEditSheet();
      return;
    }
    const blk = blocks[idx];
    quickEditBlockId = blk.id;
    focusedBlockId = blk.id;

    const appSummary = formatBlockAppsSummary(blk);
    const pkgSummary = formatBlockPkgSummary(blk);
    const showPkgControls = activeTab !== "sales";
    const selectedSet = new Set((Array.isArray(blk.targetApps) ? blk.targetApps : []).map(String));
    const isAllSelected = selectedSet.size === 0;
    const isExcludeMode = blk.targetAppsMode === "exclude";

    quickEditSheetEl.innerHTML = `
      <div class="studio-sheet-handle"></div>
      <div class="studio-block-head" style="margin-bottom: 2px;">
        <input type="text" class="studio-block-title-input" id="studio-sheet-title" value="${escapeHtml(blk.title || `บล็อก ${idx + 1}`)}" placeholder="ชื่อบล็อก...">
        <div class="studio-block-actions">
          <label class="studio-toggle-switch" title="เปิด/ปิดบล็อกนี้">
            <input type="checkbox" id="studio-sheet-toggle" ${blk.enabled !== false ? 'checked' : ''}>
            <span class="studio-toggle-slider"></span>
          </label>
          <button type="button" class="studio-icon-mini-btn" id="studio-sheet-dup" title="ทำซ้ำบล็อกนี้">📋</button>
          <button type="button" class="studio-icon-mini-btn" id="studio-sheet-up" title="เลื่อนขึ้น" ${idx === 0 ? 'disabled style="opacity:0.35;"' : ''}>⬆️</button>
          <button type="button" class="studio-icon-mini-btn" id="studio-sheet-down" title="เลื่อนลง" ${idx === blocks.length - 1 ? 'disabled style="opacity:0.35;"' : ''}>⬇️</button>
          <button type="button" class="studio-icon-mini-btn danger" id="studio-sheet-del" title="ลบบล็อกนี้">🗑️</button>
          <button type="button" class="studio-sheet-done-btn" id="studio-sheet-done">✓ เสร็จสิ้น</button>
        </div>
      </div>

      <div class="studio-block-apps-bar" style="margin-bottom: 2px;">
        <div class="studio-block-filter-triggers">
          <button type="button" class="studio-block-apps-trigger ${appSummary.isExcluded ? 'is-excluded' : (appSummary.isFiltered ? 'is-filtered' : '')}" id="studio-sheet-apps-trigger">
            <span>${escapeHtml(appSummary.text)}</span>
            <span style="opacity:0.75;">${quickEditAppsOpen ? '▴' : '▾'}</span>
          </button>
          ${showPkgControls ? `
            <button type="button" class="studio-block-pkg-trigger ${pkgSummary.variantClass}" id="studio-sheet-pkg-trigger">
              <span class="studio-pkg-trigger-text">${escapeHtml(pkgSummary.text)}</span>
              <span style="opacity:0.75;">${quickEditPkgOpen ? '▴' : '▾'}</span>
            </button>
          ` : ''}
        </div>
      </div>
      <div class="studio-block-apps-drawer ${quickEditAppsOpen ? 'is-open' : ''}" id="studio-sheet-apps-drawer" style="margin-bottom: 2px;">
        <div class="studio-apps-mode-row">
          <button type="button" class="studio-apps-mode-btn mode-include ${!isExcludeMode ? 'active' : ''}" data-sheet-apps-mode="include">🎯 แสดงเฉพาะที่เลือก</button>
          <button type="button" class="studio-apps-mode-btn mode-exclude ${isExcludeMode ? 'active' : ''}" data-sheet-apps-mode="exclude">🚫 ซ่อนในแอปที่เลือก (ยกเว้น)</button>
        </div>
        <div class="studio-block-apps-chips">
          <button type="button" class="studio-app-target-chip all-chip ${isAllSelected ? 'selected' : ''}" data-sheet-app="ALL">
            <span>${isAllSelected ? '✓' : ''}</span><span>🌐 ทุกแอป</span>
          </button>
          ${(rawApps || []).map(a => {
            const isSel = selectedSet.has(String(a.id));
            const theme = getAppTheme(a.display_name || a.name);
            return `
              <button type="button" class="studio-app-target-chip ${isSel ? 'selected' : ''} ${isSel && isExcludeMode ? 'is-exclude-mode' : ''}" data-sheet-app="${escapeHtml(a.id)}">
                <span>${isSel ? (isExcludeMode ? '✕' : '✓') : theme.icon}</span>
                <span>${escapeHtml(a.display_name || a.name)}</span>
              </button>
            `;
          }).join("")}
        </div>
      </div>
      ${showPkgControls ? `
        <div class="studio-block-pkg-drawer ${quickEditPkgOpen ? 'is-open' : ''}" id="studio-sheet-pkg-drawer" style="margin-bottom: 2px;">
          ${buildBlockPkgDrawerHtml(blk, "sheet")}
        </div>
      ` : ''}

      <div class="studio-sheet-vars-scroll" id="studio-sheet-vars">
        ${SCRIPT_STUDIO_VARIABLES.map(v => `
          <button type="button" class="studio-var-chip" data-token="${escapeHtml(v.token)}">${v.label}</button>
        `).join("")}
      </div>

      <div class="studio-rich-editor-wrap" style="border-color: rgba(192,132,252,0.6);">
        <div class="studio-rich-editor" id="studio-sheet-editor" contenteditable="true" spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="off" style="min-height: 82px;" data-placeholder="พิมพ์ข้อความสคริปต์ในส่วนนี้...">${renderTemplateToRichHtml(blk.content || "")}</div>
        <div class="studio-block-mini-bar">
          <div class="studio-mini-format-btns">
            <button type="button" class="studio-mini-fmt-btn" data-insert="*ข้อความตัวหนา*" title="ตัวหนา"><b>B</b></button>
            <button type="button" class="studio-mini-fmt-btn" data-insert="━━━━━━━━━━━━━━━━━━━━━" title="เส้นคั่น">━━</button>
            <button type="button" class="studio-mini-fmt-btn" data-insert="✨">✨</button>
            <button type="button" class="studio-mini-fmt-btn" data-insert="🔥">🔥</button>
            <button type="button" class="studio-mini-fmt-btn" data-insert="✅">✅</button>
            <button type="button" class="studio-mini-fmt-btn" data-insert="📌">📌</button>
            <button type="button" class="studio-mini-fmt-btn" data-insert="🙏">🙏</button>
            <button type="button" class="studio-mini-fmt-btn" data-insert="💖">💖</button>
            <button type="button" class="studio-mini-fmt-btn" id="studio-sheet-decor-toggle" style="border-color: rgba(192,132,252,0.45); color: #e9d5ff;" title="คลังอีโมจิ & สัญลักษณ์ตกแต่งสคริปต์">🎨 ตกแต่ง+</button>
          </div>
          <span class="studio-block-stats" id="studio-sheet-stats">${computeBlockStatsText(blk.content)}</span>
        </div>
        <div class="studio-decor-drawer" id="studio-sheet-decor-drawer"></div>
      </div>
    `;

    quickEditSheetEl.classList.add("is-open");
    renderPreview();

    const segEl = bubbleEl.querySelector(`[data-preview-block="${CSS.escape(blk.id)}"]`);
    if (segEl) {
      segEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }

    const sheetEditor = quickEditSheetEl.querySelector("#studio-sheet-editor");
    const sheetStats = quickEditSheetEl.querySelector("#studio-sheet-stats");
    lastFocusedEditor = sheetEditor;

    const saveSheetSel = () => {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && sheetEditor.contains(sel.getRangeAt(0).commonAncestorContainer)) {
        lastSavedRange = sel.getRangeAt(0).cloneRange();
      }
    };

    const syncSheet = () => {
      blk.content = serializeRichEditorToTemplate(sheetEditor);
      if (sheetStats) sheetStats.textContent = computeBlockStatsText(blk.content);
      renderPreview();
      // Keep left editor pane in sync too (if visible on desktop)
      const mirrorEditor = blocksListEl.querySelector(`[data-block-id="${CSS.escape(blk.id)}"] .studio-rich-editor`);
      if (mirrorEditor && document.activeElement !== mirrorEditor) {
        mirrorEditor.innerHTML = renderTemplateToRichHtml(blk.content);
      }
    };

    quickEditSheetEl.querySelector("#studio-sheet-title").addEventListener("input", (e) => {
      blk.title = e.target.value;
      const mirrorTitle = blocksListEl.querySelector(`[data-block-id="${CSS.escape(blk.id)}"] .studio-block-title-input`);
      if (mirrorTitle) mirrorTitle.value = blk.title;
    });

    quickEditSheetEl.querySelector("#studio-sheet-toggle").addEventListener("change", (e) => {
      blk.enabled = e.target.checked;
      renderBlocksEditor();
      renderPreview();
    });

    quickEditSheetEl.querySelector("#studio-sheet-done").addEventListener("click", () => {
      haptic();
      renderBlocksEditor();
      closeQuickEditSheet();
    });

    quickEditSheetEl.querySelector("#studio-sheet-dup").addEventListener("click", () => {
      duplicateStudioBlock(blocks, idx, true);
    });

    quickEditSheetEl.querySelector("#studio-sheet-up").addEventListener("click", () => {
      if (idx <= 0) return;
      haptic();
      moveBlockWithFlipAnimation(blocks, idx, idx - 1, blk.id, true);
    });

    quickEditSheetEl.querySelector("#studio-sheet-down").addEventListener("click", () => {
      if (idx >= blocks.length - 1) return;
      haptic();
      moveBlockWithFlipAnimation(blocks, idx, idx + 1, blk.id, true);
    });

    quickEditSheetEl.querySelector("#studio-sheet-del").addEventListener("click", () => {
      if (blocks.length <= 1) {
        showToast("⚠️ ต้องมีอย่างน้อย 1 บล็อกครับ");
        return;
      }
      haptic();
      blocks.splice(idx, 1);
      renderBlocksEditor();
      closeQuickEditSheet();
    });

    quickEditSheetEl.querySelector("#studio-sheet-apps-trigger").addEventListener("click", () => {
      haptic();
      quickEditAppsOpen = !quickEditAppsOpen;
      if (quickEditAppsOpen) quickEditPkgOpen = false;
      openQuickEditSheet(blk.id);
    });

    const sheetPkgTrigger = quickEditSheetEl.querySelector("#studio-sheet-pkg-trigger");
    if (sheetPkgTrigger) {
      sheetPkgTrigger.addEventListener("click", () => {
        haptic();
        quickEditPkgOpen = !quickEditPkgOpen;
        if (quickEditPkgOpen) quickEditAppsOpen = false;
        openQuickEditSheet(blk.id);
      });
    }

    quickEditSheetEl.querySelectorAll("[data-sheet-pkg-mode]").forEach(mBtn => {
      mBtn.addEventListener("click", () => {
        haptic();
        const nextMode = mBtn.dataset.sheetPkgMode || "all";
        blk.targetPkgMode = nextMode === "all" ? undefined : nextMode;
        renderBlocksEditor();
        openQuickEditSheet(blk.id);
      });
    });

    quickEditSheetEl.querySelectorAll("[data-sheet-pkg-id]").forEach(pChip => {
      pChip.addEventListener("click", () => {
        haptic();
        const pid = String(pChip.dataset.sheetPkgId || "");
        const list = Array.isArray(blk.targetPkgIds) ? [...blk.targetPkgIds].map(String) : [];
        const eIdx = list.indexOf(pid);
        if (eIdx >= 0) list.splice(eIdx, 1);
        else list.push(pid);
        blk.targetPkgIds = list.length > 0 ? list : undefined;
        renderBlocksEditor();
        openQuickEditSheet(blk.id);
      });
    });

    const sheetPkgKwInput = quickEditSheetEl.querySelector("[data-sheet-pkg-kw]");
    if (sheetPkgKwInput) {
      sheetPkgKwInput.addEventListener("input", () => {
        blk.targetPkgKeywords = sheetPkgKwInput.value;
        const summary = formatBlockPkgSummary(blk);
        const textSpan = quickEditSheetEl.querySelector("#studio-sheet-pkg-trigger .studio-pkg-trigger-text");
        if (textSpan) textSpan.textContent = summary.text;
        renderBlocksEditor();
        renderPreview();
      });
    }

    quickEditSheetEl.querySelectorAll("[data-sheet-apps-mode]").forEach(mBtn => {
      mBtn.addEventListener("click", () => {
        haptic();
        blk.targetAppsMode = mBtn.dataset.sheetAppsMode === "exclude" ? "exclude" : "include";
        renderBlocksEditor();
        openQuickEditSheet(blk.id);
      });
    });

    quickEditSheetEl.querySelectorAll("[data-sheet-app]").forEach(chip => {
      chip.addEventListener("click", () => {
        haptic();
        const tId = chip.dataset.sheetApp;
        if (tId === "ALL") {
          blk.targetApps = null;
        } else {
          const list = Array.isArray(blk.targetApps) ? [...blk.targetApps] : [];
          const eIdx = list.findIndex(x => String(x) === String(tId));
          if (eIdx >= 0) list.splice(eIdx, 1);
          else list.push(tId);
          blk.targetApps = list.length > 0 ? list : null;
        }
        renderBlocksEditor();
        openQuickEditSheet(blk.id);
      });
    });

    const sheetVarsEl = quickEditSheetEl.querySelector("#studio-sheet-vars");
    if (sheetVarsEl) {
      enableHorizontalDragScroll(sheetVarsEl);
      sheetVarsEl.addEventListener("click", (e) => {
        const chip = e.target.closest(".studio-var-chip");
        if (!chip || !chip.dataset.token) return;
        haptic();
        insertContentIntoRichEditor(sheetEditor, chip.dataset.token);
      });
    }

    quickEditSheetEl.querySelectorAll(".studio-mini-fmt-btn[data-insert]").forEach(btn => {
      btn.addEventListener("click", () => {
        haptic();
        insertContentIntoRichEditor(sheetEditor, btn.dataset.insert || "");
      });
    });

    const sheetDecorToggle = quickEditSheetEl.querySelector("#studio-sheet-decor-toggle");
    const sheetDecorDrawer = quickEditSheetEl.querySelector("#studio-sheet-decor-drawer");
    if (sheetDecorToggle && sheetDecorDrawer) {
      bindStudioDecorDrawer(sheetDecorToggle, sheetDecorDrawer, sheetEditor);
    }

    sheetEditor.addEventListener("keyup", saveSheetSel);
    sheetEditor.addEventListener("mouseup", saveSheetSel);
    sheetEditor.addEventListener("input", () => {
      saveSheetSel();
      syncSheet();
    });
    sheetEditor.addEventListener("click", (e) => {
      const delBtn = e.target.closest(".studio-token-pill-del");
      if (delBtn) {
        e.preventDefault();
        e.stopPropagation();
        const pill = delBtn.closest(".studio-token-pill");
        if (pill) {
          haptic();
          pill.remove();
          syncSheet();
        }
      }
    });
    sheetEditor.addEventListener("paste", (e) => {
      e.preventDefault();
      const plain = (e.clipboardData || window.clipboardData).getData("text/plain") || "";
      if (!plain) return;
      plain.split(/(\{\{\w+\}\})/g).forEach(p => {
        if (p) insertContentIntoRichEditor(sheetEditor, p);
      });
    });

    sheetEditor.focus();
  };

  // Click any block directly inside the green LINE chat bubble to edit it in-place!
  bubbleEl.addEventListener("click", (e) => {
    const seg = e.target.closest(".studio-preview-seg[data-preview-block]");
    if (!seg) return;
    haptic();
    openQuickEditSheet(seg.dataset.previewBlock);
  });

  const renderAllStudio = () => {
    closeQuickEditSheet();
    syncPreviewPkgSelect();
    renderPackagesEditor();
    renderBlocksEditor();
    renderPreview();
  };

  // Tab Switch + Desktop Drag Scroll
  const studioTabsEl = overlay.querySelector("#studio-tabs");
  if (studioTabsEl) enableHorizontalDragScroll(studioTabsEl);
  overlay.querySelectorAll(".studio-tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      haptic();
      activeTab = btn.dataset.studioTab;
      focusedBlockId = null;
      openAppsDrawerBlockId = null;
      openPkgDrawerBlockId = null;
      lastFocusedEditor = null;
      lastSavedRange = null;
      overlay.querySelectorAll(".studio-tab-btn").forEach(b => b.classList.toggle("active", b === btn));
      renderAllStudio();
    });
  });

  // Scope App Switch
  if (scopeSelect) {
    scopeSelect.addEventListener("change", () => {
      haptic();
      activeScopeAppId = scopeSelect.value || "global";
      if (activeScopeAppId !== "global") {
        previewTestAppId = activeScopeAppId;
        if (previewAppSelect) previewAppSelect.value = previewTestAppId;
      }
      if (!previewTestPkgValue.startsWith("__PRESET__:")) {
        previewTestPkgValue = "";
      }
      focusedBlockId = null;
      openAppsDrawerBlockId = null;
      openPkgDrawerBlockId = null;
      lastFocusedEditor = null;
      lastSavedRange = null;
      renderAllStudio();
    });
  }

  // Preview Test App Switch (lets you test conditional per-block apps live!)
  if (previewAppSelect) {
    previewAppSelect.addEventListener("change", () => {
      haptic();
      previewTestAppId = previewAppSelect.value;
      if (!previewTestPkgValue.startsWith("__PRESET__:")) {
        previewTestPkgValue = "";
      }
      syncPreviewPkgSelect();
      renderPackagesEditor();
      renderBlocksEditor();
      renderPreview();
    });
  }

  // Preview Test Package Switch (lets you test shared vs private vs specific packages live!)
  if (previewPkgSelect) {
    previewPkgSelect.addEventListener("change", () => {
      haptic();
      previewTestPkgValue = previewPkgSelect.value || "";
      renderBlocksEditor();
      renderPreview();
    });
  }

  // Mobile Editor/Preview Switch
  overlay.querySelectorAll(".studio-mobile-switch-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      haptic();
      mobilePane = btn.dataset.pane;
      workspaceEl.setAttribute("data-mobile-pane", mobilePane);
      overlay.querySelectorAll(".studio-mobile-switch-btn").forEach(b => b.classList.toggle("active", b === btn));
    });
  });

  // Smart Variable Chip Insert (inserts atomic colored pill directly at caret)
  overlay.querySelector("#studio-vars-chips").addEventListener("click", (e) => {
    const chip = e.target.closest(".studio-var-chip");
    if (!chip || !chip.dataset.token) return;
    haptic();
    const token = chip.dataset.token;
    const targetEd = (lastFocusedEditor && document.body.contains(lastFocusedEditor))
      ? lastFocusedEditor
      : blocksListEl.querySelector(".studio-rich-editor");
    if (!targetEd) return;
    insertContentIntoRichEditor(targetEd, token);
  });

  // Add New Block
  overlay.querySelector("#studio-add-block-btn").addEventListener("click", () => {
    haptic();
    const blocks = getActiveBlocks();
    const newId = `blk_custom_${Date.now()}`;
    blocks.push({ id: newId, title: `ส่วนเพิ่มเติม #${blocks.length + 1}`, enabled: true, content: "" });
    focusedBlockId = newId;
    renderBlocksEditor();
    renderPreview();
    const newEd = blocksListEl.querySelector(`[data-block-id="${newId}"] .studio-rich-editor`);
    if (newEd) {
      newEd.focus();
      newEd.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  });

  // Sample vs Real Preview Toggle
  const sampleBtn = overlay.querySelector("#studio-data-sample-btn");
  const realBtn = overlay.querySelector("#studio-data-real-btn");
  const updateDataModeBtns = () => {
    sampleBtn.style.borderColor = previewDataMode === "sample" ? "#34d399" : "rgba(56,189,248,0.28)";
    sampleBtn.style.color = previewDataMode === "sample" ? "#6ee7b7" : "#bae6fd";
    realBtn.style.borderColor = previewDataMode === "real" ? "#34d399" : "rgba(56,189,248,0.28)";
    realBtn.style.color = previewDataMode === "real" ? "#6ee7b7" : "#bae6fd";
  };
  sampleBtn.addEventListener("click", () => {
    haptic();
    previewDataMode = "sample";
    updateDataModeBtns();
    renderPreview();
  });
  realBtn.addEventListener("click", () => {
    haptic();
    previewDataMode = "real";
    updateDataModeBtns();
    renderPreview();
  });

  // Reset to Default (removes custom override so system default is restored)
  overlay.querySelector("#studio-reset-btn").addEventListener("click", async () => {
    if (!confirm("↩️ ต้องการคืนค่าบล็อกสคริปต์ของแท็บนี้กลับเป็นค่าเริ่มต้นใช่หรือไม่?")) return;
    haptic();
    const key = getTemplateKey(activeTab, activeScopeAppId);
    delete allTemplates[key];
    await saveScriptStudioTemplatesToD1(allTemplates);
    renderAllStudio();
    showToast("↩️ คืนค่าเทมเพลตเริ่มต้นและซิงค์ D1 เรียบร้อย!");
  });

  // Copy Test Script
  overlay.querySelector("#studio-copy-test-btn").addEventListener("click", async () => {
    haptic();
    const text = getPlainRenderedScript();
    if (!text) {
      showToast("⚠️ ไม่มีข้อความให้คัดลอก");
      return;
    }
    await copyToClipboard(text);
    showToast("📋 คัดลอกสคริปต์พรีวิวเรียบร้อยแล้ว! ลองวางใน LINE ได้เลย ✨");
  });

  // Save Template (Local + Cloud Sync to Cloudflare D1)
  overlay.querySelector("#studio-save-template-btn").addEventListener("click", async (e) => {
    haptic();
    const saveBtn = e.currentTarget;
    const origText = saveBtn.textContent;
    saveBtn.disabled = true;
    saveBtn.textContent = "⏳ กำลังซิงค์ขึ้น D1...";
    const synced = await saveScriptStudioTemplatesToD1(allTemplates);
    saveBtn.disabled = false;
    saveBtn.textContent = origText;
    if (synced) {
      showToast("☁️ บันทึก & ซิงค์เทมเพลตขึ้น Cloudflare D1 เรียบร้อย! ใช้งานจริงได้ทันที ✨");
    } else {
      showToast("💾 บันทึกเทมเพลตในเครื่องเรียบร้อย (ซิงค์ D1 ไม่สำเร็จ ลองใหม่อีกครั้ง)");
    }
  });

  // Close Modal
  const closeStudio = () => overlay.remove();
  overlay.querySelector("#studio-close-btn").addEventListener("click", closeStudio);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeStudio();
  });

  renderAllStudio();
}

// ============================================================================
// 📥 OWNER HUB RESTOCK REQUEST MODULE (Synced Live to /amin Owner Dashboard)
// ============================================================================
const STOCK_OWNER_REQ_FALLBACK_TITLE = "__SYSTEM_OWNER_REQUEST__";
const STOCK_OWNER_REQ_FALLBACK_PREFIX = "__boss_owner_req_";
const STOCK_ADMIN_NAME_KEY = "boss_stock_restock_admin_name_v1";

let stockRestockStorageMode = null; // null | "table" | "fallback"
let stockRestockUrgency = "normal";
let stockRestockRequestsCache = [];

function stockRestockHeaders() {
  return {
    "apikey": currentShop.key,
    "Authorization": `Bearer ${currentShop.key}`,
    "Content-Type": "application/json"
  };
}

function normalizeStockRestockRow(raw, storageType) {
  if (!raw) return null;
  if (storageType === "fallback") {
    try {
      const data = typeof raw.message === "string" ? JSON.parse(raw.message) : raw.message;
      if (!data || typeof data !== "object") return null;
      return { ...data, id: data.id || raw.id, _rowId: raw.id, _storage: "fallback" };
    } catch (e) {
      return null;
    }
  }
  return { ...raw, _rowId: raw.id, _storage: "table" };
}

const STOCK_RESTOCK_MODE_TTL_MS = 12 * 60 * 60 * 1000;

function readCachedStockRestockMode(shopUrl) {
  try {
    const raw = localStorage.getItem(`boss_stock_restock_mode_${shopUrl}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || (parsed.mode !== "table" && parsed.mode !== "fallback")) return null;
    if (parsed.mode === "fallback" && Date.now() - (Number(parsed.ts) || 0) > STOCK_RESTOCK_MODE_TTL_MS) {
      return null;
    }
    return parsed.mode;
  } catch (_) {
    return null;
  }
}

function writeCachedStockRestockMode(shopUrl, mode) {
  try {
    localStorage.setItem(`boss_stock_restock_mode_${shopUrl}`, JSON.stringify({ mode, ts: Date.now() }));
  } catch (_) {}
}

async function fetchStockRestockRequests() {
  const merged = new Map();
  if (!currentShop || !currentShop.url) return [];

  if (!stockRestockStorageMode) {
    stockRestockStorageMode = readCachedStockRestockMode(currentShop.url);
  }

  if (stockRestockStorageMode !== "fallback") {
    try {
      const res = await fetch(
        `${currentShop.url}/rest/v1/owner_requests?order=created_at.desc&limit=200&cache=false`,
        { headers: stockRestockHeaders(), cache: "no-store" }
      );
      if (res.ok) {
        stockRestockStorageMode = "table";
        writeCachedStockRestockMode(currentShop.url, "table");
        const rows = await res.json();
        (Array.isArray(rows) ? rows : []).forEach(r => {
          const norm = normalizeStockRestockRow(r, "table");
          if (norm && norm.request_type !== "issue") merged.set(norm.id, norm);
        });
      } else {
        stockRestockStorageMode = "fallback";
        const errBody = await res.text().catch(() => "");
        if (res.status === 404 || /no such table|42P01|not found/i.test(errBody)) {
          writeCachedStockRestockMode(currentShop.url, "fallback");
        }
      }
    } catch (e) {
      stockRestockStorageMode = "fallback";
    }
  }

  try {
    const fbRes = await fetch(
      `${currentShop.url}/rest/v1/quick_replies?title=eq.${encodeURIComponent(STOCK_OWNER_REQ_FALLBACK_TITLE)}&order=created_at.desc&cache=false`,
      { headers: stockRestockHeaders() }
    );
    if (fbRes.ok) {
      const rows = await fbRes.json();
      (Array.isArray(rows) ? rows : []).forEach(r => {
        const norm = normalizeStockRestockRow(r, "fallback");
        if (norm && norm.request_type !== "issue" && !merged.has(norm.id)) {
          merged.set(norm.id, norm);
        }
      });
    }
  } catch (e) {
    console.warn("[Restock] Fetch fallback skipped:", e);
  }

  stockRestockRequestsCache = Array.from(merged.values()).sort((a, b) =>
    new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
  );
  updateStockRestockBadges();
  return stockRestockRequestsCache;
}

async function createStockRestockRequest(payload) {
  const nowIso = new Date().toISOString();
  const uid = (crypto && crypto.randomUUID)
    ? crypto.randomUUID()
    : `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const record = {
    id: `req_${uid}`,
    request_type: "restock",
    app_id: payload.app_id || "",
    app_name: payload.app_name || "ไม่ระบุแอป",
    package_id: payload.package_id || "",
    package_name: payload.package_name || "",
    quantity: Math.max(1, parseInt(payload.quantity, 10) || 1),
    urgency: payload.urgency || "normal",
    status: "pending",
    note: (payload.note || "").trim(),
    requested_by: (payload.requested_by || "แอดมิน").trim() || "แอดมิน",
    source: "stock_webapp",
    owner_note: "",
    created_at: nowIso,
    updated_at: nowIso,
    fulfilled_at: null
  };

  if (stockRestockStorageMode === "table") {
    const res = await fetch(`${currentShop.url}/rest/v1/owner_requests`, {
      method: "POST",
      headers: stockRestockHeaders(),
      body: JSON.stringify(record)
    });
    if (res.ok) return record;
  }

  const rowId = `${STOCK_OWNER_REQ_FALLBACK_PREFIX}${uid}`;
  record.id = rowId;
  const fbRes = await fetch(`${currentShop.url}/rest/v1/quick_replies`, {
    method: "POST",
    headers: stockRestockHeaders(),
    body: JSON.stringify({
      id: rowId,
      title: STOCK_OWNER_REQ_FALLBACK_TITLE,
      message: JSON.stringify(record)
    })
  });
  if (!fbRes.ok) throw new Error(`HTTP ${fbRes.status}`);
  return record;
}

async function deleteStockRestockRequest(reqObj) {
  const url = reqObj._storage === "table"
    ? `${currentShop.url}/rest/v1/owner_requests?id=eq.${encodeURIComponent(reqObj.id)}`
    : `${currentShop.url}/rest/v1/quick_replies?id=eq.${encodeURIComponent(reqObj._rowId || reqObj.id)}`;
  const res = await fetch(url, { method: "DELETE", headers: stockRestockHeaders() });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

function updateStockRestockBadges() {
  const activeCount = stockRestockRequestsCache.filter(
    r => r.status === "pending" || r.status === "processing"
  ).length;
  const pillBadge = document.getElementById("stock-restock-pending-badge");
  if (pillBadge) {
    pillBadge.textContent = String(activeCount);
    pillBadge.style.display = activeCount > 0 ? "inline-flex" : "none";
  }
  const tabBadge = document.getElementById("restock-modal-tab-count");
  if (tabBadge) tabBadge.textContent = String(activeCount);
}

function populateStockRestockAppDropdown() {
  const appSel = document.getElementById("restock-app-select");
  if (!appSel) return;

  // Compute ready accounts per app (excluding broken & <24h)
  const now = new Date();
  const MS_24H = 24 * 60 * 60 * 1000;
  const brokenSet = new Set(
    (allAccountsList || []).filter(a => a && a.status === "broken" && a.email).map(a => a.email.trim().toLowerCase())
  );
  const readyMap = new Map();
  (allAccountsList || []).forEach(a => {
    if (!a || a.status !== "available") return;
    const em = (a.email || "").trim().toLowerCase();
    if (em && brokenSet.has(em)) return;
    if (a.expiry_date) {
      const exp = new Date(a.expiry_date);
      if (!isNaN(exp.getTime()) && (exp.getTime() - now.getTime()) <= MS_24H) return;
    }
    if (!readyMap.has(a.app_id)) readyMap.set(a.app_id, { emails: new Set(), screens: 0 });
    const entry = readyMap.get(a.app_id);
    entry.emails.add(em || a.id);
    entry.screens += 1;
  });

  const apps = Array.isArray(rawApps) ? rawApps : [];
  appSel.innerHTML = `<option value="">-- เลือกแอปพลิเคชัน --</option>` + apps.map(a => {
    const label = a.display_name || a.name;
    const info = readyMap.get(a.id);
    const accCnt = info ? info.emails.size : 0;
    const scrCnt = info ? info.screens : 0;
    return `<option value="${escapeHtml(a.id)}">${escapeHtml(label)} (พร้อมขาย ${accCnt} บัญชี / ${scrCnt} จอ)</option>`;
  }).join("");

  if (activeAppFilter && activeAppFilter !== "all" && apps.some(a => String(a.id) === String(activeAppFilter))) {
    appSel.value = activeAppFilter;
  }
  populateStockRestockPkgDropdown();
}

function populateStockRestockPkgDropdown() {
  const appId = document.getElementById("restock-app-select")?.value || "";
  const pkgSel = document.getElementById("restock-pkg-select");
  if (!pkgSel) return;
  const pkgs = (Array.isArray(rawPackages) ? rawPackages : []).filter(p => String(p.app_id) === String(appId) && !isPackageSaleDisabled(p));
  pkgSel.innerHTML = `<option value="">-- ไม่ระบุแพ็กเกจ / ทั่วไป --</option>` + pkgs.map(p =>
    `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}${p.price ? ` (${p.price}฿)` : ""}</option>`
  ).join("");
}

function renderStockRestockStatusList() {
  const listEl = document.getElementById("restock-status-list");
  if (!listEl) return;

  if (!stockRestockRequestsCache.length) {
    listEl.innerHTML = `<div class="restock-empty">📭 ยังไม่มีประวัติคำขอเพิ่มบัญชีในระบบ</div>`;
    return;
  }

  const statusText = {
    pending: "🟡 รอเจ้าของร้านเติม",
    processing: "🔵 เจ้าของร้านกำลังจัดหา",
    fulfilled: "🟢 เติมเข้าคลังแล้ว"
  };
  const urgIcon = { urgent: "🔥 ด่วนมาก", high: "⚡ เร่งด่วน", normal: "📦 ปกติ" };

  listEl.innerHTML = stockRestockRequestsCache.slice(0, 40).map(r => {
    const dt = r.created_at ? new Date(r.created_at) : null;
    const timeStr = (dt && !isNaN(dt.getTime()))
      ? `${dt.getDate()}/${dt.getMonth() + 1} ${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")} น.`
      : "-";
    const canCancel = r.status === "pending";
    return `
      <div class="restock-status-card ${escapeHtml(r.status)}">
        <div class="restock-sc-top">
          <div class="restock-sc-app">
            <span>${escapeHtml(r.app_name)}</span>
            <span class="restock-sc-qty">+${r.quantity || 1} บัญชี</span>
          </div>
          <span class="restock-sc-badge ${escapeHtml(r.status)}">${statusText[r.status] || r.status}</span>
        </div>
        ${r.package_name ? `<div style="font-size:11px; color:#7dd3fc;">📦 ${escapeHtml(r.package_name)}</div>` : ""}
        ${r.note ? `<div style="font-size:11.5px; color:#cbd5e1;">📝 ${escapeHtml(r.note)}</div>` : ""}
        ${r.owner_note ? `<div class="restock-sc-owner-note">👑 เจ้าของร้าน: ${escapeHtml(r.owner_note)}</div>` : ""}
        <div class="restock-sc-meta">
          <span>${urgIcon[r.urgency] || "📦 ปกติ"} • 👤 ${escapeHtml(r.requested_by || "แอดมิน")} • 🕒 ${timeStr}</span>
          ${canCancel ? `<button type="button" class="restock-sc-cancel" data-cancel-req-id="${escapeHtml(r.id)}">ยกเลิก</button>` : ""}
        </div>
      </div>
    `;
  }).join("");
}

function switchStockRestockTab(tabName) {
  document.querySelectorAll("#modal-restock-request .restock-tab-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.restockTab === tabName);
  });
  document.getElementById("restock-pane-new")?.classList.toggle("active", tabName === "new");
  document.getElementById("restock-pane-list")?.classList.toggle("active", tabName === "list");
  if (tabName === "list") {
    renderStockRestockStatusList();
    fetchStockRestockRequests().then(renderStockRestockStatusList);
  }
}

function openStockRestockModal(defaultTab = "new") {
  haptic();
  const overlay = document.getElementById("modal-restock-request");
  if (!overlay) return;
  populateStockRestockAppDropdown();
  const savedAdmin = localStorage.getItem(STOCK_ADMIN_NAME_KEY) || "";
  const adminInput = document.getElementById("restock-admin-name");
  if (adminInput && !adminInput.value && savedAdmin) adminInput.value = savedAdmin;

  document.getElementById("restock-qty-input").value = "1";
  document.getElementById("restock-note-input").value = "";
  stockRestockUrgency = "normal";
  document.querySelectorAll("#modal-restock-request .restock-qty-btn").forEach(b => b.classList.toggle("active", b.dataset.qty === "1"));
  document.querySelectorAll("#restock-urgency-row .restock-urg-btn").forEach(b => b.classList.toggle("active", b.dataset.urgency === "normal"));

  switchStockRestockTab(defaultTab);
  overlay.style.display = "flex";
  overlay.classList.add("active");
  fetchStockRestockRequests().then(renderStockRestockStatusList);
}

function closeStockRestockModal() {
  const overlay = document.getElementById("modal-restock-request");
  if (!overlay) return;
  overlay.classList.remove("active");
  overlay.style.display = "none";
}

function initStockRestockFeature() {
  const openBtn = document.getElementById("btn-open-restock-request-modal");
  if (openBtn) openBtn.addEventListener("click", () => openStockRestockModal("new"));

  const closeBtn = document.getElementById("btn-close-restock-modal");
  if (closeBtn) closeBtn.addEventListener("click", closeStockRestockModal);

  const overlay = document.getElementById("modal-restock-request");
  if (overlay) {
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) closeStockRestockModal();
    });
  }

  document.querySelectorAll("#modal-restock-request .restock-tab-btn").forEach(btn => {
    btn.addEventListener("click", () => switchStockRestockTab(btn.dataset.restockTab));
  });

  document.getElementById("restock-app-select")?.addEventListener("change", populateStockRestockPkgDropdown);

  document.querySelectorAll("#modal-restock-request .restock-qty-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      haptic();
      const input = document.getElementById("restock-qty-input");
      if (input) input.value = btn.dataset.qty;
      document.querySelectorAll("#modal-restock-request .restock-qty-btn").forEach(b => b.classList.toggle("active", b === btn));
    });
  });

  document.querySelectorAll("#restock-urgency-row .restock-urg-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      haptic();
      stockRestockUrgency = btn.dataset.urgency;
      document.querySelectorAll("#restock-urgency-row .restock-urg-btn").forEach(b => b.classList.toggle("active", b === btn));
    });
  });

  document.getElementById("btn-refresh-restock-list")?.addEventListener("click", async () => {
    haptic();
    await fetchStockRestockRequests();
    renderStockRestockStatusList();
    showToast("🔄 อัปเดตสถานะคำขอแล้ว");
  });

  document.getElementById("restock-status-list")?.addEventListener("click", async (e) => {
    const cancelBtn = e.target.closest("[data-cancel-req-id]");
    if (!cancelBtn) return;
    const reqObj = stockRestockRequestsCache.find(r => r.id === cancelBtn.dataset.cancelReqId);
    if (!reqObj) return;
    if (!confirm(`ยกเลิกคำขอ "${reqObj.app_name} (+${reqObj.quantity} บัญชี)" ใช่หรือไม่?`)) return;
    try {
      await deleteStockRestockRequest(reqObj);
      await fetchStockRestockRequests();
      renderStockRestockStatusList();
      showToast("🗑️ ยกเลิกคำขอเรียบร้อยแล้ว");
    } catch (err) {
      showToast("❌ ยกเลิกไม่สำเร็จ: " + (err.message || err));
    }
  });

  document.getElementById("btn-submit-restock-request")?.addEventListener("click", async () => {
    const appId = document.getElementById("restock-app-select")?.value || "";
    const appObj = (rawApps || []).find(a => String(a.id) === String(appId));
    if (!appObj) {
      showToast("⚠️ กรุณาเลือกแอปพลิเคชันที่ต้องการขอเพิ่ม");
      return;
    }
    const pkgId = document.getElementById("restock-pkg-select")?.value || "";
    const pkgObj = pkgId ? (rawPackages || []).find(p => String(p.id) === String(pkgId)) : null;
    const qty = Math.max(1, parseInt(document.getElementById("restock-qty-input")?.value || "1", 10));
    const adminName = (document.getElementById("restock-admin-name")?.value || "").trim() || "แอดมิน";
    const note = (document.getElementById("restock-note-input")?.value || "").trim();

    localStorage.setItem(STOCK_ADMIN_NAME_KEY, adminName);

    const submitBtn = document.getElementById("btn-submit-restock-request");
    const origText = submitBtn.textContent;
    submitBtn.disabled = true;
    submitBtn.textContent = "⏳ กำลังส่งคำขอให้เจ้าของร้าน...";

    try {
      await createStockRestockRequest({
        app_id: appObj.id,
        app_name: appObj.display_name || appObj.name,
        package_id: pkgObj ? pkgObj.id : "",
        package_name: pkgObj ? pkgObj.name : "",
        quantity: qty,
        urgency: stockRestockUrgency,
        requested_by: adminName,
        note
      });
      haptic();
      showToast(`✅ ส่งคำขอ ${appObj.display_name || appObj.name} (+${qty} บัญชี) ไปหน้าเจ้าของร้านแล้ว!`);
      await fetchStockRestockRequests();
      switchStockRestockTab("list");
    } catch (err) {
      showToast("❌ ส่งคำขอไม่สำเร็จ: " + (err.message || err));
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = origText;
    }
  });

  // Initial badge fetch + light refresh every 45s
  setTimeout(() => fetchStockRestockRequests().catch(() => {}), 1500);
  setInterval(() => {
    if (!document.hidden) fetchStockRestockRequests().catch(() => {});
  }, 45000);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initStockRestockFeature);
} else {
  initStockRestockFeature();
}

// ============================================================================
// 👤 CUSTOMER PROFILE 360° SETTINGS STUDIO (Triggered from div.binding-card-header)
// ============================================================================
const CP_PRESET_TAGS = ["VIP", "ต่ออายุประจำ", "จ่ายไว", "ใช้หลายเครื่อง", "ขอรหัสบ่อย", "ระวังแชร์รหัส"];
const CP_DEVICE_OPTIONS = [
  { key: "mobile", label: "📱 มือถือ" },
  { key: "ipad", label: "📱 iPad/แท็บเล็ต" },
  { key: "pc", label: "💻 PC/โน้ตบุ๊ก" },
  { key: "tv", label: "📺 Smart TV" },
  { key: "box", label: "🎮 กล่อง TV" }
];

let cpModalState = null;
let cpModalEventsBound = false;

function normalizeCustomerChatUrlInput(url) {
  const raw = String(url || "").trim();
  if (!raw) return "";
  if (/^https?:\/\/chat\.line\.biz\//i.test(raw)) {
    return raw.split("?")[0].split("#")[0].replace(/\/+$/, "");
  }
  return raw;
}

function extractLineUserIdFromChatUrl(url) {
  const clean = normalizeCustomerChatUrlInput(url);
  if (!clean) return "";
  const m = clean.match(/\/(?:chat|c)\/(U[0-9a-fA-F]{16,40})/i) ||
    clean.match(/\/(?:chat|c)\/([A-Za-z0-9_-]{12,48})$/i);
  return m ? m[1] : "";
}

function normalizeCustomerProfileRowData(row) {
  if (!row || typeof row !== "object") return null;
  const parsedDevices = parseStockCustomerJson(row.devices, {});
  return {
    ...row,
    aliases: Array.isArray(parseStockCustomerJson(row.aliases, [])) ? parseStockCustomerJson(row.aliases, []) : [],
    chat_urls: Array.isArray(parseStockCustomerJson(row.chat_urls, [])) ? parseStockCustomerJson(row.chat_urls, []) : [],
    tags: Array.isArray(parseStockCustomerJson(row.tags, [])) ? parseStockCustomerJson(row.tags, []) : [],
    devices: (parsedDevices && typeof parsedDevices === "object" && !Array.isArray(parsedDevices)) ? parsedDevices : {}
  };
}

async function queryCustomerTableDirect(queryString) {
  if (!currentShop || !currentShop.url) return [];
  const baseUrl = currentShop.url.replace(/\/+$/, "");
  const isSupa = currentShop.type === "supabase";
  const url = isSupa
    ? `${baseUrl}/rest/v1/customers?${queryString}`
    : `${baseUrl}/api/customers?${queryString}&cache=false`;
  const headers = isSupa
    ? { "apikey": currentShop.key, "Authorization": `Bearer ${currentShop.key}`, "Accept": "application/json" }
    : { "Authorization": `Bearer ${currentShop.key}`, "Accept": "application/json" };
  const res = await fetch(url, { headers });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(txt || `HTTP ${res.status}`);
  }
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) ? rows : (rows ? [rows] : []);
}

async function fetchCustomerProfileFreshForModal({ lineUserId, displayName }) {
  try {
    if (lineUserId) {
      const byUid = await queryCustomerTableDirect(`line_user_id=eq.${encodeURIComponent(lineUserId)}&limit=1`);
      if (byUid.length > 0) return normalizeCustomerProfileRowData(byUid[0]);
    }
    if (displayName) {
      const byName = await queryCustomerTableDirect(`display_name=ilike.${encodeURIComponent(displayName)}&limit=1`);
      if (byName.length > 0) return normalizeCustomerProfileRowData(byName[0]);
    }
  } catch (err) {
    console.warn("[CustomerProfile] Fetch warning:", err);
  }
  return null;
}

async function upsertCustomerProfileRecord(existingProfile, data) {
  const isSupa = currentShop.type === "supabase";
  const nowIso = new Date().toISOString();
  const payload = {
    line_user_id: data.line_user_id || null,
    display_name: data.display_name,
    aliases: isSupa ? data.aliases : JSON.stringify(data.aliases),
    chat_urls: isSupa ? data.chat_urls : JSON.stringify(data.chat_urls),
    devices: isSupa ? data.devices : JSON.stringify(data.devices),
    tags: isSupa ? data.tags : JSON.stringify(data.tags),
    tier: data.tier || "new",
    admin_note: data.admin_note || "",
    total_orders: Number(data.total_orders || 0),
    total_spent: Number(data.total_spent || 0),
    updated_at: nowIso,
    last_active_at: nowIso
  };

  if (existingProfile && existingProfile.id) {
    const updated = await patchDatabase("customers", existingProfile.id, payload);
    const row = Array.isArray(updated) ? updated[0] : updated;
    return normalizeCustomerProfileRowData(row && row.id ? row : { ...existingProfile, ...payload });
  }

  try {
    const inserted = await insertDatabase("customers", payload);
    const row = Array.isArray(inserted) ? inserted[0] : inserted;
    return normalizeCustomerProfileRowData(row && row.id ? row : payload);
  } catch (err) {
    const msg = String(err?.message || "").toLowerCase();
    // Handle UNIQUE constraint on line_user_id gracefully by updating existing row
    if (data.line_user_id && (msg.includes("unique") || msg.includes("23505") || msg.includes("constraint"))) {
      const existingByUid = await queryCustomerTableDirect(`line_user_id=eq.${encodeURIComponent(data.line_user_id)}&limit=1`);
      if (existingByUid[0] && existingByUid[0].id) {
        const updated = await patchDatabase("customers", existingByUid[0].id, payload);
        const row = Array.isArray(updated) ? updated[0] : updated;
        return normalizeCustomerProfileRowData(row && row.id ? row : { ...existingByUid[0], ...payload });
      }
    }
    throw err;
  }
}

function getCustomerMatchedBindings(customerName, lineUserId = "") {
  const cleanUpper = String(customerName || "").trim().toUpperCase();
  const cleanUid = String(lineUserId || "").trim().toUpperCase();
  return (rawBindings || [])
    .filter(item => {
      if (!item) return false;
      const itemName = String(item.customer_name || "").trim().toUpperCase();
      if (cleanUpper && itemName === cleanUpper) return true;
      if (cleanUid) {
        const itemUid = extractLineUserIdFromChatUrl(item.chat_url).toUpperCase();
        if (itemUid && itemUid === cleanUid) return true;
      }
      return false;
    })
    .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
}

function getCustomerTierLabel(tier) {
  if (tier === "vip") return "👑 VIP";
  if (tier === "regular") return "💎 ลูกค้าประจำ";
  return "✨ ลูกค้าใหม่";
}

function updateCpUrlValidityUi() {
  if (!cpModalState) return;
  const input = document.getElementById("cp-input-chat-url");
  const pill = document.getElementById("cp-url-validity-pill");
  const openBtn = document.getElementById("btn-cp-open-url");
  const kpiUrl = document.getElementById("cp-kpi-url-state");
  const val = normalizeCustomerChatUrlInput(input?.value || "");

  if (!pill) return;
  pill.className = "cp-validity-pill";
  if (!val) {
    pill.classList.add("is-empty");
    pill.textContent = "ยังไม่มีลิงก์";
    if (openBtn) openBtn.disabled = true;
    if (kpiUrl) {
      kpiUrl.textContent = "ยังไม่มี";
      kpiUrl.className = "cp-kpi-val rose";
    }
  } else if (isCompleteLineChatRoomUrl(val)) {
    pill.classList.add("is-valid");
    pill.textContent = "✅ ห้องแชท LINE ครบ";
    if (openBtn) openBtn.disabled = false;
    if (kpiUrl) {
      kpiUrl.textContent = "เชื่อมแล้ว";
      kpiUrl.className = "cp-kpi-val emerald";
    }
  } else if (/^https?:\/\/chat\.line\.biz/i.test(val)) {
    pill.classList.add("is-warn");
    pill.textContent = "⚠️ ลิงก์ LINE ไม่ครบห้อง";
    if (openBtn) openBtn.disabled = false;
    if (kpiUrl) {
      kpiUrl.textContent = "ไม่ครบ";
      kpiUrl.className = "cp-kpi-val amber";
    }
  } else if (/^https?:\/\//i.test(val)) {
    pill.classList.add("is-external");
    pill.textContent = "🌐 ลิงก์ภายนอก";
    if (openBtn) openBtn.disabled = false;
    if (kpiUrl) {
      kpiUrl.textContent = "มีลิงก์";
      kpiUrl.className = "cp-kpi-val sky";
    }
  } else {
    pill.classList.add("is-warn");
    pill.textContent = "⚠️ ควรขึ้นต้น https://";
    if (openBtn) openBtn.disabled = true;
    if (kpiUrl) {
      kpiUrl.textContent = "ไม่ถูกต้อง";
      kpiUrl.className = "cp-kpi-val rose";
    }
  }
}

function updateCpWebappPreview() {
  const nameVal = (document.getElementById("cp-input-display-name")?.value || cpModalState?.originalName || "").trim();
  const webappUrl = `https://rangoo-liff-app.vercel.app/c/?c=${encodeURIComponent(nameVal)}`;
  const previewEl = document.getElementById("cp-webapp-url-preview");
  const openLink = document.getElementById("link-cp-open-webapp");
  if (previewEl) previewEl.textContent = webappUrl;
  if (openLink) openLink.href = webappUrl;

  const avatarEl = document.getElementById("cp-modal-avatar");
  const titleEl = document.getElementById("cp-modal-title");
  if (avatarEl) avatarEl.textContent = (nameVal || "C").charAt(0).toUpperCase();
  if (titleEl) titleEl.textContent = nameVal ? `คุณ ${nameVal}` : "โปรไฟล์ลูกค้า";
}

function updateCpFooterSummary() {
  if (!cpModalState) return;
  const el = document.getElementById("cp-footer-summary");
  if (!el) return;
  const totalBinds = cpModalState.matchedBindings.length;
  const syncUrl = Boolean(document.getElementById("cp-chk-sync-url")?.checked);
  const syncName = Boolean(document.getElementById("cp-chk-sync-name")?.checked);
  const newName = (document.getElementById("cp-input-display-name")?.value || "").trim();
  const newUrl = normalizeCustomerChatUrlInput(document.getElementById("cp-input-chat-url")?.value || "");
  const nameChanged = Boolean(newName && newName !== cpModalState.originalName);
  const urlChanged = newUrl !== cpModalState.originalPrimaryUrl;

  const parts = ["บันทึกโปรไฟล์ลูกค้า"];
  if (urlChanged || (newUrl && cpModalState.missingUrlCount > 0)) {
    parts.push(syncUrl && totalBinds > 1 ? `ซิงก์ลิงก์ ${totalBinds} สิทธิ์` : "อัปเดตลิงก์สิทธิ์นี้");
  }
  if (nameChanged) {
    parts.push(syncName && totalBinds > 1 ? `เปลี่ยนชื่อ ${totalBinds} สิทธิ์` : "เปลี่ยนชื่อสิทธิ์นี้");
  }
  el.textContent = parts.join(" • ");
}

function renderCpExtraUrls() {
  if (!cpModalState) return;
  const listEl = document.getElementById("cp-extra-urls-list");
  const countEl = document.getElementById("cp-extra-urls-count");
  if (!listEl) return;

  const urls = cpModalState.draft.extraUrls || [];
  if (countEl) countEl.textContent = `${urls.length} ลิงก์`;

  if (urls.length === 0) {
    listEl.innerHTML = `<div class="cp-empty-mini">ยังไม่มีลิงก์แชทสำรอง — สามารถเพิ่มลิงก์ห้องแชทสำรองหรือลิงก์ติดต่ออื่นได้</div>`;
    return;
  }

  listEl.innerHTML = urls.map((u, idx) => `
    <div class="cp-url-item-row" data-url-idx="${idx}">
      <div class="cp-url-item-text" title="${escapeHtml(u)}">${escapeHtml(formatCompactStockChatUrl(u) !== "ยังไม่มี URL แชท" ? formatCompactStockChatUrl(u) : u)}</div>
      <div class="cp-url-item-actions">
        <button type="button" class="cp-mini-action-btn amber btn-cp-promote-url" data-idx="${idx}" title="ตั้งเป็นลิงก์แชทหลัก">⭐ หลัก</button>
        <a href="${escapeHtml(u)}" target="_blank" rel="noopener noreferrer" class="cp-mini-action-btn sky" style="text-decoration:none;" title="เปิดลิงก์">↗</a>
        <button type="button" class="cp-mini-action-btn btn-cp-copy-extra-url" data-idx="${idx}" title="คัดลอก">📋</button>
        <button type="button" class="cp-mini-action-btn danger btn-cp-del-extra-url" data-idx="${idx}" title="ลบลิงก์นี้">✕</button>
      </div>
    </div>
  `).join("");
}

function renderCpTierAndTags() {
  if (!cpModalState) return;
  const tier = cpModalState.draft.tier || "new";
  const badgeEl = document.getElementById("cp-modal-tier-badge");
  if (badgeEl) {
    badgeEl.className = `cp-tier-pill tier-${tier}`;
    badgeEl.textContent = getCustomerTierLabel(tier);
  }
  document.querySelectorAll("#cp-tier-grid .cp-tier-option").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.tier === tier);
  });

  const tagsPool = document.getElementById("cp-tags-pool");
  const tagsCount = document.getElementById("cp-tags-count");
  const allTags = Array.from(new Set([...CP_PRESET_TAGS, ...(cpModalState.draft.tags || [])]));
  if (tagsCount) tagsCount.textContent = `${(cpModalState.draft.tags || []).length} แท็ก`;
  if (tagsPool) {
    tagsPool.innerHTML = allTags.map(tag => {
      const isOn = (cpModalState.draft.tags || []).includes(tag);
      return `<button type="button" class="cp-tag-chip ${isOn ? 'active' : ''}" data-tag="${escapeHtml(tag)}">${isOn ? '✓ ' : '+ '}${escapeHtml(tag)}</button>`;
    }).join("");
  }

  const aliasesEl = document.getElementById("cp-aliases-list");
  const aliasesCount = document.getElementById("cp-aliases-count");
  const aliases = cpModalState.draft.aliases || [];
  if (aliasesCount) aliasesCount.textContent = `${aliases.length} ชื่อ`;
  if (aliasesEl) {
    if (aliases.length === 0) {
      aliasesEl.innerHTML = `<div class="cp-empty-mini">ยังไม่มีชื่อเดิมหรือชื่อเล่นสำรอง</div>`;
    } else {
      aliasesEl.innerHTML = aliases.map((al, idx) => `
        <span class="cp-alias-chip">
          <span>${escapeHtml(al)}</span>
          <button type="button" class="cp-alias-del btn-cp-del-alias" data-idx="${idx}" title="ลบชื่อนี้">✕</button>
        </span>
      `).join("");
    }
  }
}

function renderCpDevicesAndHistory() {
  if (!cpModalState) return;
  const appSelect = document.getElementById("cp-select-device-app");
  const devicesEl = document.getElementById("cp-devices-list");
  const historyEl = document.getElementById("cp-history-list");

  const devices = cpModalState.draft.devices || {};
  const existingAppKeys = Object.keys(devices);
  const allAppNames = Array.from(new Set([
    ...(Array.isArray(rawApps) ? rawApps.map(a => cleanAppDisplayName(a.display_name || a.name)).filter(Boolean) : []),
    ...cpModalState.matchedBindings.map(b => cleanAppDisplayName(b.app_name || "")).filter(Boolean),
    ...existingAppKeys
  ]));

  if (appSelect) {
    const availableApps = allAppNames.filter(n => !devices[n]);
    appSelect.innerHTML = `<option value="">-- เลือกแอปเพื่อบันทึกอุปกรณ์ --</option>` +
      availableApps.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join("");
  }

  if (devicesEl) {
    if (existingAppKeys.length === 0) {
      devicesEl.innerHTML = `<div class="cp-empty-mini">ยังไม่มีข้อมูลอุปกรณ์ที่บันทึกไว้ — เลือกแอปด้านบนเพื่อเพิ่มได้เลย</div>`;
    } else {
      devicesEl.innerHTML = existingAppKeys.map(appName => {
        const info = devices[appName] || { types: [], note: "" };
        const theme = getAppTheme(appName);
        return `
          <div class="cp-device-card" data-app="${escapeHtml(appName)}">
            <div class="cp-device-card-head">
              <span class="cp-device-app-name">${getAppLogoHtml(appName, "xs", theme)} <span>${escapeHtml(appName)}</span></span>
              <button type="button" class="cp-mini-action-btn danger btn-cp-del-dev-app" data-app="${escapeHtml(appName)}">ลบ</button>
            </div>
            <div class="cp-device-options-row">
              ${CP_DEVICE_OPTIONS.map(opt => {
                const isOn = Array.isArray(info.types) && info.types.includes(opt.key);
                return `<button type="button" class="cp-dev-toggle-chip ${isOn ? 'active' : ''}" data-app="${escapeHtml(appName)}" data-dev="${opt.key}">${opt.label}</button>`;
              }).join("")}
            </div>
            <input type="text" class="prem-input cp-input cp-dev-note-input" data-app="${escapeHtml(appName)}" value="${escapeHtml(info.note || '')}" placeholder="หมายเหตุอุปกรณ์ เช่น Samsung TV 55 นิ้ว, iPhone 15...">
          </div>
        `;
      }).join("");
    }
  }

  if (historyEl) {
    const nowMs = Date.now();
    const binds = cpModalState.matchedBindings || [];
    if (binds.length === 0) {
      historyEl.innerHTML = `<div class="cp-empty-mini">ไม่พบประวัติสิทธิ์ของลูกค้านี้</div>`;
    } else {
      historyEl.innerHTML = binds.map(item => {
        const acc = item.account_id ? accountsByIdMap?.get(item.account_id) : null;
        const det = extractBindingDetails(item, acc);
        const theme = getAppTheme(item.app_name || "");
        const expMs = item.expiry_date ? new Date(item.expiry_date).getTime() : 0;
        const isRev = Boolean(item.reverted);
        const isExp = !isRev && expMs > 0 && expMs <= nowMs;
        const stCls = isRev ? "reverted" : (isExp ? "expired" : "active");
        const stTxt = isRev ? "ดีดคืน" : (isExp ? "หมดอายุ" : "ใช้งานอยู่");
        const hasUrl = isValidCustomerChatUrl(item.chat_url);
        const isCurrent = item.id === cpModalState.bindingId;
        return `
          <div class="cp-history-item ${isCurrent ? 'is-current' : ''}">
            <div class="cp-history-left">
              ${getAppLogoHtml(item.app_name || "", "sm", theme)}
              <div class="cp-history-meta">
                <div class="cp-history-title">
                  <span>${escapeHtml(cleanAppDisplayName(item.app_name || "แอป"))}</span>
                  ${det.displayId ? `<span class="cp-hist-id">#${escapeHtml(det.displayId)}</span>` : ''}
                  ${isCurrent ? `<span class="cp-hist-cur-badge">การ์ดนี้</span>` : ''}
                </div>
                <div class="cp-history-sub">
                  <span>${escapeHtml(item.package_name || "-")}</span>
                  <span>•</span>
                  <span>${item.expiry_date ? formatShortThaiDateCompact(item.expiry_date) : "-"}</span>
                  <span>•</span>
                  <span class="${hasUrl ? 'text-emerald' : 'text-amber'}">${hasUrl ? '🔗 มี URL' : '⚠️ ไม่มี URL'}</span>
                </div>
              </div>
            </div>
            <span class="binding-status-pill ${stCls}">${stTxt}</span>
          </div>
        `;
      }).join("");
    }
  }
}

function switchCustomerProfileTab(tabKey) {
  document.querySelectorAll("#cp-tabs-bar .cp-tab-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.cpTab === tabKey);
  });
  ["profile", "crm", "devices"].forEach(key => {
    const pane = document.getElementById(`cp-pane-${key}`);
    if (pane) pane.classList.toggle("active", key === tabKey);
  });
}

function closeCustomerProfileModal() {
  const modal = document.getElementById("modal-customer-profile");
  if (modal) modal.style.display = "none";
  cpModalState = null;
}

function bindCustomerProfileModalEventsOnce() {
  if (cpModalEventsBound) return;
  cpModalEventsBound = true;

  const modal = document.getElementById("modal-customer-profile");
  if (!modal) return;

  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeCustomerProfileModal();
  });

  document.getElementById("btn-close-customer-profile-modal")?.addEventListener("click", closeCustomerProfileModal);
  document.getElementById("btn-cancel-customer-profile")?.addEventListener("click", closeCustomerProfileModal);

  // Tab switching
  document.querySelectorAll("#cp-tabs-bar .cp-tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      haptic();
      switchCustomerProfileTab(btn.dataset.cpTab || "profile");
    });
  });

  // Name input live preview & summary
  const nameInput = document.getElementById("cp-input-display-name");
  if (nameInput) {
    nameInput.addEventListener("input", () => {
      if (!cpModalState) return;
      cpModalState.dirtyFields.add("display_name");
      updateCpWebappPreview();
      updateCpFooterSummary();
    });
  }

  document.getElementById("btn-cp-copy-name")?.addEventListener("click", () => {
    const val = (document.getElementById("cp-input-display-name")?.value || "").trim();
    if (!val) return showToast("⚠️ ไม่มีชื่อลูกค้าให้คัดลอก");
    haptic();
    copyToClipboard(val);
    showToast("📋 คัดลอกชื่อลูกค้าเรียบร้อยแล้ว!");
  });

  // Primary Chat URL input + auto LINE User ID extraction
  const urlInput = document.getElementById("cp-input-chat-url");
  if (urlInput) {
    urlInput.addEventListener("input", () => {
      if (!cpModalState) return;
      cpModalState.dirtyFields.add("chat_url");
      const extractedUid = extractLineUserIdFromChatUrl(urlInput.value);
      const uidInput = document.getElementById("cp-input-line-uid");
      if (extractedUid && uidInput && !cpModalState.dirtyFields.has("line_user_id")) {
        uidInput.value = extractedUid;
      }
      updateCpUrlValidityUi();
      updateCpFooterSummary();
    });
  }

  document.getElementById("cp-input-line-uid")?.addEventListener("input", () => {
    if (cpModalState) cpModalState.dirtyFields.add("line_user_id");
  });

  document.getElementById("cp-chk-sync-url")?.addEventListener("change", updateCpFooterSummary);
  document.getElementById("cp-chk-sync-name")?.addEventListener("change", updateCpFooterSummary);

  // Paste URL from clipboard
  document.getElementById("btn-cp-paste-url")?.addEventListener("click", async () => {
    haptic();
    const inp = document.getElementById("cp-input-chat-url");
    if (!inp) return;
    try {
      const clipText = (await navigator.clipboard.readText()).trim();
      if (!clipText) {
        showToast("⚠️ คลิปบอร์ดว่างเปล่า");
        inp.focus();
        return;
      }
      inp.value = normalizeCustomerChatUrlInput(clipText);
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      showToast("📋 วางลิงก์ URL จากคลิปบอร์ดแล้ว!");
    } catch (err) {
      inp.focus();
      showToast("💡 แตะค้างในช่องเพื่อกดวาง (Paste) ได้เลยครับ");
    }
  });

  document.getElementById("btn-cp-open-url")?.addEventListener("click", () => {
    const val = normalizeCustomerChatUrlInput(document.getElementById("cp-input-chat-url")?.value || "");
    if (!val || !/^https?:\/\//i.test(val)) return showToast("⚠️ กรุณาระบุลิงก์ URL ที่ขึ้นต้นด้วย https://");
    haptic();
    window.open(val, "_blank", "noopener,noreferrer");
  });

  document.getElementById("btn-cp-copy-url")?.addEventListener("click", () => {
    const val = normalizeCustomerChatUrlInput(document.getElementById("cp-input-chat-url")?.value || "");
    if (!val) return showToast("⚠️ ยังไม่มีลิงก์ URL ให้คัดลอก");
    haptic();
    copyToClipboard(val);
    showToast("📋 คัดลอกลิงก์ URL แชทลูกค้าเรียบร้อยแล้ว!");
  });

  document.getElementById("btn-cp-clear-url")?.addEventListener("click", () => {
    const inp = document.getElementById("cp-input-chat-url");
    if (!inp) return;
    haptic();
    inp.value = "";
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    inp.focus();
  });

  document.getElementById("btn-cp-copy-uid")?.addEventListener("click", () => {
    const val = (document.getElementById("cp-input-line-uid")?.value || "").trim();
    if (!val) return showToast("⚠️ ยังไม่มี LINE User ID");
    haptic();
    copyToClipboard(val);
    showToast("📋 คัดลอก LINE User ID แล้ว!");
  });

  document.getElementById("btn-cp-copy-webapp")?.addEventListener("click", () => {
    const val = (document.getElementById("cp-webapp-url-preview")?.textContent || "").trim();
    if (!val || val === "-") return;
    haptic();
    copyToClipboard(val);
    showToast("📋 คัดลอกลิงก์ WebApp ลูกค้าแล้ว!");
  });

  // Extra URLs add & actions
  const addExtraUrl = () => {
    if (!cpModalState) return;
    const inp = document.getElementById("cp-input-extra-url");
    const val = normalizeCustomerChatUrlInput(inp?.value || "");
    if (!val || !/^https?:\/\//i.test(val)) {
      showToast("⚠️ กรุณากรอกลิงก์ที่ขึ้นต้นด้วย https://");
      return;
    }
    const primary = normalizeCustomerChatUrlInput(document.getElementById("cp-input-chat-url")?.value || "");
    if (val.toLowerCase() === primary.toLowerCase() || cpModalState.draft.extraUrls.some(u => u.toLowerCase() === val.toLowerCase())) {
      showToast("ℹ️ มีลิงก์นี้อยู่แล้ว");
      return;
    }
    haptic();
    cpModalState.dirtyFields.add("extraUrls");
    cpModalState.draft.extraUrls.push(val);
    if (inp) inp.value = "";
    renderCpExtraUrls();
  };
  document.getElementById("btn-cp-add-extra-url")?.addEventListener("click", addExtraUrl);
  document.getElementById("cp-input-extra-url")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); addExtraUrl(); }
  });

  document.getElementById("cp-extra-urls-list")?.addEventListener("click", (e) => {
    if (!cpModalState) return;
    const promoteBtn = e.target.closest(".btn-cp-promote-url");
    if (promoteBtn) {
      const idx = parseInt(promoteBtn.dataset.idx, 10);
      const chosen = cpModalState.draft.extraUrls[idx];
      if (!chosen) return;
      haptic();
      const inp = document.getElementById("cp-input-chat-url");
      const oldPrimary = normalizeCustomerChatUrlInput(inp?.value || "");
      cpModalState.draft.extraUrls.splice(idx, 1);
      if (oldPrimary && isValidCustomerChatUrl(oldPrimary) && !cpModalState.draft.extraUrls.includes(oldPrimary)) {
        cpModalState.draft.extraUrls.unshift(oldPrimary);
      }
      if (inp) {
        inp.value = chosen;
        inp.dispatchEvent(new Event("input", { bubbles: true }));
      }
      cpModalState.dirtyFields.add("extraUrls");
      renderCpExtraUrls();
      showToast("⭐ ตั้งเป็นลิงก์แชทหลักแล้ว");
      return;
    }
    const copyBtn = e.target.closest(".btn-cp-copy-extra-url");
    if (copyBtn) {
      const idx = parseInt(copyBtn.dataset.idx, 10);
      const u = cpModalState.draft.extraUrls[idx];
      if (u) {
        haptic();
        copyToClipboard(u);
        showToast("📋 คัดลอกลิงก์แล้ว!");
      }
      return;
    }
    const delBtn = e.target.closest(".btn-cp-del-extra-url");
    if (delBtn) {
      const idx = parseInt(delBtn.dataset.idx, 10);
      haptic();
      cpModalState.dirtyFields.add("extraUrls");
      cpModalState.draft.extraUrls.splice(idx, 1);
      renderCpExtraUrls();
    }
  });

  // Tier selection
  document.getElementById("cp-tier-grid")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".cp-tier-option");
    if (!btn || !cpModalState) return;
    haptic();
    cpModalState.dirtyFields.add("tier");
    cpModalState.draft.tier = btn.dataset.tier || "new";
    renderCpTierAndTags();
  });

  // Tags toggle & custom add
  document.getElementById("cp-tags-pool")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".cp-tag-chip");
    if (!btn || !cpModalState) return;
    haptic();
    const tag = btn.dataset.tag;
    cpModalState.dirtyFields.add("tags");
    const idx = cpModalState.draft.tags.indexOf(tag);
    if (idx >= 0) cpModalState.draft.tags.splice(idx, 1);
    else cpModalState.draft.tags.push(tag);
    renderCpTierAndTags();
  });

  const addCustomTag = () => {
    if (!cpModalState) return;
    const inp = document.getElementById("cp-input-custom-tag");
    const tag = (inp?.value || "").trim();
    if (!tag) return;
    haptic();
    cpModalState.dirtyFields.add("tags");
    if (!cpModalState.draft.tags.includes(tag)) cpModalState.draft.tags.push(tag);
    if (inp) inp.value = "";
    renderCpTierAndTags();
  };
  document.getElementById("btn-cp-add-tag")?.addEventListener("click", addCustomTag);
  document.getElementById("cp-input-custom-tag")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); addCustomTag(); }
  });

  // Admin note
  document.getElementById("cp-input-admin-note")?.addEventListener("input", (e) => {
    if (!cpModalState) return;
    cpModalState.dirtyFields.add("admin_note");
    cpModalState.draft.admin_note = e.target.value;
  });

  // Aliases
  const addAlias = () => {
    if (!cpModalState) return;
    const inp = document.getElementById("cp-input-alias");
    const val = (inp?.value || "").trim();
    if (!val) return;
    haptic();
    cpModalState.dirtyFields.add("aliases");
    if (!cpModalState.draft.aliases.some(a => a.toLowerCase() === val.toLowerCase())) {
      cpModalState.draft.aliases.push(val);
    }
    if (inp) inp.value = "";
    renderCpTierAndTags();
  };
  document.getElementById("btn-cp-add-alias")?.addEventListener("click", addAlias);
  document.getElementById("cp-input-alias")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); addAlias(); }
  });

  document.getElementById("cp-aliases-list")?.addEventListener("click", (e) => {
    const delBtn = e.target.closest(".btn-cp-del-alias");
    if (!delBtn || !cpModalState) return;
    haptic();
    cpModalState.dirtyFields.add("aliases");
    cpModalState.draft.aliases.splice(parseInt(delBtn.dataset.idx, 10), 1);
    renderCpTierAndTags();
  });

  // Devices per app
  document.getElementById("btn-cp-add-device-app")?.addEventListener("click", () => {
    if (!cpModalState) return;
    const sel = document.getElementById("cp-select-device-app");
    const appName = (sel?.value || "").trim();
    if (!appName) return showToast("⚠️ กรุณาเลือกแอปก่อนครับ");
    haptic();
    cpModalState.dirtyFields.add("devices");
    if (!cpModalState.draft.devices[appName]) {
      cpModalState.draft.devices[appName] = { types: ["mobile"], note: "" };
    }
    renderCpDevicesAndHistory();
  });

  document.getElementById("cp-devices-list")?.addEventListener("click", (e) => {
    if (!cpModalState) return;
    const delBtn = e.target.closest(".btn-cp-del-dev-app");
    if (delBtn) {
      haptic();
      cpModalState.dirtyFields.add("devices");
      delete cpModalState.draft.devices[delBtn.dataset.app];
      renderCpDevicesAndHistory();
      return;
    }
    const togBtn = e.target.closest(".cp-dev-toggle-chip");
    if (togBtn) {
      haptic();
      const appNm = togBtn.dataset.app;
      const devKey = togBtn.dataset.dev;
      cpModalState.dirtyFields.add("devices");
      if (!cpModalState.draft.devices[appNm]) cpModalState.draft.devices[appNm] = { types: [], note: "" };
      const arr = cpModalState.draft.devices[appNm].types;
      const idx = arr.indexOf(devKey);
      if (idx >= 0) arr.splice(idx, 1);
      else arr.push(devKey);
      renderCpDevicesAndHistory();
    }
  });

  document.getElementById("cp-devices-list")?.addEventListener("input", (e) => {
    if (!cpModalState) return;
    const noteInp = e.target.closest(".cp-dev-note-input");
    if (noteInp) {
      const appNm = noteInp.dataset.app;
      cpModalState.dirtyFields.add("devices");
      if (!cpModalState.draft.devices[appNm]) cpModalState.draft.devices[appNm] = { types: [], note: "" };
      cpModalState.draft.devices[appNm].note = noteInp.value;
    }
  });

  // Quick filter main feed by this customer
  document.getElementById("btn-cp-filter-customer-feed")?.addEventListener("click", () => {
    if (!cpModalState) return;
    const targetName = (document.getElementById("cp-input-display-name")?.value || cpModalState.originalName || "").trim();
    closeCustomerProfileModal();
    if (!targetName) return;
    haptic();
    const searchInput = document.getElementById("search-input");
    if (searchInput) {
      searchInput.value = targetName;
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    }
    showToast(`🔍 กรองแสดงเฉพาะสิทธิ์ของคุณ ${targetName}`);
  });

  // Save Customer Profile
  document.getElementById("btn-save-customer-profile")?.addEventListener("click", saveCustomerProfileModal);
}

function openCustomerProfileModal(bindingId, options = {}) {
  bindCustomerProfileModalEventsOnce();
  const b = (rawBindings || []).find(x => String(x.id) === String(bindingId));
  if (!b) {
    showToast("⚠️ ไม่พบข้อมูลสิทธิ์นี้");
    return;
  }
  haptic();

  const originalName = (b.customer_name || "").trim();
  const cleanUpper = originalName.toUpperCase();
  const bindingChatUrl = normalizeCustomerChatUrlInput(b.chat_url || "");
  const cachedProfile = cleanUpper ? (stockCustomerCrmCache.get(cleanUpper)?.profile || null) : null;

  const initialUid = extractLineUserIdFromChatUrl(bindingChatUrl) ||
    (cachedProfile?.line_user_id || "");
  const matchedBindings = getCustomerMatchedBindings(originalName, initialUid);

  // Collect all valid known URLs across this binding, other bindings of same customer, and CRM profile
  const allKnownUrls = [];
  const pushUniqueUrl = (u) => {
    const clean = normalizeCustomerChatUrlInput(u);
    if (!clean || !isValidCustomerChatUrl(clean)) return;
    if (!allKnownUrls.some(x => x.toLowerCase() === clean.toLowerCase())) {
      allKnownUrls.push(clean);
    }
  };
  if (isValidCustomerChatUrl(bindingChatUrl)) pushUniqueUrl(bindingChatUrl);
  matchedBindings.forEach(item => pushUniqueUrl(item.chat_url));
  if (Array.isArray(cachedProfile?.chat_urls)) {
    cachedProfile.chat_urls.forEach(pushUniqueUrl);
  }

  const primaryUrl = isValidCustomerChatUrl(bindingChatUrl)
    ? bindingChatUrl
    : (allKnownUrls[0] || (bindingChatUrl && bindingChatUrl !== "https://chat.line.biz" ? bindingChatUrl : ""));
  const extraUrls = allKnownUrls.filter(u => u.toLowerCase() !== primaryUrl.toLowerCase());
  const detectedLineUid = extractLineUserIdFromChatUrl(primaryUrl) || initialUid || "";

  // Compute KPI metrics
  const nowMs = Date.now();
  const activeCount = matchedBindings.filter(x => !x.reverted && (!x.expiry_date || new Date(x.expiry_date).getTime() > nowMs)).length;
  const totalSpent = matchedBindings.reduce((sum, x) => sum + (Number(x.price_paid || 0) || 0), 0);
  const missingUrlCount = matchedBindings.filter(x => !isValidCustomerChatUrl(x.chat_url)).length;
  const computedTier = (totalSpent >= 500 || matchedBindings.length >= 5) ? "vip" : (matchedBindings.length >= 2 ? "regular" : "new");

  // Auto-seed device map from bindings if CRM has none yet
  const mergedDevices = JSON.parse(JSON.stringify(cachedProfile?.devices || {}));
  matchedBindings.forEach(item => {
    const appNm = cleanAppDisplayName(item.app_name || "");
    if (!appNm) return;
    const rawDev = String(item.device_type || "").toLowerCase();
    let devKey = null;
    if (rawDev.includes("tv") || rawDev.includes("ทีวี")) devKey = "tv";
    else if (rawDev.includes("ipad") || rawDev.includes("แท็บเล็ต")) devKey = "ipad";
    else if (rawDev.includes("pc") || rawDev.includes("คอม") || rawDev.includes("โน้ต")) devKey = "pc";
    else if (rawDev.includes("มือถือ") || rawDev.includes("mobile")) devKey = "mobile";
    if (devKey) {
      if (!mergedDevices[appNm]) mergedDevices[appNm] = { types: [], note: "" };
      if (!mergedDevices[appNm].types.includes(devKey)) mergedDevices[appNm].types.push(devKey);
    }
  });

  cpModalState = {
    bindingId: b.id,
    binding: b,
    originalName,
    originalPrimaryUrl: primaryUrl,
    existingProfile: cachedProfile,
    matchedBindings,
    missingUrlCount,
    totalOrders: matchedBindings.length,
    totalSpent,
    dirtyFields: new Set(),
    draft: {
      tier: (cachedProfile?.tier && cachedProfile.tier !== "new") ? cachedProfile.tier : computedTier,
      tags: Array.isArray(cachedProfile?.tags) ? [...cachedProfile.tags] : [],
      aliases: Array.isArray(cachedProfile?.aliases) ? [...cachedProfile.aliases] : [],
      extraUrls,
      admin_note: cachedProfile?.admin_note || "",
      devices: mergedDevices
    }
  };

  // Populate DOM fields
  document.getElementById("cp-input-display-name").value = originalName;
  document.getElementById("cp-input-chat-url").value = primaryUrl;
  document.getElementById("cp-input-line-uid").value = detectedLineUid;
  document.getElementById("cp-input-admin-note").value = cpModalState.draft.admin_note;

  const chkSyncName = document.getElementById("cp-chk-sync-name");
  const lblSyncName = document.getElementById("cp-sync-name-label");
  if (chkSyncName) chkSyncName.checked = true;
  if (lblSyncName) {
    lblSyncName.textContent = matchedBindings.length > 1
      ? `อัปเดตชื่อลูกค้าในสิทธิ์ทั้งหมด (${matchedBindings.length} รายการ) และเก็บชื่อเดิมเป็น Alias`
      : `อัปเดตชื่อลูกค้าและเก็บชื่อเดิมเป็น Alias อัตโนมัติเมื่อมีการเปลี่ยนชื่อ`;
  }

  const chkSyncUrl = document.getElementById("cp-chk-sync-url");
  const lblSyncUrl = document.getElementById("cp-sync-url-label");
  if (chkSyncUrl) chkSyncUrl.checked = true;
  if (lblSyncUrl) {
    lblSyncUrl.textContent = matchedBindings.length > 1
      ? `ซิงก์ลิงก์ URL นี้ไปยังทุกสิทธิ์ของลูกค้านี้ (${matchedBindings.length} รายการ${missingUrlCount > 0 ? `, ขาดอยู่ ${missingUrlCount}` : ''})`
      : `บันทึกลิงก์ URL นี้ลงสิทธิ์และโปรไฟล์ลูกค้า`;
  }

  // Populate KPIs
  document.getElementById("cp-kpi-orders").textContent = String(matchedBindings.length);
  document.getElementById("cp-kpi-active").textContent = String(activeCount);
  document.getElementById("cp-kpi-spent").textContent = `฿${totalSpent.toLocaleString()}`;

  const syncBanner = document.getElementById("cp-modal-sync-banner");
  if (syncBanner) {
    syncBanner.style.display = "flex";
    syncBanner.className = "cp-sync-banner is-loading";
    syncBanner.textContent = "⏳ กำลังซิงก์ข้อมูลโปรไฟล์ล่าสุดจากฐานข้อมูล...";
  }

  switchCustomerProfileTab("profile");
  updateCpWebappPreview();
  updateCpUrlValidityUi();
  renderCpExtraUrls();
  renderCpTierAndTags();
  renderCpDevicesAndHistory();
  updateCpFooterSummary();

  const modal = document.getElementById("modal-customer-profile");
  if (modal) modal.style.display = "flex";

  if (options.focusUrl) {
    setTimeout(() => {
      const urlInp = document.getElementById("cp-input-chat-url");
      if (urlInp) {
        urlInp.focus();
        urlInp.select();
      }
    }, 120);
  }

  // Hydrate freshest profile row from DB in background without overwriting user's active edits
  const openToken = b.id;
  fetchCustomerProfileFreshForModal({ lineUserId: detectedLineUid, displayName: originalName }).then(fresh => {
    if (!cpModalState || cpModalState.bindingId !== openToken) return;
    if (syncBanner) {
      if (fresh) {
        syncBanner.className = "cp-sync-banner is-synced";
        syncBanner.textContent = `✅ ซิงก์โปรไฟล์ CRM 360° แล้ว (${fresh.updated_at ? formatShortThaiDateCompact(fresh.updated_at) : 'ล่าสุด'})`;
        setTimeout(() => {
          if (cpModalState && cpModalState.bindingId === openToken && syncBanner) {
            syncBanner.style.display = "none";
          }
        }, 2200);
      } else {
        syncBanner.className = "cp-sync-banner is-new";
        syncBanner.textContent = "✨ ลูกค้านี้ยังไม่มีโปรไฟล์ CRM — กดบันทึกเพื่อสร้างโปรไฟล์ถาวรทันที";
      }
    }
    if (!fresh) return;

    cpModalState.existingProfile = fresh;
    if (cleanUpper) stockCustomerCrmCache.set(cleanUpper, { fetched: true, profile: fresh });

    if (!cpModalState.dirtyFields.has("line_user_id") && fresh.line_user_id) {
      const uidInp = document.getElementById("cp-input-line-uid");
      if (uidInp && !uidInp.value.trim()) uidInp.value = fresh.line_user_id;
    }
    if (!cpModalState.dirtyFields.has("chat_url") && Array.isArray(fresh.chat_urls) && fresh.chat_urls.length > 0) {
      const urlInp = document.getElementById("cp-input-chat-url");
      if (urlInp && !isValidCustomerChatUrl(urlInp.value)) {
        const bestFreshUrl = fresh.chat_urls.find(isValidCustomerChatUrl) || "";
        if (bestFreshUrl) {
          urlInp.value = bestFreshUrl;
          updateCpUrlValidityUi();
        }
      }
    }
    if (!cpModalState.dirtyFields.has("extraUrls") && Array.isArray(fresh.chat_urls)) {
      const curPrim = normalizeCustomerChatUrlInput(document.getElementById("cp-input-chat-url")?.value || "");
      fresh.chat_urls.forEach(u => {
        const cu = normalizeCustomerChatUrlInput(u);
        if (cu && isValidCustomerChatUrl(cu) && cu.toLowerCase() !== curPrim.toLowerCase() &&
            !cpModalState.draft.extraUrls.some(x => x.toLowerCase() === cu.toLowerCase())) {
          cpModalState.draft.extraUrls.push(cu);
        }
      });
      renderCpExtraUrls();
    }
    if (!cpModalState.dirtyFields.has("tier") && fresh.tier) {
      cpModalState.draft.tier = fresh.tier;
    }
    if (!cpModalState.dirtyFields.has("tags") && Array.isArray(fresh.tags)) {
      cpModalState.draft.tags = [...fresh.tags];
    }
    if (!cpModalState.dirtyFields.has("aliases") && Array.isArray(fresh.aliases)) {
      cpModalState.draft.aliases = [...fresh.aliases];
    }
    if (!cpModalState.dirtyFields.has("admin_note") && typeof fresh.admin_note === "string") {
      cpModalState.draft.admin_note = fresh.admin_note;
      const noteEl = document.getElementById("cp-input-admin-note");
      if (noteEl) noteEl.value = fresh.admin_note;
    }
    if (!cpModalState.dirtyFields.has("devices") && fresh.devices && typeof fresh.devices === "object") {
      cpModalState.draft.devices = { ...cpModalState.draft.devices, ...fresh.devices };
    }

    renderCpTierAndTags();
    renderCpDevicesAndHistory();
    updateCpFooterSummary();
  });
}

async function saveCustomerProfileModal() {
  if (!cpModalState) return;
  const saveBtn = document.getElementById("btn-save-customer-profile");
  const newDisplayName = (document.getElementById("cp-input-display-name")?.value || "").trim();
  const newPrimaryUrl = normalizeCustomerChatUrlInput(document.getElementById("cp-input-chat-url")?.value || "");
  const manualLineUid = (document.getElementById("cp-input-line-uid")?.value || "").trim();
  const newAdminNote = (document.getElementById("cp-input-admin-note")?.value || "").trim();
  const syncNameAll = Boolean(document.getElementById("cp-chk-sync-name")?.checked);
  const syncUrlAll = Boolean(document.getElementById("cp-chk-sync-url")?.checked);

  if (!newDisplayName) {
    showToast("⚠️ กรุณาระบุชื่อลูกค้าก่อนบันทึก");
    switchCustomerProfileTab("profile");
    document.getElementById("cp-input-display-name")?.focus();
    return;
  }

  if (newPrimaryUrl && !/^https?:\/\//i.test(newPrimaryUrl)) {
    showToast("⚠️ ลิงก์ URL ของลูกค้าต้องขึ้นต้นด้วย https:// หรือเว้นว่างไว้");
    switchCustomerProfileTab("profile");
    document.getElementById("cp-input-chat-url")?.focus();
    return;
  }

  const origText = saveBtn ? saveBtn.textContent : "";
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = "⏳ กำลังบันทึก...";
  }

  try {
    const state = cpModalState;
    const oldName = state.originalName;
    const nameChanged = Boolean(oldName && newDisplayName !== oldName);

    // Build final aliases (auto-record old display_name if renamed)
    const finalAliases = [...(state.draft.aliases || [])];
    if (nameChanged && !finalAliases.some(a => a.toLowerCase() === oldName.toLowerCase())) {
      finalAliases.push(oldName);
    }
    const cleanedAliases = finalAliases.filter(a => a && a.toLowerCase() !== newDisplayName.toLowerCase());

    // Build final ordered chat_urls array (primary URL first, then unique extras)
    const finalChatUrls = [];
    if (newPrimaryUrl) finalChatUrls.push(newPrimaryUrl);
    (state.draft.extraUrls || []).forEach(u => {
      const cu = normalizeCustomerChatUrlInput(u);
      if (cu && !finalChatUrls.some(x => x.toLowerCase() === cu.toLowerCase())) {
        finalChatUrls.push(cu);
      }
    });

    const resolvedLineUid = manualLineUid ||
      extractLineUserIdFromChatUrl(newPrimaryUrl) ||
      finalChatUrls.map(extractLineUserIdFromChatUrl).find(Boolean) ||
      state.existingProfile?.line_user_id ||
      null;

    // 1. Upsert into `customers` CRM table
    let savedCrmProfile = null;
    try {
      savedCrmProfile = await upsertCustomerProfileRecord(state.existingProfile, {
        line_user_id: resolvedLineUid,
        display_name: newDisplayName,
        aliases: cleanedAliases,
        chat_urls: finalChatUrls,
        devices: state.draft.devices || {},
        tags: state.draft.tags || [],
        tier: state.draft.tier || "new",
        admin_note: newAdminNote,
        total_orders: state.totalOrders,
        total_spent: state.totalSpent
      });
    } catch (crmErr) {
      console.warn("[CustomerProfile] customers table upsert failed:", crmErr);
      // Continue syncing customer_bindings even if legacy shop doesn't have customers table yet
    }

    // 2. Patch `customer_bindings` (primary URL and/or customer_name)
    const targetsForBindings = new Map();
    const ensureTarget = (bid) => {
      if (!targetsForBindings.has(bid)) targetsForBindings.set(bid, {});
      return targetsForBindings.get(bid);
    };

    const urlShouldUpdate = newPrimaryUrl !== state.originalPrimaryUrl || (newPrimaryUrl && state.missingUrlCount > 0);
    if (urlShouldUpdate) {
      const urlTargets = syncUrlAll ? state.matchedBindings : [state.binding];
      urlTargets.forEach(item => {
        if (!item?.id) return;
        const curU = normalizeCustomerChatUrlInput(item.chat_url || "");
        if (curU !== newPrimaryUrl) {
          ensureTarget(item.id).chat_url = newPrimaryUrl || null;
        }
      });
    }

    if (nameChanged) {
      const nameTargets = syncNameAll ? state.matchedBindings : [state.binding];
      nameTargets.forEach(item => {
        if (!item?.id) return;
        if ((item.customer_name || "").trim() !== newDisplayName) {
          ensureTarget(item.id).customer_name = newDisplayName;
        }
      });
    }

    const patchEntries = Array.from(targetsForBindings.entries());
    const CHUNK_SIZE = 10;
    for (let i = 0; i < patchEntries.length; i += CHUNK_SIZE) {
      const chunk = patchEntries.slice(i, i + CHUNK_SIZE);
      await Promise.all(
        chunk.map(([bid, patchPayload]) => patchDatabase("customer_bindings", bid, patchPayload))
      );
    }

    // 3. Sync `accounts.customer_id` if customer name changed
    if (nameChanged && syncNameAll && oldName) {
      const oldUpper = oldName.toUpperCase();
      const matchingAccs = (allAccountsList || []).filter(
        a => a && a.id && a.status === "used" && String(a.customer_id || "").trim().toUpperCase() === oldUpper
      );
      for (let i = 0; i < matchingAccs.length; i += CHUNK_SIZE) {
        const chunk = matchingAccs.slice(i, i + CHUNK_SIZE);
        await Promise.all(
          chunk.map(acc => patchDatabase("accounts", acc.id, { customer_id: newDisplayName }))
        );
      }
      matchingAccs.forEach(acc => { acc.customer_id = newDisplayName; });
    }

    // 4. Update in-memory rawBindings & CRM cache immediately (snappy zero-flicker UX)
    patchEntries.forEach(([bid, patchPayload]) => {
      const localBind = (rawBindings || []).find(x => String(x.id) === String(bid));
      if (!localBind) return;
      if ("chat_url" in patchPayload) localBind.chat_url = patchPayload.chat_url;
      if ("customer_name" in patchPayload) localBind.customer_name = patchPayload.customer_name;
      localBind._details = null;
    });

    if (oldName && oldName.toUpperCase() !== newDisplayName.toUpperCase()) {
      stockCustomerCrmCache.delete(oldName.toUpperCase());
    }
    if (savedCrmProfile) {
      stockCustomerCrmCache.set(newDisplayName.toUpperCase(), { fetched: true, profile: savedCrmProfile });
    }

    const savedScrollY = window.scrollY;
    closeCustomerProfileModal();
    haptic();
    renderBindingsFeed();
    requestAnimationFrame(() => window.scrollTo(0, savedScrollY));

    const updatedBindCount = patchEntries.length;
    showToast(
      updatedBindCount > 0
        ? `✅ บันทึกโปรไฟล์คุณ ${newDisplayName} และซิงก์ ${updatedBindCount} สิทธิ์เรียบร้อยแล้ว!`
        : `✅ บันทึกโปรไฟล์คุณ ${newDisplayName} เรียบร้อยแล้ว!`
    );
  } catch (err) {
    console.error("[CustomerProfile] Save error:", err);
    showToast("❌ บันทึกโปรไฟล์ไม่สำเร็จ: " + (err.message || err));
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = origText || "💾 บันทึกโปรไฟล์";
    }
  }
}
