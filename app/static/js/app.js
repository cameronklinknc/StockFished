import { Chess } from "../vendor/chess.js";
import { Board, pieceSvg, readPlacement } from "./board.js";
import { ChallengeSetup, LEVEL, buildReport, isSlip, moverOf, pickOpening, pickSetupMove, positionKey, remember } from "./challenge.js";
import { Engine, FLAVORS, canThread } from "./engine.js";
import * as insights from "./insights.js";
import { Graph } from "./graph.js";
import { Library } from "./library.js";
import { humanMove, humanMoves, warmUp } from "./maia.js";
import { GRADES, MoveList, gradeFor, gradeIcon } from "./moves.js";
import { bookLine, openingAt, ready as openingsReady } from "./openings.js";
import { Review } from "./review.js";
import { DEFAULT_POSITION, Tree, checkFen, nextOf } from "./tree.js";

const $ = (id) => document.getElementById(id);
const CORES = Math.min(navigator.hardwareConcurrency || 2, 32);
const TIMES = [1, 2, 3, 5, 8, 10, 15, 20, 30, 60, 0]; // seconds; 0 = no limit

// ---- settings ----

const PIECES = { p: "pawns", n: "knights", b: "bishops", r: "rooks", q: "queen", k: "king" };
const ALL_PIECES = Object.keys(PIECES).join("");
const DEFAULTS = {
  engineOn: true, flavor: "full", accuracy: 100, time: 10, lines: 3, threads: Math.max(1, CORES - 1), hash: 32,
  mainline: true, gauge: true,
  inline: false, nested: false, hideVariations: false, liveAnnotations: true, moveGrades: false,
  bestArrows: true, variationArrows: false, maneuverArrows: false, moveAnnotations: false,
  undefended: false, pinned: false, checkable: false, trapped: false,
  attacks: false, attackSide: "both", attackPieces: { mine: ALL_PIECES, theirs: ALL_PIECES },
};
const GROUPS = {
  General: { mainline: "Show mainline analysis", gauge: "Show evaluation gauge" },
  "Move list": { moveGrades: "Show icons in the move list", inline: "Inline notation", nested: "Show side lines nested", hideVariations: "Enable hiding of nested lines", liveAnnotations: "Live engine annotations" },
  Board: {
    attacks: "Show attacked squares",
    bestArrows: "Show best move arrows", variationArrows: "Show arrows for moves already tried", maneuverArrows: "Show maneuver arrows",
    moveAnnotations: "Show move icons on the board", undefended: "Show undefended pieces", pinned: "Show pinned pieces",
    checkable: "Show checkable king", trapped: "Show trapped pieces",
  },
};

const stored = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
};
const S = { ...DEFAULTS, ...(stored("stockfished.settings") ?? stored("plyscope.settings")) }; // plyscope: the app's first name
// One-time changes for settings saved by earlier versions.
if (!(S.look >= 2)) S.liveAnnotations = true; // graded move list
if (!(S.look >= 3)) S.moveAnnotations = false; // badges on the board are now opt-in
if (!(S.look >= 4)) S.variationArrows = false; // only wanted by choice
S.look = 4;
S.threads = Math.min(Math.max(1, S.threads), CORES);
if (!FLAVORS[S.flavor]) S.flavor = DEFAULTS.flavor;
if (!(S.accuracy >= 50 && S.accuracy <= 100)) S.accuracy = DEFAULTS.accuracy;
if (!["mine", "theirs", "both"].includes(S.attackSide)) S.attackSide = DEFAULTS.attackSide;
if (typeof S.attackPieces?.mine !== "string" || typeof S.attackPieces.theirs !== "string") S.attackPieces = DEFAULTS.attackPieces;
if (!TIMES.includes(S.time)) S.time = DEFAULTS.time;
const saveSettings = () => localStorage.setItem("stockfished.settings", JSON.stringify(S));
const flavorInUse = () => (canThread() ? S.flavor : "single");

// ---- state ----

let tree = new Tree();
let current = tree.root;
let threat = null; // { node, search } while threat mode is on
let play = null; // { engine: "w"|"b", elo, asked: node, failed } while playing; elo is a human-like rating, or 0 for full-strength Stockfish
let drill = null; // { item, side, line: [uci], hints, slips, slip, kept: the game to go back to } while practising an opening
let setup = null; // { config, target, tree, node, book, title, info, tries, closest } while a challenge position is being found
// { config, title, start: node, end: node, phase: "playing"|"grading"|"ungraded"|"done", ending, report, view: "summary"|"moves", retry: { node, wrong, found }, kept } during and after a challenge
let challenge = null;
let menuNode = null;
let review = null; // { nodes, index, multipv } while the whole game is being reviewed

const board = new Board($("board"), { onMove: userMove });
const moveList = new MoveList($("moves"), { onSelect: goTo, onMenu: openMoveMenu });
moveList.currentNode = () => current;
const library = new Library({ onPractise: startDrill, onShow: showOpening });
const graph = new Graph($("graph"), { onSelect: goTo });
const challengeSetup = new ChallengeSetup({ onStart: startSetup, onCancel: cancelSetup });
const reviewPanel = new Review({ onSelect: reviewFrom });

const engine = new Engine({
  onInfo(job, info) {
    if (job.kind === "play") return;
    if (job.kind === "setup") {
      if (setup) setup.info = info;
      return;
    }
    if (job.kind === "threat") {
      if (threat?.node === job.node) threat.search = info;
    } else {
      const { search: old, ev } = job.node;
      const [{ cp, mate, pv }] = info.lines;
      if (!ev || info.depth >= ev.depth) job.node.ev = { cp, mate, depth: info.depth, best: pv[0] };
      // A quick review pass never replaces a deeper result.
      if (!old || info.depth >= old.depth || (job.kind !== "review" && old.key !== job.key)) job.node.search = { ...info, key: job.key, done: false };
    }
    queueRefresh();
  },
  onDone(job, best) {
    if (job.kind === "play") {
      if (play && job.node === current && best && best !== "(none)") opponentMove(best);
      return;
    }
    if (job.kind === "setup") {
      if (setup) setupSearched();
      return;
    }
    if (job.kind === "review") {
      if (!review) return;
      // On a busy computer the quick pass can be too shallow to rate a move: give it one longer try.
      review.longer = !review.longer && (job.node.ev?.depth ?? 0) < 12;
      if (!review.longer) review.index++;
      continueReview();
      return;
    }
    if (job.kind === "analysis" && job.node.search) job.node.search.done = true;
    queueRefresh();
  },
  onStatus(status) {
    if (status === "error") {
      review = null;
      if (challenge?.phase === "grading") challenge.phase = "ungraded";
      if (setup) failSetup("The engine failed to start. Close this and try another engine under Tune.");
    }
    queueRefresh();
  },
});

const turnOf = (fen) => fen.split(" ")[1];

function outcome(node) {
  node.outcome ??= (() => {
    const chess = new Chess(node.fen);
    if (chess.isCheckmate()) return chess.turn() === "w" ? "Checkmate. Black wins." : "Checkmate. White wins.";
    if (chess.isStalemate()) return "Stalemate. Draw.";
    if (chess.isInsufficientMaterial()) return "Draw: not enough material to mate.";
    return "";
  })();
  return node.outcome;
}

// ---- engine control ----

function runEngine({ deeper = false } = {}) {
  if (review || setup) return; // browsing is fine while a review runs
  threat = threat && { node: current, search: null };
  if (play) {
    if (turnOf(current.fen) === play.engine && !current.children.length && !outcome(current)) askOpponent();
    else engine.stop();
    return;
  }
  if (!S.engineOn || outcome(current)) {
    engine.stop();
    return;
  }
  engine.load(flavorInUse());
  const limit = deeper || S.time === 0 ? "infinite" : `movetime ${S.time * 1000}`;
  if (threat) {
    const fen = insights.passTurn(current.fen);
    if (fen) {
      engine.analyse({ kind: "threat", node: current, fen, turn: turnOf(fen), multipv: 1, limit });
      return;
    }
    threat = null;
    toast("No threat to show while in check.");
  }
  // A lower target needs more candidates to choose from.
  const multipv = S.accuracy < 100 ? Math.max(S.lines, 10) : S.lines;
  const key = `${flavorInUse()}/${multipv}/${S.time}`;
  if (!deeper && current.search?.done && current.search.key === key) {
    engine.stop();
    return;
  }
  analyse("analysis", { limit, multipv, key });
}

/** Gets the opponent's reply to the position on the board. */
async function askOpponent() {
  if (!play.elo) {
    engine.load(flavorInUse());
    analyse("play", { limit: "movetime 900", multipv: 1 });
    return;
  }
  engine.stop();
  const [game, from] = [play, current];
  if (game.asked === from) return;
  Object.assign(game, { asked: from, failed: false });
  try {
    // A short pause, so the reply doesn't land on top of your own move.
    const [uci] = await Promise.all([humanMove(from.fen, game.elo), new Promise((done) => setTimeout(done, 700))]);
    if (play === game && current === from) opponentMove(uci);
  } catch (error) {
    console.error(error);
    game.failed = true;
  }
  game.asked = null;
  refresh();
}

function opponentMove(uci) {
  const node = tree.playUci(current, uci);
  if (node && !endChallenge(node)) goTo(node);
}

const mainline = () => [tree.root, ...tree.path(tree.last())];
const follow = (node) => (S.nested ? node.children[0] : nextOf(node));

/** The line shown in the move list, graph and review. */
function shownLine() {
  const out = [tree.root];
  for (let node = follow(tree.root); node; node = follow(node)) out.push(node);
  return out;
}

function startReview() {
  const nodes = shownLine().filter((node) => !outcome(node) && (node.ev?.depth ?? 0) < 16);
  if (!nodes.length) return toast("Every move is already reviewed.");
  threat = null;
  S.engineOn = true;
  if (!S.liveAnnotations || !S.mainline) Object.assign(S, { liveAnnotations: true, mainline: true });
  saveSettings();
  syncToggles();
  review = { nodes, index: 0 };
  engine.load(flavorInUse());
  continueReview();
}

function continueReview() {
  const node = review.nodes[review.index];
  if (node) {
    analyse("review", { node, limit: `movetime ${review.longer ? 2000 : 500}`, multipv: review.multipv ?? 1, key: "review" });
  } else {
    review = null;
    if (challenge?.phase === "grading") finishGrading();
    else toast("Review finished.");
    save();
    runEngine();
  }
  refresh();
}

function stopReview() {
  if (!review) return;
  review = null;
  if (challenge?.phase === "grading") challenge.phase = "ungraded";
  engine.stop();
  save();
}

function analyse(kind, { node = current, ...options }) {
  // Sending the whole move list lets the engine see repetitions.
  engine.options = { Threads: S.threads, Hash: S.hash };
  let root = node; // not always the board's own tree: challenges are prepared on another one
  while (root.parent) root = root.parent;
  engine.analyse({ kind, node, fen: root.fen, moves: tree.path(node).map((n) => n.uci), turn: turnOf(node.fen), ...options });
}

// ---- moving around ----

function goTo(node) {
  current = node;
  if (challenge?.retry && ![challenge.retry.node.parent, challenge.retry.found].includes(node)) challenge.retry = null;
  for (const step of tree.path(node)) step.parent.active = step;
  save();
  render();
  runEngine();
  refresh();
  if (!node.children.length) queueReply();
  sharePosition();
}

function userMove(move) {
  if (drill && !drillMove(move)) return;
  if (challenge?.retry && !challenge.retry.found && !retryMove(move)) return;
  const node = tree.play(current, move);
  if (!node || endChallenge(node)) return;
  goTo(node);
  queueReply();
}

function load(next, node = next.root, resumed = null) {
  stopReview();
  tree = next;
  challenge = resumed;
  play = challengeOpponent();
  threat = null;
  drill = null;
  goTo(node);
}

/** The game on the board, or null if there's nothing to lose. */
const keepGame = () => (tree.root.children.length || tree.root.fen !== DEFAULT_POSITION ? { tree, current, flipped: board.flipped, challenge } : null);

function restoreGame(kept) {
  board.setFlipped(kept.flipped);
  load(kept.tree, kept.current, kept.challenge);
}

/** Loads a new game over the current one, offering the old one back. */
function replaceGame(next, node, message, flipped = board.flipped) {
  const kept = drill ? drill.kept : keepGame();
  board.setFlipped(flipped);
  load(next, node);
  if (kept) toast(message, () => restoreGame(kept));
}

// ---- openings ----

function showOpening(item, side) {
  const next = new Tree();
  let node = next.root;
  for (const san of item.moves) node = next.play(node, san);
  replaceGame(next, node, `${item.title} loaded.`, side === "b");
}

/** Practice: the app plays the other side of the line and checks each of your moves against it. */
function startDrill(item, side, hints = true) {
  const scratch = new Tree();
  let node = scratch.root;
  for (const san of item.moves) node = scratch.play(node, san);
  const kept = drill ? drill.kept : keepGame();
  board.setFlipped(side === "b");
  load(new Tree());
  drill = { item, side, line: scratch.path(node).map((n) => n.uci), hints, slips: 0, slip: null, kept };
  goTo(tree.root);
}

function endDrill() {
  const { kept } = drill;
  drill = null;
  if (kept) toast("Practice ended.", () => restoreGame(kept), "Back to my game");
}

const drillStep = () => tree.path(current).length;
const drillOver = () => drillStep() >= drill.line.length;
const drillTurn = () => !drillOver() && turnOf(current.fen) === drill.side;

/** Whether a move may be played. Moving on after the last book move ends the practice. */
function drillMove(move) {
  if (drillOver()) {
    endDrill();
    return true;
  }
  if (move.from + move.to + (move.promotion ?? "") === drill.line[drillStep()]) {
    drill.slip = null;
    return true;
  }
  drill.slips++;
  drill.slip = new Chess(current.fen).move(move).san;
  render();
  refresh();
  return false;
}

let replyTimer = 0;
function queueReply() {
  clearTimeout(replyTimer);
  if (!drill || drillOver() || drillTurn()) return;
  const from = current;
  replyTimer = setTimeout(() => {
    if (!drill || current !== from) return;
    const node = tree.playUci(current, drill.line[drillStep()]);
    if (node) goTo(node);
  }, 550);
}

function drillText() {
  if (drillOver()) {
    if (!drill.slips) return drill.hints ? "Line complete. Now try it without hints." : "Line complete from memory, no mistakes.";
    return `Line complete, with ${drill.slips} wrong ${drill.slips === 1 ? "try" : "tries"}.`;
  }
  if (!drillTurn()) return current.children.length ? "Step forward to carry on." : `${drill.side === "w" ? "Black" : "White"} replies\u2026`;
  if (drill.slip) return `${drill.slip} isn't the move in this line. Follow the green arrow.`;
  return drill.hints ? "Your move. Follow the green arrow." : "Your move. What comes next?";
}

function renderDrill() {
  $("drill").hidden = !drill;
  if (!drill) return;
  $("drill-title").textContent = `Practicing: ${drill.item.title}`;
  $("drill-text").textContent = drillText();
  $("drill-hints").hidden = drillOver();
  $("drill-hints").textContent = drill.hints ? "Hide hints" : "Show hints";
  $("drill-again").hidden = !drillOver();
  $("drill-again").textContent = drill.hints ? "Try without hints" : "Go again";
  $("drill-back").hidden = !drill.kept;
  $("drill-stop").textContent = drillOver() ? "Analyze from here" : "Stop";
}

// ---- challenges ----

const challengeOpponent = () => (challenge?.phase === "playing" ? { engine: challenge.config.side === "w" ? "b" : "w", elo: challenge.config.elo } : null);
/** The moves made since the challenge began, up to `node`. */
const challengePath = (node) => tree.path(node).slice(tree.path(challenge.start).length);
const ownMoves = (node) => challengePath(node).filter((step) => moverOf(step) === challenge.config.side).length;

function startSetup(config) {
  stopReview();
  warmUp();
  setup = { config, target: config.movesIn * 2 + (config.side === "b" ? 1 : 0), tries: 0, closest: null };
  engine.load(flavorInUse());
  openSetupLine();
}

function openSetupLine() {
  let title, line, node;
  // Skip lines that leave a side short of material: the engine may call them level, but people can't play them that way.
  for (let i = 0; i < 20 && (!node || Math.abs(insights.material(node.fen)) > 1); i++) {
    const pick = pickOpening(setup.config.opening);
    title = pick.title;
    line = new Tree();
    node = line.root;
    for (const san of pick.moves.slice(0, setup.target)) node = line.play(node, san);
  }
  Object.assign(setup, { title, tree: line, node, book: line.path(node).length });
  searchSetup();
}

function searchSetup() {
  const made = setup.tree.path(setup.node).length;
  const ready = made >= setup.target;
  challengeSetup.busy(ready ? "Checking that the position is level\u2026" : `Setting up move ${Math.min(Math.floor(made / 2) + 1, setup.config.movesIn)} of ${setup.config.movesIn}\u2026`);
  setup.info = null;
  analyse("setup", { node: setup.node, limit: `movetime ${ready ? 700 : 120}`, multipv: ready ? 1 : 8 });
}

async function setupSearched() {
  const job = setup;
  const { tree: line, node, info, target, title, config } = job;
  if (line.path(node).length < target) {
    const seen = new Set([line.root, ...line.path(node)].map((step) => positionKey(step.fen)));
    let likely;
    try {
      likely = info && await humanMoves(node.fen, config.elo);
    } catch (error) {
      console.error(error);
      if (setup === job) failSetup("The human-like opponent failed to start. Reload the app and try again.");
      return;
    }
    if (setup !== job) return; // cancelled meanwhile
    const uci = info && pickSetupMove(info.lines, node.fen, seen, likely);
    if (!uci) return retrySetup();
    setup.node = line.playUci(node, uci);
    return searchSetup();
  }
  if (info) {
    const { cp, mate } = info.lines[0];
    const uneven = Math.max(0, Math.abs(insights.material(node.fen)) - 1); // pawns' worth beyond a single pawn
    const off = mate !== null ? Infinity : Math.abs(cp) + uneven * 100;
    if (off < (setup.closest?.off ?? Infinity)) setup.closest = { off, title, moves: line.path(node).map((step) => step.uci) };
    if (off <= LEVEL) return beginChallenge();
  }
  retrySetup();
}

/** Takes back a few engine moves, or starts another line if there are too few to matter. */
function retrySetup() {
  setup.tries++;
  if (setup.tries >= 8 && setup.closest) return beginChallenge();
  if (setup.tries >= 20) return failSetup("Couldn't find a level position. Try again, or change the opening or number of moves.");
  if (setup.tries % 3 === 0 || setup.tree.path(setup.node).length - setup.book < 8) return openSetupLine();
  for (let i = 0; i < 6; i++) setup.node = setup.node.parent;
  searchSetup();
}

function failSetup(message) {
  setup = null;
  engine.stop();
  challengeSetup.fail(message);
}

function cancelSetup() {
  if (!setup) return;
  setup = null;
  runEngine();
  refresh();
}

function beginChallenge() {
  const { config, closest } = setup;
  setup = null;
  challengeSetup.dialog.close();
  playChallenge(config, closest.title, closest.moves);
  if (closest.off > LEVEL) toast("This was the most level position found for that opening. One side is slightly better.");
}

function playChallenge(config, title, moves) {
  const kept = drill ? drill.kept : challenge ? challenge.kept : keepGame();
  const next = new Tree();
  let node = next.root;
  for (const uci of moves) node = next.playUci(node, uci);
  board.setFlipped(config.side === "b");
  load(next, node, { config, title, start: node, end: null, phase: "playing", ending: "", report: null, kept });
}

/** Why the challenge is over after this move, or "" if it goes on. */
function challengeEnding(node) {
  const over = outcome(node);
  if (over.startsWith("Checkmate")) return moverOf(node) === challenge.config.side ? "You won by checkmate." : "You were checkmated.";
  if (over) return over;
  const key = positionKey(node.fen);
  if ([tree.root, ...tree.path(node)].filter((step) => positionKey(step.fen) === key).length >= 3) return "Draw by repetition.";
  if (Number(node.fen.split(" ")[4]) >= 100) return "Draw: 50 moves without a capture or pawn move.";
  return ownMoves(node) >= challenge.config.toPlay ? `You played all ${challenge.config.toPlay} moves.` : "";
}

/** Ends the challenge and starts grading if `node` was its last move. */
function endChallenge(node, ending = challenge?.phase === "playing" ? challengeEnding(node) : "") {
  if (!ending) return false;
  if (outcome(node) && !node.san.endsWith("#")) node.ev = { cp: 0, mate: null, depth: 99, best: null };
  Object.assign(challenge, { end: node, ending });
  play = null;
  gradeChallenge();
  goTo(node);
  return true;
}

function gradeChallenge() {
  threat = null;
  challenge.phase = "grading";
  review = { nodes: [challenge.start, ...challengePath(challenge.end)].filter((node) => !outcome(node)), index: 0, multipv: 2 };
  engine.load(flavorInUse());
  continueReview();
}

function finishGrading() {
  const { config, title, start, end, ending } = challenge;
  const report = buildReport({ start, path: challengePath(end), side: config.side, ending, elo: config.elo });
  if (!report) {
    challenge.phase = "ungraded";
    return toast("The engine didn't get deep enough to grade this. Try again.");
  }
  Object.assign(challenge, { report, phase: "done", view: "summary", retry: null });
  remember({ title, side: config.side, elo: config.elo, letter: report.you.letter, accuracy: Math.round(report.you.accuracy), date: Date.now() });
  render();
}

// ---- reviewing a challenge ----

const reviewing = () => challenge?.phase === "done";

function reviewFrom(node) {
  challenge.view = "moves";
  goTo(node);
}

/** The move of the game that the board is showing, or was branched off from. */
function reviewedMove() {
  const { line } = challenge.report;
  if (challenge.retry) return challenge.retry.node;
  for (let node = current, inside = false; node; node = node.parent, inside = true) {
    const at = line.indexOf(node);
    if (at >= 0) return inside ? line[at + 1] ?? node : node;
  }
  return line[0];
}

/** While retrying, only the best move or one nearly as strong is let through. */
function retryMove(move) {
  const { retry } = challenge;
  const uci = move.from + move.to + (move.promotion ?? "");
  const turn = moverOf(retry.node);
  const lines = current.search?.lines ?? [];
  const found = lines.find((line) => line.pv[0] === uci);
  const close = found && uci !== retry.node.uci && insights.shareFor(lines[0], turn) - insights.shareFor(found, turn) < 3;
  if (uci === retry.node.better || close) {
    retry.found = tree.play(current, move);
    return true;
  }
  retry.wrong = new Chess(current.fen).move(move).san;
  render();
  refresh();
  return false;
}

function renderReview() {
  const [summary, moves] = [reviewing() && challenge.view === "summary", reviewing() && challenge.view === "moves"];
  document.body.classList.toggle("report-open", summary);
  document.body.classList.toggle("reviewing", moves);
  $("report").hidden = !summary;
  $("coach").hidden = !moves;
  $("board").dataset.grade = (reviewing() && current.verdict) || "";
  if (summary) reviewPanel.summary(challenge.report, challenge.config.elo);
  if (moves) reviewPanel.coach(challenge, current);
}

function challengeText() {
  const { phase, config } = challenge;
  if (phase === "grading") return `Grading your moves: ${(review?.index ?? 0) + 1} of ${review?.nodes.length ?? 1}.`;
  if (phase === "ungraded") return "Your moves haven't been graded yet.";
  const tip = tree.last();
  if (current !== tip) return "Looking back. Go to the last move to carry on.";
  if (play?.failed) return "Your opponent couldn't move. Step back and forward again to retry.";
  const turn = turnOf(tip.fen) === config.side ? "Your move" : "Your opponent is thinking";
  return `${turn}. ${ownMoves(tip)} of ${config.toPlay} played against a ${config.elo}.`;
}

function renderChallenge() {
  renderReview();
  $("challenge").hidden = !challenge || reviewing();
  if ($("challenge").hidden) return;
  const { phase, config, title, kept } = challenge;
  const playing = phase === "playing";
  $("challenge-title").textContent = `Challenge: ${title}`;
  const text = challengeText();
  if ($("challenge-text").textContent !== text) $("challenge-text").textContent = text; // announced only when it changes
  const bar = $("challenge-progress");
  bar.hidden = phase === "ungraded";
  bar.max = playing ? config.toPlay : review?.nodes.length ?? 1;
  bar.value = playing ? ownMoves(tree.last()) : review?.index ?? 0;
  $("challenge-grade").hidden = phase !== "ungraded";
  $("challenge-finish").hidden = !playing;
  $("challenge-finish").disabled = playing && !ownMoves(tree.last());
  $("challenge-quit").textContent = playing ? "Quit" : "Close";
  $("challenge-back").hidden = playing || !kept;
}

function renderOpening() {
  const opening = openingAt(current);
  $("opening").hidden = !opening;
  if (!opening) return;
  $("opening-name").textContent = opening.title;
  $("opening-variation").textContent = opening.detail;
  $("opening-eco").textContent = opening.eco;
}

// ---- pocket manual (a second window) ----

const channel = new BroadcastChannel("stockfished");
channel.addEventListener("message", ({ data }) => {
  if (data.type === "hello") return sharePosition();
  if (data.type !== "show" && data.type !== "practice") return;
  document.querySelector("dialog[open]")?.close();
  if (data.type === "show") showOpening(data, data.side);
  else startDrill(data, data.side);
  channel.postMessage({ type: "done" });
});

/** Lets the manual turn to this position. Practising from memory stays private. */
function sharePosition() {
  if (!namesLoaded || (drill && !drill.hints)) return;
  channel.postMessage({ type: "position", moves: tree.root.fen === DEFAULT_POSITION ? bookLine(current) : [] });
}

let namesLoaded = false;
let manual = null;
function openManual() {
  if (!manual || manual.closed) {
    // Half the screen, on the right, until it has been moved or resized.
    const [x, y, w, h] = [screen.availLeft ?? 0, screen.availTop ?? 0, screen.availWidth, screen.availHeight];
    const { width, height, left, top } = stored("stockfished.manual") ?? { width: Math.floor(w / 2), height: h - 40, left: x + Math.ceil(w / 2), top: y };
    // Opening by name without an address finds a manual that is already open, and keeps its page.
    manual = window.open("", "stockfished-manual", `popup,width=${width},height=${height},left=${left},top=${top}`);
    if (!manual) return toast("The manual was blocked. Allow pop-ups for this app, then try again.");
    if (manual.location.pathname !== "/manual.html") manual.location.replace("/manual.html");
  }
  manual.focus();
}

const packEvals = (line) => line.map(({ ev }) => ev && [ev.cp, ev.mate, ev.depth, ev.best]);
const unpackEvals = (line, evals) => line.forEach((node, i) => {
  const [cp, mate, depth, best] = evals?.[i] ?? [];
  if (depth) node.ev = { cp, mate, depth, best };
});

/** An unfinished challenge survives a reload. */
const packChallenge = () => {
  if (!challenge || challenge.phase === "done") return null;
  const { config, title, start, end, phase, ending } = challenge;
  return { config, title, phase, ending, start: tree.path(start).length, end: end && tree.path(end).length };
};
function unpackChallenge(packed) {
  const line = mainline();
  const [from, to] = [line[packed?.start], line[packed?.end]];
  if (!from || (packed.phase !== "playing" && !to)) return;
  challenge = { ...packed, start: from, end: to ?? null, phase: packed.phase === "playing" ? "playing" : "ungraded", report: null, kept: null };
  play = challengeOpponent();
}

const save = () => {
  try {
    localStorage.setItem("stockfished.game", JSON.stringify({ pgn: tree.toPgn(), path: tree.path(current).map((n) => n.uci), flipped: board.flipped, evals: packEvals(mainline()), line: shownLine().slice(1).map((n) => n.uci), lineEvals: packEvals(shownLine()), challenge: packChallenge() }));
  } catch { /* storage full or blocked: the session still works */ }
};

// ---- rendering ----

function render() {
  const chess = new Chess(current.fen);
  const dests = new Map();
  const looking = challenge?.phase === "playing" && current !== tree.last(); // no taking moves back
  if (drill ? drillOver() || drillTurn() : !looking && (!play || chess.turn() !== play.engine)) {
    for (const move of chess.moves({ verbose: true })) {
      if (!dests.has(move.from)) dests.set(move.from, []);
      dests.get(move.from).push({ to: move.to, promotion: move.promotion });
    }
  }
  board.set({
    fen: current.fen,
    lastMove: current.uci && [current.uci.slice(0, 2), current.uci.slice(2, 4)],
    check: chess.inCheck() ? chess.findPiece({ type: "k", color: chess.turn() })[0] : null,
    dests,
  });
  $("fen").value = current.fen;
  $("fen").setCustomValidity("");
  renderOpening();
  renderDrill();
  moveList.render(tree, current, reviewing() ? { ...S, moveGrades: true } : S, outcome(current));
  for (const action of ["first", "prev"]) document.querySelector(`[data-action="${action}"]`).disabled = !current.parent;
  for (const action of ["next", "last"]) document.querySelector(`[data-action="${action}"]`).disabled = !current.children.length;
}

let refreshTimer = 0;
function queueRefresh() {
  refreshTimer ||= setTimeout(() => {
    refreshTimer = 0;
    refresh();
  }, 90);
}

/** Everything that depends on engine output or display settings. */
function refresh() {
  const analysing = S.engineOn && !play;
  const over = outcome(current);
  const search = analysing ? (threat ? threat.search : current.search) : null;
  const evaluation = analysing ? current.search?.lines[0] : null;

  $("engine-switch").setAttribute("aria-checked", String(S.engineOn));
  $("score").textContent = !analysing ? "" : over ? (over.startsWith("Checkmate") ? "#" : "\u00bd") : search ? insights.formatEval(search.lines[0]) : "\u2026";
  $("engine-name").textContent = play?.elo ? `Maia-3, rated ${play.elo}` : FLAVORS[flavorInUse()].short;
  const status = $("engine-status");
  status.classList.toggle("failed", engine.status === "error");
  status.textContent = statusText(search, over);
  $("deeper").disabled = !analysing || Boolean(over) || engine.active?.limit === "infinite";
  $("threat").disabled = !analysing || Boolean(over);
  $("threat").setAttribute("aria-pressed", String(Boolean(threat)));

  document.body.classList.toggle("no-gauge", !S.gauge || !analysing);
  if ($("gauge").classList.contains("flipped") !== board.flipped) {
    $("gauge").classList.toggle("flipped", board.flipped);
    drawAttackPieces();
  }
  let share = evaluation ? insights.whiteShare(evaluation) : null;
  if (over) share = over.includes("White wins") ? 100 : over.includes("Black wins") ? 0 : 50;
  if (share !== null) {
    $("gauge-fill").style.height = `${share}%`;
    $("gauge").setAttribute("aria-label", `Evaluation: White ${Math.round(share)}%`);
  }

  const rowsBefore = $("pv").childElementCount;
  renderLines(search);
  // The move list just changed height: keep the current move in view.
  if ($("pv").childElementCount !== rowsBefore) moveList.reveal(current);
  $("accuracy-note").textContent = accuracyNote();
  moveList.refresh(current);
  const line = shownLine();
  const main = new Set(mainline());
  const fork = line.find((node) => !main.has(node));
  $("side-line").hidden = !fork || Boolean(play);
  if (fork) $("side-line-text").textContent = `Different line from move ${Math.ceil(fork.ply / 2)}`;
  graph.draw(line, current, (node) => gradeFor(node, S));
  $("review-bar").hidden = Boolean(play || drill || (challenge && challenge.phase !== "done")) || line.length < 2;
  $("review").textContent = review ? "Stop review" : "Review game";
  $("review-summary").textContent = reviewSummary(line);
  board.setShapes(shapes(search));
  board.setHeat(heat());

  renderChallenge();
  $("playing").hidden = !play || Boolean(challenge);
  if (play) $("playing-text").textContent = over || (play.failed ? "Your opponent couldn't move. Step back and forward again to retry." : turnOf(current.fen) === play.engine ? "Your opponent is thinking\u2026" : "Your move.");
}

function statusText(search, over) {
  if (!S.engineOn && !play) return "Engine off";
  if (engine.status === "error") return "The engine failed to start. Try another engine under Tune.";
  if (engine.status === "loading") return "Loading engine\u2026";
  if (over) return "Game over";
  if (play) return "Playing";
  if (review) return "Reviewing the game";
  if (!search) return "Starting\u2026";
  const speed = search.nps >= 1e6 ? `${(search.nps / 1e6).toFixed(1)}M/s` : `${Math.round(search.nps / 1000)}k/s`;
  return `Depth ${search.depth}${engine.active ? `, ${speed}` : ", done"}`;
}

function reviewSummary(line) {
  if (review) return `Move ${review.index + 1} of ${review.nodes.length}`;
  const average = (turn) => {
    const all = insights.accuracies(line.slice(1), turn);
    return all.length ? `${Math.round(all.reduce((a, b) => a + b, 0) / all.length)}%` : null;
  };
  const [white, black] = [average("w"), average("b")];
  return white && black ? `Accuracy: White ${white}, Black ${black}` : "";
}

/** The move to recommend when a target accuracy is set, or null to use the engine's best. */
function suggestion() {
  if (S.accuracy >= 100 || !S.engineOn || play || drill || threat || !current.search) return null;
  const turn = turnOf(current.fen);
  return insights.pickMove(current.search, turn, S.accuracy, insights.accuracies(tree.path(current), turn));
}

function accuracyNote() {
  if (S.accuracy >= 100) return "Always suggests the strongest move.";
  const average = (turn) => {
    const all = insights.accuracies(tree.path(current), turn);
    return all.length ? `${Math.round(all.reduce((a, b) => a + b, 0) / all.length)}%` : "\u2013";
  };
  return `Suggests weaker moves that keep your advantage. So far: White ${average("w")}, Black ${average("b")}.`;
}

function renderLines(search) {
  const list = $("pv");
  list.hidden = !S.engineOn || Boolean(play || drill); // engine lines would give the practice away
  if (list.hidden) return;
  const base = threat ? insights.passTurn(current.fen) : current.fen;
  const rows = [];
  const pick = suggestion();
  if (pick) {
    const row = document.createElement("li");
    row.className = "pick";
    const score = document.createElement("b");
    score.textContent = insights.formatEval(pick.line);
    const label = document.createElement("span");
    label.className = "pick-label";
    label.textContent = `Pick ${Math.round(pick.accuracy)}%`;
    row.append(score, label, ...pvMoves(base, pick.line));
    rows.push(row);
  }
  for (let i = 0; i < (threat ? 1 : S.lines); i++) {
    const row = document.createElement("li");
    const line = search?.lines[i];
    if (line) {
      const score = document.createElement("b");
      score.textContent = insights.formatEval(line);
      row.append(score, ...pvMoves(base, line));
    }
    rows.push(row);
  }
  // Leave the row alone mid-click so fast engine updates don't swallow it.
  if (!list.matches(":active")) list.replaceChildren(...rows);
}

function pvMoves(fen, line) {
  if (line.sanFor !== fen) {
    const chess = new Chess(fen);
    line.san = [];
    for (const uci of line.pv.slice(0, 16)) {
      try {
        const number = chess.moveNumber();
        const white = chess.turn() === "w";
        const { san } = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
        line.san.push({ san, number: white ? `${number}.` : line.san.length ? "" : `${number}\u2026` });
      } catch {
        break;
      }
    }
    line.sanFor = fen;
  }
  return line.san.flatMap(({ san, number }, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = san;
    if (threat) button.disabled = true;
    else button.dataset.pv = line.pv.slice(0, index + 1).join(" ");
    if (!number) return [button];
    const label = document.createElement("span");
    label.className = "num";
    label.textContent = number;
    return [label, button];
  });
}

/** Tint for attacked squares. "Mine" is whichever side sits at the bottom of the board. */
function heat() {
  const out = new Map();
  if (!S.attacks) return out;
  current.attacks ??= insights.attacks(current.fen);
  const [mine, theirs] = board.flipped ? ["b", "w"] : ["w", "b"];
  const count = (types, side) => [...types].filter((type) => S.attackPieces[side].includes(type)).length;
  for (const [square, types] of current.attacks) {
    const own = S.attackSide === "theirs" ? 0 : count(types[mine], "mine");
    const enemy = S.attackSide === "mine" ? 0 : count(types[theirs], "theirs");
    if (own || enemy) out.set(square, `${own ? "mine " : ""}${enemy ? "theirs " : ""}n${Math.min(3, Math.max(own, enemy))}`);
  }
  return out;
}

function shapes(search) {
  const out = [];
  const { fen } = current;
  if (S.pinned) for (const pin of insights.pinned(fen)) out.push({ type: "line", from: pin.from, to: pin.king, tone: "pin" });
  if (S.undefended) for (const p of insights.undefended(fen)) out.push({ type: "ring", square: p.square, tone: p.attacked ? "hanging" : "loose" });
  if (S.trapped) for (const square of insights.trapped(fen)) out.push({ type: "ring", square, tone: "trap" });
  if (S.checkable) for (const square of insights.checkable(fen)) out.push({ type: "ring", square, tone: "king" });

  const arrow = (uci, rest) => out.push({ type: "arrow", from: uci.slice(0, 2), to: uci.slice(2, 4), ...rest });
  if (S.variationArrows && !play && current.children.length > 1) {
    current.children.forEach((child, i) => arrow(child.uci, { tone: "branch", width: i ? 0.12 : 0.17, opacity: 0.75 }));
  }
  if (search && threat) {
    arrow(search.lines[0].pv[0], { tone: "threat", width: 0.2 });
  } else if (drill) {
    if (drillTurn() && (drill.hints || drill.slip)) arrow(drill.line[drillStep()], { tone: "branch", width: 0.21, opacity: 0.7 });
  } else if (reviewing()) {
    // One small arrow for the best move, and one in its rating's colour for a bad move that was played.
    const graded = challenge.report.line.includes(current);
    const best = graded ? current.better : search?.lines[0].pv[0];
    if (!challenge.retry) {
      if (graded && isSlip(current)) arrow(current.uci, { tone: "played", width: 0.085, opacity: 0.95 });
      if (S.bestArrows && best) arrow(best, { tone: "best", width: 0.085, opacity: 0.85 });
    }
  } else if (search) {
    const pick = suggestion();
    if (S.bestArrows) {
      // Muted alternatives underneath, then the engine's best, then the accuracy pick on top.
      const best = search.lines[0].pv[0];
      const picked = pick?.line.pv[0];
      const others = new Set(search.lines.slice(0, S.lines).map((line) => line.pv[0]));
      others.delete(best);
      others.delete(picked);
      for (const uci of others) arrow(uci, { tone: "alt", width: 0.15, opacity: 0.3 });
      arrow(best, { tone: "best", width: 0.21, opacity: 0.55 });
      if (picked && picked !== best) arrow(picked, { tone: "pick", width: 0.15, opacity: 0.6 });
    }
    if (S.maneuverArrows) {
      for (const leg of insights.maneuver((pick?.line ?? search.lines[0]).pv)) out.push({ type: "arrow", ...leg, tone: "path", width: 0.12, opacity: 0.75 });
    }
  }
  if ((S.moveAnnotations || reviewing()) && current.uci) {
    const found = gradeFor(current, S);
    const square = current.uci.slice(2, 4);
    if (GRADES[found?.kind]) out.push({ type: "icon", square, svg: gradeIcon(found.kind) });
    else if (found) out.push({ type: "badge", square, text: found.mark, tone: found.kind });
  }
  return out;
}

let toastTimer;
let undo = null;
$("toast-undo").addEventListener("click", () => {
  $("toast").hidden = true;
  undo?.();
});
function toast(message, onUndo = null, label = "Undo") {
  undo = onUndo;
  $("toast-text").textContent = message;
  $("toast-undo").textContent = label;
  $("toast-undo").hidden = !onUndo;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), onUndo ? 8000 : 2600);
}

async function copy(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${label} copied.`);
  } catch {
    toast(`Couldn't copy the ${label}. Select the text and copy it by hand.`);
  }
}

// ---- actions ----

function toggleSetting(key) {
  S[key] = !S[key];
  // The icons come from the live grading, so turning them on needs it running.
  if (S[key] && (key === "moveGrades" || key === "moveAnnotations")) Object.assign(S, { liveAnnotations: true, mainline: true });
  saveSettings();
  syncToggles();
  render();
  refresh();
}

/** Keeps the tool rail and the settings dialog showing the same state. */
function syncToggles() {
  for (const input of document.querySelectorAll("[data-setting]")) input.checked = S[input.dataset.setting];
  for (const button of document.querySelectorAll("[data-toggle]")) button.setAttribute("aria-pressed", String(S[button.dataset.toggle]));
  for (const button of document.querySelectorAll("[data-side]")) button.setAttribute("aria-pressed", String(S.attackSide === button.dataset.side));
  document.querySelector(".sides").hidden = !S.attacks;
  for (const row of document.querySelectorAll(".attack-pieces")) row.hidden = !S.attacks || ![row.dataset.owner, "both"].includes(S.attackSide);
  for (const button of document.querySelectorAll("[data-attack]")) {
    const [side, type] = button.dataset.attack.split(":");
    button.setAttribute("aria-pressed", String(S.attackPieces[side].includes(type)));
  }
}

/** Piece buttons under Attacked squares, drawn in the colour each side is playing. */
function drawAttackPieces() {
  for (const row of document.querySelectorAll(".attack-pieces")) {
    const side = row.dataset.owner;
    const white = (side === "mine") !== board.flipped;
    row.replaceChildren(...Object.entries(PIECES).map(([type, name]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.attack = `${side}:${type}`;
      button.title = `${side === "mine" ? "My" : "Their"} ${name}. Double-click for only ${name}.`;
      button.setAttribute("aria-label", `${side === "mine" ? "My" : "Their"} ${name}`);
      button.innerHTML = pieceSvg(white ? type.toUpperCase() : type);
      return button;
    }));
  }
  syncToggles();
}

/** One click turns a piece type on or off. A double click shows only that type, or all again if it already was. */
let lastPick = null;
function pickAttackPiece(key, double) {
  const [side, type] = key.split(":");
  const now = S.attackPieces[side];
  let next = now.includes(type) ? now.replace(type, "") : now + type;
  if (double && lastPick?.key === key) next = lastPick.before === type ? ALL_PIECES : type;
  lastPick = { key, before: now };
  S.attackPieces = { ...S.attackPieces, [side]: next };
  saveSettings();
  syncToggles();
  refresh();
}

/** Picking a side also turns the overlay on. */
function setAttackSide(side) {
  S.attackSide = side;
  S.attacks = true;
  saveSettings();
  syncToggles();
  refresh();
}

const actions = {
  flip() {
    board.setFlipped(!board.flipped);
    save();
    refresh();
  },
  review() {
    if (!review) return startReview();
    stopReview();
    runEngine();
    refresh();
  },
  engine() {
    stopReview();
    S.engineOn = !S.engineOn;
    saveSettings();
    runEngine();
    refresh();
  },
  deeper() {
    stopReview();
    runEngine({ deeper: true });
    refresh();
  },
  threat() {
    if (!S.engineOn || play || outcome(current)) return;
    stopReview();
    threat = threat ? null : { node: current, search: null };
    runEngine();
    refresh();
  },
  "engine-settings"() {
    const panel = $("engine-settings");
    panel.hidden = !panel.hidden;
    $("engine-settings-toggle").setAttribute("aria-expanded", String(!panel.hidden));
  },
  first: () => goTo(tree.root),
  prev: () => current.parent && goTo(current.parent),
  next: () => current.children.length && goTo(follow(current)),
  last() {
    let node = current;
    while (node.children.length) node = follow(node);
    goTo(node);
  },
  "main-line"() {
    const main = mainline();
    const fork = shownLine().find((node) => !main.includes(node));
    for (const node of main) node.active = node.children[0] ?? null;
    goTo(fork?.parent ?? current);
  },
  openings: () => library.open(),
  manual: openManual,
  opening: () => library.open(openingAt(current)),
  "drill-hints"() {
    drill.hints = !drill.hints;
    drill.slip = null;
    renderDrill();
    refresh();
  },
  "drill-again": () => startDrill(drill.item, drill.side, false),
  "drill-back": () => restoreGame(drill.kept),
  "drill-stop"() {
    endDrill();
    goTo(current);
  },
  best() {
    if (drill) {
      if (!drillTurn()) return;
      const uci = drill.line[drillStep()];
      return userMove({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    }
    if (reviewing()) return actions["review-next"]();
    const best = (suggestion()?.line ?? current.search?.lines[0])?.pv[0];
    if (best && S.engineOn && !play && !threat) goTo(tree.playUci(current, best) ?? current);
  },
  settings: () => $("settings").showModal(),
  editor: openEditor,
  challenge() {
    if (challenge?.phase === "playing") return toast("Finish or quit this challenge first.");
    challengeSetup.open();
  },
  "challenge-finish": () => endChallenge(tree.last(), "You finished early."),
  "challenge-quit"() {
    const { phase, kept } = challenge;
    stopReview();
    challenge = null;
    play = null;
    goTo(current);
    if (phase === "playing" || kept) toast(phase === "playing" ? "Challenge ended." : "Review closed.", kept && (() => restoreGame(kept)), "Back to my game");
  },
  "challenge-grade": gradeChallenge,
  "review-start": () => reviewFrom(challenge.report.line[1]),
  "review-summary"() {
    challenge.view = "summary";
    refresh();
  },
  "review-next"() {
    const { line } = challenge.report;
    const next = challenge.view === "summary" ? line[1] : line[line.indexOf(reviewedMove()) + 1];
    if (next) reviewFrom(next);
    else actions["review-summary"]();
  },
  "review-key"() {
    const { keys } = challenge.report;
    reviewFrom(keys.find((node) => node.ply > reviewedMove().ply) ?? keys[0]);
  },
  "review-best"() {
    const node = reviewedMove();
    challenge.retry = null;
    goTo(tree.playUci(node.parent, node.better) ?? current);
  },
  "review-retry"() {
    challenge.retry = { node: current, wrong: "", found: null };
    goTo(current.parent);
  },
  "challenge-again": () => playChallenge(challenge.config, challenge.title, tree.path(challenge.start).map((node) => node.uci)),
  "challenge-back": () => restoreGame(challenge.kept),
  play() {
    if (challenge?.phase === "playing") return toast("Finish or quit this challenge first.");
    if (outcome(current)) return toast("This game is already over.");
    $("play-side").value = turnOf(current.fen);
    $("play").showModal();
  },
  "stop-play"() {
    play = null;
    goTo(current);
  },
  pgn() {
    $("pgn-text").value = current === tree.root && !tree.root.children.length ? "" : tree.toPgn();
    $("pgn-error").textContent = "";
    $("pgn").showModal();
  },
  "copy-pgn": () => copy(tree.toPgn(), "PGN"),
  "copy-fen": () => copy(current.fen, "FEN"),
  reset() {
    $("pgn").close();
    const next = new Tree();
    replaceGame(next, next.root, "Board reset.");
  },
};

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action], [data-toggle], [data-side], [data-attack], [data-pv], [data-close], [data-tree]");
  if (!event.target.closest("#move-menu")) $("move-menu").hidden = true;
  if (!button) return;
  // After a mouse click, give the keyboard back to the board so space still plays the move.
  if (event.detail && button.closest(".rail")) button.blur();
  if (button.dataset.action) actions[button.dataset.action]();
  else if (button.dataset.toggle) toggleSetting(button.dataset.toggle);
  else if (button.dataset.side) setAttackSide(button.dataset.side);
  else if (button.dataset.attack) pickAttackPiece(button.dataset.attack, event.detail === 2);
  else if (button.dataset.pv) {
    let node = current;
    for (const uci of button.dataset.pv.split(" ")) node = tree.playUci(node, uci) ?? node;
    goTo(node);
  } else if (button.dataset.tree) editTree(button.dataset.tree);
  else button.closest("dialog").close();
});

function openMoveMenu(node, x, y) {
  if (challenge) return; // its moves have to stay as they were played
  menuNode = node;
  const menu = $("move-menu");
  const main = tree.isMainline(node);
  menu.querySelector('[data-tree="promote"]').disabled = main;
  menu.querySelector('[data-tree="main"]').disabled = main;
  menu.querySelector('[data-tree="promote"]').hidden = !S.nested;
  menu.hidden = false;
  menu.style.left = `${Math.min(x, innerWidth - menu.offsetWidth - 8)}px`;
  menu.style.top = `${Math.min(y, innerHeight - menu.offsetHeight - 8)}px`;
  menu.querySelector("button:not(:disabled)").focus();
}

function editTree(kind) {
  $("move-menu").hidden = true;
  if (!menuNode) return;
  if (kind === "remove") {
    const inside = tree.path(current).includes(menuNode);
    const parent = tree.remove(menuNode);
    goTo(inside ? parent : current);
  } else {
    tree.promote(menuNode, kind === "main");
    goTo(current);
  }
  menuNode = null;
}

$("fen").addEventListener("input", () => $("fen").setCustomValidity(""));
$("fen-form").addEventListener("submit", (event) => {
  event.preventDefault();
  try {
    load(new Tree(checkFen($("fen").value)));
    $("fen").blur();
  } catch (error) {
    $("fen").setCustomValidity(error.message.replace(/^Invalid FEN: /, "Invalid FEN: "));
    $("fen").reportValidity();
  }
});

$("pgn-form").addEventListener("submit", (event) => {
  event.preventDefault();
  try {
    const next = Tree.fromPgn($("pgn-text").value);
    $("pgn").close();
    load(next);
  } catch (error) {
    $("pgn-error").textContent = error.message;
  }
});

$("play-form").addEventListener("submit", (event) => {
  event.preventDefault();
  $("play").close();
  const side = $("play-side").value;
  stopReview();
  challenge = null;
  // Start a fresh line if we're in the middle of a game, so the old moves survive as a variation.
  play = { engine: side === "w" ? "b" : "w", elo: Number($("play-elo").value) };
  if (drill) endDrill();
  threat = null;
  board.setFlipped(side === "b");
  if (turnOf(current.fen) === play.engine && current.children.length) {
    render();
    askOpponent();
    refresh();
  } else goTo(current);
});

// ---- engine settings ----

function bindEngineSettings() {
  const select = $("flavor");
  for (const [key, flavor] of Object.entries(FLAVORS)) {
    const option = new Option(flavor.label, key);
    option.disabled = flavor.threaded && !canThread();
    select.append(option);
  }
  $("time").max = TIMES.length - 1;
  $("threads").max = CORES;

  const show = () => {
    select.value = flavorInUse();
    const threaded = FLAVORS[flavorInUse()].threaded;
    $("accuracy").value = S.accuracy;
    $("accuracy-out").textContent = `${S.accuracy}%`;
    $("time").value = TIMES.indexOf(S.time);
    $("time-out").textContent = S.time ? `${S.time}s` : "No limit";
    $("time").setAttribute("aria-valuetext", $("time-out").textContent);
    $("lines").value = S.lines;
    $("lines-out").textContent = `${S.lines} / 5`;
    $("threads").disabled = !threaded;
    $("threads").value = threaded ? S.threads : 1;
    $("threads-out").textContent = threaded ? `${S.threads} / ${CORES}` : "1";
    $("memory").value = Math.log2(S.hash);
    $("memory-out").textContent = `${S.hash}MB`;
    $("memory").setAttribute("aria-valuetext", $("memory-out").textContent);
  };
  const read = {
    flavor: () => (S.flavor = select.value),
    accuracy: () => (S.accuracy = Number($("accuracy").value)),
    time: () => (S.time = TIMES[$("time").value]),
    lines: () => (S.lines = Number($("lines").value)),
    threads: () => (S.threads = Number($("threads").value)),
    memory: () => (S.hash = 2 ** Number($("memory").value)),
  };
  for (const [id, apply] of Object.entries(read)) {
    $(id).addEventListener("input", () => {
      apply();
      show();
      if (id === "accuracy") refresh();
    });
    // Restart the search only when the slider is released.
    $(id).addEventListener("change", () => {
      saveSettings();
      if (current.search && id !== "accuracy") current.search.key = null; // let the new search replace the old result
      runEngine();
      refresh();
    });
  }
  show();
}

// ---- settings dialog ----

const SHORTCUTS = [
  ["Flip board", ["f"]], ["Reset board", ["r"]], ["Toggle local engine", ["l"]], ["Show mainline analysis", ["z"]], ["Inline notation", ["shift", "i"]],
  ["Show best move arrows", ["a"]], ["Show arrows for moves already tried", ["v"]],
  ["Previous / next move", ["\u2190", "\u2192"]], ["Previous / next move", ["mouse back", "mouse forward"]], ["First / last move", ["\u2191", "\u2193"]], ["Play the suggested move", ["space"]],
  ["Show attacked squares", ["h"]], ["Show move icons on the board", ["b"]], ["Show icons in the move list", ["m"]], ["Show threat", ["x"]], ["Show evaluation gauge", ["g"]], ["Board editor", ["e"]], ["Openings", ["o"]], ["Challenge", ["c"]], ["Pocket manual", ["p"]], ["Settings", ["?"]],
];
const KEYS = {
  f: "flip", r: "reset", l: "engine", x: "threat", e: "editor", o: "openings", p: "manual", c: "challenge", "?": "settings", " ": "best",
  ArrowLeft: "prev", ArrowRight: "next", ArrowUp: "first", ArrowDown: "last",
};
const SETTING_KEYS = { z: "mainline", I: "inline", a: "bestArrows", v: "variationArrows", g: "gauge", h: "attacks", b: "moveAnnotations", m: "moveGrades" };

function buildSettings() {
  for (const [title, items] of Object.entries(GROUPS)) {
    const section = document.createElement("section");
    const heading = document.createElement("h3");
    heading.textContent = title;
    section.append(heading);
    for (const [key, label] of Object.entries(items)) {
      const row = document.createElement("label");
      row.className = "toggle";
      const input = document.createElement("input");
      Object.assign(input, { type: "checkbox", className: "switch", checked: S[key] });
      input.setAttribute("role", "switch");
      input.dataset.setting = key;
      input.addEventListener("change", () => toggleSetting(key));
      row.append(label, input);
      section.append(row);
    }
    $("settings-toggles").append(section);
  }
  const drawShortcuts = (all) => {
    $("shortcuts").replaceChildren(...SHORTCUTS.slice(0, all ? undefined : 7).map(([label, keys]) => {
      const row = document.createElement("div");
      const term = document.createElement("dt");
      term.textContent = label;
      const value = document.createElement("dd");
      value.append(...keys.map((key) => Object.assign(document.createElement("kbd"), { textContent: key })));
      row.append(term, value);
      return row;
    }));
    $("more-shortcuts").textContent = all ? "Show fewer" : "Show all shortcuts";
    $("more-shortcuts").setAttribute("aria-expanded", String(all));
  };
  $("more-shortcuts").addEventListener("click", () => drawShortcuts($("more-shortcuts").getAttribute("aria-expanded") !== "true"));
  drawShortcuts(false);
}

// Side buttons on the mouse: 3 is back, 4 is forward. Cancelling them stops the browser leaving the page.
for (const type of ["mousedown", "mouseup", "auxclick"]) {
  addEventListener(type, (event) => {
    if (event.button !== 3 && event.button !== 4) return;
    event.preventDefault();
    if (type === "mousedown" && !document.querySelector("dialog[open]")) actions[event.button === 3 ? "prev" : "next"]();
  }, { capture: true });
}

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") $("move-menu").hidden = true;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (document.querySelector("dialog[open]") || event.target.closest("input, select, textarea")) return;
  if (event.key === " " && event.target.closest("button")) return;
  const action = KEYS[event.key];
  const setting = SETTING_KEYS[event.key];
  if (!action && !setting) return;
  event.preventDefault();
  if (action) actions[action]();
  else toggleSetting(setting);
});

// ---- board editor ----

let brush = "P";
let edited = new Map();
let editorBoard;

const editorFen = () => {
  const rows = [];
  for (let rank = 8; rank >= 1; rank--) {
    let row = "";
    for (const file of "abcdefgh") row += edited.get(file + rank) ?? "1";
    rows.push(row.replace(/1+/g, (run) => run.length));
  }
  const castling = [...document.querySelectorAll("#editor-castling input:checked")].map((box) => box.value).join("") || "-";
  return `${rows.join("/")} ${$("editor-turn").value} ${castling} - 0 1`;
};

function drawEditor() {
  $("editor-error").textContent = "";
  editorBoard.set({ fen: editorFen() });
}

function fillEditor(fen) {
  edited = readPlacement(fen);
  const [, turn, castling] = fen.split(" ");
  $("editor-turn").value = turn;
  for (const box of document.querySelectorAll("#editor-castling input")) box.checked = castling.includes(box.value);
  drawEditor();
}

function openEditor() {
  if (!editorBoard) {
    editorBoard = new Board($("editor-board"), {
      onSquare(square) {
        if (!brush || edited.get(square) === brush) edited.delete(square);
        else edited.set(square, brush);
        drawEditor();
      },
    });
    const names = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
    for (const code of [..."KQRBNPkqrbnp", ""]) {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "radio");
      button.setAttribute("aria-checked", String(code === brush));
      if (code) {
        button.innerHTML = pieceSvg(code);
        button.setAttribute("aria-label", `${code === code.toUpperCase() ? "White" : "Black"} ${names[code.toLowerCase()]}`);
      } else {
        button.className = "erase";
        button.textContent = "Eraser";
      }
      button.addEventListener("click", () => {
        brush = code;
        for (const other of $("palette").children) other.setAttribute("aria-checked", String(other === button));
      });
      $("palette").append(button);
    }
    $("editor-start").addEventListener("click", () => fillEditor(DEFAULT_POSITION));
    $("editor-clear").addEventListener("click", () => fillEditor("8/8/8/8/8/8/8/8 w - - 0 1"));
    $("editor-load").addEventListener("click", () => {
      try {
        const next = new Tree(checkFen(editorFen()));
        $("editor").close();
        load(next);
      } catch (error) {
        $("editor-error").textContent = error.message;
      }
    });
  }
  editorBoard.setFlipped(board.flipped);
  fillEditor(current.fen);
  $("editor").showModal();
}

// ---- start ----

bindEngineSettings();
buildSettings();
drawAttackPieces();

const saved = stored("stockfished.game") ?? stored("plyscope.game");
let start = tree.root;
if (saved?.pgn) {
  try {
    if (/\[FEN /.test(saved.pgn) || saved.path?.length || /\n\n1\./.test(saved.pgn)) tree = Tree.fromPgn(saved.pgn);
    start = tree.root;
    for (const uci of saved.path ?? []) start = start.children.find((child) => child.uci === uci) ?? start;
    board.setFlipped(Boolean(saved.flipped));
    unpackEvals(mainline(), saved.evals);
    let at = tree.root;
    for (const uci of saved.line ?? []) {
      const child = at.children.find((node) => node.uci === uci);
      if (!child) break;
      at.active = child;
      at = child;
    }
    unpackEvals([tree.root, ...tree.path(at)], saved.lineEvals);
    unpackChallenge(saved.challenge);
  } catch {
    tree = new Tree();
    start = tree.root;
  }
}
goTo(start);
openingsReady.then(() => {
  namesLoaded = true;
  renderOpening();
  sharePosition();
}, () => toast("Couldn't load the opening names. Reload to try again."));
addEventListener("pagehide", save);
addEventListener("resize", queueRefresh);
