/** Local IndexedDB data access, BYOK AI, dates, and photo helpers for PAGE 365. */

const DB_NAME = "Page365LocalDB";
const DB_VERSION = 1;
const STORE_NAMES = ["entries", "habits", "habit_logs", "recap_categories", "period_summaries"];
const DEFAULT_RECAP_CATEGORIES = [
  { id: 1, title: "BIG WINS", sort_order: 1, is_active: 1 },
  { id: 2, title: "LESSONS LEARNED", sort_order: 2, is_active: 1 },
  { id: 3, title: "NEXT FOCUS", sort_order: 3, is_active: 1 },
];
const DEFAULT_HABIT_COLORS = ["#FFD600", "#2CE69B", "#3B82F6", "#FF5E3A", "#A855F7"];
const AI_CONFIG_KEY = "page365_ai_config";
const LEGACY_MIGRATION_KEY = "page365_legacy_migration_v1";
const LEGACY_MIGRATION_NOTICE_KEY = "page365_legacy_migration_notice";
const BOOK_TITLE_KEY = "page365_book_title";
const REMINDER_TIME_KEY = "page365_reminder_time";
const AI_PROVIDERS = ["gemini", "openai", "groq"];

let databasePromise = null;
let categorySeedPromise = null;
let legacyMigrationPromise = null;

function openDatabase() {
  if (!("indexedDB" in window)) {
    return Promise.reject(new Error("IndexedDB is unavailable in this browser."));
  }
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains("entries")) {
          database.createObjectStore("entries", { keyPath: "date_id" });
        }
        if (!database.objectStoreNames.contains("habits")) {
          database.createObjectStore("habits", { keyPath: "id", autoIncrement: true });
        }
        if (!database.objectStoreNames.contains("habit_logs")) {
          database.createObjectStore("habit_logs", { keyPath: ["date_id", "habit_id"] });
        }
        if (!database.objectStoreNames.contains("recap_categories")) {
          database.createObjectStore("recap_categories", { keyPath: "id", autoIncrement: true });
        }
        if (!database.objectStoreNames.contains("period_summaries")) {
          database.createObjectStore("period_summaries", { keyPath: "period_id" });
        }
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => {
          database.close();
          databasePromise = null;
        };
        resolve(database);
      };
      request.onerror = () => {
        reject(request.error || new Error("Could not open PAGE 365 local storage."));
      };
      request.onblocked = () => {
        reject(new Error("PAGE 365 storage is blocked by another open tab. Close other tabs and retry."));
      };
    }).catch((error) => {
      databasePromise = null;
      throw error;
    });
  }
  return databasePromise;
}

function runTransaction(database, storeNames, mode, execute) {
  return new Promise((resolve, reject) => {
    let transaction;
    const state = {};
    try {
      transaction = database.transaction(storeNames, mode);
    } catch (error) {
      reject(error);
      return;
    }
    transaction.oncomplete = () => resolve(state.result);
    transaction.onerror = () => {
      reject(transaction.error || new Error("PAGE 365 local storage transaction failed."));
    };
    transaction.onabort = () => {
      reject(transaction.error || new Error("PAGE 365 local storage transaction was aborted."));
    };
    try {
      execute(transaction, state);
    } catch (error) {
      transaction.abort();
      reject(error);
    }
  });
}

function readStore(storeName, key) {
  return openDatabase().then((database) => new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, "readonly");
    const store = transaction.objectStore(storeName);
    const request = key === undefined ? store.getAll() : store.get(key);
    let result;
    request.onsuccess = () => {
      result = request.result;
    };
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => {
      reject(transaction.error || new Error(`Could not read ${storeName} from local storage.`));
    };
    transaction.onabort = () => {
      reject(transaction.error || new Error(`Reading ${storeName} was aborted.`));
    };
  }));
}

function reportLegacyMigration(message, kind = "info") {
  localStorage.setItem(LEGACY_MIGRATION_NOTICE_KEY, message);
  document.dispatchEvent(
    new CustomEvent("page365:legacy-migration", { detail: { message, kind } })
  );
}

async function seedDefaultCategories(database) {
  if (!categorySeedPromise) {
    categorySeedPromise = runTransaction(
      database,
      ["recap_categories"],
      "readwrite",
      (transaction) => {
        const store = transaction.objectStore("recap_categories");
        const request = store.getAll();
        request.onsuccess = () => {
          if (request.result.length === 0) {
            DEFAULT_RECAP_CATEGORIES.forEach((category) => store.put(category));
          }
        };
      }
    ).catch((error) => {
      categorySeedPromise = null;
      throw error;
    });
  }
  return categorySeedPromise;
}

async function fetchLegacyJson(path, signal) {
  const response = await fetch(path, { cache: "no-store", signal });
  if (!response.ok) {
    throw new Error(`Legacy data request failed (${response.status}): ${path}`);
  }
  return response.json();
}

async function optionalLegacyJson(path, signal) {
  try {
    return await fetchLegacyJson(path, signal);
  } catch (error) {
    console.warn(`Skipping optional legacy data from ${path}: ${error.message}`);
    return null;
  }
}

async function localizeLegacyPhoto(photoUrl, signal) {
  if (typeof photoUrl !== "string" || photoUrl.startsWith("data:")) return photoUrl;
  const url = new URL(photoUrl, window.location.href);
  if (url.origin !== window.location.origin) {
    throw new Error("A legacy photo points to another website and was not imported.");
  }
  const response = await fetch(url.href, { cache: "no-store", signal });
  if (!response.ok) {
    throw new Error(`Could not import a legacy photo (${response.status}).`);
  }
  return compressImage(await response.blob());
}

async function migrateLegacyData(database) {
  if (localStorage.getItem(LEGACY_MIGRATION_KEY) === "complete") return;
  const [entries, habits, summaries] = await Promise.all([
    readStore("entries"),
    readStore("habits"),
    readStore("period_summaries"),
  ]);
  if (entries.length || habits.length || summaries.length) {
    localStorage.setItem(LEGACY_MIGRATION_KEY, "complete");
    reportLegacyMigration("Existing PAGE 365 local data was kept; no server migration was needed.");
    return;
  }
  if (!navigator.onLine) {
    reportLegacyMigration("Offline mode is ready. Legacy server data can be imported when online.", "warning");
    return;
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 15000);
  try {
    const legacyHabits = await fetchLegacyJson("/api/habits/all", controller.signal);
    const currentYear = new Date().getFullYear();
    const years = [];
    for (let year = Math.max(2000, currentYear - 15); year <= currentYear; year += 1) {
      years.push(year);
    }
    const yearArchives = await Promise.all(
      years.map((year) =>
        fetchLegacyJson(
          `/api/entries/archive?scope=year&value=${year}`,
          controller.signal
        )
      )
    );
    const currentWeek = isoWeekValue(localDateId());
    const [weekSummaries, monthSummaries, categorySummary, accomplishments] = await Promise.all([
      optionalLegacyJson("/api/summaries/all?type=week", controller.signal),
      optionalLegacyJson("/api/summaries/all?type=month", controller.signal),
      optionalLegacyJson(`/api/summary/${encodeURIComponent(currentWeek)}?scope=week`, controller.signal),
      optionalLegacyJson("/api/accomplishments", controller.signal),
    ]);

    const completedByDate = new Map(
      (accomplishments?.accomplishments || []).map((item) => [item.date_id, item])
    );
    const entriesByDate = new Map();
    yearArchives.forEach((archive) => {
      (archive.entries || []).forEach((entry) => entriesByDate.set(entry.date_id, entry));
    });
    let photoImportFailures = 0;
    for (const entry of entriesByDate.values()) {
      const photos = Array.isArray(entry.photos) ? entry.photos : [];
      const localizedPhotos = [];
      for (const photo of photos) {
        try {
          localizedPhotos.push(await localizeLegacyPhoto(photo, controller.signal));
        } catch (error) {
          photoImportFailures += 1;
          console.warn("A legacy photo could not be copied to this device.", error);
          localizedPhotos.push(photo);
        }
      }
      entry.photos = localizedPhotos;
      const completed = completedByDate.get(entry.date_id);
      entry.future_status = completed ? "completed" : "pending";
      entry.future_completed_at = completed?.future_completed_at || null;
      entry.future_target_time = entry.future_target_time || "09:00";
    }

    const migratedSummaries = [
      ...(weekSummaries?.summaries || []),
      ...(monthSummaries?.summaries || []),
    ];
    const categories = categorySummary?.categories?.length
      ? categorySummary.categories
      : DEFAULT_RECAP_CATEGORIES;
    const logRows = [];
    entriesByDate.forEach((entry) => {
      (entry.habit_scores || []).forEach((score) => {
        logRows.push({
          date_id: entry.date_id,
          habit_id: Number(score.habit_id),
          score: Number(score.score),
        });
      });
    });

    await runTransaction(database, STORE_NAMES, "readwrite", (transaction) => {
      STORE_NAMES.forEach((storeName) => transaction.objectStore(storeName).clear());
      (legacyHabits.habits || []).forEach((habit) => {
        transaction.objectStore("habits").put({
          ...habit,
          id: Number(habit.id),
          is_active: Number(habit.is_active),
          color_hex: habit.color_hex || DEFAULT_HABIT_COLORS[0],
        });
      });
      entriesByDate.forEach((entry) => {
        const { habit_scores: _habitScores, ...storedEntry } = entry;
        transaction.objectStore("entries").put(storedEntry);
      });
      logRows.forEach((row) => transaction.objectStore("habit_logs").put(row));
      categories.forEach((category) => {
        transaction.objectStore("recap_categories").put({
          ...category,
          id: Number(category.id),
          is_active: 1,
        });
      });
      migratedSummaries.forEach((summary) => {
        transaction.objectStore("period_summaries").put({
          period_id: summary.period_id,
          scope: summary.scope,
          reflection: summary.reflection || "",
          answers: summary.answers || {},
          ai_wrap: summary.ai_wrap || null,
          updated_at: summary.updated_at || Math.floor(Date.now() / 1000),
        });
      });
    });

    localStorage.setItem(LEGACY_MIGRATION_KEY, "complete");
    const migratedEntryCount = entriesByDate.size;
    const photoNotice = photoImportFailures
      ? ` ${photoImportFailures} photo(s) could not be copied.`
      : "";
    reportLegacyMigration(
      `Imported ${migratedEntryCount} legacy page(s) into this device.${photoNotice}`,
      photoImportFailures ? "warning" : "success"
    );
  } catch (error) {
    const message = error.name === "AbortError"
      ? "Legacy migration timed out; PAGE 365 is ready for local use."
      : `Legacy server data was not imported: ${error.message}`;
    reportLegacyMigration(message, "warning");
  } finally {
    window.clearTimeout(timeout);
  }
}

async function ensureLocalDatabase() {
  const database = await openDatabase();
  await seedDefaultCategories(database);
  if (!legacyMigrationPromise) {
    legacyMigrationPromise = migrateLegacyData(database);
  }
  await legacyMigrationPromise;
  return database;
}

function requestLocalApiDate(value, name) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${name} must use YYYY-MM-DD.`);
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error(`${name} is not a valid calendar date.`);
  }
  return value;
}

function localDateId(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function pageNumberForDate(dateId) {
  const [year, month, day] = dateId.split("-").map(Number);
  return Math.floor((Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / 86400000) + 1;
}

function isoWeekValue(dateId) {
  const date = new Date(`${dateId}T00:00:00Z`);
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const year = date.getUTCFullYear();
  const yearStart = Date.UTC(year, 0, 1);
  const week = Math.ceil(((date.getTime() - yearStart) / 86400000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

function resolveDateBounds(scope, value) {
  if (scope === "week") {
    const match = /^(\d{4})-W(\d{2})$/.exec(value);
    if (!match) throw new Error("Week value must use YYYY-Www.");
    const year = Number(match[1]);
    const week = Number(match[2]);
    if (week < 1 || week > 53) throw new Error("Week number is out of range.");
    const jan4 = new Date(Date.UTC(year, 0, 4));
    const jan4Weekday = jan4.getUTCDay() || 7;
    const monday = new Date(jan4);
    monday.setUTCDate(jan4.getUTCDate() - jan4Weekday + 1 + (week - 1) * 7);
    const start = monday.toISOString().slice(0, 10);
    if (isoWeekValue(start) !== value) throw new Error("That ISO week does not exist.");
    const sunday = new Date(monday);
    sunday.setUTCDate(sunday.getUTCDate() + 6);
    return { start_date: start, end_date: sunday.toISOString().slice(0, 10), total_days: 7 };
  }
  if (scope === "month") {
    const match = /^(\d{4})-(\d{2})$/.exec(value);
    if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) {
      throw new Error("Month value must use YYYY-MM.");
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const start = `${match[1]}-${match[2]}-01`;
    const end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    const total = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return { start_date: start, end_date: end, total_days: total };
  }
  if (scope === "year") {
    if (!/^\d{4}$/.test(value)) throw new Error("Year value must use YYYY.");
    const year = Number(value);
    const total = new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1 ? 366 : 365;
    return {
      start_date: `${value}-01-01`,
      end_date: `${value}-12-31`,
      total_days: total,
    };
  }
  throw new Error(`Unsupported archive scope: ${scope}`);
}

function roundScore(value) {
  return Math.round(value * 100) / 100;
}

async function entryWithHabitScores(entry, logs, habits) {
  const habitsById = new Map(habits.map((habit) => [Number(habit.id), habit]));
  return {
    ...entry,
    photos: Array.isArray(entry.photos) ? entry.photos : [],
    habit_scores: logs
      .filter((log) => log.date_id === entry.date_id)
      .sort((a, b) => Number(a.habit_id) - Number(b.habit_id))
      .map((log) => ({
        habit_id: Number(log.habit_id),
        habit_name: habitsById.get(Number(log.habit_id))?.name || "Habit",
        score: Number(log.score),
      })),
  };
}

async function getEntryWithHabitScores(dateId) {
  const [entry, logs, habits] = await Promise.all([
    readStore("entries", dateId),
    readStore("habit_logs"),
    readStore("habits"),
  ]);
  return entry ? entryWithHabitScores(entry, logs, habits) : null;
}

async function getArchiveEntries(scope, value) {
  const bounds = resolveDateBounds(scope, value);
  const [allEntries, logs, habits] = await Promise.all([
    readStore("entries"),
    readStore("habit_logs"),
    readStore("habits"),
  ]);
  const entries = allEntries
    .filter((entry) => entry.date_id >= bounds.start_date && entry.date_id <= bounds.end_date)
    .sort((a, b) => Number(a.page_number) - Number(b.page_number));
  const withScores = await Promise.all(
    entries.map((entry) => entryWithHabitScores(entry, logs, habits))
  );
  return {
    scope,
    value,
    ...bounds,
    entries: withScores,
  };
}

async function calculatePeriodStats(bounds) {
  const [entries, habits, logs] = await Promise.all([
    readStore("entries"),
    readStore("habits"),
    readStore("habit_logs"),
  ]);
  const activeHabits = habits
    .filter((habit) => Number(habit.is_active) === 1)
    .sort((a, b) => Number(a.id) - Number(b.id));
  const habitAverages = activeHabits.map((habit) => {
    const scores = logs
      .filter((log) =>
        Number(log.habit_id) === Number(habit.id) &&
        log.date_id >= bounds.start_date &&
        log.date_id <= bounds.end_date
      )
      .map((log) => Number(log.score));
    return {
      habit_id: Number(habit.id),
      name: habit.name,
      avg_score: scores.length ? roundScore(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null,
    };
  });
  const scored = habitAverages.filter((habit) => habit.avg_score !== null);
  const topHabit = scored.reduce(
    (top, habit) => (!top || habit.avg_score > top.avg_score ? habit : top),
    null
  );
  return {
    days_logged: entries.filter(
      (entry) => entry.date_id >= bounds.start_date && entry.date_id <= bounds.end_date
    ).length,
    total_days: bounds.total_days,
    top_habit: topHabit,
    habit_averages: habitAverages,
  };
}

async function getSummary(periodId, requestedScope) {
  const summary = await readStore("period_summaries", periodId);
  const scope = requestedScope || summary?.scope ||
    (periodId.includes("-W") ? "week" : periodId.length === 7 ? "month" : "year");
  const bounds = resolveDateBounds(scope, periodId);
  let categories = (await readStore("recap_categories"))
    .filter((category) => Number(category.is_active) === 1)
    .sort((a, b) => Number(a.sort_order) - Number(b.sort_order) || Number(a.id) - Number(b.id));
  if (categories.length === 0) {
    const allCategories = await readStore("recap_categories");
    const nextId = allCategories.reduce((highest, category) => Math.max(highest, Number(category.id) || 0), 0) + 1;
    categories = DEFAULT_RECAP_CATEGORIES.map((category, index) => ({
      ...category,
      id: nextId + index,
    }));
    await runTransaction(await openDatabase(), ["recap_categories"], "readwrite", (transaction) => {
      categories.forEach((category) => transaction.objectStore("recap_categories").put(category));
    });
  }
  return {
    period_id: periodId,
    scope,
    ...bounds,
    categories,
    answers: summary?.answers || {},
    reflection: summary?.reflection || "",
    ai_wrap: summary?.ai_wrap ?? null,
    updated_at: summary?.updated_at ?? null,
    stats: await calculatePeriodStats(bounds),
  };
}

async function getSavedSummaries(type) {
  const summaries = (await readStore("period_summaries"))
    .filter((summary) => summary.scope === type)
    .sort((a, b) =>
      Number(b.updated_at || 0) - Number(a.updated_at || 0) ||
      String(b.period_id).localeCompare(String(a.period_id))
    )
    .map((summary) => ({
      ...summary,
      answers: summary.answers || {},
      reflection: summary.reflection || "",
      ai_wrap: summary.ai_wrap ?? null,
    }));
  return { summaries };
}

async function getInitState(url) {
  const todayDate = requestLocalApiDate(
    url.searchParams.get("client_date") || localDateId(),
    "client_date"
  );
  const currentTime = url.searchParams.get("client_time") || localTime();
  const [allHabits, allEntries, allLogs] = await Promise.all([
    readStore("habits"),
    readStore("entries"),
    readStore("habit_logs"),
  ]);
  const habits = allHabits
    .filter((habit) => Number(habit.is_active) === 1)
    .sort((a, b) => Number(a.id) - Number(b.id))
    .map(({ id, name, is_active }) => ({ id: Number(id), name, is_active: Number(is_active) }));
  const entry = await getEntryWithHabitScores(todayDate);
  const futureAlerts = allEntries
    .filter((item) =>
      (item.future_note || "").trim() &&
      item.future_target_date &&
      item.future_target_date <= todayDate &&
      (item.future_status || "pending") === "pending"
    )
    .sort((a, b) => a.date_id.localeCompare(b.date_id))
    .map((item) => ({
      date_id: item.date_id,
      page_number: item.page_number,
      future_note: item.future_note,
      future_target_date: item.future_target_date,
      future_status: item.future_status || "pending",
    }));
  const habitScores = {};
  allLogs
    .filter((log) => log.date_id === todayDate)
    .forEach((log) => {
      habitScores[String(log.habit_id)] = Number(log.score);
    });
  return {
    needs_onboarding: allHabits.length === 0,
    today_date: todayDate,
    current_time: currentTime,
    page_number: pageNumberForDate(todayDate),
    entry,
    future_alerts: futureAlerts,
    habits,
    habit_scores: habitScores,
  };
}

function localTime() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

function parsePath(url) {
  const summaryMatch = /^\/api\/summary\/(.+)$/.exec(url.pathname);
  if (summaryMatch) {
    return { resource: "summary", periodId: decodeURIComponent(summaryMatch[1]) };
  }
  return { resource: url.pathname };
}

export async function apiGet(path, _options = {}) {
  await ensureLocalDatabase();
  const url = new URL(path, window.location.href);
  const route = parsePath(url);

  if (route.resource === "/api/init") return getInitState(url);
  if (route.resource === "/api/habits/all") {
    const habits = (await readStore("habits")).sort((a, b) => Number(a.id) - Number(b.id));
    return { habits };
  }
  if (route.resource === "/api/habits/graph") {
    const habitId = Number(url.searchParams.get("habit_id"));
    const range = url.searchParams.get("range") || "daily";
    const [habits, logs] = await Promise.all([readStore("habits"), readStore("habit_logs")]);
    const habit = habits.find((item) => Number(item.id) === habitId);
    if (!habit) throw new Error("Habit was not found.");
    const scores = logs
      .filter((log) => Number(log.habit_id) === habitId)
      .sort((a, b) => a.date_id.localeCompare(b.date_id));
    if (range === "daily") {
      return {
        name: habit.name,
        color_hex: habit.color_hex || DEFAULT_HABIT_COLORS[0],
        labels: scores.map((log) => log.date_id),
        values: scores.map((log) => Number(log.score)),
      };
    }
    if (range !== "weekly" && range !== "monthly") throw new Error("Unsupported habit graph range.");
    const buckets = new Map();
    scores.forEach((log) => {
      const label = range === "weekly" ? isoWeekValue(log.date_id) : log.date_id.slice(0, 7);
      const bucket = buckets.get(label) || [];
      bucket.push(Number(log.score));
      buckets.set(label, bucket);
    });
    const labels = [...buckets.keys()].sort();
    return {
      name: habit.name,
      color_hex: habit.color_hex || DEFAULT_HABIT_COLORS[0],
      labels,
      values: labels.map((label) => {
        const bucket = buckets.get(label);
        return roundScore(bucket.reduce((sum, score) => sum + score, 0) / bucket.length);
      }),
    };
  }
  if (route.resource === "/api/entries/archive") {
    const scope = url.searchParams.get("scope");
    const value = url.searchParams.get("value");
    if (!scope || !value) throw new Error("Archive scope and value are required.");
    return getArchiveEntries(scope, value);
  }
  if (route.resource === "summary") {
    const type = url.searchParams.get("scope") || "week";
    return getSummary(route.periodId, type);
  }
  if (route.resource === "/api/summary") {
    const type = url.searchParams.get("scope") || "week";
    const value = url.searchParams.get("value") || "";
    return getSummary(value, type);
  }
  if (route.resource === "/api/summaries/all") {
    const type = url.searchParams.get("type");
    if (type !== "week" && type !== "month") throw new Error("Recap type must be week or month.");
    return getSavedSummaries(type);
  }
  if (route.resource === "/api/accomplishments") {
    const accomplishments = (await readStore("entries"))
      .filter((entry) =>
        entry.future_status === "completed" && (entry.future_note || "").trim()
      )
      .sort((a, b) =>
        String(b.future_completed_at || "").localeCompare(String(a.future_completed_at || "")) ||
        b.date_id.localeCompare(a.date_id)
      )
      .map((entry) => ({
        date_id: entry.date_id,
        page_number: entry.page_number,
        future_note: entry.future_note,
        future_target_date: entry.future_target_date,
        future_completed_at: entry.future_completed_at,
      }));
    return { accomplishments };
  }
  if (route.resource === "/api/search") {
    const page = Number(url.searchParams.get("page"));
    const results = (await readStore("entries"))
      .filter((entry) => Number(entry.page_number) === page)
      .sort((a, b) => b.date_id.localeCompare(a.date_id));
    return { results };
  }
  throw new Error(`Unsupported local data request: ${path}`);
}

function normalizeHabitScoreMap(scores) {
  return Object.entries(scores || {}).reduce((normalized, [id, score]) => {
    const habitId = Number(id);
    const value = Number(score);
    if (Number.isInteger(habitId) && Number.isInteger(value) && value >= 1 && value <= 5) {
      normalized[String(habitId)] = value;
    }
    return normalized;
  }, {});
}

async function saveEntry(body) {
  const dateId = requestLocalApiDate(
    body.client_date || body.date_id || localDateId(),
    body.client_date ? "client_date" : "date_id"
  );
  const [existing, habits] = await Promise.all([
    readStore("entries", dateId),
    readStore("habits"),
  ]);
  const futureNote = typeof body.future_note === "string" ? body.future_note : "";
  const futureTargetDate = typeof body.future_target_date === "string" && body.future_target_date
    ? requestLocalApiDate(body.future_target_date, "future_target_date")
    : null;
  const futureTargetTime = typeof body.future_target_time === "string" && body.future_target_time
    ? body.future_target_time
    : "09:00";
  const futureGoalChanged = existing && (
    existing.future_note !== futureNote ||
    existing.future_target_date !== futureTargetDate ||
    existing.future_target_time !== futureTargetTime
  );
  const entry = {
    date_id: dateId,
    page_number: pageNumberForDate(dateId),
    month_id: dateId.slice(0, 7),
    year_id: dateId.slice(0, 4),
    today_note: typeof body.today_note === "string" ? body.today_note : "",
    future_note: futureNote,
    future_target_date: futureTargetDate,
    future_target_time: futureTargetTime,
    future_status: futureGoalChanged ? "pending" : (existing?.future_status || "pending"),
    future_completed_at: futureGoalChanged ? null : (existing?.future_completed_at || null),
    photos: Array.isArray(body.photos) ? body.photos : [],
    updated_at: Math.floor(Date.now() / 1000),
  };
  const scores = normalizeHabitScoreMap(body.habit_scores);
  const logs = Object.entries(scores).map(([habitId, score]) => ({
    date_id: dateId,
    habit_id: Number(habitId),
    score,
  }));

  await runTransaction(await openDatabase(), ["entries", "habit_logs"], "readwrite", (transaction) => {
    transaction.objectStore("entries").put(entry);
    const logStore = transaction.objectStore("habit_logs");
    const oldLogs = logStore.getAll();
    oldLogs.onsuccess = () => {
      oldLogs.result
        .filter((log) => log.date_id === dateId)
        .forEach((log) => logStore.delete([log.date_id, Number(log.habit_id)]));
      logs.forEach((log) => logStore.put(log));
    };
  });

  const habitNames = new Map(habits.map((habit) => [Number(habit.id), habit.name]));
  return {
    status: "ok",
    ...entry,
    habit_scores: logs.map((log) => ({
      habit_id: log.habit_id,
      habit_name: habitNames.get(log.habit_id) || "Habit",
      score: log.score,
    })),
  };
}

function normalizeHabitColor(value) {
  if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value)) {
    throw new Error("Habit color must be a 6-digit hex value.");
  }
  return value.toUpperCase();
}

async function updateHabits(body) {
  const allHabits = (await readStore("habits")).sort((a, b) => Number(a.id) - Number(b.id));
  if (body.action === "add") {
    const names = [...(Array.isArray(body.names) ? body.names : []), body.name]
      .filter((name) => typeof name === "string")
      .map((name) => name.trim())
      .filter(Boolean);
    if (!names.length) throw new Error("Habit name is required.");
    const firstId = allHabits.reduce((highest, habit) => Math.max(highest, Number(habit.id) || 0), 0) + 1;
    const created = names.map((name, index) => ({
      id: firstId + index,
      name,
      is_active: 1,
      color_hex: body.color_hex
        ? normalizeHabitColor(body.color_hex)
        : DEFAULT_HABIT_COLORS[(firstId + index - 1) % DEFAULT_HABIT_COLORS.length],
    }));
    await runTransaction(await openDatabase(), ["habits"], "readwrite", (transaction) => {
      created.forEach((habit) => transaction.objectStore("habits").put(habit));
    });
    return { status: "ok", habits: created };
  }

  const habit = allHabits.find((item) => Number(item.id) === Number(body.id));
  if (!habit) throw new Error("Habit was not found.");
  if (body.action === "rename" || body.action === "edit") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) throw new Error("Habit name is required.");
    habit.name = name;
  }
  if (body.action === "edit" || body.action === "set_color") {
    habit.color_hex = normalizeHabitColor(body.color_hex);
  }
  if (body.action === "toggle") {
    habit.is_active = body.is_active === undefined
      ? (Number(habit.is_active) === 1 ? 0 : 1)
      : (Number(body.is_active) ? 1 : 0);
  }
  if (!["rename", "edit", "set_color", "toggle"].includes(body.action)) {
    throw new Error("Unsupported habit action.");
  }
  await runTransaction(await openDatabase(), ["habits"], "readwrite", (transaction) => {
    transaction.objectStore("habits").put(habit);
  });
  if (body.action === "edit") {
    return { status: "ok", name: habit.name, color_hex: habit.color_hex };
  }
  if (body.action === "set_color") return { status: "ok", color_hex: habit.color_hex };
  return { status: "ok" };
}

async function completeAccomplishment(body) {
  const dateId = requestLocalApiDate(body.date_id, "date_id");
  const today = requestLocalApiDate(body.client_date || localDateId(), "client_date");
  const entry = await readStore("entries", dateId);
  if (!entry) throw new Error("Future note was not found.");
  if (!(entry.future_note || "").trim()) throw new Error("This entry has no future goal to complete.");
  if (!entry.future_target_date || entry.future_target_date > today) {
    throw new Error("This future goal is not due yet.");
  }
  if (entry.future_status !== "completed") {
    entry.future_status = "completed";
    entry.future_completed_at = new Date().toISOString();
    await runTransaction(await openDatabase(), ["entries"], "readwrite", (transaction) => {
      transaction.objectStore("entries").put(entry);
    });
  }
  return {
    status: "ok",
    accomplishment: {
      date_id: entry.date_id,
      page_number: entry.page_number,
      future_note: entry.future_note,
      future_target_date: entry.future_target_date,
      future_status: entry.future_status,
      future_completed_at: entry.future_completed_at,
    },
  };
}

async function saveSummary(body) {
  if (!body.period_id || !["week", "month", "year"].includes(body.scope)) {
    throw new Error("A valid recap period and scope are required.");
  }
  const periodId = String(body.period_id).trim();
  const existing = await readStore("period_summaries", periodId);
  const summary = {
    period_id: periodId,
    scope: body.scope,
    reflection: body.reflection ?? existing?.reflection ?? "",
    answers: body.answers ?? existing?.answers ?? {},
    ai_wrap: body.ai_wrap ?? existing?.ai_wrap ?? null,
    updated_at: Math.floor(Date.now() / 1000),
  };
  await runTransaction(await openDatabase(), ["period_summaries"], "readwrite", (transaction) => {
    transaction.objectStore("period_summaries").put(summary);
  });
  return { status: "ok", period_id: periodId, updated_at: summary.updated_at };
}

async function manageRecapCategories(body) {
  const categories = await readStore("recap_categories");
  if (body.action === "add") {
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title) throw new Error("Category title is required.");
    const id = categories.reduce((highest, category) => Math.max(highest, Number(category.id) || 0), 0) + 1;
    const sortOrder = categories.reduce((highest, category) => Math.max(highest, Number(category.sort_order) || 0), 0) + 1;
    const category = { id, title, sort_order: sortOrder, is_active: 1 };
    await runTransaction(await openDatabase(), ["recap_categories"], "readwrite", (transaction) => {
      transaction.objectStore("recap_categories").put(category);
    });
    return { status: "ok", category: { id, title } };
  }
  if (body.action === "delete") {
    const category = categories.find((item) => Number(item.id) === Number(body.id));
    if (category) {
      category.is_active = 0;
      await runTransaction(await openDatabase(), ["recap_categories"], "readwrite", (transaction) => {
        transaction.objectStore("recap_categories").put(category);
      });
    }
    return { status: "ok" };
  }
  throw new Error("Unsupported category action.");
}

export async function apiPost(path, body = {}, _options = {}) {
  await ensureLocalDatabase();
  const url = new URL(path, window.location.href);
  if (url.pathname === "/api/entry") return saveEntry(body);
  if (url.pathname === "/api/habits/update") return updateHabits(body);
  if (url.pathname === "/api/accomplishments/complete") return completeAccomplishment(body);
  if (url.pathname === "/api/summary" || url.pathname === "/api/recaps/save") {
    return saveSummary(body);
  }
  if (url.pathname === "/api/recaps/categories") return manageRecapCategories(body);
  if (url.pathname === "/api/ai/check-entry") return checkEntryAi(body);
  if (url.pathname === "/api/ai/recap") return generateRecapAi(body);
  if (url.pathname === "/api/ai/test" || url.pathname === "/api/ai/test-key") {
    return testAiKey(body);
  }
  throw new Error(`Unsupported local data update: ${path}`);
}

export async function uploadPhotos(files) {
  const list = Array.from(files || []);
  const urls = [];
  for (const file of list) {
    if (!file.type || !file.type.startsWith("image/")) {
      throw new Error(`${file.name || "Selected file"} is not an image.`);
    }
    urls.push(await compressImage(file));
  }
  return { urls };
}

export async function apiUpload(pathOrFiles, maybeFiles) {
  const files = maybeFiles === undefined ? pathOrFiles : maybeFiles;
  return uploadPhotos(files);
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error || new Error("Could not read the compressed photo."));
    reader.readAsDataURL(blob);
  });
}

function loadBlobImage(blob) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Could not decode the selected photo."));
    };
    image.src = objectUrl;
  });
}

async function compressImage(blob) {
  let source;
  let bitmap = null;
  if (typeof createImageBitmap === "function") {
    try {
      bitmap = await createImageBitmap(blob);
      source = bitmap;
    } catch {
      source = await loadBlobImage(blob);
    }
  } else {
    source = await loadBlobImage(blob);
  }
  const scale = Math.min(1, 1080 / source.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  const context = canvas.getContext("2d");
  if (!context) {
    bitmap?.close();
    throw new Error("This browser could not create a photo canvas.");
  }
  context.fillStyle = "#FFFFFF";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  bitmap?.close();
  const compressed = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (result) => result ? resolve(result) : reject(new Error("Could not compress the selected photo.")),
      "image/jpeg",
      0.8
    );
  });
  return blobToDataUrl(compressed);
}

function readAiConfig() {
  const raw = localStorage.getItem(AI_CONFIG_KEY);
  if (raw !== null) {
    try {
      const config = JSON.parse(raw);
      return {
        enabled: config?.enabled === true,
        provider: AI_PROVIDERS.includes(config?.provider) ? config.provider : "gemini",
        apiKey: typeof config?.apiKey === "string" ? config.apiKey.trim() : "",
      };
    } catch (error) {
      console.error("Could not read PAGE 365 AI settings.", error);
      return { enabled: false, provider: "gemini", apiKey: "" };
    }
  }
  const provider = localStorage.getItem("page365_ai_provider") || "gemini";
  const config = {
    enabled: localStorage.getItem("page365_ai_enabled") === "true",
    provider: AI_PROVIDERS.includes(provider) ? provider : "gemini",
    apiKey: (localStorage.getItem("page365_ai_key") || "").trim(),
  };
  if (config.enabled || config.apiKey) localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(config));
  localStorage.removeItem("page365_ai_enabled");
  localStorage.removeItem("page365_ai_provider");
  localStorage.removeItem("page365_ai_key");
  return config;
}

export function getAiConfig() {
  return readAiConfig();
}

export function saveAiConfig(config) {
  const normalized = {
    enabled: config.enabled === true,
    provider: AI_PROVIDERS.includes(config.provider) ? config.provider : "gemini",
    apiKey: typeof config.apiKey === "string" ? config.apiKey.trim() : "",
  };
  localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(normalized));
  return normalized;
}

export function getAiHeaders() {
  const config = getAiConfig();
  if (!config.apiKey) return {};
  return {
    "X-User-Api-Key": config.apiKey,
    "X-Ai-Provider": config.provider,
  };
}

async function callAiProvider(prompt, config) {
  if (!config.apiKey) throw new Error("Save an API key in Settings before using AI.");
  if (!config.enabled) throw new Error("Enable AI Features in Settings before using AI.");

  const callOpenAiCompatible = async (provider) => {
    const endpoint = provider === "openai"
      ? "https://api.openai.com/v1/chat/completions"
      : "https://api.groq.com/openai/v1/chat/completions";
    const model = provider === "openai" ? "gpt-4o-mini" : "llama-3.3-70b-versatile";
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: prompt }],
        response_format: { type: "json_object" },
      }),
    });
    if (!response.ok) throw await aiHttpError(response);
    const payload = await response.json();
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new Error(`${provider} returned an empty response.`);
    return content;
  };

  const callGeminiModel = async (model) => {
    const endpoint =
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json" },
      }),
    });
    if (!response.ok) throw await aiHttpError(response);
    const payload = await response.json();
    const content = payload.candidates?.[0]?.content?.parts
      ?.map((part) => part.text || "")
      .join("");
    if (typeof content !== "string" || !content) throw new Error("Gemini returned an empty response.");
    return content;
  };

  try {
    if (config.provider === "gemini") {
      try {
        return await callGeminiModel("gemini-2.5-flash");
      } catch (error) {
        if (error.status !== 404) throw error;
        return callGeminiModel("gemini-2.0-flash");
      }
    }
    return await callOpenAiCompatible(config.provider);
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error(`Could not connect to ${config.provider}. Check your internet connection and provider CORS access.`);
    }
    throw error;
  }
}

async function aiHttpError(response) {
  const responseText = await response.text().catch(() => "");
  let detail = responseText;
  try {
    const body = JSON.parse(responseText);
    detail = body.error?.message || body.error || body.detail || "";
    if (typeof detail !== "string") detail = JSON.stringify(detail);
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
  }
  const config = getAiConfig();
  if (config.apiKey) detail = detail.replaceAll(config.apiKey, "[REDACTED]");
  const error = new Error(`${response.status} ${response.statusText}${detail ? `: ${detail}` : ""}`);
  error.status = response.status;
  return error;
}

function parseAiJson(raw) {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(cleaned);
  } catch (error) {
    throw new Error(`The AI provider did not return valid JSON: ${error.message}`);
  }
}

async function checkEntryAi(body) {
  const config = getAiConfig();
  if (!config.enabled || !config.apiKey || !String(body.today_note || "").trim()) {
    return { crushed: false };
  }
  const entries = (await readStore("entries"))
    .filter((entry) =>
      entry.date_id < body.date_id &&
      (entry.future_note || "").trim()
    )
    .sort((a, b) => b.date_id.localeCompare(a.date_id))
    .slice(0, 10);
  if (!entries.length) return { crushed: false };

  const goals = entries.map((entry) =>
    `- Page ${entry.page_number} (${entry.date_id}): ${entry.future_note}`
  ).join("\n");
  const prompt = [
    "You are a concise journal assistant. Compare Today's Note against the user's recent Future Notes.",
    'Return ONLY JSON: {"crushed": boolean, "matched_page": number|null, "win_summary": string}.',
    `Recent Future Notes:\n${goals}`,
    `Today's Note:\n${body.today_note}`,
  ].join("\n\n");
  const result = parseAiJson(await callAiProvider(prompt, config));
  return {
    crushed: Boolean(result.crushed),
    matched_page: result.matched_page ?? null,
    win_summary: typeof result.win_summary === "string" ? result.win_summary : "",
  };
}

async function generateRecapAi(body) {
  const config = getAiConfig();
  const value = String(body.value || "").trim();
  const scope = body.scope;
  if (!["week", "month"].includes(scope)) throw new Error("AI recap scope must be week or month.");
  if (!value) throw new Error("AI recap period is required.");
  const bounds = resolveDateBounds(scope, value);
  const [archive, habits, logs] = await Promise.all([
    getArchiveEntries(scope, value),
    readStore("habits"),
    readStore("habit_logs"),
  ]);
  const notes = archive.entries
    .filter((entry) => (entry.today_note || "").trim())
    .map((entry) => `Page ${entry.page_number} (${entry.date_id}): ${entry.today_note}`)
    .join("\n") || "(No notes written)";
  const habitsText = habits
    .filter((habit) => Number(habit.is_active) === 1)
    .map((habit) => {
      const scores = logs
        .filter((log) =>
          Number(log.habit_id) === Number(habit.id) &&
          log.date_id >= bounds.start_date &&
          log.date_id <= bounds.end_date
        )
        .map((log) => Number(log.score));
      if (!scores.length) return null;
      const average = roundScore(scores.reduce((sum, score) => sum + score, 0) / scores.length);
      return `${habit.name}: ${average}/5`;
    })
    .filter(Boolean)
    .join(", ") || "None";
  const prompt = [
    `Summarize this ${scope} (${value}) journal.`,
    'Return ONLY JSON: {"bullets": ["...", "...", "..."], "wins": ["..."]}.',
    `Habit Averages: ${habitsText}`,
    `Journal Notes:\n${notes}`,
  ].join("\n\n");
  const parsed = parseAiJson(await callAiProvider(prompt, config));
  const result = {
    bullets: Array.isArray(parsed.bullets) ? parsed.bullets.slice(0, 3) : [],
    wins: Array.isArray(parsed.wins) ? parsed.wins : [],
  };
  const existing = await readStore("period_summaries", value);
  await runTransaction(await openDatabase(), ["period_summaries"], "readwrite", (transaction) => {
    transaction.objectStore("period_summaries").put({
      period_id: value,
      scope,
      reflection: existing?.reflection || "",
      answers: existing?.answers || {},
      ai_wrap: JSON.stringify(result),
      updated_at: Math.floor(Date.now() / 1000),
    });
  });
  return result;
}

async function testAiKey() {
  const config = getAiConfig();
  if (!config.apiKey) throw new Error("Save an API key before testing it.");
  const testConfig = { ...config, enabled: true };
  const response = parseAiJson(
    await callAiProvider('Return only this JSON object: {"ok": true}.', testConfig)
  );
  if (response.ok !== true) throw new Error("Provider returned an invalid test response.");
  return { status: "ok", provider: config.provider };
}

export async function exportBackup() {
  const database = await ensureLocalDatabase();
  const records = {};
  await runTransaction(database, STORE_NAMES, "readonly", (transaction, state) => {
    const remaining = new Set(STORE_NAMES);
    STORE_NAMES.forEach((storeName) => {
      const request = transaction.objectStore(storeName).getAll();
      request.onsuccess = () => {
        records[storeName] = request.result;
        remaining.delete(storeName);
        if (remaining.size === 0) state.result = records;
      };
    });
  });
  const backup = {
    format: "PAGE365_BACKUP",
    version: 1,
    exported_at: new Date().toISOString(),
    metadata: {
      book_title: localStorage.getItem(BOOK_TITLE_KEY) || "My Book",
      reminder_time: localStorage.getItem(REMINDER_TIME_KEY) || "21:30",
    },
    stores: records,
  };
  const blob = new Blob([JSON.stringify(backup)], { type: "application/json" });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = "page365-backup.json";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  return { status: "ok", filename: "page365-backup.json" };
}

function validateBackup(backup) {
  if (!backup || backup.format !== "PAGE365_BACKUP" || backup.version !== 1 || !backup.stores) {
    throw new Error("This is not a supported PAGE 365 backup file.");
  }
  const normalized = {};
  STORE_NAMES.forEach((storeName) => {
    const records = backup.stores[storeName];
    if (!Array.isArray(records)) throw new Error(`Backup is missing the ${storeName} data.`);
    normalized[storeName] = records;
  });
  const requiredKeys = {
    entries: ["date_id"],
    habits: ["id", "name"],
    habit_logs: ["date_id", "habit_id", "score"],
    recap_categories: ["id", "title"],
    period_summaries: ["period_id", "scope"],
  };
  Object.entries(requiredKeys).forEach(([storeName, fields]) => {
    normalized[storeName].forEach((record) => {
      if (!record || fields.some((field) => record[field] === undefined || record[field] === null)) {
        throw new Error(`Backup contains an invalid ${storeName} record.`);
      }
    });
  });
  return normalized;
}

export async function importBackup(file) {
  if (!file || typeof file.text !== "function") throw new Error("Choose a PAGE 365 backup JSON file.");
  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch (error) {
    throw new Error(`Could not read backup JSON: ${error.message}`);
  }
  const stores = validateBackup(parsed);
  const database = await openDatabase();
  await runTransaction(database, STORE_NAMES, "readwrite", (transaction) => {
    STORE_NAMES.forEach((storeName) => {
      const store = transaction.objectStore(storeName);
      store.clear();
      stores[storeName].forEach((record) => store.put(record));
    });
  });
  const title = parsed.metadata?.book_title;
  if (typeof title === "string" && title.trim()) {
    localStorage.setItem(BOOK_TITLE_KEY, title.trim());
  }
  const reminderTime = parsed.metadata?.reminder_time;
  if (typeof reminderTime === "string" && /^\d{2}:\d{2}$/.test(reminderTime)) {
    localStorage.setItem(REMINDER_TIME_KEY, reminderTime);
  }
  localStorage.setItem(LEGACY_MIGRATION_KEY, "complete");
  localStorage.setItem(LEGACY_MIGRATION_NOTICE_KEY, "Backup restored successfully.");
  return { status: "ok" };
}

export function padPage(num) {
  return String(num).padStart(3, "0");
}

export function formatFullDate(dateId) {
  const [year, month, day] = dateId.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date
    .toLocaleDateString("en-US", {
      weekday: "long",
      month: "short",
      day: "numeric",
      year: "numeric",
    })
    .toUpperCase();
}

const lightbox = document.getElementById("photo-lightbox");
const lightboxImg = document.getElementById("lightbox-img");
const lightboxCloseBtn = document.getElementById("lightbox-close-btn");

export function openLightbox(url) {
  if (!lightbox || !lightboxImg) return;
  lightboxImg.src = url;
  lightbox.classList.remove("hidden");
}

function closeLightbox() {
  if (!lightbox || !lightboxImg) return;
  lightbox.classList.add("hidden");
  lightboxImg.src = "";
}

if (lightbox && lightboxCloseBtn) {
  lightboxCloseBtn.addEventListener("click", closeLightbox);
  lightbox.addEventListener("click", (event) => {
    if (event.target === lightbox) closeLightbox();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !lightbox.classList.contains("hidden")) {
      closeLightbox();
    }
  });
}
