/** Monthly bookshelf, chapter contents, and immersive daily reader. */

import { apiGet, apiPost, padPage } from "./api.js?v=3";
import { renderPageContent } from "./books.js?v=4";

const shelfStage = document.getElementById("library-shelf-stage");
const contentsStage = document.getElementById("library-contents-stage");
const readingStage = document.getElementById("library-reading-stage");
const bookshelf = document.getElementById("library-bookshelf");
const yearLabel = document.getElementById("library-year-label");
const bookTitleLabel = document.getElementById("library-book-title");
const contentsTitle = document.getElementById("library-contents-title");
const chaptersList = document.getElementById("library-chapters");
const chapterTitle = document.getElementById("library-chapter-title");
const readerPosition = document.getElementById("library-reader-position");
const bookStage = document.getElementById("library-book-stage");
const activePage = document.getElementById("library-active-page");
const underPage = document.getElementById("library-under-page");
const pageFinder = document.getElementById("library-page-finder-popover");
const pageFinderInput = document.getElementById("library-page-finder-input");
const pageFinderStatus = document.getElementById("library-page-finder-status");
const previousPageButton = document.createElement("button");
const leafIndicator = document.createElement("span");
const nextPageButton = document.createElement("button");

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const SPINE_COLORS = ["#FFD54A", "#A8DADC", "#FF8A65", "#B8E0C2", "#CDB4DB", "#F4A6A6"];
let selectedYear = new Date().getFullYear();
let entriesByDate = new Map();
let selectedMonth = 0;
let readerDates = [];
let readerIndex = 0;
let isTurningPage = false;

readerPosition.classList.add("library-page-turn-bar");
readerPosition.setAttribute("role", "group");
readerPosition.setAttribute("aria-label", "Book page navigation");
previousPageButton.type = "button";
previousPageButton.className = "library-page-turn-button";
previousPageButton.textContent = "◀ PREV";
nextPageButton.type = "button";
nextPageButton.className = "library-page-turn-button";
nextPageButton.textContent = "NEXT ▶";
leafIndicator.className = "library-leaf-indicator";
readerPosition.replaceChildren(previousPageButton, leafIndicator, nextPageButton);

function dateId(year, monthIndex, day) {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function monthEntryCount(monthIndex) {
  const prefix = `${selectedYear}-${String(monthIndex + 1).padStart(2, "0")}-`;
  return [...entriesByDate.keys()].filter((id) => id.startsWith(prefix)).length;
}

function showStage(stage) {
  shelfStage.classList.toggle("hidden", stage !== shelfStage);
  contentsStage.classList.toggle("hidden", stage !== contentsStage);
  readingStage.classList.toggle("hidden", stage !== readingStage);
  document.querySelector(".library-page-finder-wrap").classList.toggle("hidden", stage !== readingStage);
}

function renderShelf() {
  yearLabel.textContent = selectedYear;
  bookTitleLabel.textContent = localStorage.getItem("page365_book_title") || "My Book";
  bookshelf.innerHTML = "";
  MONTHS.forEach((monthName, monthIndex) => {
    const daysInMonth = new Date(selectedYear, monthIndex + 1, 0).getDate();
    const loggedCount = monthEntryCount(monthIndex);
    const book = document.createElement("button");
    book.type = "button";
    book.className = "library-month-book";
    book.style.setProperty("--book-spine-color", SPINE_COLORS[monthIndex % SPINE_COLORS.length]);
    book.setAttribute("aria-label", `Open ${monthName} ${selectedYear}, ${loggedCount} pages logged`);

    const spine = document.createElement("span");
    spine.className = "library-book-spine";
    const name = document.createElement("span");
    name.className = "library-book-month";
    name.textContent = monthName.toUpperCase();
    const year = document.createElement("span");
    year.className = "library-book-year";
    year.textContent = String(selectedYear);
    const badge = document.createElement("span");
    badge.className = "library-book-badge";
    badge.textContent = `${loggedCount} / ${daysInMonth} PAGES`;
    book.append(spine, name, year, badge);
    book.addEventListener("click", () => openMonthContents(monthIndex));
    bookshelf.appendChild(book);
  });
}

function openMonthContents(monthIndex) {
  selectedMonth = monthIndex;
  contentsTitle.textContent = `${MONTHS[monthIndex].toUpperCase()} ${selectedYear}`;
  chaptersList.innerHTML = "";
  const daysInMonth = new Date(selectedYear, monthIndex + 1, 0).getDate();
  const chapterCount = Math.ceil(daysInMonth / 7);

  for (let chapterIndex = 0; chapterIndex < chapterCount; chapterIndex += 1) {
    const firstDay = chapterIndex * 7 + 1;
    const lastDay = Math.min(firstDay + 6, daysInMonth);
    const chapterEntries = [];
    for (let day = firstDay; day <= lastDay; day += 1) {
      const entry = entriesByDate.get(dateId(selectedYear, monthIndex, day));
      if (entry) chapterEntries.push(entry);
    }

    const chapter = document.createElement("button");
    chapter.type = "button";
    chapter.className = "library-chapter-card";
    const title = document.createElement("strong");
    title.textContent =
      `CHAPTER ${String(chapterIndex + 1).padStart(2, "0")} • ${MONTHS[monthIndex].slice(0, 3).toUpperCase()} ${String(firstDay).padStart(2, "0")}–${String(lastDay).padStart(2, "0")}`;
    const count = document.createElement("span");
    count.textContent = `${chapterEntries.length} / ${lastDay - firstDay + 1} DAYS LOGGED`;
    chapter.append(title, count);
    chapter.addEventListener("click", () => {
      const dates = [];
      for (let day = firstDay; day <= lastDay; day += 1) dates.push(dateId(selectedYear, monthIndex, day));
      openReader(dates, chapterIndex, null);
    });
    chaptersList.appendChild(chapter);
  }
  showStage(contentsStage);
}

function makeReaderEntry(id) {
  const saved = entriesByDate.get(id);
  if (saved) return saved;
  const [year, month, day] = id.split("-").map(Number);
  return {
    date_id: id,
    page_number: Math.floor(
      (Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / 86400000
    ) + 1,
    today_note: "",
    future_note: "",
    photos: [],
    habit_scores: [],
  };
}

function renderReaderPages() {
  const id = readerDates[readerIndex];
  const entry = makeReaderEntry(id);
  renderPageContent(activePage, entry);
  if (!entriesByDate.has(id)) {
    activePage.querySelector(".book-note-block")?.remove();
    renderUnwrittenPage(activePage, id);
  }
  const neighborIndex = readerIndex < readerDates.length - 1 ? readerIndex + 1 : readerIndex - 1;
  if (neighborIndex >= 0) {
    renderPageContent(underPage, makeReaderEntry(readerDates[neighborIndex]));
  } else {
    underPage.innerHTML = "";
  }
  leafIndicator.textContent = `LEAF ${readerIndex + 1} OF ${readerDates.length}`;
  previousPageButton.disabled = readerIndex === 0;
  nextPageButton.disabled = readerIndex === readerDates.length - 1;
}

function renderUnwrittenPage(container, id) {
  const state = document.createElement("section");
  state.className = "library-unwritten-state";
  const heading = document.createElement("h2");
  heading.textContent = "UNWRITTEN PAGE";
  const prompt = document.createElement("p");
  prompt.textContent = "This page is waiting for your entry.";
  const writeButton = document.createElement("button");
  writeButton.type = "button";
  writeButton.className = "btn-primary library-write-page";
  writeButton.textContent = "WRITE THIS PAGE →";
  writeButton.addEventListener("click", () => openPageEditor(container, id));
  state.append(heading, prompt, writeButton);
  container.appendChild(state);
}

function openPageEditor(container, id) {
  const state = container.querySelector(".library-unwritten-state");
  if (!state) return;
  state.innerHTML = "";

  const heading = document.createElement("h2");
  heading.textContent = "WRITE THIS PAGE";
  const noteInput = document.createElement("textarea");
  noteInput.className = "library-page-note-input";
  noteInput.rows = 7;
  noteInput.maxLength = 20000;
  noteInput.setAttribute("aria-label", "Write this page's entry");
  noteInput.placeholder = "What happened on this day?";
  const actions = document.createElement("div");
  actions.className = "library-page-write-actions";
  const saveButton = document.createElement("button");
  saveButton.type = "button";
  saveButton.className = "btn-primary";
  saveButton.textContent = "SAVE PAGE ✓";
  const cancelButton = document.createElement("button");
  cancelButton.type = "button";
  cancelButton.className = "btn-secondary";
  cancelButton.textContent = "CANCEL";
  const status = document.createElement("p");
  status.className = "library-page-write-status";
  status.setAttribute("role", "status");

  cancelButton.addEventListener("click", renderReaderPages);
  saveButton.addEventListener("click", async () => {
    saveButton.disabled = true;
    status.textContent = "SAVING PAGE...";
    try {
      const savedEntry = await apiPost("/api/entry", {
        date_id: id,
        today_note: noteInput.value,
      });
      entriesByDate.set(id, savedEntry);
      renderReaderPages();
    } catch (error) {
      status.textContent = `Could not save page: ${error.message}`;
      saveButton.disabled = false;
    }
  });

  actions.append(saveButton, cancelButton);
  state.append(heading, noteInput, actions, status);
  noteInput.focus();
}

function openReader(dates, chapterIndex, targetDateId) {
  if (!dates.length) return;
  readerDates = dates;
  readerIndex = targetDateId ? Math.max(0, dates.indexOf(targetDateId)) : 0;
  chapterTitle.textContent = chapterIndex === null
    ? `${MONTHS[selectedMonth].toUpperCase()} ${selectedYear}`
    : `CHAPTER ${String(chapterIndex + 1).padStart(2, "0")} · ${MONTHS[selectedMonth].toUpperCase()}`;
  pageFinder.classList.add("hidden");
  pageFinderStatus.textContent = "";
  renderReaderPages();
  showStage(readingStage);
}

function turnPage(direction) {
  if (isTurningPage || readerDates.length === 0) return;
  const nextIndex = readerIndex + direction;
  if (nextIndex < 0 || nextIndex >= readerDates.length) return;
  isTurningPage = true;
  activePage.classList.remove("flip-next", "flip-prev");
  void activePage.offsetWidth;
  activePage.classList.add(direction > 0 ? "flip-next" : "flip-prev");
  readerIndex = nextIndex;
  const finishTurn = () => {
    activePage.removeEventListener("animationend", finishTurn);
    activePage.classList.remove("flip-next", "flip-prev");
    renderReaderPages();
    isTurningPage = false;
  };
  activePage.addEventListener("animationend", finishTurn);
}

function findPage() {
  const pageNumber = Number(pageFinderInput.value);
  if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > 365) {
    pageFinderStatus.textContent = "Enter a page number from 1 to 365.";
    return;
  }
  const targetDate = new Date(selectedYear, 0, pageNumber);
  const monthIndex = targetDate.getMonth();
  selectedMonth = monthIndex;
  const targetDateId = dateId(selectedYear, monthIndex, targetDate.getDate());
  const chapterIndex = Math.floor((targetDate.getDate() - 1) / 7);
  const firstDay = chapterIndex * 7 + 1;
  const lastDay = Math.min(firstDay + 6, new Date(selectedYear, monthIndex + 1, 0).getDate());
  const dates = [];
  for (let day = firstDay; day <= lastDay; day += 1) dates.push(dateId(selectedYear, monthIndex, day));
  openReader(dates, chapterIndex, targetDateId);
}

async function loadYear(year) {
  selectedYear = year;
  const data = await apiGet(
    `/api/entries/archive?scope=year&value=${encodeURIComponent(selectedYear)}`,
    { cache: "no-store" }
  );
  entriesByDate = new Map((data.entries || []).map((entry) => [entry.date_id, entry]));
  renderShelf();
  showStage(shelfStage);
}

document.getElementById("library-prev-year").addEventListener("click", () => loadYear(selectedYear - 1));
document.getElementById("library-next-year").addEventListener("click", () => loadYear(selectedYear + 1));
document.getElementById("library-back-to-shelf").addEventListener("click", () => {
  renderShelf();
  showStage(shelfStage);
});
document.getElementById("library-back-to-chapters").addEventListener("click", () => {
  openMonthContents(selectedMonth);
});
document.getElementById("library-open-month").addEventListener("click", () => {
  const daysInMonth = new Date(selectedYear, selectedMonth + 1, 0).getDate();
  const dates = [];
  for (let day = 1; day <= daysInMonth; day += 1) dates.push(dateId(selectedYear, selectedMonth, day));
  openReader(dates, null, null);
});
document.getElementById("library-edge-prev").addEventListener("click", () => turnPage(-1));
document.getElementById("library-edge-next").addEventListener("click", () => turnPage(1));
previousPageButton.addEventListener("click", () => turnPage(-1));
nextPageButton.addEventListener("click", () => turnPage(1));
document.getElementById("library-edge-prev").title = "Previous Page";
document.getElementById("library-edge-next").title = "Next Page";
document.getElementById("library-page-finder-toggle").addEventListener("click", () => {
  pageFinder.classList.toggle("hidden");
  if (!pageFinder.classList.contains("hidden")) {
    pageFinderInput.focus();
    pageFinderInput.select();
  }
});
document.getElementById("library-page-finder-go").addEventListener("click", findPage);
pageFinderInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") findPage();
});
bookStage.addEventListener("touchstart", (event) => {
  if (event.target instanceof Element && event.target.closest(".photo-carousel")) {
    bookStage.dataset.ignoreSwipe = "true";
    return;
  }
  bookStage.dataset.ignoreSwipe = "false";
  bookStage.dataset.touchX = String(event.changedTouches[0].clientX);
  bookStage.dataset.touchY = String(event.changedTouches[0].clientY);
}, { passive: true });
bookStage.addEventListener("touchend", (event) => {
  if (bookStage.dataset.ignoreSwipe === "true") {
    bookStage.dataset.ignoreSwipe = "false";
    return;
  }
  const startX = Number(bookStage.dataset.touchX);
  const startY = Number(bookStage.dataset.touchY);
  const deltaX = event.changedTouches[0].clientX - startX;
  const deltaY = event.changedTouches[0].clientY - startY;
  if (Math.abs(deltaX) > 45 && Math.abs(deltaX) > Math.abs(deltaY)) {
    if (deltaX > 0) turnPage(-1);
    else turnPage(1);
  }
}, { passive: true });
document.addEventListener("keydown", (event) => {
  if (readingStage.classList.contains("hidden")) return;
  if (
    event.target instanceof HTMLInputElement ||
    event.target instanceof HTMLTextAreaElement ||
    (event.target instanceof Element && event.target.closest(".photo-carousel"))
  ) return;
  if (event.key === "ArrowRight") {
    event.preventDefault();
    turnPage(1);
  } else if (event.key === "ArrowLeft") {
    event.preventDefault();
    turnPage(-1);
  }
});

export async function loadLibraryView() {
  await loadYear(selectedYear);
}
