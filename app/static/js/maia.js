// Human-like opponents. Maia-3 is a neural network trained on people's games: given a position and a
// rating, it says how likely a player of that rating is to choose each move, mistakes included.
import { Chess } from "../vendor/chess.js";

// Maia knows Lichess blitz ratings. Ratings in this app are Chess.com blitz, converted with the
// ChessGoals comparison (July 2026) from 500 up. Below that the steps come from chessstats.gg.
const LICHESS = [[200, 806], [300, 917], [400, 1003], [500, 1090], [600, 1160], [800, 1290], [1000, 1425], [1200, 1555], [1500, 1755], [1800, 1950], [2000, 2080], [2200, 2210], [2500, 2410], [2700, 2540]];

/** Reads a value off a table of [x, y] points, with straight lines between them. */
export function interpolate(points, x) {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [[x0, y0], [x1, y1]] = [points[i - 1], points[i]];
    if (x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  }
  return points.at(-1)[1];
}
export const toLichess = (rating) => interpolate(LICHESS, rating);

let worker = null;
let nextId = 1;
const waiting = new Map(); // id -> { resolve, reject }

function fail(error) {
  worker?.terminate();
  worker = null; // the next request starts afresh
  for (const { reject } of waiting.values()) reject(error);
  waiting.clear();
}

/** Starts loading the network (about 60 MB from this computer) ahead of the first move. */
export function warmUp() {
  if (worker) return;
  worker = new Worker("/js/maia-worker.js", { type: "module" });
  worker.onmessage = ({ data }) => {
    if (data.error) return fail(new Error(data.error));
    waiting.get(data.id)?.resolve(data.logits);
    waiting.delete(data.id);
  };
  worker.onerror = (event) => fail(new Error(event.message || "Maia stopped unexpectedly."));
}

// The network always looks from the side to move, so Black's positions are turned upside down.
const squareIndex = (square, flip) => ((flip ? 9 - square[1] : Number(square[1])) - 1) * 8 + "abcdefgh".indexOf(square[0]);
const moveIndex = ({ from, to, promotion }, flip) => (promotion
  ? 4096 + "abcdefgh".indexOf(from[0]) * 32 + "abcdefgh".indexOf(to[0]) * 4 + "qrbn".indexOf(promotion)
  : squareIndex(from, flip) * 64 + squareIndex(to, flip));

/** How likely a player of this Chess.com rating is to choose each legal move: Map(uci -> 0..1). */
export async function humanMoves(fen, rating) {
  const chess = new Chess(fen);
  const turn = chess.turn();
  const flip = turn === "b";
  const tokens = new Float32Array(64 * 12);
  for (const piece of chess.board().flat()) {
    if (piece) tokens[squareIndex(piece.square, flip) * 12 + "pnbrqk".indexOf(piece.type) + (piece.color === turn ? 0 : 6)] = 1;
  }
  warmUp();
  const id = nextId++;
  const level = toLichess(rating);
  const logits = await new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, tokens, rating: level, opponent: level });
  });
  const moves = chess.moves({ verbose: true });
  const scores = moves.map((move) => logits[moveIndex(move, flip)]);
  const top = Math.max(...scores);
  const weights = scores.map((score) => Math.exp(score - top));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return new Map(moves.map((move, i) => [move.from + move.to + (move.promotion ?? ""), weights[i] / total]));
}

/** One move, chosen as often as people at this rating choose it. */
export async function humanMove(fen, rating) {
  const moves = await humanMoves(fen, rating);
  let left = Math.random();
  for (const [uci, chance] of moves) if ((left -= chance) <= 0) return uci;
  return [...moves.keys()][0];
}
