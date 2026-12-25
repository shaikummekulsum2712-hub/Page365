/** Habit Graphs (Chart.js) and Habit Editor view. */

import { apiGet, apiPost } from "./api.js?v=3";

const habitSelect = document.getElementById("graph-habit-select");
const rangeButtons = document.querySelectorAll("#view-habits .btn-chip[data-range]");
const chartCanvas = document.getElementById("habit-chart");
const chartEmpty = document.getElementById("chart-empty");
const habitColorBadge = document.getElementById("habit-color-badge");
const newHabitInput = document.getElementById("new-habit-name");
const createHabitBtn = document.getElementById("create-habit-btn");
const habitEditorList = document.getElementById("habit-editor-list");

const TAG_COLORS = ["#FFD600", "#2CE69B", "#3B82F6", "#FF5E3A", "#A855F7"];

let currentRange = "daily";
let chartInstance = null;
let allHabits = [];
let expandedHabitId = null;
let chartRequestId = 0;

async function renderChart() {
  const requestId = ++chartRequestId;
  const habitId = habitSelect.value;
  if (!habitId) {
    habitColorBadge.textContent = "";
    habitColorBadge.classList.add("hidden");
    chartEmpty.classList.remove("hidden");
    if (chartInstance) {
      chartInstance.destroy();
      chartInstance = null;
    }
    return;
  }

  const data = await apiGet(`/api/habits/graph?habit_id=${habitId}&range=${currentRange}`);
  if (requestId !== chartRequestId || habitId !== habitSelect.value) return;
  const labels = data.labels || [];
  const values = data.values || [];

  chartEmpty.classList.toggle("hidden", labels.length > 0);

  if (chartInstance) {
    chartInstance.destroy();
  }

  const selectedHabit = allHabits.find((h) => String(h.id) === String(habitId));
  const selectedHabitIndex = allHabits.indexOf(selectedHabit);
  const habitName = data.name || selectedHabit?.name || "Habit Score";
  const defaultColor = TAG_COLORS[selectedHabitIndex >= 0 ? selectedHabitIndex % TAG_COLORS.length : 0];
  const selectedColor = selectedHabit?.color_hex || data.color_hex || defaultColor;
  const colorHex = /^#[0-9a-f]{6}$/i.test(selectedColor) ? selectedColor : defaultColor;
  const colorChannels = colorHex.match(/[0-9a-f]{2}/gi).map((channel) => parseInt(channel, 16));
  const fillColor = `rgba(${colorChannels.join(", ")}, 0.28)`;
  habitColorBadge.textContent = habitName;
  habitColorBadge.style.backgroundColor = colorHex;
  habitColorBadge.style.borderColor = "#111111";
  habitColorBadge.classList.remove("hidden");

  chartInstance = new window.Chart(chartCanvas, {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: habitName,
          data: values,
          borderColor: "#111111",
          borderWidth: 3,
          backgroundColor: fillColor,
          tension: 0.15,
          fill: true,
          pointStyle: "rect",
          pointRadius: 6,
          pointHoverRadius: 8,
          pointBackgroundColor: colorHex,
          pointBorderColor: "#111111",
          pointBorderWidth: 2,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          labels: {
            font: { family: "Space Grotesk", weight: "700", size: 13 },
            color: "#111111",
          },
        },
      },
      scales: {
        x: {
          grid: { color: "rgba(17, 17, 17, 0.14)" },
          ticks: {
            color: "#111111",
            font: { family: "JetBrains Mono", weight: "700", size: 11 },
          },
        },
        y: {
          min: 1,
          max: 5,
          grid: { color: "rgba(17, 17, 17, 0.18)" },
          ticks: {
            stepSize: 1,
            color: "#111111",
            font: { family: "JetBrains Mono", weight: "700", size: 12 },
          },
        },
      },
    },
  });
}

function renderHabitSelect() {
  const previousValue = habitSelect.value;
  habitSelect.innerHTML = "";

  allHabits.forEach((habit) => {
    const opt = document.createElement("option");
    opt.value = String(habit.id);
    opt.textContent = habit.is_active ? habit.name : `${habit.name} (Archived)`;
    habitSelect.appendChild(opt);
  });

  if (previousValue && allHabits.some((h) => String(h.id) === previousValue)) {
    habitSelect.value = previousValue;
  }
}

function renderHabitEditor() {
  habitEditorList.innerHTML = "";
  allHabits.forEach((habit, idx) => {
    const row = document.createElement("div");
    row.className = "habit-editor-row" + (habit.is_active ? "" : " archived");

    const summary = document.createElement("div");
    summary.className = "habit-editor-summary";
    const identity = document.createElement("div");
    identity.className = "habit-editor-identity";
    const colorDot = document.createElement("span");
    colorDot.className = "habit-color-dot";
    colorDot.style.backgroundColor = habit.color_hex || TAG_COLORS[idx % TAG_COLORS.length];
    const name = document.createElement("strong");
    name.className = "habit-editor-name";
    name.textContent = habit.name;
    identity.append(colorDot, name);
    summary.appendChild(identity);

    const rowStatus = document.createElement("p");
    rowStatus.className = "habit-editor-error hidden";
    rowStatus.setAttribute("role", "alert");

    if (habit.is_active) {
      const editButton = document.createElement("button");
      editButton.type = "button";
      editButton.className = "btn-secondary habit-edit-toggle";
      editButton.textContent = "EDIT";
      editButton.addEventListener("click", () => {
        expandedHabitId = habit.id;
        renderHabitEditor();
      });
      summary.appendChild(editButton);
    } else {
      const archivedTag = document.createElement("span");
      archivedTag.className = "status-badge archived";
      archivedTag.textContent = "ARCHIVED";
      const restoreButton = document.createElement("button");
      restoreButton.type = "button";
      restoreButton.className = "btn-secondary btn-toggle-active";
      restoreButton.textContent = "RESTORE";
      restoreButton.addEventListener("click", async () => {
        try {
          await apiPost("/api/habits/update", {
            action: "toggle",
            id: habit.id,
            is_active: 1,
          });
          await loadHabitsView();
        } catch (error) {
          rowStatus.textContent = `Could not restore habit: ${error.message}`;
          rowStatus.classList.remove("hidden");
        }
      });
      summary.append(archivedTag, restoreButton);
    }

    row.appendChild(summary);

    if (expandedHabitId === habit.id && habit.is_active) {
      const editPanel = document.createElement("div");
      editPanel.className = "habit-edit-panel";
      const nameLabel = document.createElement("label");
      nameLabel.textContent = "Habit name";
      const nameInput = document.createElement("input");
      nameInput.type = "text";
      nameInput.value = habit.name;
      nameInput.maxLength = 60;
      nameLabel.appendChild(nameInput);

      const colorField = document.createElement("label");
      colorField.className = "habit-edit-color-field";
      colorField.textContent = "Color";
      const colorInput = document.createElement("input");
      colorInput.type = "color";
      colorInput.className = "habit-color-input";
      colorInput.value = habit.color_hex || TAG_COLORS[idx % TAG_COLORS.length];
      colorInput.setAttribute("aria-label", `Choose color for ${habit.name}`);
      colorField.appendChild(colorInput);

      const actions = document.createElement("div");
      actions.className = "habit-edit-actions";
      const saveButton = document.createElement("button");
      saveButton.type = "button";
      saveButton.className = "btn-secondary habit-save-button";
      saveButton.textContent = "SAVE ✓";
      saveButton.addEventListener("click", async () => {
        const trimmedName = nameInput.value.trim();
        if (!trimmedName) {
          rowStatus.textContent = "Habit name is required.";
          rowStatus.classList.remove("hidden");
          nameInput.focus();
          return;
        }
        saveButton.disabled = true;
        try {
          await apiPost("/api/habits/update", {
            action: "edit",
            id: habit.id,
            name: trimmedName,
            color_hex: colorInput.value,
          });
          expandedHabitId = null;
          await loadHabitsView();
        } catch (error) {
          rowStatus.textContent = `Could not save habit: ${error.message}`;
          rowStatus.classList.remove("hidden");
          saveButton.disabled = false;
        }
      });

      const archiveButton = document.createElement("button");
      archiveButton.type = "button";
      archiveButton.className = "btn-secondary btn-toggle-archive";
      archiveButton.textContent = "ARCHIVE";
      archiveButton.addEventListener("click", async () => {
        archiveButton.disabled = true;
        try {
          await apiPost("/api/habits/update", {
            action: "toggle",
            id: habit.id,
            is_active: 0,
          });
          expandedHabitId = null;
          await loadHabitsView();
        } catch (error) {
          rowStatus.textContent = `Could not archive habit: ${error.message}`;
          rowStatus.classList.remove("hidden");
          archiveButton.disabled = false;
        }
      });

      const cancelButton = document.createElement("button");
      cancelButton.type = "button";
      cancelButton.className = "btn-secondary";
      cancelButton.textContent = "CANCEL";
      cancelButton.addEventListener("click", () => {
        expandedHabitId = null;
        renderHabitEditor();
      });

      actions.append(saveButton, archiveButton, cancelButton);
      editPanel.append(nameLabel, colorField, actions);
      row.appendChild(editPanel);
    }

    row.appendChild(rowStatus);
    habitEditorList.appendChild(row);
  });
}

export async function loadHabitsView() {
  const data = await apiGet("/api/habits/all");
  allHabits = data.habits || [];
  renderHabitSelect();
  renderHabitEditor();
  await renderChart();
}

habitSelect.addEventListener("change", renderChart);

rangeButtons.forEach((btn) => {
  btn.addEventListener("click", async () => {
    currentRange = btn.dataset.range;
    rangeButtons.forEach((b) => b.classList.toggle("active", b === btn));
    await renderChart();
  });
});

createHabitBtn.addEventListener("click", async () => {
  const name = newHabitInput.value.trim();
  if (!name) return;
  await apiPost("/api/habits/update", { action: "add", name });
  newHabitInput.value = "";
  await loadHabitsView();
});
