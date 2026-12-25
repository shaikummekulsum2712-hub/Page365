/** Onboarding setup and Today's Daily Dump view. */

import {
  apiGet,
  apiPost,
  apiUpload,
  formatFullDate,
  getAiConfig,
  getAiHeaders,
  openLightbox,
  padPage,
} from "./api.js?v=3";

const REMINDER_TIME_KEY = "page365_reminder_time";
const LAST_NOTIFIED_DATE_KEY = "page365_last_notified_date";

const state = {
  todayDate: "",
  pageNumber: 1,
  draftHabits: [],
  habits: [],
  habitScores: {},
  photos: [],
  reminderTimerId: null,
  dayRefreshTimerId: null,
  callbacks: {},
};

// Onboarding DOM
const onboardingBookTitleInput = document.getElementById("onboarding-book-title");
const habitInput = document.getElementById("habit-input");
const addHabitBtn = document.getElementById("add-habit-btn");
const habitCountEl = document.getElementById("habit-count");
const onboardingHabitList = document.getElementById("onboarding-habit-list");
const reminderTimeInput = document.getElementById("reminder-time-input");
const onboardingError = document.getElementById("onboarding-error");
const startBtn = document.getElementById("start-btn");

// Today DOM
const pageTitleEl = document.getElementById("page-title");
const todayDateEl = document.getElementById("today-date");
const reminderPillEl = document.getElementById("reminder-pill");
const futureBannerEl = document.getElementById("future-banner");
const todaySavedPage = document.getElementById("today-saved-page");
const todayEditForm = document.getElementById("today-edit-form");
const todaySavedHeading = document.getElementById("today-saved-heading");
const todaySavedPhotoCard = document.getElementById("today-saved-photo-card");
const todaySavedPhotos = document.getElementById("today-saved-photos");
const todaySavedNote = document.getElementById("today-saved-note");
const todaySavedFutureSection = document.getElementById("today-saved-future-section");
const todaySavedFutureNote = document.getElementById("today-saved-future-note");
const todaySavedHabits = document.getElementById("today-saved-habits");
const todayEditPageBtn = document.getElementById("today-edit-page-btn");
const accomplishmentToast = document.getElementById("accomplishment-toast");
const photoInput = document.getElementById("photo-input");
const photoGrid = document.getElementById("photo-grid");
const todayNoteInput = document.getElementById("today-note");
const futureNoteInput = document.getElementById("future-note");
const futureDatePicker = document.getElementById("future-date-picker");
const futureTimePicker = document.getElementById("future-time-picker");
const habitRatingList = document.getElementById("habit-rating-list");
const saveBtn = document.getElementById("save-btn");
const saveStatusEl = document.getElementById("save-status");
const goalCrushedBadge = document.getElementById("goal-crushed-badge");
const chipButtons = document.querySelectorAll("#view-today .btn-chip[data-preset]");
let accomplishmentToastTimer = null;

function getClientDateId(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function getInitUrl() {
  const now = new Date();
  const clientTime = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  return `/api/init?client_date=${getClientDateId(now)}&client_time=${clientTime}`;
}

function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

function showOnboardingError(msg) {
  onboardingError.textContent = msg;
  onboardingError.classList.remove("hidden");
}

function clearOnboardingError() {
  onboardingError.textContent = "";
  onboardingError.classList.add("hidden");
}

function renderDraftHabits() {
  habitCountEl.textContent = String(state.draftHabits.length);
  onboardingHabitList.innerHTML = "";
  state.draftHabits.forEach((name, index) => {
    const li = document.createElement("li");
    li.className = "habit-draft-item";

    const span = document.createElement("span");
    span.textContent = name;

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "remove-btn";
    removeBtn.textContent = "×";
    removeBtn.addEventListener("click", () => {
      state.draftHabits.splice(index, 1);
      clearOnboardingError();
      renderDraftHabits();
    });

    li.appendChild(span);
    li.appendChild(removeBtn);
    onboardingHabitList.appendChild(li);
  });
}

function addDraftHabit() {
  const name = habitInput.value.trim();
  if (!name) return;
  if (state.draftHabits.length >= 5) {
    showOnboardingError("You can add up to 5 initial habits.");
    return;
  }
  if (state.draftHabits.some((h) => h.toLowerCase() === name.toLowerCase())) {
    showOnboardingError("That habit is already in your list.");
    return;
  }
  clearOnboardingError();
  state.draftHabits.push(name);
  habitInput.value = "";
  renderDraftHabits();
}

function renderPhotos(container = photoGrid, photos = state.photos, allowEdit = true) {
  container.innerHTML = "";
  if (photos.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-hint";
    empty.textContent = "No photos added yet.";
    container.appendChild(empty);
    return;
  }

  const carousel = document.createElement("div");
  carousel.className = "photo-carousel";
  const toolbar = document.createElement("div");
  toolbar.className = "photo-carousel-toolbar";
  const nav = document.createElement("div");
  nav.className = "photo-carousel-nav";
  const prev = document.createElement("button");
  prev.type = "button";
  prev.className = "photo-carousel-button";
  prev.textContent = "◀";
  prev.setAttribute("aria-label", "Previous photo");
  const next = document.createElement("button");
  next.type = "button";
  next.className = "photo-carousel-button";
  next.textContent = "▶";
  next.setAttribute("aria-label", "Next photo");
  const counter = document.createElement("span");
  counter.className = "photo-carousel-counter";
  const track = document.createElement("div");
  track.className = "photo-carousel-track";
  track.setAttribute("aria-label", "Today's photos");

  photos.forEach((url, index) => {
    const slide = document.createElement("div");
    slide.className = "photo-carousel-slide";

    const img = document.createElement("img");
    img.src = url;
    img.alt = "Daily memory";
    img.addEventListener("click", () => openLightbox(url));

    slide.appendChild(img);
    if (allowEdit) {
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "photo-remove";
      removeBtn.textContent = "×";
      removeBtn.addEventListener("click", () => {
        photos.splice(index, 1);
        renderPhotos(container, photos, allowEdit);
      });
      slide.appendChild(removeBtn);
    }
    track.appendChild(slide);
  });

  let activePhoto = 0;
  const updateCarousel = () => {
    activePhoto = Math.max(0, Math.min(photos.length - 1, activePhoto));
    counter.textContent = `PHOTO ${activePhoto + 1} / ${photos.length}`;
    prev.disabled = activePhoto === 0;
    next.disabled = activePhoto === photos.length - 1;
  };
  const scrollToPhoto = (index) => {
    activePhoto = index;
    track.scrollTo({ left: track.clientWidth * index, behavior: "smooth" });
    updateCarousel();
  };
  prev.addEventListener("click", () => scrollToPhoto(activePhoto - 1));
  next.addEventListener("click", () => scrollToPhoto(activePhoto + 1));
  track.addEventListener("scroll", () => {
    if (!track.clientWidth) return;
    activePhoto = Math.round(track.scrollLeft / track.clientWidth);
    updateCarousel();
  });
  updateCarousel();

  nav.append(prev, next);
  toolbar.append(nav, counter);
  carousel.append(toolbar, track);
  container.appendChild(carousel);
}

function renderHabits() {
  habitRatingList.innerHTML = "";
  if (state.habits.length === 0) {
    const p = document.createElement("p");
    p.className = "empty-hint";
    p.textContent = "No active habits. Enable or add habits from Habit Graphs & Editor.";
    habitRatingList.appendChild(p);
    return;
  }

  state.habits.forEach((habit) => {
    const row = document.createElement("div");
    row.className = "habit-row";

    const nameEl = document.createElement("span");
    nameEl.className = "habit-name";
    nameEl.textContent = habit.name;

    const btnGroup = document.createElement("div");
    btnGroup.className = "score-buttons";

    const currentScore = state.habitScores[String(habit.id)] || 0;
    for (let score = 1; score <= 5; score += 1) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "score-btn" + (currentScore === score ? " selected" : "");
      btn.textContent = String(score);
      btn.addEventListener("click", () => {
        state.habitScores[String(habit.id)] = score;
        renderHabits();
      });
      btnGroup.appendChild(btn);
    }

    row.appendChild(nameEl);
    row.appendChild(btnGroup);
    habitRatingList.appendChild(row);
  });
}

function renderSavedPage(entry) {
  todaySavedHeading.textContent =
    `PAGE ${padPage(entry.page_number)} / 365 • ${formatFullDate(entry.date_id)}`;
  todaySavedNote.textContent = entry.today_note || "(No note written)";
  todaySavedFutureSection.classList.toggle("hidden", !entry.future_note);
  if (entry.future_note) {
    const target = entry.future_target_date
      ? ` · ${formatFullDate(entry.future_target_date)} ${entry.future_target_time || ""}`
      : "";
    todaySavedFutureNote.textContent = `${entry.future_note}${target}`;
  }

  const photos = Array.isArray(entry.photos) ? entry.photos : [];
  todaySavedPhotoCard.classList.toggle("hidden", photos.length === 0);
  renderPhotos(todaySavedPhotos, photos, false);

  todaySavedHabits.innerHTML = "";
  const scores = Array.isArray(entry.habit_scores) && entry.habit_scores.length > 0
    ? entry.habit_scores
    : state.habits
      .filter((habit) => state.habitScores[String(habit.id)])
      .map((habit) => ({
        habit_name: habit.name,
        score: state.habitScores[String(habit.id)],
      }));
  if (scores.length === 0) {
    const empty = document.createElement("span");
    empty.className = "empty-hint";
    empty.textContent = "No habit scores saved.";
    todaySavedHabits.appendChild(empty);
  } else {
    scores.forEach((habit) => {
      const pill = document.createElement("span");
      pill.className = "book-habit-pill";
      pill.textContent = `${habit.habit_name}: ${habit.score}/5`;
      todaySavedHabits.appendChild(pill);
    });
  }

  todayEditForm.classList.add("hidden");
  todaySavedPage.classList.remove("hidden");
}

function showAccomplishmentToast() {
  accomplishmentToast.textContent = "★ BOOM! GOAL CRUSHED & SAVED TO ACCOMPLISHMENTS!";
  accomplishmentToast.classList.remove("hidden");
  if (accomplishmentToastTimer) clearTimeout(accomplishmentToastTimer);
  accomplishmentToastTimer = setTimeout(() => {
    accomplishmentToast.classList.add("hidden");
  }, 5000);

  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const colors = ["#FFD600", "#2CE69B", "#3B82F6", "#FF5E3A", "#A855F7"];
  for (let index = 0; index < 60; index += 1) {
    const piece = document.createElement("span");
    piece.className = "goal-confetti-piece";
    piece.setAttribute("aria-hidden", "true");
    piece.style.left = `${Math.random() * 100}vw`;
    piece.style.backgroundColor = colors[index % colors.length];
    piece.style.setProperty("--confetti-drift", `${Math.round(Math.random() * 180 - 90)}px`);
    piece.style.setProperty("--confetti-duration", `${2 + Math.random() * 1.5}s`);
    document.body.appendChild(piece);
    piece.addEventListener("animationend", () => piece.remove(), { once: true });
  }
}

function renderFutureBanner(alerts) {
  const pendingGoals = (alerts || []).filter((alert) =>
    (alert.future_note || "").trim() &&
    alert.future_target_date &&
    alert.future_target_date <= state.todayDate &&
    alert.future_status === "pending"
  );
  if (pendingGoals.length === 0) {
    futureBannerEl.classList.add("hidden");
    futureBannerEl.innerHTML = "";
    return;
  }

  futureBannerEl.innerHTML = "";
  const inner = document.createElement("div");
  inner.className = "banner-inner";

  pendingGoals.forEach((alert) => {
    const item = document.createElement("div");
    item.className = "banner-item";

    const content = document.createElement("div");
    const stamp = document.createElement("div");
    stamp.className = "banner-stamp";
    stamp.textContent = `INCOMING NOTE FROM PAGE ${padPage(alert.page_number)}`;

    const text = document.createElement("div");
    text.className = "banner-note-text";
    text.textContent = alert.future_note;

    content.appendChild(stamp);
    content.appendChild(text);

    const doneBtn = document.createElement("button");
    doneBtn.type = "button";
    doneBtn.className = "btn-mark-done";
    doneBtn.textContent = "MARK DONE ✓";
    const errorMessage = document.createElement("p");
    errorMessage.className = "error-text";
    doneBtn.addEventListener("click", async () => {
      doneBtn.disabled = true;
      doneBtn.textContent = "SAVING...";
      item.classList.add("hidden");
      const visibleItems = Array.from(inner.children).filter(
        (child) => !child.classList.contains("hidden")
      );
      if (visibleItems.length === 0) futureBannerEl.classList.add("hidden");
      try {
        await apiPost("/api/accomplishments/complete", {
          date_id: alert.date_id,
          client_date: getClientDateId(),
        });
        item.remove();
        if (inner.children.length === 0) {
          futureBannerEl.classList.add("hidden");
        }
        showAccomplishmentToast();
      } catch (error) {
        item.classList.remove("hidden");
        futureBannerEl.classList.remove("hidden");
        doneBtn.disabled = false;
        doneBtn.textContent = "MARK DONE ✓";
        errorMessage.textContent = `Could not save accomplishment: ${error.message}`;
        if (!errorMessage.isConnected) content.appendChild(errorMessage);
      }
    });

    item.appendChild(content);
    item.appendChild(doneBtn);
    inner.appendChild(item);
  });

  futureBannerEl.appendChild(inner);
  futureBannerEl.classList.remove("hidden");
}

function syncChipActiveState() {
  const val = futureDatePicker.value;
  const tomorrow = addDays(state.todayDate, 1);
  const nextWeek = addDays(state.todayDate, 7);

  chipButtons.forEach((btn) => {
    const preset = btn.dataset.preset;
    const isMatch =
      (preset === "tomorrow" && val === tomorrow) ||
      (preset === "next-week" && val === nextWeek) ||
      (preset === "none" && !val);
    btn.classList.toggle("active", isMatch);
  });
}

function requestNotificationPermission() {
  if ("Notification" in window && Notification.permission === "default") {
    Notification.requestPermission().catch(() => {});
  }
}

function startReminderWatcher() {
  if (state.reminderTimerId) clearInterval(state.reminderTimerId);

  const checkReminder = () => {
    const savedTime = localStorage.getItem(REMINDER_TIME_KEY);
    if (!savedTime || !("Notification" in window)) return;
    if (Notification.permission !== "granted") return;

    const now = new Date();
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

    if (
      `${hh}:${mm}` === savedTime &&
      localStorage.getItem(LAST_NOTIFIED_DATE_KEY) !== todayKey
    ) {
      localStorage.setItem(LAST_NOTIFIED_DATE_KEY, todayKey);
      new Notification(`PAGE ${padPage(state.pageNumber)} / 365`, {
        body: "Time for your daily dump and habit check-in.",
      });
    }
  };

  checkReminder();
  state.reminderTimerId = setInterval(checkReminder, 15000);
}

function applyTodayData(data) {
  state.todayDate = data.today_date;
  state.pageNumber = data.page_number;
  state.habits = data.habits || [];
  state.habitScores = data.habit_scores || {};

  pageTitleEl.textContent = `PAGE ${padPage(data.page_number)} / 365`;
  todayDateEl.textContent = formatFullDate(data.today_date);
  reminderPillEl.textContent = `REMINDER: ${localStorage.getItem(REMINDER_TIME_KEY) || "21:30"}`;

  renderFutureBanner(data.future_alerts);

  if (data.entry) {
    todayNoteInput.value = data.entry.today_note || "";
    futureNoteInput.value = data.entry.future_note || "";
    futureDatePicker.value = data.entry.future_target_date || "";
    futureTimePicker.value = data.entry.future_target_time || "09:00";
    state.photos = Array.isArray(data.entry.photos) ? data.entry.photos : [];
  } else {
    todayNoteInput.value = "";
    futureNoteInput.value = "";
    futureDatePicker.value = "";
    futureTimePicker.value = "09:00";
    state.photos = [];
  }

  renderPhotos();
  renderHabits();
  syncChipActiveState();
  saveStatusEl.textContent = "";
  saveStatusEl.classList.remove("stamped");
  if (goalCrushedBadge) goalCrushedBadge.classList.add("hidden");
  if (data.entry) {
    renderSavedPage(data.entry);
  } else {
    todaySavedPage.classList.add("hidden");
    todayEditForm.classList.remove("hidden");
  }
}

export async function refreshTodayView() {
  const data = await apiGet(getInitUrl(), { cache: "no-store" });
  if (!data.needs_onboarding) {
    applyTodayData(data);
  } else {
    state.todayDate = data.today_date;
    state.pageNumber = data.page_number;
  }
  return data;
}

function scheduleLocalDayRefresh() {
  if (state.dayRefreshTimerId) clearTimeout(state.dayRefreshTimerId);
  const now = new Date();
  const nextMidnight = new Date(now);
  nextMidnight.setHours(24, 0, 0, 250);
  state.dayRefreshTimerId = setTimeout(async () => {
    try {
      await refreshTodayView();
    } catch (err) {
      console.error(err);
    } finally {
      scheduleLocalDayRefresh();
    }
  }, nextMidnight.getTime() - now.getTime());
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && state.todayDate) {
    if (getClientDateId() !== state.todayDate) {
      refreshTodayView().catch((err) => console.error(err));
    }
    scheduleLocalDayRefresh();
  }
});

export async function initTodayView(callbacks = {}) {
  state.callbacks = callbacks;
  const data = await apiGet(getInitUrl(), { cache: "no-store" });

  if (data.needs_onboarding) {
    state.todayDate = data.today_date;
    state.pageNumber = data.page_number;
    onboardingBookTitleInput.value = localStorage.getItem("page365_book_title") || "";
    const savedTime = localStorage.getItem(REMINDER_TIME_KEY);
    if (savedTime) reminderTimeInput.value = savedTime;
    renderDraftHabits();
    callbacks.onNeedsOnboarding?.();
  } else {
    applyTodayData(data);
    requestNotificationPermission();
    startReminderWatcher();
    callbacks.onReady?.();
  }
  scheduleLocalDayRefresh();
}

addHabitBtn.addEventListener("click", addDraftHabit);
habitInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    addDraftHabit();
  }
});

startBtn.addEventListener("click", async () => {
  const bookTitle = onboardingBookTitleInput.value.trim();
  if (!bookTitle) {
    showOnboardingError("Please name your book before starting.");
    onboardingBookTitleInput.focus();
    return;
  }
  if (state.draftHabits.length < 2 || state.draftHabits.length > 5) {
    showOnboardingError("Please add between 2 and 5 habits to start.");
    return;
  }
  const reminderTime = reminderTimeInput.value;
  if (!reminderTime) {
    showOnboardingError("Please pick a daily reminder time.");
    return;
  }

  clearOnboardingError();
  localStorage.setItem("page365_book_title", bookTitle);
  localStorage.setItem(REMINDER_TIME_KEY, reminderTime);
  requestNotificationPermission();

  await apiPost("/api/habits/update", {
    action: "add",
    names: state.draftHabits,
  });

  startReminderWatcher();
  state.callbacks.onOnboardingComplete?.();
});

photoInput.addEventListener("change", async () => {
  const files = Array.from(photoInput.files || []);
  if (files.length === 0) return;

  const data = await apiUpload("/api/upload", files);
  state.photos = state.photos.concat(data.urls || []);
  renderPhotos();
  photoInput.value = "";
});

chipButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    const preset = btn.dataset.preset;
    if (preset === "tomorrow") {
      futureDatePicker.value = addDays(state.todayDate, 1);
    } else if (preset === "next-week") {
      futureDatePicker.value = addDays(state.todayDate, 7);
    } else {
      futureDatePicker.value = "";
    }
    syncChipActiveState();
  });
});

futureDatePicker.addEventListener("change", syncChipActiveState);

todayEditPageBtn.addEventListener("click", () => {
  todaySavedPage.classList.add("hidden");
  todayEditForm.classList.remove("hidden");
});

saveBtn.addEventListener("click", async () => {
  saveStatusEl.classList.remove("stamped");
  saveStatusEl.textContent = "SAVING...";
  try {
    const savedEntry = await apiPost("/api/entry", {
      client_date: getClientDateId(),
      today_note: todayNoteInput.value,
      future_note: futureNoteInput.value,
      future_target_date: futureDatePicker.value || null,
      future_target_time: futureTimePicker.value || "09:00",
      photos: state.photos,
      habit_scores: state.habitScores,
    });
    state.todayDate = savedEntry.date_id;
    state.pageNumber = savedEntry.page_number;
    pageTitleEl.textContent = `PAGE ${padPage(savedEntry.page_number)} / 365`;
    todayDateEl.textContent = formatFullDate(savedEntry.date_id);
    saveStatusEl.textContent = "SAVED TO BOOK ✓";
    saveStatusEl.classList.add("stamped");
    renderSavedPage(savedEntry);

    const aiConfig = getAiConfig();
    const aiHeaders = getAiHeaders();
    if (aiConfig.enabled && aiHeaders["X-User-Api-Key"] && todayNoteInput.value.trim()) {
      try {
        const result = await apiPost("/api/ai/check-entry", {
          date_id: savedEntry.date_id,
          today_note: todayNoteInput.value,
        });
        if (result.crushed && goalCrushedBadge) {
          goalCrushedBadge.textContent = result.win_summary
            ? `★ GOAL CRUSHED — ${result.win_summary}`
            : "★ GOAL CRUSHED";
          goalCrushedBadge.classList.remove("hidden");
        }
      } catch (err) {
        console.error(err);
      }
    }
  } catch (err) {
    console.error(err);
    saveStatusEl.textContent = "ERROR SAVING PAGE";
  }
});
