/** Completed future goals trophy wall. */

import { apiGet, padPage } from "./api.js?v=3";

const accomplishmentsCount = document.getElementById("accomplishments-count");
const accomplishmentsList = document.getElementById("accomplishments-list");

function formatCompletedDate(value) {
  if (!value) return "DATE UNKNOWN";
  const dateValue = value.includes("T") ? value : `${value}T12:00:00`;
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).toUpperCase();
}

function renderAccomplishments(accomplishments) {
  accomplishmentsCount.textContent = `★ ${accomplishments.length} GOALS CRUSHED`;
  accomplishmentsList.innerHTML = "";
  if (accomplishments.length === 0) {
    const empty = document.createElement("section");
    empty.className = "card accomplishments-empty";
    empty.textContent = "Your trophy wall is ready. Mark a future goal done to add your first accomplishment.";
    accomplishmentsList.appendChild(empty);
    return;
  }

  accomplishments.forEach((goal) => {
    const card = document.createElement("article");
    card.className = "card accomplishment-card";
    const trophy = document.createElement("span");
    trophy.className = "accomplishment-trophy";
    trophy.textContent = "🏆";
    trophy.setAttribute("aria-hidden", "true");

    const goalText = document.createElement("p");
    goalText.className = "accomplishment-goal";
    goalText.textContent = goal.future_note;

    const written = document.createElement("p");
    written.className = "accomplishment-meta";
    written.textContent = `WRITTEN ON PAGE ${padPage(goal.page_number)} · ${formatCompletedDate(goal.date_id)}`;

    const crushed = document.createElement("p");
    crushed.className = "accomplishment-meta accomplishment-crushed-date";
    crushed.textContent = `CRUSHED ON ${formatCompletedDate(goal.future_completed_at)} ✓`;

    card.append(trophy, goalText, written, crushed);
    accomplishmentsList.appendChild(card);
  });
}

export async function loadAccomplishmentsView() {
  const data = await apiGet("/api/accomplishments", { cache: "no-store" });
  renderAccomplishments(data.accomplishments || []);
}
