let wordBank = {};
let puzzlePool = [];

const grid = document.querySelector(".crossword-grid");
const clueList = document.querySelector("#clue-list");
const acrossTab = document.querySelector("#across-tab");
const downTab = document.querySelector("#down-tab");
const hintButton = document.querySelector("#hint-button");
const answerPanel = document.querySelector("#answer-panel");
const answerControl = hintButton.closest(".hint-control");
const answerCloseButton = document.querySelector("#answer-close");
const answerAcrossTab = document.querySelector("#answer-across-tab");
const answerDownTab = document.querySelector("#answer-down-tab");
const answerList = document.querySelector("#answer-list");
const newPuzzleButton = document.querySelector("#new-puzzle-button");
const gameStatus = document.querySelector("#game-status");
const timerDisplay = document.querySelector("#timer");
const puzzleDate = document.querySelector("#puzzle-date");
const puzzleTitle = document.querySelector("#puzzle-title");
const puzzleProgress = document.querySelector("#puzzle-progress");
const clueProgress = document.querySelector("#clue-progress");
const gridSize = document.querySelector("#grid-size");
const winDialog = document.querySelector("#win-dialog");
const winTitle = document.querySelector("#win-title");
const guideDialog = document.querySelector("#guide-dialog");
const sourceList = document.querySelector("#source-list");
const codeLanguageOptions = document.querySelectorAll('input[name="code-language"]');
const supportedCodeLanguages = new Set(["python", "c", "cpp"]);
const codeLanguageLabels = { python: "Python", c: "C", cpp: "C++" };
const motivationalPhrases = [
  "Brilliantly solved!",
  "Your logic is on point!",
  "Every clue builds your skills.",
  "Great work—keep exploring!",
  "Curiosity just paid off!",
  "One more problem solved!",
];
let codeLanguage = "python";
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
let answerDirection = "across";
let shownAnswers = new Set();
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
  if (!data || typeof data !== "object" || !data.wordBank || !Array.isArray(data.layoutTemplates)) {
    throw new Error("The crossword data has an invalid shape.");
  }

  Object.entries(data.wordBank).forEach(([answer, source]) => {
    if (
      !/^[A-Z]{2,7}$/.test(answer) ||
      !source ||
      typeof source.title !== "string" ||
      !source.url?.startsWith("https://en.wikipedia.org/wiki/") ||
      typeof source.clues?.across !== "string" ||
      typeof source.clues?.down !== "string" ||
      (source.examples !== undefined &&
        (!source.examples ||
          typeof source.examples !== "object" ||
          Object.entries(source.examples).some(([language, example]) =>
            !supportedCodeLanguages.has(language) ||
            !example ||
            typeof example.code !== "string" ||
            (example.output !== undefined && typeof example.output !== "string") ||
            (example.note !== undefined && typeof example.note !== "string")
          )))
    ) {
      throw new Error(`The crossword data contains an invalid entry for ${answer}.`);
    }
  });

  const pool = [];
  data.layoutTemplates.forEach((template, templateIndex) => {
    if (
      !template ||
      typeof template.id !== "string" ||
      typeof template.title !== "string" ||
      !Array.isArray(template.rows) ||
      template.rows.length !== 7 ||
      template.rows.some((row) => typeof row !== "string" || !/^[A-Z#]{7}$/.test(row)) ||
      (template.relatedWords !== undefined &&
        (!Array.isArray(template.relatedWords) || template.relatedWords.some((answer) => !data.wordBank[answer])))
    ) {
      throw new Error(`The crossword data contains an invalid layout template at index ${templateIndex}.`);
    }

    const puzzleId = template.id;
    const puzzle = {
      id: puzzleId,
      title: template.title,
      relatedWords: template.relatedWords ?? [],
      rows: [...template.rows],
    };
    validatePuzzle(puzzle, data.wordBank);
    pool.push(puzzle);
  });

  if (pool.length < 6) {
    throw new Error("The crossword pool is too small to provide a useful finite rotation.");
  }

  wordBank = data.wordBank;
  return pool;
}

function isOpenSquare(value) {
  return typeof value === "string" && value !== "#" && value !== ".";
}

function validatePuzzle(puzzle, sources) {
  if (puzzle.rows.length !== 7 || puzzle.rows.some((row) => row.length !== 7)) {
    throw new Error(`Puzzle ${puzzle.id} is not a 7 by 7 grid.`);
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
  const shownAnswers = new Set();

  activePuzzle.rows.forEach((row, rowIndex) => {
    [...row].forEach((value, columnIndex) => {
      if (!isOpenSquare(value)) return;

      const startsAcross = columnIndex === 0 || !isOpenSquare(row[columnIndex - 1]);
      const startsDown = rowIndex === 0 || !isOpenSquare(activePuzzle.rows[rowIndex - 1][columnIndex]);
      if (!startsAcross && !startsDown) return;

      const candidates = [];
      const cellAnswers = new Set();
      if (startsAcross) {
        const answer = collectCells(rowIndex, columnIndex, "across").map((cell) => activePuzzle.rows[cell.row][cell.column]).join("");
        if (answer.length >= 2 && !shownAnswers.has(answer) && !cellAnswers.has(answer)) {
          cellAnswers.add(answer);
          candidates.push(["across", answer]);
        }
      }
      if (startsDown) {
        const answer = collectCells(rowIndex, columnIndex, "down").map((cell) => activePuzzle.rows[cell.row][cell.column]).join("");
        if (answer.length >= 2 && !shownAnswers.has(answer) && !cellAnswers.has(answer)) {
          cellAnswers.add(answer);
          candidates.push(["down", answer]);
        }
      }

      if (candidates.length === 0) return;

      number += 1;
      cells[rowIndex][columnIndex].number = number;
      candidates.forEach(([wordDirection, answer]) => {
        shownAnswers.add(answer);
        addEntry(wordDirection, rowIndex, columnIndex, number);
      });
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

function createAnswerExample(entry) {
  const example = entry.source.examples?.[codeLanguage];
  if (!example) return null;

  const exampleSection = document.createElement("div");
  exampleSection.className = "answer-example";
  const label = document.createElement("span");
  label.className = "answer-example-label";
  label.textContent = `${codeLanguageLabels[codeLanguage]} example`;
  const pre = document.createElement("pre");
  const code = document.createElement("code");
  code.textContent = example.code;
  pre.append(code);
  exampleSection.append(label, pre);
  if (example.output || example.note) {
    const explanation = document.createElement("span");
    explanation.className = "answer-example-output";
    explanation.textContent = example.output
      ? `Output: ${example.output}`
      : `What it does: ${example.note}`;
    exampleSection.append(explanation);
  }
  return exampleSection;
}

function renderAnswerChoices() {
  const shownEntries = entries.filter((entry) => entry.direction === answerDirection);
  answerList.replaceChildren();
  answerList.setAttribute("aria-label", `${answerDirection} answers`);
  answerAcrossTab.classList.toggle("active", answerDirection === "across");
  answerAcrossTab.setAttribute("aria-selected", String(answerDirection === "across"));
  answerDownTab.classList.toggle("active", answerDirection === "down");
  answerDownTab.setAttribute("aria-selected", String(answerDirection === "down"));

  shownEntries.forEach((entry) => {
    const item = document.createElement("li");
    item.className = "answer-item";

    const copy = document.createElement("div");
    copy.className = "answer-copy";
    const number = document.createElement("span");
    number.className = "answer-number";
    number.textContent = `${entry.direction} ${entry.number}`;
    const clue = document.createElement("span");
    clue.className = "answer-clue";
    clue.textContent = entry.clue;
    copy.append(number, clue);

    const answer = document.createElement("span");
    answer.className = "answer-value";
    answer.textContent = entry.answer;
    const isShown = shownAnswers.has(entry.id);
    answer.hidden = !isShown;

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "answer-toggle";
    const updateToggle = (isShown) => {
      toggle.textContent = isShown ? "Hide answer" : "Show answer";
      toggle.setAttribute("aria-expanded", String(isShown));
      toggle.setAttribute("aria-label", `${isShown ? "Hide" : "Show"} answer for ${entry.direction} ${entry.number}`);
    };
    updateToggle(isShown);
    toggle.addEventListener("click", () => {
      const isShown = !shownAnswers.has(entry.id);
      if (isShown) shownAnswers.add(entry.id);
      else shownAnswers.delete(entry.id);
      answer.hidden = !isShown;
      const currentExample = item.querySelector(".answer-example");
      if (isShown && !currentExample) {
        const exampleSection = createAnswerExample(entry);
        if (exampleSection) item.append(exampleSection);
      } else if (!isShown) {
        currentExample?.remove();
      }
      updateToggle(isShown);
    });

    item.append(copy, toggle, answer);
    if (isShown) {
      const exampleSection = createAnswerExample(entry);
      if (exampleSection) item.append(exampleSection);
    }
    answerList.append(item);
  });
}

function setAnswerDirection(nextDirection) {
  answerDirection = nextDirection;
  renderAnswerChoices();
}

function closeAnswerPanel(returnFocus = false) {
  answerPanel.hidden = true;
  hintButton.setAttribute("aria-expanded", "false");
  if (returnFocus) hintButton.focus();
}

function toggleAnswerPanel() {
  const isOpening = answerPanel.hidden;
  answerPanel.hidden = !isOpening;
  hintButton.setAttribute("aria-expanded", String(isOpening));
  if (isOpening) {
    answerDirection = activeWord?.direction ?? direction;
    renderAnswerChoices();
  }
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
  const phraseIndexKey = "crossword-motivation-index";
  const savedPhraseIndex = localStorage.getItem(phraseIndexKey);
  const parsedPhraseIndex = Number(savedPhraseIndex);
  const phraseIndex = savedPhraseIndex !== null &&
    Number.isInteger(parsedPhraseIndex) &&
    parsedPhraseIndex >= 0 &&
    parsedPhraseIndex < motivationalPhrases.length
    ? (parsedPhraseIndex + 1) % motivationalPhrases.length
    : 0;
  localStorage.setItem(phraseIndexKey, String(phraseIndex));
  winTitle.textContent = motivationalPhrases[phraseIndex];

  sourceList.replaceChildren();
  const answers = [
    ...new Set([
      ...entries.filter((entry) => entry.direction === "across").map((entry) => entry.answer),
      ...activePuzzle.relatedWords,
    ]),
  ];
  const sources = new Map(answers.map((answer) => {
    const source = wordBank[answer];
    return [source.url, source];
  }));

  sources.forEach((source) => {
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
  const positionKey = `crossword-position-${dailyDate.dateKey}`;
  const savedPosition = localStorage.getItem(positionKey);
  const parsedPosition = Number(savedPosition);
  const previousLayoutId = localStorage.getItem("crossword-last-layout");
  dailyPuzzlePosition = savedPosition !== null &&
    Number.isInteger(parsedPosition) &&
    parsedPosition >= 0 &&
    parsedPosition < dailyOrder.length
    ? (parsedPosition + 1) % dailyOrder.length
    : 0;
  if (puzzlePool[dailyOrder[dailyPuzzlePosition]].id === previousLayoutId) {
    dailyPuzzlePosition = (dailyPuzzlePosition + 1) % dailyOrder.length;
  }
  localStorage.setItem(positionKey, String(dailyPuzzlePosition));
  renderPuzzleAtCurrentPosition(dailyDate);
}

function renderPuzzleAtCurrentPosition(dailyDate = getDailyDate()) {
  const puzzleIndex = dailyOrder[dailyPuzzlePosition];
  activePuzzle = puzzlePool[puzzleIndex];
  localStorage.setItem("crossword-last-layout", activePuzzle.id);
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
  shownAnswers = new Set();
  closeAnswerPanel();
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
  newPuzzleButton.disabled = false;
}

function advancePuzzle() {
  dailyPuzzlePosition = (dailyPuzzlePosition + 1) % dailyOrder.length;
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
hintButton.addEventListener("click", toggleAnswerPanel);
answerCloseButton.addEventListener("click", () => closeAnswerPanel(true));
answerAcrossTab.addEventListener("click", () => setAnswerDirection("across"));
answerDownTab.addEventListener("click", () => setAnswerDirection("down"));
newPuzzleButton.addEventListener("click", advancePuzzle);
document.querySelector("#win-close-icon").addEventListener("click", () => winDialog.close());
document.querySelector("#win-done").addEventListener("click", () => {
  winDialog.close();
  advancePuzzle();
  newPuzzleButton.focus();
});
document.querySelector("#guide-start").addEventListener("click", () => guideDialog.close());
winDialog.addEventListener("click", (event) => {
  if (event.target === winDialog) winDialog.close();
});
guideDialog.addEventListener("close", () => localStorage.setItem("crossword-guide-seen", "true"));

const settings = document.querySelector(".settings");
const settingsButton = document.querySelector("#settings-button");
const settingsPanel = document.querySelector("#settings-panel");
const guideOpenButton = document.querySelector("#guide-open");
const themeOptions = document.querySelectorAll('input[name="theme"]');
const codeLanguages = supportedCodeLanguages;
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

function setCodeLanguage(language) {
  if (!codeLanguages.has(language)) {
    throw new Error(`Unsupported code example language: ${language}.`);
  }
  codeLanguage = language;
  localStorage.setItem("crossword-code-language", language);
  codeLanguageOptions.forEach((option) => {
    option.checked = option.value === language;
  });
  if (!answerPanel.hidden) renderAnswerChoices();
}

function closeSettings(returnFocus = false) {
  settingsPanel.hidden = true;
  settingsButton.setAttribute("aria-expanded", "false");
  if (returnFocus) settingsButton.focus();
}

setTheme(initialTheme);
const savedCodeLanguage = localStorage.getItem("crossword-code-language");
setCodeLanguage(codeLanguages.has(savedCodeLanguage) ? savedCodeLanguage : "python");
if (localStorage.getItem("crossword-guide-seen") !== "true") guideDialog.showModal();

settingsButton.addEventListener("click", () => {
  const isOpen = !settingsPanel.hidden;
  settingsPanel.hidden = isOpen;
  settingsButton.setAttribute("aria-expanded", String(!isOpen));
});

guideOpenButton.addEventListener("click", () => {
  closeSettings();
  guideDialog.showModal();
});

themeOptions.forEach((option) => {
  option.addEventListener("change", () => {
    localStorage.setItem("crossword-theme-explicit", "true");
    setTheme(option.value);
  });
});

codeLanguageOptions.forEach((option) => {
  option.addEventListener("change", () => setCodeLanguage(option.value));
});

document.addEventListener("click", (event) => {
  if (!settings.contains(event.target)) closeSettings();
  if (!answerControl.contains(event.target)) closeAnswerPanel();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !answerPanel.hidden) closeAnswerPanel(true);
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
