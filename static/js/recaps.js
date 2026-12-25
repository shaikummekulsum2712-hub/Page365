/** Dedicated Weekly & Monthly Recaps screen with custom categories & optional BYOK AI Wrap. */

import { apiGet, apiPost, getAiConfig } from "./api.js?v=3";

const scopeButtons = document.querySelectorAll("#view-recaps .btn-chip[data-recap-scope]");
const weekInput = document.getElementById("recap-week-input");
const monthInput = document.getElementById("recap-month-input");
const prevBtn = document.getElementById("recap-prev-btn");
const nextBtn = document.getElementById("recap-next-btn");

const periodHeading = document.getElementById("recap-period-heading");
const recapBookTitle = document.getElementById("recap-book-title");
const daysLoggedEl = document.getElementById("recap-days-logged");
const topHabitEl = document.getElementById("recap-top-habit");
const habitPillsEl = document.getElementById("recap-habit-pills");

const aiCardEl = document.getElementById("recap-ai-card");
const generateAiBtn = document.getElementById("generate-ai-wrap-btn");
const aiCardHeading = document.getElementById("recap-ai-heading");
const aiOutputEl = document.getElementById("ai-wrap-output");

const newCategoryInput = document.getElementById("new-category-input");
const addCategoryBtn = document.getElementById("add-category-btn");
const categoriesListEl = document.getElementById("recap-categories-list");
const saveRecapBtn = document.getElementById("save-recap-btn");
const recapStatusEl = document.getElementById("recap-status");
const recapArchiveListEl = document.getElementById("recap-archive-list");
const recapModeToggle = document.getElementById("recap-mode-toggle");
const recapViewEl = document.getElementById("view-recaps");
let readCardMode = false;

function getCurrentIsoWeek(d) {
  const dt = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((dt - yearStart) / 86400000 + 1) / 7);
  return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

function shiftIsoWeek(weekVal, delta) {
  const [yStr, wStr] = weekVal.split("-W");
  const simple = new Date(Date.UTC(Number(yStr), 0, 1 + (Number(wStr) - 1) * 7));
  const dow = simple.getUTCDay();
  const monday = new Date(simple);
  if (dow <= 4) monday.setUTCDate(simple.getUTCDate() - simple.getUTCDay() + 1);
  else monday.setUTCDate(simple.getUTCDate() + 8 - simple.getUTCDay());
  monday.setUTCDate(monday.getUTCDate() + delta * 7);
  return getCurrentIsoWeek(monday);
}

function shiftMonth(monthVal, delta) {
  const [y, m] = monthVal.split("-").map(Number);
  const dt = new Date(y, m - 1 + delta, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
}

const now = new Date();
weekInput.value = getCurrentIsoWeek(now);
monthInput.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

let currentScope = "week";
let categories = [];
let answers = {};

function getPeriodValue() {
  return currentScope === "week" ? weekInput.value : monthInput.value;
}

function renderAiWrap(wrapData) {
  if (!wrapData) {
    aiOutputEl.innerHTML = `<p class="empty-hint">Click "✨ GENERATE AI WRAP" to summarize this period's notes and wins.</p>`;
    return;
  }

  let parsed = wrapData;
  if (typeof wrapData === "string") {
    try {
      parsed = JSON.parse(wrapData);
    } catch {
      aiOutputEl.textContent = wrapData;
      return;
    }
  }

  aiOutputEl.innerHTML = "";
  const bullets = parsed.bullets || [];
  if (bullets.length > 0) {
    const ul = document.createElement("ul");
    bullets.forEach((b) => {
      const li = document.createElement("li");
      li.textContent = b;
      ul.appendChild(li);
    });
    aiOutputEl.appendChild(ul);
  }

  const wins = parsed.wins || [];
  if (wins.length > 0) {
    wins.forEach((w) => {
      const pill = document.createElement("span");
      pill.className = "ai-win-pill";
      pill.textContent = `GOAL CRUSHED ★ ${w}`;
      aiOutputEl.appendChild(pill);
    });
  }
}

function renderCategories() {
  categoriesListEl.innerHTML = "";
  if (categories.length === 0) {
    categoriesListEl.innerHTML = `<p class="empty-hint">No categories yet. Add one above!</p>`;
    return;
  }

  categories.forEach((cat) => {
    const card = document.createElement("div");
    card.className = "recap-cat-card";

    const hdr = document.createElement("div");
    hdr.className = "recap-cat-header";

    const title = document.createElement("span");
    title.className = "recap-cat-title";
    title.textContent = cat.title;

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "recap-cat-delete";
    delBtn.textContent = "DELETE ×";
    delBtn.title = "Remove category";
    delBtn.addEventListener("click", async () => {
      await apiPost("/api/recaps/categories", { action: "delete", id: cat.id });
      await loadRecapsView();
    });

    hdr.appendChild(title);
    hdr.appendChild(delBtn);

    if (readCardMode) {
      const readContent = document.createElement("div");
      readContent.className = "recap-cat-read-answer";
      readContent.textContent = answers[String(cat.id)] || "(No entry written.)";
      card.append(hdr, readContent);
      categoriesListEl.appendChild(card);
      return;
    }

    const textarea = document.createElement("textarea");
    textarea.className = "recap-cat-answer";
    textarea.dataset.categoryId = String(cat.id);
    textarea.rows = 3;
    textarea.placeholder = `Write your ${cat.title.toLowerCase()}...`;
    textarea.value = answers[String(cat.id)] || "";
    textarea.addEventListener("input", () => {
      answers[String(cat.id)] = textarea.value;
    });

    card.appendChild(hdr);
    card.appendChild(textarea);
    categoriesListEl.appendChild(card);
  });
}

function recapPreview(summary) {
  const answers = Object.values(summary.answers || {}).filter(
    (answer) => typeof answer === "string" && answer.trim()
  );
  if (answers.length) return answers.join(" · ").slice(0, 180);
  if (summary.reflection) return summary.reflection.slice(0, 180);
  if (summary.ai_wrap) {
    try {
      const wrap = typeof summary.ai_wrap === "string"
        ? JSON.parse(summary.ai_wrap)
        : summary.ai_wrap;
      return [...(wrap.bullets || []), ...(wrap.wins || [])].join(" · ").slice(0, 180);
    } catch {
      return String(summary.ai_wrap).slice(0, 180);
    }
  }
  return "No written notes in this recap.";
}

async function openArchivedRecap(periodId, scope) {
  currentScope = scope;
  scopeButtons.forEach((button) => button.classList.toggle("active", button.dataset.recapScope === scope));
  weekInput.classList.toggle("hidden", scope !== "week");
  monthInput.classList.toggle("hidden", scope !== "month");
  if (scope === "week") weekInput.value = periodId;
  else monthInput.value = periodId;
  readCardMode = false;
  recapViewEl.classList.remove("read-card-mode");
  recapModeToggle.textContent = "READ CARD MODE";
  await loadRecapsView();
}

function renderRecapArchive(summaries) {
  recapArchiveListEl.innerHTML = "";
  if (!summaries.length) {
    recapArchiveListEl.innerHTML = `<p class="empty-hint">No saved recaps yet.</p>`;
    return;
  }

  summaries.forEach((summary) => {
    const card = document.createElement("article");
    card.className = "recap-archive-item";
    card.tabIndex = 0;
    card.setAttribute("role", "button");

    const title = document.createElement("h3");
    title.textContent = `${summary.scope.toUpperCase()} RECAP — ${summary.period_id}`;
    const preview = document.createElement("p");
    preview.className = "recap-archive-preview";
    preview.textContent = recapPreview(summary);
    const savedAt = document.createElement("span");
    savedAt.className = "recap-archive-date";
    savedAt.textContent = summary.updated_at
      ? `SAVED ${new Date(summary.updated_at * 1000).toLocaleString()}`
      : "SAVED";
    const action = document.createElement("button");
    action.type = "button";
    action.className = "btn-secondary recap-archive-action";
    action.textContent = "VIEW / EDIT →";
    action.addEventListener("click", (event) => {
      event.stopPropagation();
      openArchivedRecap(summary.period_id, summary.scope);
    });

    card.append(title, preview, savedAt, action);
    card.addEventListener("click", () => openArchivedRecap(summary.period_id, summary.scope));
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openArchivedRecap(summary.period_id, summary.scope);
      }
    });
    recapArchiveListEl.appendChild(card);
  });
}

export async function loadRecapsView() {
  const value = getPeriodValue();
  if (!value) return;
  recapBookTitle.textContent = localStorage.getItem("page365_book_title") || "My Book";

  const aiConfig = getAiConfig();
  aiCardEl.classList.remove("hidden");
  aiCardHeading.textContent =
    currentScope === "week" ? "✨ AI WEEKLY WRAP" : "✨ AI MONTHLY WRAP";
  generateAiBtn.textContent = aiConfig.enabled && aiConfig.apiKey
    ? "✨ GENERATE AI WRAP"
    : aiConfig.apiKey
      ? "ENABLE AI IN SETTINGS TO UNLOCK →"
      : "SET API KEY TO UNLOCK AI WRAP →";

  const data = await apiGet(
    `/api/summary/${encodeURIComponent(value)}?scope=${currentScope}`,
    { cache: "no-store" }
  );
  const archive = await apiGet(`/api/summaries/all?type=${currentScope}`, {
    cache: "no-store",
  });

  periodHeading.textContent =
    currentScope === "week"
      ? `Weekly Stats — ${data.period_id} (${data.start_date} to ${data.end_date})`
      : `Monthly Stats — ${data.period_id}`;

  daysLoggedEl.textContent = `${data.stats.days_logged} / ${data.stats.total_days}`;
  topHabitEl.textContent = data.stats.top_habit
    ? `${data.stats.top_habit.name} (${data.stats.top_habit.avg_score}/5)`
    : "—";

  habitPillsEl.innerHTML = "";
  (data.stats.habit_averages || []).forEach((h) => {
    const pill = document.createElement("span");
    pill.className = "book-habit-pill";
    pill.textContent = `${h.name}: ${h.avg_score !== null ? `${h.avg_score}/5` : "—"}`;
    habitPillsEl.appendChild(pill);
  });

  categories = data.categories || [];
  answers = data.answers || {};
  recapStatusEl.textContent = "";
  recapStatusEl.classList.remove("stamped");

  renderCategories();
  renderAiWrap(data.ai_wrap);
  renderRecapArchive(archive.summaries || []);
  recapViewEl.classList.toggle("read-card-mode", readCardMode);
}

scopeButtons.forEach((btn) => {
  btn.addEventListener("click", async () => {
    currentScope = btn.dataset.recapScope;
    scopeButtons.forEach((b) => b.classList.toggle("active", b === btn));
    weekInput.classList.toggle("hidden", currentScope !== "week");
    monthInput.classList.toggle("hidden", currentScope !== "month");
    await loadRecapsView();
  });
});

prevBtn.addEventListener("click", async () => {
  if (currentScope === "week") weekInput.value = shiftIsoWeek(weekInput.value, -1);
  else monthInput.value = shiftMonth(monthInput.value, -1);
  await loadRecapsView();
});

nextBtn.addEventListener("click", async () => {
  if (currentScope === "week") weekInput.value = shiftIsoWeek(weekInput.value, 1);
  else monthInput.value = shiftMonth(monthInput.value, 1);
  await loadRecapsView();
});

weekInput.addEventListener("change", loadRecapsView);
monthInput.addEventListener("change", loadRecapsView);

addCategoryBtn.addEventListener("click", async () => {
  const title = newCategoryInput.value.trim();
  if (!title) return;
  await apiPost("/api/recaps/categories", { action: "add", title });
  newCategoryInput.value = "";
  await loadRecapsView();
});

saveRecapBtn.addEventListener("click", async () => {
  const value = getPeriodValue();
  if (!value) return;
  answers = {};
  categoriesListEl.querySelectorAll("textarea[data-category-id]").forEach((textarea) => {
    answers[textarea.dataset.categoryId] = textarea.value;
  });
  recapStatusEl.classList.remove("stamped");
  recapStatusEl.textContent = "SAVING...";
  await apiPost("/api/summary", {
    period_id: value,
    scope: currentScope,
    answers,
  });
  const savedAt = new Date().toLocaleString();
  recapStatusEl.textContent = `SAVED TO ${value} ARCHIVE ✓ · ${savedAt}`;
  recapStatusEl.classList.add("stamped");
  const archive = await apiGet(`/api/summaries/all?type=${currentScope}`, {
    cache: "no-store",
  });
  renderRecapArchive(archive.summaries || []);
});

generateAiBtn.addEventListener("click", async () => {
  const aiConfig = getAiConfig();
  if (!aiConfig.enabled || !aiConfig.apiKey) {
    document.querySelector('.drawer-link[data-route="settings"]')?.click();
    return;
  }

  aiOutputEl.innerHTML = `<p class="empty-hint">Generating AI wrap...</p>`;
  try {
    const data = await apiPost("/api/ai/recap", {
      scope: currentScope,
      value: getPeriodValue(),
    });
    renderAiWrap(data);
  } catch (err) {
    console.error(err);
    aiOutputEl.textContent = `Could not generate AI wrap: ${err.message}`;
  }
});

recapModeToggle.addEventListener("click", () => {
  readCardMode = !readCardMode;
  recapViewEl.classList.toggle("read-card-mode", readCardMode);
  recapModeToggle.textContent = readCardMode ? "EDIT MODE" : "READ CARD MODE";
  renderCategories();
});
