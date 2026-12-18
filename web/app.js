"use strict";

// The Go engine (cmd/web) registers window.sudokuGo with:
//   generate()                -> {puzzle, solution}   (81-char strings, "-" = empty)
//   solve(puzzle)             -> solution string or ""
//   isSolution(puzzle, grid)  -> bool

const EXTRA_CLUES = { easy: 18, medium: 8, hard: 0 }; // generator output is minimal (~24 clues)
const STORAGE_KEY = "sudoku-state-v1";

const $ = (id) => document.getElementById(id);
const boardEl = $("board");
const padEl = $("pad");
const overlayEl = $("overlay");
const messageEl = $("message");

let state = null; // {puzzle, solution, values[], notes[][], given[], wrong[], mistakes, seconds, done, solvedByEngine}
let selected = -1;
let notesMode = false;
let history = [];
let timerId = null;

// ---- geometry --------------------------------------------------------------
const rowOf = (i) => Math.floor(i / 9);
const colOf = (i) => i % 9;
const boxOf = (i) => Math.floor(rowOf(i) / 3) * 3 + Math.floor(colOf(i) / 3);
const PEERS = Array.from({ length: 81 }, (_, i) => {
  const out = [];
  for (let j = 0; j < 81; j++) {
    if (j !== i && (rowOf(j) === rowOf(i) || colOf(j) === colOf(i) || boxOf(j) === boxOf(i))) out.push(j);
  }
  return out;
});

// ---- build DOM -------------------------------------------------------------
const cells = [];
for (let i = 0; i < 81; i++) {
  const c = document.createElement("div");
  c.className = "cell";
  c.setAttribute("role", "gridcell");
  c.addEventListener("pointerdown", (e) => { e.preventDefault(); select(i); });
  boardEl.appendChild(c);
  cells.push(c);
}
const padButtons = [];
for (let d = 1; d <= 9; d++) {
  const b = document.createElement("button");
  b.innerHTML = `${d}<small></small>`;
  b.addEventListener("click", () => input(String(d)));
  padEl.appendChild(b);
  padButtons.push(b);
}

// ---- game lifecycle --------------------------------------------------------
function newGame() {
  if (!window.sudokuGo) return;
  showOverlay("Generating puzzle…");
  messageEl.textContent = "";
  // Let the overlay paint before the (synchronous) Go generator runs.
  setTimeout(() => {
    const { puzzle: raw, solution } = window.sudokuGo.generate();
    const puzzle = addClues(raw, solution, EXTRA_CLUES[$("difficulty").value] ?? 0);
    state = {
      puzzle,
      solution,
      values: [...puzzle].map((c) => (c === "-" ? "" : c)),
      notes: Array.from({ length: 81 }, () => []),
      given: [...puzzle].map((c) => c !== "-"),
      wrong: Array(81).fill(false),
      mistakes: 0,
      seconds: 0,
      done: false,
      solvedByEngine: false,
      difficulty: $("difficulty").value,
    };
    history = [];
    selected = state.given.indexOf(false);
    hideOverlay();
    startTimer();
    render();
    save();
  }, 30);
}

// Reveal `n` extra squares from the solution to make the puzzle easier.
function addClues(puzzle, solution, n) {
  const chars = [...puzzle];
  const empty = chars.flatMap((c, i) => (c === "-" ? [i] : []));
  for (let k = empty.length - 1; k > 0; k--) {
    const j = Math.floor(Math.random() * (k + 1));
    [empty[k], empty[j]] = [empty[j], empty[k]];
  }
  for (const i of empty.slice(0, n)) chars[i] = solution[i];
  return chars.join("");
}

function finish(byEngine) {
  state.done = true;
  state.solvedByEngine = byEngine;
  stopTimer();
  selected = -1;
  showMessage();
}

function showMessage() {
  if (!state?.done) { messageEl.textContent = ""; messageEl.className = "message"; return; }
  if (state.solvedByEngine) {
    messageEl.textContent = "Solved by the engine.";
    messageEl.className = "message";
  } else {
    messageEl.textContent = `Solved in ${fmtTime(state.seconds)} with ${state.mistakes} mistake${state.mistakes === 1 ? "" : "s"}.`;
    messageEl.className = "message win";
  }
}

// ---- input -----------------------------------------------------------------
function select(i) {
  if (state?.done) return;
  selected = i;
  render();
}

function snapshot() {
  history.push({ values: [...state.values], notes: state.notes.map((n) => [...n]), wrong: [...state.wrong] });
  if (history.length > 500) history.shift();
}

function input(d) {
  if (!state || state.done || selected < 0 || state.given[selected]) return;
  snapshot();
  if (notesMode) {
    if (state.values[selected]) return void history.pop();
    const n = state.notes[selected];
    const k = n.indexOf(d);
    k >= 0 ? n.splice(k, 1) : n.push(d);
  } else {
    state.values[selected] = state.values[selected] === d ? "" : d;
    state.notes[selected] = [];
    state.wrong[selected] = false;
    if (state.values[selected]) {
      for (const p of PEERS[selected]) {
        const k = state.notes[p].indexOf(d);
        if (k >= 0) state.notes[p].splice(k, 1);
      }
    }
  }
  afterMove();
}

function erase() {
  if (!state || state.done || selected < 0 || state.given[selected]) return;
  if (!state.values[selected] && !state.notes[selected].length) return;
  snapshot();
  state.values[selected] = "";
  state.notes[selected] = [];
  state.wrong[selected] = false;
  afterMove();
}

function undo() {
  if (!state || state.done || !history.length) return;
  const h = history.pop();
  state.values = h.values;
  state.notes = h.notes;
  state.wrong = h.wrong;
  render();
  save();
}

function hint() {
  if (!state || state.done) return;
  let i = selected;
  if (i < 0 || state.given[i] || state.values[i] === state.solution[i]) {
    const open = state.values.flatMap((v, k) => (!state.given[k] && v !== state.solution[k] ? [k] : []));
    if (!open.length) return;
    i = open[Math.floor(Math.random() * open.length)];
  }
  snapshot();
  state.values[i] = state.solution[i];
  state.notes[i] = [];
  state.wrong[i] = false;
  selected = i;
  afterMove();
}

function check() {
  if (!state || state.done) return;
  let bad = 0;
  state.values.forEach((v, i) => {
    const isWrong = !state.given[i] && v !== "" && v !== state.solution[i];
    if (isWrong && !state.wrong[i]) bad++;
    state.wrong[i] = isWrong;
  });
  state.mistakes += bad;
  messageEl.className = "message";
  messageEl.textContent = bad ? `${bad} wrong digit${bad === 1 ? "" : "s"} marked.` : "No mistakes so far.";
  render();
  save();
}

function solve() {
  if (!state || state.done) return;
  if (!confirm("Show the full solution? This ends the game.")) return;
  const sol = window.sudokuGo.solve(state.puzzle) || state.solution;
  state.values = [...sol];
  state.notes = state.notes.map(() => []);
  state.wrong.fill(false);
  finish(true);
  render();
  save();
}

function afterMove() {
  if (state.values.every((v) => v)) {
    const attempt = state.values.join("");
    if (window.sudokuGo.isSolution(state.puzzle, attempt)) finish(false);
  }
  render();
  save();
}

function toggleNotes() {
  notesMode = !notesMode;
  $("notes").textContent = `Notes: ${notesMode ? "on" : "off"}`;
  $("notes").setAttribute("aria-pressed", String(notesMode));
}

document.addEventListener("keydown", (e) => {
  if (e.target.tagName === "SELECT") return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (/^[1-9]$/.test(e.key)) { input(e.key); return; }
  const moves = { ArrowUp: -9, ArrowDown: 9, ArrowLeft: -1, ArrowRight: 1 };
  if (e.key in moves) {
    e.preventDefault();
    if (selected < 0) return select(0);
    const d = moves[e.key];
    let r = rowOf(selected), c = colOf(selected);
    if (Math.abs(d) === 9) r = (r + Math.sign(d) + 9) % 9; else c = (c + d + 9) % 9;
    return select(r * 9 + c);
  }
  if (["Backspace", "Delete", "0"].includes(e.key)) { e.preventDefault(); erase(); return; }
  if (e.key.toLowerCase() === "n") toggleNotes();
});

$("new-game").addEventListener("click", () => {
  if (state && !state.done && state.values.some((v, i) => v && !state.given[i]) && !confirm("Start a new game? Current progress will be lost.")) return;
  newGame();
});
$("undo").addEventListener("click", undo);
$("erase").addEventListener("click", erase);
$("notes").addEventListener("click", toggleNotes);
$("hint").addEventListener("click", hint);
$("check").addEventListener("click", check);
$("solve").addEventListener("click", solve);

// ---- rendering -------------------------------------------------------------
function render() {
  if (!state) return;
  const selVal = selected >= 0 ? state.values[selected] : "";
  const conflicts = new Set();
  state.values.forEach((v, i) => {
    if (v && PEERS[i].some((p) => state.values[p] === v)) conflicts.add(i);
  });

  cells.forEach((c, i) => {
    const v = state.values[i];
    c.className = "cell";
    if (state.given[i]) c.classList.add("given");
    if (selected >= 0 && PEERS[selected].includes(i)) c.classList.add("peer");
    if (selVal && v === selVal) c.classList.add("same");
    if (i === selected) c.classList.add("selected");
    if (conflicts.has(i) && !state.given[i]) c.classList.add("conflict");
    if (state.wrong[i]) c.classList.add("wrong");
    c.setAttribute("aria-label", `Row ${rowOf(i) + 1}, column ${colOf(i) + 1}: ${v || "empty"}`);
    if (v) {
      c.textContent = v;
    } else if (state.notes[i].length) {
      c.innerHTML = `<div class="notes">${[1,2,3,4,5,6,7,8,9]
        .map((d) => `<span>${state.notes[i].includes(String(d)) ? d : ""}</span>`).join("")}</div>`;
    } else {
      c.textContent = "";
    }
  });

  const counts = Array(10).fill(0);
  state.values.forEach((v) => v && counts[+v]++);
  padButtons.forEach((b, k) => {
    const left = 9 - counts[k + 1];
    b.querySelector("small").textContent = left > 0 ? left : "";
    b.disabled = state.done || left <= 0;
  });
  for (const id of ["undo", "erase", "notes", "hint", "check", "solve"]) $(id).disabled = state.done;
  $("undo").disabled = state.done || !history.length;
  $("mistakes").textContent = `Mistakes: ${state.mistakes}`;
  $("timer").textContent = fmtTime(state.seconds);
}

function fmtTime(s) {
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function showOverlay(text) { overlayEl.textContent = text; overlayEl.classList.add("show"); }
function hideOverlay() { overlayEl.classList.remove("show"); }

// ---- timer & persistence ---------------------------------------------------
function startTimer() {
  stopTimer();
  timerId = setInterval(() => {
    if (!state || state.done || document.hidden) return;
    state.seconds++;
    $("timer").textContent = fmtTime(state.seconds);
    if (state.seconds % 5 === 0) save();
  }, 1000);
}
function stopTimer() { if (timerId) clearInterval(timerId); timerId = null; }

function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch {}
}
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (s && typeof s.puzzle === "string" && s.puzzle.length === 81 && Array.isArray(s.values)) return s;
  } catch {}
  return null;
}

// ---- boot ------------------------------------------------------------------
window.onSudokuReady = () => {
  const saved = load();
  if (saved) {
    state = saved;
    if (saved.difficulty) $("difficulty").value = saved.difficulty;
    selected = state.done ? -1 : state.given.indexOf(false);
    hideOverlay();
    if (!state.done) startTimer();
    render();
    showMessage();
  } else {
    newGame();
  }
};

showOverlay("Loading solver…");
(async () => {
  try {
    const go = new Go();
    const res = await (WebAssembly.instantiateStreaming
      ? WebAssembly.instantiateStreaming(fetch("sudoku.wasm"), go.importObject).catch(async () => {
          // Fallback for servers that don't send application/wasm.
          const buf = await (await fetch("sudoku.wasm")).arrayBuffer();
          return WebAssembly.instantiate(buf, go.importObject);
        })
      : fetch("sudoku.wasm").then((r) => r.arrayBuffer()).then((b) => WebAssembly.instantiate(b, go.importObject)));
    go.run(res.instance); // calls window.onSudokuReady once the Go side is registered
  } catch (err) {
    console.error(err);
    showOverlay("Couldn't load the solver. Try reloading.");
  }
})();
