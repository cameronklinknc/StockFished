// Position facts for the board overlays, and evaluation helpers.
import { Chess } from "../vendor/chess.js";

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const other = (color) => (color === "w" ? "b" : "w");

/** Same position with the other side to move, or null if that would be illegal. */
export function passTurn(fen) {
  const chess = new Chess(fen);
  if (chess.inCheck()) return null;
  const parts = fen.split(" ");
  parts[1] = other(parts[1]);
  parts[3] = "-";
  return parts.join(" ");
}

const piecesOf = (chess) => chess.board().flat().filter(Boolean);

/** White's material minus Black's, in pawns. */
export const material = (fen) => piecesOf(new Chess(fen)).reduce((sum, { type, color }) => sum + (color === "w" ? VALUE[type] : -VALUE[type]), 0);

/**
 * Which pieces of each colour reach every square: Map(square -> {w, b}), as type letters like "nbp".
 * Squares holding a side's own piece don't count for that side. Pawns count where they capture.
 */
export function attacks(fen) {
  const chess = new Chess(fen);
  const out = new Map();
  for (const file of "abcdefgh") {
    for (let rank = 1; rank <= 8; rank++) {
      const square = file + rank;
      const owner = chess.get(square)?.color;
      const types = (color) => (owner === color ? "" : chess.attackers(square, color).map((from) => chess.get(from).type).join(""));
      out.set(square, { w: types("w"), b: types("b") });
    }
  }
  return out;
}

/** Pieces nobody protects. Unattacked pawns are left out: they are rarely worth a marker. */
export function undefended(fen) {
  const chess = new Chess(fen);
  return piecesOf(chess)
    .filter((p) => p.type !== "k" && !chess.attackers(p.square, p.color).length)
    .map((p) => ({ square: p.square, attacked: chess.isAttacked(p.square, other(p.color)), type: p.type }))
    .filter((p) => p.attacked || p.type !== "p");
}

/** Pieces pinned to their king, with the line of the pin. */
export function pinned(fen) {
  const chess = new Chess(fen);
  const found = [];
  for (const color of ["w", "b"]) {
    const [king] = chess.findPiece({ type: "k", color });
    if (!king) continue;
    for (const [df, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      let file = king.charCodeAt(0) - 97 + df;
      let rank = Number(king[1]) + dr;
      let shield = null;
      for (; file >= 0 && file < 8 && rank >= 1 && rank <= 8; file += df, rank += dr) {
        const square = "abcdefgh"[file] + rank;
        const piece = chess.get(square);
        if (!piece) continue;
        if (piece.color === color) {
          if (shield) break;
          shield = square;
          continue;
        }
        const slides = piece.type === "q" || piece.type === (df && dr ? "b" : "r");
        if (shield && slides) found.push({ square: shield, from: square, king });
        break;
      }
    }
  }
  return found;
}

/** Kings the opponent could check with their next move (or that are in check now). */
export function checkable(fen) {
  const chess = new Chess(fen);
  const out = [];
  const turn = chess.turn();
  if (chess.moves().some((san) => /[+#]$/.test(san))) out.push(other(turn));
  const passed = passTurn(fen);
  if (!passed || new Chess(passed).moves().some((san) => /[+#]$/.test(san))) out.push(turn);
  return out.flatMap((color) => chess.findPiece({ type: "k", color }));
}

// Rough exchange check: is a piece of this value likely to be lost on this square?
function losing(chess, square, color, value) {
  const attackers = chess.attackers(square, other(color)).map((s) => VALUE[chess.get(s).type]);
  if (!attackers.length) return false;
  if (Math.min(...attackers) < value) return true;
  return chess.attackers(square, color).length === 0;
}

/** Whether a move puts a piece where it can be taken for clearly less than it's worth. */
export function sacrifice(fen, uci) {
  const chess = new Chess(fen);
  const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  if (!"nbrq".includes(move.piece)) return false;
  const value = VALUE[move.piece];
  if (value - (VALUE[move.captured] ?? 0) < 2 || !losing(chess, move.to, move.color, value)) return false;
  return chess.moves({ verbose: true }).some((reply) => reply.to === move.to); // a pinned piece can't take
}

/** Attacked pieces that have no safe square to go to. A heuristic, not a full exchange search. */
export function trapped(fen) {
  const out = [];
  for (const position of [fen, passTurn(fen)]) {
    if (!position) continue;
    const chess = new Chess(position);
    const turn = chess.turn();
    for (const piece of piecesOf(chess)) {
      if (piece.color !== turn || !"nbrq".includes(piece.type)) continue;
      const value = VALUE[piece.type];
      if (!losing(chess, piece.square, turn, value)) continue;
      const escapes = chess.moves({ square: piece.square, verbose: true }).some((move) => {
        if (move.captured && VALUE[move.captured] >= value) return true;
        return !losing(new Chess(move.after), move.to, turn, value);
      });
      if (!escapes) out.push(piece.square);
    }
  }
  return out;
}

/** Later moves by the piece that starts the line, as from/to legs. */
export function maneuver(pv, maxMoves = 4) {
  const legs = [];
  let at = pv[0]?.slice(2, 4);
  for (let i = 2; i < Math.min(pv.length, maxMoves * 2); i += 2) {
    if (pv[i - 1]?.slice(2, 4) === at) break; // the piece was captured
    if (pv[i].slice(0, 2) !== at) continue;
    legs.push({ from: at, to: pv[i].slice(2, 4) });
    at = pv[i].slice(2, 4);
  }
  return legs;
}

/** White's expected share of the point, 0 to 100. */
export function whiteShare({ cp, mate }) {
  if (mate !== null && mate !== undefined) return mate > 0 ? 100 : 0;
  return 100 / (1 + Math.exp(-cp / 270));
}

/** 0-100 score for a move, from how much of the expected result it gave away. */
export const moveAccuracy = (drop) => 100 * Math.exp(-Math.max(0, drop) / 22);

/** The same, for either side. */
export const shareFor = (line, turn) => (turn === "w" ? whiteShare(line) : 100 - whiteShare(line));

/** Accuracy of each analysed move `turn` has made along `path`. */
export function accuracies(path, turn) {
  const out = [];
  for (const node of path) {
    if ((node.ply % 2 === 1 ? "w" : "b") !== turn) continue;
    if (node.san.endsWith("#")) {
      out.push(100);
      continue;
    }
    const before = node.parent.ev;
    if (!before || before.depth < 8) continue;
    const after = before.best === node.uci ? before : node.ev;
    if (after) out.push(moveAccuracy(shareFor(before, turn) - shareFor(after, turn)));
  }
  return out;
}

/**
 * The candidate that best steers the game's average towards `target`
 * without giving up a win (or, from a level position, without getting worse than slightly behind).
 */
export function pickMove(search, turn, target, past = []) {
  const best = shareFor(search.lines[0], turn);
  const floor = best >= 64 ? 62 : best >= 45 ? Math.max(42, best - 12) : best - 10;
  const total = past.reduce((sum, value) => sum + value, 0);
  const wanted = Math.min(100, Math.max(target - 20, target * (past.length + 1) - total));
  let pick = null;
  for (const line of search.lines) {
    if (line.depth < search.depth - 3) continue; // left over from an earlier pass
    const share = shareFor(line, turn);
    if (line !== search.lines[0] && share < floor) continue;
    const accuracy = moveAccuracy(best - share);
    if (!pick || Math.abs(accuracy - wanted) < Math.abs(pick.accuracy - wanted)) pick = { line, accuracy };
  }
  return pick;
}

export function formatEval({ cp, mate }) {
  if (mate !== null && mate !== undefined) return `${mate < 0 ? "\u2212" : ""}M${Math.abs(mate)}`;
  const pawns = Math.abs(cp / 100).toFixed(1);
  return pawns === "0.0" ? "0.0" : `${cp > 0 ? "+" : "\u2212"}${pawns}`;
}

/** White's share after a move, using the deepest evaluation seen. Null when unknown. */
export function nodeShare(node) {
  if (node.san?.endsWith("#")) return node.ply % 2 ? 100 : 0;
  return node.ev ? whiteShare(node.ev) : null;
}

/** "best", "inaccuracy", "mistake", "miss", "blunder", or null for an ordinary move. */
export function grade(node) {
  if (node.san?.endsWith("#")) return "best";
  const before = node.parent?.ev;
  if (!before || before.depth < 10) return null;
  if (before.best === node.uci) return "best";
  if (!node.ev || node.ev.depth < 10) return null;
  const mover = (ev) => (node.ply % 2 ? whiteShare(ev) : 100 - whiteShare(ev));
  const [had, has] = [mover(before), mover(node.ev)];
  const drop = had - has;
  if (drop >= 17 && had >= 75 && has >= 40) return "miss"; // was winning, still not worse
  if (drop >= 28) return "blunder";
  if (drop >= 17) return "mistake";
  if (drop >= 9) return "inaccuracy";
  return null;
}
