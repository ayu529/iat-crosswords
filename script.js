let wordBank = {};
let puzzlePool = [];

const grid = document.querySelector(".crossword-grid");
const clueList = document.querySelector("#clue-list");
const acrossTab = document.querySelector("#across-tab");
const downTab = document.querySelector("#down-tab");
const hintButton = document.querySelector("#hint-button");
const newPuzzleButton = document.querySelector("#new-puzzle-button");
const gameStatus = document.querySelector("#game-status");
const timerDisplay = document.querySelector("#timer");
const puzzleDate = document.querySelector("#puzzle-date");
const puzzleTitle = document.querySelector("#puzzle-title");
const puzzleProgress = document.querySelector("#puzzle-progress");
const clueProgress = document.querySelector("#clue-progress");
const gridSize = document.querySelector("#grid-size");
const winDialog = document.querySelector("#win-dialog");
const sourceList = document.querySelector("#source-list");
const northAmericaTimeZone = "America/New_York";
const dateKeyFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: northAmericaTimeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const dateLabelFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: northAmericaTimeZone,
  weekday: "long",
  month: "long",
  day: "numeric",
});

let cells = [];
let entries = [];
let cellEntries = new Map();
let activePuzzle;
let activeWord;
let selectedCell;
let direction = "across";
let currentDateKey = "";
let progressKey = "";
let dailyOrder = [];
let dailyPuzzlePosition = 0;
let startedAt = 0;
let timerInterval;
let gameWon = false;

function getDailyDate() {
  const parts = Object.fromEntries(
    dateKeyFormatter
      .formatToParts(new Date())
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const dateKey = `${parts.year}-${parts.month}-${parts.day}`;
  const dayNumber = Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);

  return {
    dateKey,
    dateLabel: dateLabelFormatter.format(new Date()).toUpperCase(),
    dayNumber,
  };
}

function buildPuzzlePool(data) {
  if (!data || typeof data !== "object" || !data.wordBank || !Array.isArray(data.coreSets) || !Array.isArray(data.miniPairs)) {
    throw new Error("The crossword data has an invalid shape.");
  }

  Object.entries(data.wordBank).forEach(([answer, source]) => {
    if (
      !/^[A-Z]{2,7}$/.test(answer) ||
      !source ||
      typeof source.title !== "string" ||
      !source.url?.startsWith("https://en.wikipedia.org/wiki/") ||
      typeof source.clues?.across !== "string" ||
      typeof source.clues?.down !== "string"
    ) {
      throw new Error(`The crossword data contains an invalid entry for ${answer}.`);
    }
  });

  const miniPairs = data.miniPairs.map((pair) => {
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      pair.some((answer) => typeof answer !== "string" || answer.length !== 2 || !data.wordBank[answer]) ||
      pair[0][1] !== pair[1][0]
    ) {
      throw new Error("The crossword data contains an invalid two-letter word square.");
    }
    return pair;
  });

  const pool = [];
  data.coreSets.forEach((core, coreIndex) => {
    if (
      typeof core.title !== "string" ||
      !Array.isArray(core.words) ||
      core.words.length !== 5 ||
      core.words.some((answer, index) => {
        return !data.wordBank[answer] || answer.length !== [3, 3, 5, 3, 3][index];
      })
    ) {
      throw new Error(`The crossword data contains an invalid word set at index ${coreIndex}.`);
    }

    miniPairs.forEach((topPair, topIndex) => {
      miniPairs.forEach((bottomPair, bottomIndex) => {
        const [first, second, center, fourth, fifth] = core.words;
        const puzzleId = `${coreIndex}-${topIndex}-${bottomIndex}`;
        const rows = [
          `#####${topPair[0]}`,
          `#${first}#${topPair[1]}`,
          `#${second}###`,
          `#${center}#`,
          `###${fourth}#`,
          `${bottomPair[0]}#${fifth}#`,
          `${bottomPair[1]}#####`,
        ];
        const visibleBlackSquares = chooseVisibleBlackSquares(rows, puzzleId);
        const miniWords = [...topPair, ...bottomPair];
        const hasPythonAndBoolean = miniWords.includes("IN") && miniWords.includes("NO");
        const puzzle = {
          id: puzzleId,
          title: hasPythonAndBoolean ? `${core.title} · Python & Boolean Logic` : core.title,
          rows: rows.map((row, rowIndex) => [...row].map((value, columnIndex) => {
            if (value !== "#" || visibleBlackSquares.has(positionKey(rowIndex, columnIndex))) return value;
            return ".";
          }).join("")),
        };
        validatePuzzle(puzzle, data.wordBank);
        pool.push(puzzle);
      });
    });
  });

  if (pool.length < 50) {
    throw new Error("The crossword pool is too small to provide a useful finite rotation.");
  }

  wordBank = data.wordBank;
  return pool;
}

function chooseVisibleBlackSquares(rows, puzzleId) {
  const candidates = rows.flatMap((row, rowIndex) => [...row].flatMap((value, columnIndex) => {
    return value === "#" ? [positionKey(rowIndex, columnIndex)] : [];
  }));
  let state = 2_166_136_261;

  for (const character of puzzleId) {
    state = Math.imul(state ^ character.charCodeAt(0), 16_777_619) >>> 0;
  }

  const random = () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 0x1_0000_0000;
  };
  const targetCount = 6 + Math.floor(random() * 3);

  for (let attempt = 0; attempt < 100; attempt += 1) {
    const shuffled = [...candidates];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(random() * (index + 1));
      [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
    }

    const selected = new Set();
    const rowCounts = new Map();
    const columnCounts = new Map();
    for (const position of shuffled) {
      const [row, column] = position.split(",").map(Number);
      if (
        rowCounts.get(row) >= 2 ||
        columnCounts.get(column) >= 2 ||
        selected.has(positionKey(row - 1, column)) ||
        selected.has(positionKey(row + 1, column)) ||
        selected.has(positionKey(row, column - 1)) ||
        selected.has(positionKey(row, column + 1))
      ) {
        continue;
      }

      selected.add(position);
      rowCounts.set(row, (rowCounts.get(row) ?? 0) + 1);
      columnCounts.set(column, (columnCounts.get(column) ?? 0) + 1);
      if (selected.size === targetCount) break;
    }

    if (selected.size === targetCount && rowCounts.size >= 5 && columnCounts.size >= 4) {
      return selected;
    }
  }

  throw new Error(`Could not create a scattered block layout for puzzle ${puzzleId}.`);
}

function isOpenSquare(value) {
  return typeof value === "string" && value !== "#" && value !== ".";
}

function validatePuzzle(puzzle, sources) {
  if (puzzle.rows.length !== 7 || puzzle.rows.some((row) => row.length !== 7)) {
    throw new Error(`Puzzle ${puzzle.id} is not a 7 by 7 grid.`);
  }

  const blackSquares = [];
  puzzle.rows.forEach((row, rowIndex) => {
    [...row].forEach((value, columnIndex) => {
      if (value !== "#") return;
      blackSquares.push(positionKey(rowIndex, columnIndex));
      if (row[columnIndex + 1] === "#" || puzzle.rows[rowIndex + 1]?.[columnIndex] === "#") {
        throw new Error(`Puzzle ${puzzle.id} has touching black squares.`);
      }
    });
  });
  const blackRows = new Set(blackSquares.map((position) => Number(position.split(",")[0])));
  const blackColumns = new Set(blackSquares.map((position) => Number(position.split(",")[1])));
  if (blackSquares.length < 6 || blackSquares.length > 8 || blackRows.size < 5 || blackColumns.size < 4) {
    throw new Error(`Puzzle ${puzzle.id} does not have a scattered block layout.`);
  }

  for (const direction of ["across", "down"]) {
    for (let row = 0; row < 7; row += 1) {
      for (let column = 0; column < 7; column += 1) {
        if (!isOpenSquare(puzzle.rows[row][column])) continue;
        const previous = direction === "across" ? puzzle.rows[row][column - 1] : puzzle.rows[row - 1]?.[column];
        if (isOpenSquare(previous)) continue;

        let answer = "";
        let currentRow = row;
        let currentColumn = column;
        while (currentRow < 7 && currentColumn < 7 && isOpenSquare(puzzle.rows[currentRow][currentColumn])) {
          answer += puzzle.rows[currentRow][currentColumn];
          currentRow += direction === "down" ? 1 : 0;
          currentColumn += direction === "across" ? 1 : 0;
        }

        if (answer.length < 2 || !sources[answer]) {
          throw new Error(`Puzzle ${puzzle.id} contains an invalid ${direction} answer: ${answer}.`);
        }
      }
    }
  }
}

function createDailyOrder(dayNumber) {
  const order = Array.from({ length: puzzlePool.length }, (_, index) => index);
  let state = (dayNumber ^ 0x9e3779b9) >>> 0;

  for (let index = order.length - 1; index > 0; index -= 1) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    const swapIndex = state % (index + 1);
    [order[index], order[swapIndex]] = [order[swapIndex], order[index]];
  }

  return order;
}

function positionKey(row, column) {
  return `${row},${column}`;
}

function createGridCell(row, column, isBlock, isSpacer) {
  const element = document.createElement("button");
  element.type = "button";
  element.className = isBlock ? "cell block" : isSpacer ? "cell spacer" : "cell";
  element.setAttribute("role", "gridcell");
  element.dataset.row = String(row);
  element.dataset.column = String(column);

  if (isBlock || isSpacer) {
    element.disabled = true;
    element.setAttribute("aria-label", isBlock ? "Blocked square" : "Empty spacer");
    grid.append(element);
    return null;
  }

  const number = document.createElement("span");
  number.className = "cell-number";
  number.setAttribute("aria-hidden", "true");
  const letter = document.createElement("span");
  letter.className = "cell-letter";
  element.append(number, letter);

  const cell = { element, row, column, letter: "", revealed: false, number: 0 };
  element.addEventListener("click", () => selectCell(cell));
  grid.append(element);
  return cell;
}

function collectCells(row, column, wordDirection) {
  const rowStep = wordDirection === "down" ? 1 : 0;
  const columnStep = wordDirection === "across" ? 1 : 0;
  const wordCells = [];
  let currentRow = row;
  let currentColumn = column;

  while (cells[currentRow]?.[currentColumn]) {
    wordCells.push(cells[currentRow][currentColumn]);
    currentRow += rowStep;
    currentColumn += columnStep;
  }

  return wordCells;
}

function addEntry(wordDirection, row, column, number) {
  const wordCells = collectCells(row, column, wordDirection);
  const answer = wordCells.map((cell) => {
    return activePuzzle.rows[cell.row][cell.column];
  }).join("");
  const source = wordBank[answer];

  if (!source) {
    throw new Error(`Missing Wikipedia word-bank entry for ${answer}.`);
  }

  const entry = {
    id: `${wordDirection}-${number}`,
    answer,
    direction: wordDirection,
    number,
    row,
    column,
    cells: wordCells,
    clue: source.clues[wordDirection],
    source,
    solved: false,
  };
  entries.push(entry);
  wordCells.forEach((cell) => {
    const key = positionKey(cell.row, cell.column);
    const linkedEntries = cellEntries.get(key) ?? [];
    linkedEntries.push(entry);
    cellEntries.set(key, linkedEntries);
  });
}

function buildEntries() {
  entries = [];
  cellEntries = new Map();
  let number = 0;

  activePuzzle.rows.forEach((row, rowIndex) => {
    [...row].forEach((value, columnIndex) => {
      if (!isOpenSquare(value)) return;

      const startsAcross = columnIndex === 0 || !isOpenSquare(row[columnIndex - 1]);
      const startsDown = rowIndex === 0 || !isOpenSquare(activePuzzle.rows[rowIndex - 1][columnIndex]);
      if (!startsAcross && !startsDown) return;

      number += 1;
      cells[rowIndex][columnIndex].number = number;
      if (startsAcross) addEntry("across", rowIndex, columnIndex, number);
      if (startsDown) addEntry("down", rowIndex, columnIndex, number);
    });
  });
}

function renderCell(cell) {
  const number = cell.element.querySelector(".cell-number");
  const letter = cell.element.querySelector(".cell-letter");
  number.textContent = cell.number ? String(cell.number) : "";
  letter.textContent = cell.letter;
  cell.element.classList.toggle("revealed", cell.revealed);
  const location = `Row ${cell.row + 1}, column ${cell.column + 1}`;
  const value = cell.letter ? `, ${cell.letter}` : ", empty";
  const hint = cell.revealed ? ", revealed by hint" : "";
  cell.element.setAttribute("aria-label", `${location}${value}${hint}`);
}

function isEntrySolved(entry) {
  return entry.cells.every((cell, index) => cell.letter === entry.answer[index]);
}

function renderClues() {
  const shownEntries = entries.filter((entry) => entry.direction === direction);
  clueList.replaceChildren();
  clueList.setAttribute("aria-label", `${direction} clues`);

  shownEntries.forEach((entry) => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "clue-item";
    button.dataset.entry = entry.id;
    button.classList.toggle("active", activeWord === entry);
    button.classList.toggle("solved", entry.solved);
    button.setAttribute("aria-label", `${entry.number} ${direction}: ${entry.clue}, ${entry.answer.length} letters${entry.solved ? ", solved" : ""}`);

    const number = document.createElement("span");
    number.className = "clue-number";
    number.textContent = String(entry.number);
    const clue = document.createElement("span");
    clue.className = "clue-copy";
    clue.textContent = entry.clue;
    const length = document.createElement("span");
    length.className = "clue-length";
    length.textContent = String(entry.answer.length);
    button.append(number, clue, length);
    button.addEventListener("click", () => activateWord(entry));
    item.append(button);
    clueList.append(item);
  });

  acrossTab.classList.toggle("active", direction === "across");
  acrossTab.setAttribute("aria-selected", String(direction === "across"));
  downTab.classList.toggle("active", direction === "down");
  downTab.setAttribute("aria-selected", String(direction === "down"));
}

function renderSelection() {
  cells.flat().filter(Boolean).forEach((cell) => {
    const isInActiveWord = activeWord?.cells.includes(cell) ?? false;
    cell.element.classList.toggle("selected", cell === selectedCell);
    cell.element.classList.toggle("in-word", isInActiveWord);
    cell.element.tabIndex = cell === selectedCell ? 0 : -1;
  });

  clueList.querySelectorAll(".clue-item").forEach((button) => {
    button.classList.toggle("active", button.dataset.entry === activeWord?.id);
  });
}

function renderProgress() {
  entries.forEach((entry) => {
    entry.solved = isEntrySolved(entry);
  });
  const solvedCount = entries.filter((entry) => entry.solved).length;
  puzzleProgress.textContent = `${solvedCount} / ${entries.length} WORDS SOLVED`;
  clueProgress.textContent = `${solvedCount}/${entries.length} SOLVED`;

  cells.flat().filter(Boolean).forEach((cell) => {
    const linkedEntries = cellEntries.get(positionKey(cell.row, cell.column)) ?? [];
    cell.element.classList.toggle("correct", linkedEntries.some((entry) => entry.solved));
    renderCell(cell);
  });

  renderClues();
  renderSelection();

  if (solvedCount === entries.length && !gameWon) {
    gameWon = true;
    stopTimer();
    saveProgress();
    showWinScreen();
  }
}

function saveProgress() {
  const letters = cells.flat().filter(Boolean).map((cell) => cell.letter || "-").join("");
  localStorage.setItem(progressKey, letters);
}

function restoreProgress() {
  const saved = localStorage.getItem(progressKey);
  const openCells = cells.flat().filter(Boolean);

  if (!saved) return;
  if (saved.length !== openCells.length || !/^[A-Z-]+$/.test(saved)) {
    console.warn("Ignoring malformed saved crossword progress.");
    return;
  }

  [...saved].forEach((letter, index) => {
    openCells[index].letter = letter === "-" ? "" : letter;
  });
}

function showWinScreen() {
  sourceList.replaceChildren();
  const answers = [...new Set(entries.filter((entry) => entry.direction === "across").map((entry) => entry.answer))];

  answers.forEach((answer) => {
    const source = wordBank[answer];
    const item = document.createElement("li");
    const link = document.createElement("a");
    link.href = source.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = source.title;
    item.append(link);
    sourceList.append(item);
  });

  winDialog.showModal();
}

function startTimer() {
  if (startedAt) return;
  startedAt = Date.now();
  timerInterval = window.setInterval(updateTimer, 1000);
}

function stopTimer() {
  if (timerInterval) window.clearInterval(timerInterval);
  timerInterval = undefined;
}

function updateTimer() {
  const elapsed = Math.floor((Date.now() - startedAt) / 1000);
  const minutes = String(Math.floor(elapsed / 60)).padStart(2, "0");
  const seconds = String(elapsed % 60).padStart(2, "0");
  timerDisplay.textContent = `${minutes}:${seconds}`;
}

function setActiveWord(entry, focus = true) {
  activeWord = entry;
  direction = entry.direction;
  const preferredCell = entry.cells.find((cell, index) => cell.letter !== entry.answer[index]);
  selectedCell = preferredCell ?? entry.cells[0];
  renderClues();
  renderSelection();
  if (focus) selectedCell.element.focus({ preventScroll: true });
}

function activateWord(entry) {
  setActiveWord(entry);
  gameStatus.textContent = `${direction === "across" ? "Across" : "Down"} ${entry.number}: ${entry.clue}`;
}

function selectCell(cell) {
  if (selectedCell === cell) {
    const crossingWord = (cellEntries.get(positionKey(cell.row, cell.column)) ?? [])
      .find((entry) => entry.direction !== direction);
    if (crossingWord) {
      activeWord = crossingWord;
      direction = crossingWord.direction;
    }
  } else {
    selectedCell = cell;
    const linkedEntries = cellEntries.get(positionKey(cell.row, cell.column)) ?? [];
    activeWord = linkedEntries.find((entry) => entry.direction === direction) ?? linkedEntries[0];
    direction = activeWord.direction;
  }

  renderClues();
  renderSelection();
  cell.element.focus({ preventScroll: true });
  gameStatus.textContent = activeWord
    ? `${direction === "across" ? "Across" : "Down"} ${activeWord.number}: ${activeWord.clue}`
    : "Choose a clue or square to begin.";
}

function writeLetter(cell, letter, revealed = false) {
  cell.letter = letter;
  cell.revealed = revealed;
  startTimer();
  renderProgress();
  saveProgress();
}

function moveWithinWord(step) {
  if (!activeWord || !selectedCell) return;
  const index = activeWord.cells.indexOf(selectedCell);
  const target = activeWord.cells[index + step];
  if (!target) return;
  selectedCell = target;
  renderSelection();
  target.element.focus({ preventScroll: true });
}

function moveInGrid(rowStep, columnStep) {
  if (!selectedCell) return;
  let row = selectedCell.row + rowStep;
  let column = selectedCell.column + columnStep;

  while (cells[row]?.[column] === null) {
    row += rowStep;
    column += columnStep;
  }
  const target = cells[row]?.[column];
  if (target) selectCell(target);
}

function revealLetter() {
  if (!activeWord) {
    const firstAcross = entries.find((entry) => entry.direction === "across");
    if (firstAcross) setActiveWord(firstAcross);
  }

  if (!activeWord) return;
  const index = activeWord.cells.findIndex((cell, letterIndex) => cell.letter !== activeWord.answer[letterIndex]);
  if (index < 0) {
    gameStatus.textContent = `${direction === "across" ? "Across" : "Down"} ${activeWord.number} is already correct.`;
    return;
  }

  const cell = activeWord.cells[index];
  selectedCell = cell;
  writeLetter(cell, activeWord.answer[index], true);
  cell.element.focus({ preventScroll: true });
  gameStatus.textContent = `A letter was revealed in ${direction === "across" ? "Across" : "Down"} ${activeWord.number}.`;
}

function handleGridKeydown(event) {
  if (!selectedCell || !activeWord) return;

  const arrows = {
    ArrowUp: [-1, 0],
    ArrowDown: [1, 0],
    ArrowLeft: [0, -1],
    ArrowRight: [0, 1],
  };
  if (arrows[event.key]) {
    event.preventDefault();
    const [rowStep, columnStep] = arrows[event.key];
    const followsWord = activeWord.direction === "across" ? rowStep === 0 : columnStep === 0;
    if (followsWord) {
      const step = activeWord.direction === "across" ? columnStep : rowStep;
      moveWithinWord(step);
    } else {
      moveInGrid(rowStep, columnStep);
    }
    return;
  }

  if (event.key === "Enter" || event.key === " ") {
    const crossingWord = (cellEntries.get(positionKey(selectedCell.row, selectedCell.column)) ?? [])
      .find((entry) => entry.direction !== direction);
    if (crossingWord) {
      event.preventDefault();
      activeWord = crossingWord;
      direction = crossingWord.direction;
      renderClues();
      renderSelection();
    }
    return;
  }

  if (/^[a-z]$/i.test(event.key)) {
    event.preventDefault();
    writeLetter(selectedCell, event.key.toUpperCase());
    if (!gameWon) moveWithinWord(1);
    return;
  }

  if (event.key === "Backspace" || event.key === "Delete") {
    event.preventDefault();
    if (event.key === "Backspace" && !selectedCell.letter) moveWithinWord(-1);
    if (selectedCell) {
      selectedCell.letter = "";
      selectedCell.revealed = false;
      renderProgress();
      saveProgress();
    }
  }
}

function loadDailyPuzzle() {
  if (!puzzlePool.length) return;
  const dailyDate = getDailyDate();
  if (dailyDate.dateKey === currentDateKey) return;

  currentDateKey = dailyDate.dateKey;
  dailyOrder = createDailyOrder(dailyDate.dayNumber);
  const savedPosition = Number(localStorage.getItem(`crossword-position-${dailyDate.dateKey}`));
  dailyPuzzlePosition = Number.isInteger(savedPosition) && savedPosition >= 0 && savedPosition < dailyOrder.length
    ? savedPosition
    : 0;
  renderPuzzleAtCurrentPosition(dailyDate);
}

function renderPuzzleAtCurrentPosition(dailyDate = getDailyDate()) {
  const puzzleIndex = dailyOrder[dailyPuzzlePosition];
  activePuzzle = puzzlePool[puzzleIndex];
  progressKey = `crossword-progress-${dailyDate.dateKey}-${activePuzzle.id}`;
  puzzleDate.textContent = dailyDate.dateLabel;
  puzzleTitle.textContent = activePuzzle.title;
  gridSize.textContent = `${activePuzzle.rows.length} × ${activePuzzle.rows[0].length} GRID · ${dailyPuzzlePosition + 1}/${dailyOrder.length}`;
  grid.dataset.puzzleId = activePuzzle.id;
  grid.style.setProperty("--columns", String(activePuzzle.rows[0].length));
  grid.style.setProperty("--rows", String(activePuzzle.rows.length));
  grid.replaceChildren();
  cells = activePuzzle.rows.map((row, rowIndex) => {
    return [...row].map((value, columnIndex) => {
      return createGridCell(rowIndex, columnIndex, value === "#", value === ".");
    });
  });

  buildEntries();
  cells.flat().filter(Boolean).forEach(renderCell);
  restoreProgress();
  entries.forEach((entry) => {
    entry.solved = isEntrySolved(entry);
  });

  direction = "across";
  activeWord = entries.find((entry) => entry.direction === "across");
  selectedCell = activeWord?.cells[0];
  gameWon = false;
  stopTimer();
  startedAt = 0;
  timerDisplay.textContent = "00:00";
  if (winDialog.open) winDialog.close();
  renderProgress();
  gameStatus.textContent = "Choose a clue or square to begin.";
  newPuzzleButton.disabled = dailyPuzzlePosition >= dailyOrder.length - 1;
}

function advancePuzzle() {
  if (dailyPuzzlePosition + 1 >= dailyOrder.length) {
    newPuzzleButton.disabled = true;
    gameStatus.textContent = "You have reached the end of today's crossword set. Come back tomorrow.";
    return;
  }

  dailyPuzzlePosition += 1;
  localStorage.setItem(`crossword-position-${currentDateKey}`, String(dailyPuzzlePosition));
  renderPuzzleAtCurrentPosition();
}

grid.addEventListener("keydown", handleGridKeydown);
acrossTab.addEventListener("click", () => {
  direction = "across";
  const entry = cellEntries.get(positionKey(selectedCell.row, selectedCell.column))
    ?.find((item) => item.direction === direction);
  setActiveWord(entry ?? entries.find((item) => item.direction === direction));
});
downTab.addEventListener("click", () => {
  direction = "down";
  const entry = cellEntries.get(positionKey(selectedCell.row, selectedCell.column))
    ?.find((item) => item.direction === direction);
  setActiveWord(entry ?? entries.find((item) => item.direction === direction));
});
hintButton.addEventListener("click", revealLetter);
newPuzzleButton.addEventListener("click", advancePuzzle);
document.querySelector("#win-close-icon").addEventListener("click", () => winDialog.close());
document.querySelector("#win-done").addEventListener("click", () => winDialog.close());
winDialog.addEventListener("click", (event) => {
  if (event.target === winDialog) winDialog.close();
});

const settings = document.querySelector(".settings");
const settingsButton = document.querySelector("#settings-button");
const settingsPanel = document.querySelector("#settings-panel");
const themeOptions = document.querySelectorAll('input[name="theme"]');
const themes = new Set(["original", "deep-sea", "red", "dark"]);
const savedTheme = localStorage.getItem("crossword-theme");
const hasThemePreference = localStorage.getItem("crossword-theme-explicit") === "true";
const initialTheme = themes.has(savedTheme) && (hasThemePreference || savedTheme !== "original") ? savedTheme : "dark";

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem("crossword-theme", theme);
  themeOptions.forEach((option) => {
    option.checked = option.value === theme;
  });
}

function closeSettings(returnFocus = false) {
  settingsPanel.hidden = true;
  settingsButton.setAttribute("aria-expanded", "false");
  if (returnFocus) settingsButton.focus();
}

setTheme(initialTheme);

settingsButton.addEventListener("click", () => {
  const isOpen = !settingsPanel.hidden;
  settingsPanel.hidden = isOpen;
  settingsButton.setAttribute("aria-expanded", String(!isOpen));
});

themeOptions.forEach((option) => {
  option.addEventListener("change", () => {
    localStorage.setItem("crossword-theme-explicit", "true");
    setTheme(option.value);
  });
});

document.addEventListener("click", (event) => {
  if (!settings.contains(event.target)) closeSettings();
});

newPuzzleButton.disabled = true;
window.setInterval(loadDailyPuzzle, 30_000);

async function initializePuzzleData() {
  const response = await fetch("/api/puzzle-data", {
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`The puzzle service returned ${response.status}.`);
  }

  puzzlePool = buildPuzzlePool(await response.json());
  loadDailyPuzzle();
}

initializePuzzleData().catch((error) => {
  console.error("Could not initialize the crossword.", error);
  gameStatus.textContent = "The crossword could not load. Please refresh the page.";
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !settingsPanel.hidden) closeSettings(true);
});
