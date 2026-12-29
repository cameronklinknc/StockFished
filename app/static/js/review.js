// The game review after a challenge: a summary panel, then a coach that walks through the moves.
import { Chess } from "../vendor/chess.js";
import { pieceSvg } from "./board.js";
import { isSlip, moveLabel, moverOf } from "./challenge.js";
import { Graph } from "./graph.js";
import { formatEval } from "./insights.js";
import { GRADES, gradeFor, gradeIcon } from "./moves.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const NAMES = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen" };
const PHRASES = {
  brilliant: "is brilliant", great: "is a great move", best: "is the best move", excellent: "is excellent", good: "is good",
  inaccuracy: "is an inaccuracy", mistake: "is a mistake", miss: "is a miss", blunder: "is a blunder",
};
const PRAISE = {
  brilliant: "It gives up material, and it works.",
  great: "Every other move was clearly worse.",
  best: "Exactly what the engine would play.",
  excellent: "Almost as strong as the engine's choice.",
  good: "A solid move, though there was something a little stronger.",
};

const play = (fen, uci) => {
  const chess = new Chess(fen);
  try {
    return { chess, move: chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }) };
  } catch {
    return null;
  }
};

/** What a slip allows, and what was better. */
function consequence(node, side) {
  const mine = moverOf(node) === side;
  const intro = node.verdict === "miss" ? `${mine ? "You were" : "Your opponent was"} winning and let it slip. ` : "";
  const reply = node.reply && play(node.fen, node.reply);
  if (!reply) return intro.trim();
  const who = mine ? "your opponent" : "you";
  const Who = who[0].toUpperCase() + who.slice(1);
  const { mate } = node.ev;
  if (mate !== null && (mate > 0) === (moverOf(node) === "b")) return `${intro}It lets ${who} force checkmate, starting with ${reply.move.san}.`;
  const { captured, piece, to, color, san } = reply.move;
  const free = captured && (VALUE[captured] > VALUE[piece] || !reply.chess.isAttacked(to, color === "w" ? "b" : "w"));
  if (free) return `${intro}${Who} can win the ${NAMES[captured]} on ${to} with ${san}.`;
  return `${intro}The strongest reply is ${san}.`;
}

const betterText = (node) => {
  const better = node.better && play(node.parent.fen, node.better);
  return better ? `${better.move.san} was best.` : "";
};

function summaryText({ ending, line, side, you }) {
  const slips = line.slice(1).filter((node) => moverOf(node) === side && isSlip(node));
  const worst = slips.reduce((a, b) => (!a || b.drop > a.drop ? b : a), null);
  if (!worst) return `${ending} No slips at all, well played.`;
  if (worst.drop >= 17) return `${ending} The turning point was ${moveLabel(worst)}. Let's see what happened there.`;
  return `${ending} ${you.counts.inaccuracy === 1 ? "One small slip" : "A few small slips"}, nothing serious.`;
}

export class Review {
  /** onSelect(node) runs when a point on the summary's graph is clicked. */
  constructor({ onSelect }) {
    this.graph = new Graph($("report-graph"), { onSelect });
    for (const face of document.querySelectorAll(".coach-face")) face.innerHTML = pieceSvg("N");
    this.drawn = null;
  }

  summary(report, elo) {
    if (this.drawn !== report) {
      this.drawn = report;
      const { side, you, them } = report;
      const percent = (value) => (value === null ? "\u2013" : (Math.round(value * 10) / 10).toFixed(1));
      const box = (text, color) => el("b", { className: `score-box ${color === "w" ? "white" : "black"}`, textContent: text });
      const other = side === "w" ? "b" : "w";
      const row = (label, mine, middle, theirs, grade = "") => {
        const out = el("tr", {}, el("th", { scope: "row", textContent: label }), el("td", {}, mine), el("td", { className: "mid" }), el("td", {}, theirs));
        out.children[2].innerHTML = middle;
        if (grade) out.dataset.grade = grade;
        return out;
      };
      $("report-text").textContent = summaryText(report);
      const face = (color) => {
        const span = el("span", { className: "player-face" });
        span.innerHTML = pieceSvg(color === "w" ? "K" : "k");
        return span;
      };
      $("report-you").replaceChildren(face(side), "You");
      $("report-them").replaceChildren(face(other), String(elo));
      $("report-scores").replaceChildren(
        row("Accuracy", box(percent(you.accuracy), side), "", box(percent(them.accuracy), other)),
        row("Grade", box(you.letter, side), "", box(them.letter ?? "\u2013", other)),
      );
      $("report-par").textContent = `Graded for the level: a typical ${elo} scores about ${Math.round(report.par)}% accuracy.`;
      $("report-rows").replaceChildren(...Object.entries(GRADES).map(([kind, { label }]) =>
        row(label, String(you.counts[kind] ?? 0), gradeIcon(kind), String(them.counts[kind] ?? 0), kind)));
    }
    this.graph.draw(report.line, null, (node) => gradeFor(node, {}));
  }

  /** The coach's view of the move on the board. */
  coach({ report, retry, start, config }, current) {
    const { line } = report;
    const say = (title, text, kind = "", ev = null) => {
      $("coach-icon").innerHTML = kind ? gradeIcon(kind) : "";
      $("coach-title").textContent = title;
      if ($("coach-text").textContent !== text) $("coach-text").textContent = text;
      $("coach-eval").hidden = !ev;
      if (ev) {
        $("coach-eval").textContent = formatEval(ev);
        $("coach-eval").classList.toggle("black", (ev.mate ?? ev.cp) < 0);
      }
    };
    const graded = line.includes(current) && current.verdict;
    const slip = retry ? !retry.found && retry.node : graded && isSlip(current) && current;
    $("coach-best").hidden = !slip || !slip.better;
    $("coach-retry").hidden = !slip || Boolean(retry) || moverOf(slip) !== config.side;
    $("coach-key").hidden = !report.keys.length;
    $("coach-next").textContent = current === line.at(-1) ? "Finish" : "Next";

    if (retry?.found) return say(`${retry.found.san} ${retry.found.uci === retry.node.better ? "is the best move" : "is just as good"}`, `Well found. In the game you played ${retry.node.san}.`, "best");
    if (retry) return say(`Find something better than ${retry.node.san}`, retry.wrong ? `${retry.wrong} isn't it. Try again, or press Best to see the answer.` : "Play your move on the board.");
    if (current === start) return say("Starting position", `You took over here as ${config.side === "w" ? "White" : "Black"} in a level game.`, "", current.ev);
    if (graded) {
      const title = current.san.endsWith("#") ? `${current.san} is checkmate` : `${current.san} ${PHRASES[current.verdict]}`;
      return say(title, isSlip(current) ? `${consequence(current, config.side)} ${betterText(current)}`.trim() : PRAISE[current.verdict], current.verdict, current.san.endsWith("#") ? null : current.ev);
    }
    if (line.includes(current)) return say(current.san, "This move couldn't be rated.", "", current.ev);
    const instead = line[line.indexOf(current.parent) + 1];
    if (line.includes(current.parent) && instead?.better === current.uci) return say(`${current.san} was the best move`, `Stronger than ${instead.san}, which was played.`, "best", current.ev);
    if (current.ply < start.ply) return say("Before the challenge", "These moves led to your starting position.");
    return say("Your own line", "Press Next to go back to the game.", "", current.ev);
  }
}
