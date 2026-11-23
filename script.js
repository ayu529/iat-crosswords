const pattern = [
  "....#...#....",
  "..#.......#..",
  ".............",
  ".#..#...#..#.",
  "...#.....#...",
  ".............",
  "....#...#....",
  ".............",
  "...#.....#...",
  ".#..#...#..#.",
  ".............",
  "..#.......#..",
  "....#...#....",
];

const grid = document.querySelector(".crossword-grid");
const cells = [];
let selectedIndex = -1;
let direction = "across";
let startedAt;

pattern.forEach((row, rowIndex) => {
  [...row].forEach((value, columnIndex) => {
    const cell = document.createElement("button");
    const isBlock = value === "#";
    cell.type = "button";
    cell.className = isBlock ? "cell block" : "cell";
    cell.setAttribute("role", "gridcell");
    cell.setAttribute("aria-label", isBlock ? "Blocked square" : `Row ${rowIndex + 1}, column ${columnIndex + 1}, empty`);
    cell.dataset.row = rowIndex;
    cell.dataset.column = columnIndex;
    cell.dataset.index = cells.length;
    if (isBlock) {
      cell.disabled = true;
    } else {
      cell.addEventListener("click", () => selectCell(Number(cell.dataset.index)));
      cells.push(cell);
    }
    grid.append(cell);
  });
});

function selectCell(index) {
  if (index < 0 || index >= cells.length) return;
  if (selectedIndex === index) {
    direction = direction === "across" ? "down" : "across";
  }
  selectedIndex = index;
  cells.forEach((cell, cellIndex) => {
    cell.classList.toggle("selected", cellIndex === selectedIndex);
    cell.tabIndex = cellIndex === selectedIndex ? 0 : -1;
  });
  cells[selectedIndex].focus({ preventScroll: true });
  if (!startedAt) {
    startedAt = Date.now();
    window.setInterval(updateTimer, 1000);
  }
}

function moveSelection(rowDelta, columnDelta) {
  const current = cells[selectedIndex];
  if (!current) return;
  const targetRow = Number(current.dataset.row) + rowDelta;
  const targetColumn = Number(current.dataset.column) + columnDelta;
  const target = cells.find((cell) =>
    Number(cell.dataset.row) === targetRow &&
    Number(cell.dataset.column) === targetColumn
  );
  if (target) selectCell(Number(target.dataset.index));
}

function updateTimer() {
  const elapsed = Math.floor((Date.now() - startedAt) / 1000);
  const minutes = String(Math.floor(elapsed / 60)).padStart(2, "0");
  const seconds = String(elapsed % 60).padStart(2, "0");
  document.querySelector("#timer").textContent = `${minutes}:${seconds}`;
}

grid.addEventListener("keydown", (event) => {
  const cell = cells[selectedIndex];
  if (!cell) return;

  const keyMoves = {
    ArrowUp: [-1, 0],
    ArrowDown: [1, 0],
    ArrowLeft: [0, -1],
    ArrowRight: [0, 1],
  };
  if (keyMoves[event.key]) {
    event.preventDefault();
    moveSelection(...keyMoves[event.key]);
    return;
  }
  if (event.key === " ") {
    event.preventDefault();
    direction = direction === "across" ? "down" : "across";
    return;
  }
  if (/^[a-z]$/i.test(event.key)) {
    event.preventDefault();
    cell.textContent = event.key.toUpperCase();
    cell.setAttribute("aria-label", `Row ${Number(cell.dataset.row) + 1}, column ${Number(cell.dataset.column) + 1}, ${event.key.toUpperCase()}`);
    moveSelection(...(direction === "across" ? [0, 1] : [1, 0]));
    return;
  }
  if (event.key === "Backspace" || event.key === "Delete") {
    event.preventDefault();
    cell.textContent = "";
    cell.setAttribute("aria-label", `Row ${Number(cell.dataset.row) + 1}, column ${Number(cell.dataset.column) + 1}, empty`);
  }
});

document.querySelectorAll(".clue-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".clue-tab").forEach((item) => {
      const active = item === tab;
      item.classList.toggle("active", active);
      item.setAttribute("aria-selected", String(active));
    });
    direction = tab.id === "across-tab" ? "across" : "down";
  });
});
