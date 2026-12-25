/** Monthly calendar and reusable daily book-page renderer. */

import { apiGet, formatFullDate, openLightbox, padPage } from "./api.js?v=3";

const monthInput = document.getElementById("calendar-month-input");
const calendarHeading = document.getElementById("calendar-heading");
const calendarGrid = document.getElementById("calendar-grid");
const calendarEmpty = document.getElementById("calendar-empty");
const dayModal = document.getElementById("calendar-day-modal");
const dayPreview = document.getElementById("calendar-day-preview");
const dayPreviewHeading = document.getElementById("calendar-preview-heading");
const closeDayModalBtn = document.getElementById("calendar-modal-close");

const now = new Date();
monthInput.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

function appendWeekdayHeaders() {
  ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].forEach((dayName) => {
    const header = document.createElement("div");
    header.className = "calendar-weekday";
    header.textContent = dayName;
    calendarGrid.appendChild(header);
  });
}

function showDayPreview(entry) {
  dayPreviewHeading.textContent = `DAY PREVIEW — PAGE ${padPage(entry.page_number)}`;
  renderPageContent(dayPreview, entry);
  dayModal.classList.remove("hidden");
  closeDayModalBtn.focus();
}

function buildDayCell(dayLabel, entry) {
  if (!entry) {
    const cell = document.createElement("div");
    cell.className = "calendar-cell";
    const day = document.createElement("div");
    day.className = "calendar-cell-day";
    day.textContent = dayLabel;
    cell.appendChild(day);
    return cell;
  }

  const cell = document.createElement("button");
  cell.type = "button";
  cell.className = "calendar-cell logged";
  cell.setAttribute("aria-label", `${formatFullDate(entry.date_id)}, page ${entry.page_number}`);

  const day = document.createElement("div");
  day.className = "calendar-cell-day";
  day.textContent = dayLabel;

  const page = document.createElement("div");
  page.className = "calendar-cell-page";
  page.dataset.page = padPage(entry.page_number);
  page.textContent = `PAGE ${padPage(entry.page_number)}`;

  cell.append(day, page);
  if (entry.photos && entry.photos.length > 0) {
    const photoCount = document.createElement("div");
    photoCount.className = "calendar-cell-photo";
    photoCount.textContent = `📷 ${entry.photos.length}`;
    cell.appendChild(photoCount);
  }
  cell.addEventListener("click", () => showDayPreview(entry));
  return cell;
}

function renderCalendarGrid(entries) {
  const [year, month] = monthInput.value.split("-").map(Number);
  const monthName = new Date(year, month - 1, 1).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
  calendarHeading.textContent = `${monthName} CALENDAR`;
  calendarGrid.innerHTML = "";
  calendarEmpty.classList.toggle("hidden", entries.length > 0);

  const entryMap = new Map(entries.map((entry) => [entry.date_id, entry]));
  const startWeekday = new Date(year, month - 1, 1).getDay();
  const daysInMonth = new Date(year, month, 0).getDate();

  appendWeekdayHeaders();
  for (let index = 0; index < startWeekday; index += 1) {
    const emptyCell = document.createElement("div");
    emptyCell.className = "calendar-cell empty";
    calendarGrid.appendChild(emptyCell);
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateId = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    calendarGrid.appendChild(buildDayCell(String(day), entryMap.get(dateId)));
  }
}

export function renderPageContent(container, entry) {
  container.innerHTML = "";
  if (!entry) {
    const empty = document.createElement("p");
    empty.className = "empty-hint";
    empty.textContent = "No entry for this day.";
    container.appendChild(empty);
    return;
  }

  const meta = document.createElement("div");
  meta.className = "book-page-meta";
  const page = document.createElement("strong");
  page.textContent = `PAGE ${padPage(entry.page_number)} / 365`;
  const date = document.createElement("span");
  date.className = "subtitle";
  date.textContent = formatFullDate(entry.date_id);
  meta.append(page, date);
  container.appendChild(meta);

  if (entry.photos && entry.photos.length > 0) {
    const carousel = document.createElement("div");
    carousel.className = "photo-carousel";
    const toolbar = document.createElement("div");
    toolbar.className = "photo-carousel-toolbar";
    const navigation = document.createElement("div");
    navigation.className = "photo-carousel-nav";
    const previous = document.createElement("button");
    previous.type = "button";
    previous.className = "photo-carousel-button";
    previous.textContent = "◀";
    previous.setAttribute("aria-label", "Previous photo");
    const next = document.createElement("button");
    next.type = "button";
    next.className = "photo-carousel-button";
    next.textContent = "▶";
    next.setAttribute("aria-label", "Next photo");
    const counter = document.createElement("span");
    counter.className = "photo-carousel-counter";
    const track = document.createElement("div");
    track.className = "photo-carousel-track";
    track.setAttribute("aria-label", "Page photos");

    entry.photos.forEach((url) => {
      const slide = document.createElement("div");
      slide.className = "photo-carousel-slide";
      const image = document.createElement("img");
      image.src = url;
      image.alt = "Page photo";
      image.addEventListener("click", (event) => {
        event.stopPropagation();
        openLightbox(url);
      });
      slide.appendChild(image);
      track.appendChild(slide);
    });

    let activePhoto = 0;
    const updateCarousel = () => {
      activePhoto = Math.max(0, Math.min(entry.photos.length - 1, activePhoto));
      counter.textContent = `PHOTO ${activePhoto + 1} / ${entry.photos.length}`;
      previous.disabled = activePhoto === 0;
      next.disabled = activePhoto === entry.photos.length - 1;
    };
    const scrollToPhoto = (index) => {
      activePhoto = index;
      track.scrollTo({ left: track.clientWidth * index, behavior: "smooth" });
      updateCarousel();
    };
    previous.addEventListener("click", () => scrollToPhoto(activePhoto - 1));
    next.addEventListener("click", () => scrollToPhoto(activePhoto + 1));
    track.addEventListener("scroll", () => {
      if (!track.clientWidth) return;
      activePhoto = Math.round(track.scrollLeft / track.clientWidth);
      updateCarousel();
    });
    updateCarousel();
    navigation.append(previous, next);
    toolbar.append(navigation, counter);
    carousel.append(toolbar, track);
    container.appendChild(carousel);
  }

  const note = document.createElement("section");
  note.className = "book-note-block";
  const label = document.createElement("div");
  label.className = "book-note-label";
  label.textContent = "TODAY'S ENTRY";
  const text = document.createElement("div");
  text.textContent = entry.today_note || "(No note written)";
  note.append(label, text);
  container.appendChild(note);

  if (entry.future_note) {
    const future = document.createElement("div");
    future.className = "banner";
    const inner = document.createElement("div");
    inner.className = "banner-inner";
    inner.textContent =
      `FUTURE NOTE (${entry.future_target_date || "UNSCHEDULED"} ${entry.future_target_time || "09:00"}): ${entry.future_note}`;
    future.appendChild(inner);
    container.appendChild(future);
  }

  if (entry.habit_scores && entry.habit_scores.length > 0) {
    const habits = document.createElement("div");
    habits.className = "book-habit-pills";
    entry.habit_scores.forEach((habit) => {
      const stamp = document.createElement("span");
      stamp.className = "book-habit-pill";
      stamp.textContent = `${habit.habit_name}: ${habit.score}/5`;
      habits.appendChild(stamp);
    });
    container.appendChild(habits);
  }
}

export async function loadCalendarView() {
  if (!monthInput.value) return;
  closeDayPreview();
  const data = await apiGet(
    `/api/entries/archive?scope=month&value=${encodeURIComponent(monthInput.value)}`,
    { cache: "no-store" }
  );
  renderCalendarGrid(data.entries || []);
}

function closeDayPreview() {
  dayModal.classList.add("hidden");
}

monthInput.addEventListener("change", loadCalendarView);
closeDayModalBtn.addEventListener("click", closeDayPreview);
dayModal.addEventListener("click", (event) => {
  if (event.target === dayModal) closeDayPreview();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !dayModal.classList.contains("hidden")) {
    closeDayPreview();
  }
});
