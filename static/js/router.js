/** Side Navigation Drawer, view router, AI Settings, Queries, and PWA registration. */

import { loadCalendarView } from "./books.js?v=4";
import { loadLibraryView } from "./library.js?v=5";
import { loadAccomplishmentsView } from "./accomplishments.js?v=1";
import { loadHabitsView } from "./habits.js?v=6";
import { loadRecapsView } from "./recaps.js?v=3";
import { initTodayView, refreshTodayView } from "./today.js?v=5";
import {
  apiPost,
  exportBackup,
  getAiConfig,
  importBackup,
  saveAiConfig,
} from "./api.js?v=3";

const ROUTE_TITLES = {
  today: "TODAY'S PAGE",
  calendar: "CALENDAR",
  library: "THE LIBRARY",
  recaps: "WEEKLY & MONTHLY RECAPS",
  habits: "HABIT GRAPHS",
  accomplishments: "ACCOMPLISHMENTS",
  settings: "SETTINGS (AI & BYOK)",
  queries: "QUERIES & FEEDBACK",
};

const topbar = document.getElementById("topbar");
const topbarSection = document.getElementById("topbar-section");
const hamburgerBtn = document.getElementById("hamburger-btn");
const drawer = document.getElementById("side-drawer");
const drawerBackdrop = document.getElementById("drawer-backdrop");
const drawerCloseBtn = document.getElementById("drawer-close-btn");
const drawerLinks = document.querySelectorAll(".drawer-link");
const bookTitleInput = document.getElementById("settings-book-title");
const bookTitleSaveBtn = document.getElementById("save-book-title-btn");
const bookTitleStatus = document.getElementById("book-title-status");
const exportBackupBtn = document.getElementById("export-backup-btn");
const importBackupBtn = document.getElementById("import-backup-btn");
const importBackupFile = document.getElementById("import-backup-file");
const backupStatus = document.getElementById("backup-status");
const legacyMigrationStatus = document.getElementById("legacy-migration-status");

const views = {
  onboarding: document.getElementById("view-onboarding"),
  today: document.getElementById("view-today"),
  calendar: document.getElementById("view-calendar"),
  library: document.getElementById("view-library"),
  recaps: document.getElementById("view-recaps"),
  habits: document.getElementById("view-habits"),
  accomplishments: document.getElementById("view-accomplishments"),
  settings: document.getElementById("view-settings"),
  queries: document.getElementById("view-queries"),
};

function openDrawer() {
  drawer.classList.add("open");
  drawerBackdrop.classList.remove("hidden");
}

function closeDrawer() {
  drawer.classList.remove("open");
  drawerBackdrop.classList.add("hidden");
}

export async function navigateTo(route) {
  Object.values(views).forEach((el) => el.classList.add("hidden"));

  topbar.classList.remove("hidden");
  topbarSection.textContent = ROUTE_TITLES[route] || "PAGE 365";

  drawerLinks.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.route === route);
  });

  closeDrawer();

  if (views[route]) {
    views[route].classList.remove("hidden");
  }
  if (route === "settings") {
    bookTitleInput.value = localStorage.getItem("page365_book_title") || "";
  }

  if (route === "today") await refreshTodayView();
  else if (route === "calendar") await loadCalendarView();
  else if (route === "library") await loadLibraryView();
  else if (route === "recaps") await loadRecapsView();
  else if (route === "habits") await loadHabitsView();
  else if (route === "accomplishments") await loadAccomplishmentsView();
}

hamburgerBtn.addEventListener("click", openDrawer);
drawerCloseBtn.addEventListener("click", closeDrawer);
drawerBackdrop.addEventListener("click", closeDrawer);

drawerLinks.forEach((btn) => {
  btn.addEventListener("click", () => navigateTo(btn.dataset.route));
});

// AI Settings (localStorage BYOK)
const aiEnabledToggle = document.getElementById("ai-enabled-toggle");
const aiProviderSelect = document.getElementById("ai-provider-select");
const aiApiKeyInput = document.getElementById("ai-api-key-input");
const saveSettingsBtn = document.getElementById("save-settings-btn");
const testAiKeyBtn = document.getElementById("test-ai-key-btn");
const settingsStatus = document.getElementById("settings-status");
const aiKeyStatus = document.getElementById("ai-key-status");
const aiKeyTestStatus = document.getElementById("ai-key-test-status");

function loadSettingsUI() {
  const config = getAiConfig();
  aiEnabledToggle.checked = config.enabled;
  aiProviderSelect.value = config.provider;
  aiApiKeyInput.value = config.apiKey;
  bookTitleInput.value = localStorage.getItem("page365_book_title") || "";
  updateAiKeyStatus(config);
}

function updateAiKeyStatus(config) {
  if (!config.apiKey) {
    aiKeyStatus.textContent = "";
    aiKeyStatus.classList.add("hidden");
    return;
  }
  aiKeyStatus.textContent = `ACTIVE KEY SAVED (ends in ...${config.apiKey.slice(-4)}) ✓`;
  aiKeyStatus.classList.remove("hidden");
}

function persistAiSettings() {
  const config = saveAiConfig({
    enabled: aiEnabledToggle.checked,
    provider: aiProviderSelect.value,
    apiKey: aiApiKeyInput.value,
  });
  updateAiKeyStatus(config);
  return config;
}

saveSettingsBtn.addEventListener("click", () => {
  persistAiSettings();
  settingsStatus.textContent = "SAVED ✓";
  setTimeout(() => {
    settingsStatus.textContent = "";
  }, 2000);
});

bookTitleSaveBtn.addEventListener("click", () => {
  const title = bookTitleInput.value.trim();
  if (!title) {
    bookTitleStatus.textContent = "Book title is required.";
    bookTitleStatus.classList.add("error-text");
    bookTitleInput.focus();
    return;
  }
  localStorage.setItem("page365_book_title", title);
  ["library-book-title", "recap-book-title"].forEach((id) => {
    const element = document.getElementById(id);
    if (element) element.textContent = title;
  });
  bookTitleStatus.classList.remove("error-text");
  bookTitleStatus.textContent = "BOOK TITLE SAVED ✓";
});

exportBackupBtn.addEventListener("click", async () => {
  backupStatus.classList.remove("error-text");
  backupStatus.textContent = "PREPARING BACKUP...";
  exportBackupBtn.disabled = true;
  try {
    const result = await exportBackup();
    backupStatus.textContent = `DOWNLOADED ${result.filename} ✓`;
  } catch (error) {
    backupStatus.textContent = `Could not export backup: ${error.message}`;
    backupStatus.classList.add("error-text");
  } finally {
    exportBackupBtn.disabled = false;
  }
});

importBackupBtn.addEventListener("click", () => importBackupFile.click());
importBackupFile.addEventListener("change", async () => {
  const file = importBackupFile.files?.[0];
  if (!file) return;
  if (!window.confirm("Restoring a backup replaces this device's PAGE 365 data. Continue?")) {
    importBackupFile.value = "";
    return;
  }
  backupStatus.classList.remove("error-text");
  backupStatus.textContent = "RESTORING BACKUP...";
  importBackupBtn.disabled = true;
  try {
    await importBackup(file);
    backupStatus.textContent = "BACKUP RESTORED. RELOADING...";
    window.setTimeout(() => window.location.reload(), 500);
  } catch (error) {
    backupStatus.textContent = `Could not restore backup: ${error.message}`;
    backupStatus.classList.add("error-text");
  } finally {
    importBackupBtn.disabled = false;
    importBackupFile.value = "";
  }
});

function showLegacyMigrationStatus(message, kind) {
  legacyMigrationStatus.textContent = message;
  legacyMigrationStatus.classList.toggle("error-text", kind === "warning");
}

const existingMigrationNotice = localStorage.getItem("page365_legacy_migration_notice");
if (existingMigrationNotice) showLegacyMigrationStatus(existingMigrationNotice, "info");
document.addEventListener("page365:legacy-migration", (event) => {
  showLegacyMigrationStatus(event.detail.message, event.detail.kind);
});

testAiKeyBtn.addEventListener("click", async () => {
  const config = persistAiSettings();
  aiKeyTestStatus.textContent = "";
  if (!config.apiKey) {
    aiKeyTestStatus.textContent = "Enter an API key before testing.";
    aiKeyTestStatus.classList.add("error-text");
    return;
  }

  testAiKeyBtn.disabled = true;
  aiKeyTestStatus.classList.remove("error-text");
  aiKeyTestStatus.textContent = "Testing API key...";
  try {
    const result = await apiPost("/api/ai/test", {});
    aiKeyTestStatus.textContent = `API KEY WORKS ✓ (${result.provider.toUpperCase()})`;
  } catch (err) {
    aiKeyTestStatus.classList.add("error-text");
    aiKeyTestStatus.textContent = `API key test failed: ${err.message}`;
  } finally {
    testAiKeyBtn.disabled = false;
  }
});

// Queries & Feedback (mailto:)
const queryCategoryButtons = document.querySelectorAll("#view-queries .btn-chip[data-query-cat]");
const queryMessageInput = document.getElementById("query-message-input");
const sendQueryEmailBtn = document.getElementById("send-query-email-btn");
const queryMessageStatus = document.getElementById("query-message-status");
const copyDeveloperEmailBtn = document.getElementById("copy-developer-email-btn");
const copyDeveloperEmailStatus = document.getElementById("copy-developer-email-status");
const recipient = "shaikummekulsum2712@gmail.com";
let selectedQueryCat = "BUG / PROBLEM";

queryCategoryButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    selectedQueryCat = btn.dataset.queryCat;
    queryCategoryButtons.forEach((b) => b.classList.toggle("active", b === btn));
    queryMessageStatus.textContent = "";
    queryMessageStatus.classList.remove("error-text");
  });
});

sendQueryEmailBtn.addEventListener("click", () => {
  const message = queryMessageInput.value.trim();
  if (!message) {
    queryMessageStatus.textContent = "Please enter a message before sending.";
    queryMessageStatus.classList.add("error-text");
    queryMessageInput.focus();
    return;
  }

  queryMessageStatus.textContent = "";
  queryMessageStatus.classList.remove("error-text");
  const subject = encodeURIComponent(`[PAGE 365 - ${selectedQueryCat}] User Feedback`);
  const body = encodeURIComponent(
    `${message}\n\n---\nApp: PAGE 365 v1.0.0\nBook: ${localStorage.getItem("page365_book_title") || "My Book"}`
  );
  window.location.href = `mailto:${recipient}?subject=${subject}&body=${body}`;
});

async function copyDeveloperEmail() {
  let clipboardError = null;
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(recipient);
      return;
    } catch (error) {
      clipboardError = error;
    }
  }

  const temporaryInput = document.createElement("textarea");
  temporaryInput.value = recipient;
  temporaryInput.setAttribute("readonly", "");
  temporaryInput.style.position = "fixed";
  temporaryInput.style.opacity = "0";
  document.body.appendChild(temporaryInput);
  let copied = false;
  try {
    temporaryInput.select();
    copied = document.execCommand("copy");
  } finally {
    temporaryInput.remove();
  }

  if (!copied) {
    const reason = clipboardError?.message ? ` ${clipboardError.message}` : "";
    throw new Error(`Clipboard copy is unavailable.${reason}`);
  }
}

copyDeveloperEmailBtn.addEventListener("click", async () => {
  copyDeveloperEmailStatus.classList.add("hidden");
  copyDeveloperEmailStatus.classList.remove("error-text");
  try {
    await copyDeveloperEmail();
    copyDeveloperEmailStatus.textContent = "COPIED ✓";
  } catch (error) {
    copyDeveloperEmailStatus.textContent = `Could not copy email: ${error.message}`;
    copyDeveloperEmailStatus.classList.add("error-text");
  }
  copyDeveloperEmailStatus.classList.remove("hidden");
});

// Register PWA Service Worker
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js?v=12", { scope: "./" })
    .catch((error) => {
      legacyMigrationStatus.textContent = `Offline app setup failed: ${error.message}`;
      legacyMigrationStatus.classList.add("error-text");
    });
}

loadSettingsUI();

initTodayView({
  onOnboardingComplete: () => navigateTo("today"),
  onNeedsOnboarding: () => {
    topbar.classList.add("hidden");
    Object.values(views).forEach((el) => el.classList.add("hidden"));
    views.onboarding.classList.remove("hidden");
  },
  onReady: () => {
    topbar.classList.remove("hidden");
    views.today.classList.remove("hidden");
  },
});
