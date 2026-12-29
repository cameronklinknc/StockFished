// Challenge mode: the setup form, choosing level positions, grading, and the report.
import { Chess } from "../vendor/chess.js";
import { accuracies, grade, nodeShare, sacrifice, shareFor } from "./insights.js";
import { interpolate, toLichess } from "./maia.js";
import { FEATURED, variations } from "./openings.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const read = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};
const write = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* storage full or blocked: only the memory of past challenges is lost */ }
};

const CONFIG = "stockfished.challenge.2"; // 2: ratings became human-like
const HISTORY = "stockfished.challenges";
const random = (list) => list[Math.floor(Math.random() * list.length)];

export const LEVEL = 50; // centipawns either way that still count as balanced
export const moverOf = (node) => (node.ply % 2 ? "w" : "b");
export const positionKey = (fen) => fen.split(" ", 4).join(" ");
export const moveLabel = (node) => `${Math.ceil(node.ply / 2)}${node.ply % 2 ? "." : "\u2026"} ${node.san}`;

// ---- choosing a position ----

/** A line to start from: the opening's main line half of the time, otherwise one of its variations. */
export function pickOpening(title) {
  const item = FEATURED.find((other) => other.title === title) ?? random(FEATURED);
  const others = variations(item);
  return { title: item.title, moves: (others.length && Math.random() < 0.5 ? random(others) : item).moves };
}

/**
 * A move people at this level would play that also keeps the game level. The side that is ahead may
 * give its lead back; the side that is behind plays close to its best. `likely` says how often each
 * move is chosen. Null if nothing fits.
 */
export function pickSetupMove(lines, fen, seen, likely) {
  const sign = fen.split(" ")[1] === "w" ? 1 : -1;
  const value = (line) => sign * (line.mate !== null ? Math.sign(line.mate) * 10000 : line.cp);
  const best = value(lines[0]);
  const options = [];
  for (const line of lines) {
    const score = value(line);
    const levels = best > LEVEL && score >= -25;
    if (!levels && best - score > (score < -LEVEL ? 15 : 60)) continue;
    const chess = new Chess(fen);
    const uci = line.pv[0];
    const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    if (chess.isGameOver() || seen.has(positionKey(chess.fen()))) continue;
    // Fewer optional trades leave more to play for.
    const trade = move.captured === "q" ? 0.3 : move.captured ? 0.7 : 1;
    options.push({ uci, weight: (trade * ((likely.get(uci) ?? 0) + 0.01)) / (1 + (score / 40) ** 2) });
  }
  let left = Math.random() * options.reduce((sum, option) => sum + option.weight, 0);
  return (options.find((option) => (left -= option.weight) <= 0) ?? options.at(-1))?.uci ?? null;
}

// ---- grading ----

/** Like grade(), but every move gets a rating. Needs the two best lines from before the move. */
function verdict(node) {
  const found = grade(node);
  if (found && found !== "best") return found;
  if (node.san.endsWith("#")) return "best";
  const before = node.parent.ev;
  if (!before || before.depth < 10) return null;
  const turn = moverOf(node);
  const had = shareFor(before, turn);
  if (found === "best") {
    const second = node.parent.search?.lines[1];
    if (!second) return "best"; // the only legal move
    const next = shareFor(second, turn);
    if (had >= 45 && next < 90 && sacrifice(node.parent.fen, node.uci)) return "brilliant";
    const recapture = node.parent.uci?.slice(2, 4) === node.uci.slice(2, 4);
    if (had >= 40 && had - next >= 15 && !recapture) return "great";
    return "best";
  }
  if (!node.ev || node.ev.depth < 10) return null;
  return had - shareFor(node.ev, turn) < 2 ? "excellent" : "good";
}

// Typical challenge accuracy by Lichess blitz rating. The level (84% on average) comes from 80 simulated
// 15-move challenges, Maia against itself; the slope comes from weighing Maia's choices on a wider set of positions.
const TYPICAL = [[650, 81], [2600, 88.5]];
// Points above or below typical. A run of 15 moves swings by about 7 points on luck alone.
const LETTERS = [[13, "A+"], [7, "A"], [0, "B"], [-8, "C"], [-16, "D"], [-Infinity, "F"]];
const KEY = new Set(["brilliant", "great", "inaccuracy", "mistake", "miss", "blunder"]);

/** Rates each move from `start` to the end of `path`. Null if there was too little analysis to go on. */
export function buildReport({ start, path, side, ending, elo }) {
  for (const node of path) {
    node.verdict = verdict(node);
    // Kept as they were graded: later, deeper analysis may change its mind.
    const best = node.parent.ev?.best;
    node.better = best && best !== node.uci ? best : null;
    node.reply = node.ev?.best ?? null;
    const [before, after] = [nodeShare(node.parent), nodeShare(node)];
    node.drop = before === null || after === null ? 0 : (moverOf(node) === "w" ? 1 : -1) * (before - after);
  }
  const summary = (turn) => {
    const all = accuracies(path, turn);
    const counts = {};
    for (const node of path) if (moverOf(node) === turn && node.verdict) counts[node.verdict] = (counts[node.verdict] ?? 0) + 1;
    return { accuracy: all.length ? all.reduce((a, b) => a + b, 0) / all.length : null, counts };
  };
  const you = summary(side);
  if (you.accuracy === null) return null;
  const them = summary(side === "w" ? "b" : "w");

  // Finishing better or worse than you started moves the score by up to 5 points.
  const [before, after] = [nodeShare(start) ?? 50, nodeShare(path.at(-1)) ?? 50];
  const gained = Math.max(-5, Math.min(5, ((side === "w" ? 1 : -1) * (after - before)) / 10));
  const par = interpolate(TYPICAL, toLichess(elo));
  const letter = (score) => LETTERS.find(([least]) => Math.round(score - par) >= least)[1];
  you.letter = letter(you.accuracy + gained);
  them.letter = them.accuracy === null ? null : letter(them.accuracy - gained);
  return {
    side, ending, you, them, par,
    keys: path.filter((node) => moverOf(node) === side && KEY.has(node.verdict)),
    line: [start, ...path],
  };
}

export const isSlip = (node) => ["inaccuracy", "mistake", "miss", "blunder"].includes(node.verdict);

export function remember(entry) {
  write(HISTORY, [entry, ...read(HISTORY, [])].slice(0, 50));
}

// ---- dialogs ----

export class ChallengeSetup {
  /** onStart(config) begins the search for a position; onCancel() runs when the dialog closes. */
  constructor({ onStart, onCancel }) {
    this.dialog = $("challenge-setup");
    this.form = $("challenge-form");
    const group = (label, side) => {
      const box = el("optgroup", { label });
      box.append(...FEATURED.filter((item) => item.side === side).map((item) => new Option(item.title, item.title)));
      return box;
    };
    $("challenge-opening").append(new Option("Surprise me", ""), group("White openings", "w"), group("Black openings", "b"));

    const saved = read(CONFIG, {});
    for (const [name, value] of Object.entries(saved)) if (this.form.elements[name]) this.form.elements[name].value = value;
    if ($("challenge-opening").selectedIndex < 0) $("challenge-opening").selectedIndex = 0;

    this.dialog.addEventListener("click", (event) => {
      const level = event.target.closest("[data-level]")?.dataset.level;
      if (!level) return;
      $("challenge-elo").value = level;
      this.show();
    });
    $("challenge-opening").addEventListener("change", (event) => {
      const item = FEATURED.find((other) => other.title === event.target.value);
      if (item) $("challenge-side").value = item.side;
    });
    this.form.addEventListener("input", () => this.show());
    this.form.addEventListener("submit", (event) => {
      event.preventDefault();
      const { opening, side, movesIn, toPlay, elo } = this.form.elements;
      const config = { opening: opening.value, side: side.value, movesIn: Number(movesIn.value), toPlay: Number(toPlay.value), elo: Number(elo.value) };
      write(CONFIG, config);
      onStart({ ...config, side: config.side === "random" ? random(["w", "b"]) : config.side });
    });
    this.dialog.addEventListener("close", onCancel);
  }

  show() {
    const { movesIn, toPlay, elo } = this.form.elements;
    $("challenge-in-out").textContent = movesIn.value;
    $("challenge-length-out").textContent = toPlay.value;
    $("challenge-elo-out").textContent = elo.value;
    for (const button of this.dialog.querySelectorAll("[data-level]")) button.setAttribute("aria-pressed", String(button.dataset.level === elo.value));
  }

  open() {
    this.show();
    this.busy("");
    const past = read(HISTORY, []).slice(0, 5);
    $("challenge-past").hidden = !past.length;
    $("challenge-past-list").replaceChildren(...past.map((item) => el("li", {},
      el("b", { textContent: item.letter }),
      el("span", { textContent: item.title }),
      el("small", { textContent: `${item.side === "w" ? "White" : "Black"} vs ${item.elo}, ${item.accuracy}% accuracy` }))));
    this.dialog.showModal();
  }

  /** Shows progress and locks the form, or unlocks it when `text` is empty. */
  busy(text) {
    $("challenge-status").textContent = text;
    $("challenge-error").textContent = "";
    $("challenge-fields").disabled = Boolean(text);
  }

  fail(message) {
    this.busy("");
    $("challenge-error").textContent = message;
  }
}
