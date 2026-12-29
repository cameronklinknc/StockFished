// Game tree with variations, plus FEN checks and PGN import/export.
import { Chess, DEFAULT_POSITION } from "../vendor/chess.js";

export { DEFAULT_POSITION };

const NAGS = { 1: "!", 2: "?", 3: "!!", 4: "??", 5: "!?", 6: "?!" };
const NAG_CODES = Object.fromEntries(Object.entries(NAGS).map(([code, glyph]) => [glyph, code]));

let nextId = 1;

const plyOf = (fen) => {
  const parts = fen.split(" ");
  return (Number(parts[5] || 1) - 1) * 2 + (parts[1] === "b" ? 1 : 0);
};

const newNode = (parent, fen, move = null) => ({
  id: nextId++,
  parent,
  fen,
  ply: plyOf(fen),
  san: move?.san ?? null,
  uci: move ? move.from + move.to + (move.promotion ?? "") : null,
  children: [],
  glyph: null, // from PGN
  comment: "",
  search: null, // latest engine output for this position
  ev: null, // deepest evaluation seen: { cp, mate, depth, best }
  verdict: null, // rating from a graded challenge
  collapsed: false,
  active: null, // the child last visited, so one line can be followed through a fork
});

/** The move that follows on the line being viewed. */
export const nextOf = (node) => (node.children.includes(node.active) ? node.active : node.children[0]);

/** Returns a cleaned FEN, or throws with a readable reason. */
export function checkFen(input) {
  const parts = input.trim().split(/\s+/);
  const defaults = ["", "w", "-", "-", "0", "1"];
  while (parts.length < 6) parts.push(defaults[parts.length]);

  // Drop castling rights that the king and rook placement can't support.
  const at = (() => {
    const map = {};
    (parts[0] || "").split("/").forEach((row, r) => {
      let file = 0;
      for (const ch of row) {
        if (/\d/.test(ch)) file += Number(ch);
        else map["abcdefgh"[file++] + (8 - r)] = ch;
      }
    });
    return map;
  })();
  const supported = { K: ["e1", "K", "h1", "R"], Q: ["e1", "K", "a1", "R"], k: ["e8", "k", "h8", "r"], q: ["e8", "k", "a8", "r"] };
  parts[2] = [...parts[2]].filter((c) => {
    const s = supported[c];
    return s && at[s[0]] === s[1] && at[s[2]] === s[3];
  }).join("") || "-";

  const chess = new Chess(parts.join(" "));
  const counts = { w: 0, b: 0 };
  for (const piece of chess.board().flat()) if (piece) counts[piece.color]++;
  if (counts.w > 16 || counts.b > 16) throw new Error("A side has more than 16 pieces.");
  const waiting = chess.turn() === "w" ? "b" : "w";
  const [king] = chess.findPiece({ type: "k", color: waiting });
  if (king && chess.isAttacked(king, chess.turn())) throw new Error("The side that isn't moving is in check.");
  return chess.fen();
}

export class Tree {
  constructor(fen = DEFAULT_POSITION) {
    this.root = newNode(null, fen);
  }

  /** Adds (or finds) the move after `node`. Returns the child, or null if illegal. */
  play(node, move) {
    const chess = new Chess(node.fen);
    let made;
    try {
      made = chess.move(move);
    } catch {
      return null;
    }
    const uci = made.from + made.to + (made.promotion ?? "");
    const existing = node.children.find((child) => child.uci === uci);
    if (existing) return existing;
    const child = newNode(node, chess.fen(), made);
    node.children.push(child);
    return child;
  }

  playUci(node, uci) {
    return this.play(node, { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  }

  path(node) {
    const out = [];
    for (let n = node; n.parent; n = n.parent) out.unshift(n);
    return out;
  }

  last(node = this.root) {
    while (node.children[0]) node = node.children[0];
    return node;
  }

  isMainline(node) {
    for (; node.parent; node = node.parent) if (node.parent.children[0] !== node) return false;
    return true;
  }

  /** Moves the variation holding `node` up one level, or all the way with `full`. */
  promote(node, full = false) {
    for (let n = node; n.parent; n = n.parent) {
      const siblings = n.parent.children;
      const index = siblings.indexOf(n);
      if (index === 0) continue;
      siblings.splice(index, 1);
      siblings.splice(full ? 0 : index - 1, 0, n);
      if (!full) return;
    }
  }

  remove(node) {
    if (!node.parent) return node;
    node.parent.children = node.parent.children.filter((child) => child !== node);
    return node.parent;
  }

  toPgn() {
    const tags = [["Event", "Analysis"], ["Date", new Date().toISOString().slice(0, 10).replaceAll("-", ".")], ["Result", "*"]];
    if (this.root.fen !== DEFAULT_POSITION) tags.push(["SetUp", "1"], ["FEN", this.root.fen]);
    const text = (node, force) => {
      const white = node.ply % 2 === 1;
      const number = Math.ceil(node.ply / 2);
      let out = white ? `${number}. ` : force ? `${number}... ` : "";
      out += node.san;
      if (node.glyph) out += ` $${NAG_CODES[node.glyph]}`;
      if (node.comment) out += ` {${node.comment}}`;
      return out + " ";
    };
    const line = (node, force) => {
      let out = "";
      while (node.children.length) {
        const [main, ...others] = node.children;
        out += text(main, force);
        force = Boolean(main.comment) || others.length > 0;
        for (const other of others) out += `(${(text(other, true) + line(other, Boolean(other.comment))).trim()}) `;
        node = main;
      }
      return out;
    };
    return `${tags.map(([k, v]) => `[${k} "${v}"]`).join("\n")}\n\n${line(this.root, true)}*\n`;
  }

  static fromPgn(pgn) {
    const fenTag = /\[FEN\s+"([^"]+)"\]/i.exec(pgn);
    const tree = new Tree(fenTag ? checkFen(fenTag[1]) : DEFAULT_POSITION);
    const body = pgn.replace(/^\s*\[[^\n]*\]\s*$/gm, "");
    const tokens = body.match(/\{[^}]*\}|;[^\n]*|\(|\)|\$\d+|[^\s(){};]+/g) ?? [];
    const stack = [];
    let node = tree.root;
    for (const token of tokens) {
      if (token === "(") {
        if (!node.parent) throw new Error("A variation starts before any move.");
        stack.push(node);
        node = node.parent;
      } else if (token === ")") {
        if (!stack.length) throw new Error("Unmatched closing bracket.");
        node = stack.pop();
      } else if (token[0] === "{" || token[0] === ";") {
        const comment = token.replace(/^[{;]|\}$/g, "").replace(/\[%[^\]]*\]/g, "").replace(/\s+/g, " ").trim();
        if (comment) node.comment = node.comment ? `${node.comment} ${comment}` : comment;
      } else if (token[0] === "$") {
        node.glyph = NAGS[token.slice(1)] ?? node.glyph;
      } else if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(token)) {
        if (!stack.length) break; // first game only
      } else {
        const text = token.replace(/^\d+\.*/, "").replace(/^\.+/, "");
        if (!text) continue;
        const [, san, glyph] = /^(.*?)([!?]*)$/.exec(text);
        if (!san) {
          if (NAG_CODES[glyph]) node.glyph = glyph;
          continue;
        }
        const child = tree.play(node, san.replace(/^0-0-0/, "O-O-O").replace(/^0-0/, "O-O"));
        if (!child) throw new Error(`Couldn't play "${san}" at move ${Math.floor(node.ply / 2) + 1}.`);
        if (NAG_CODES[glyph]) child.glyph = glyph;
        node = child;
      }
    }
    if (!tree.root.children.length && !fenTag) throw new Error("No moves found in that PGN.");
    return tree;
  }
}
