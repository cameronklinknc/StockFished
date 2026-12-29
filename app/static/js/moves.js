// Renders the move tree, either as two columns or as running text.
import { pieceSvg } from "./board.js";
import { formatEval, grade } from "./insights.js";
import { nextOf } from "./tree.js";

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

// Brilliant, great, excellent and good only come from a graded challenge.
export const GRADES = {
  brilliant: { mark: "!!", label: "Brilliant" },
  great: { mark: "!", label: "Great move" },
  best: { mark: "\u2713", label: "Best move" },
  excellent: { mark: "\u2713", label: "Excellent" },
  good: { mark: "\u2713", label: "Good" },
  inaccuracy: { mark: "?!", label: "Inaccuracy" },
  mistake: { mark: "?", label: "Mistake" },
  miss: { mark: "\u2193", label: "Missed win" },
  blunder: { mark: "??", label: "Blunder" },
};
const glyph = (text) => `<text x="12" y="17">${text}</text>`;
const ICONS = {
  brilliant: glyph("!!"),
  great: glyph("!"),
  best: '<path d="M12 4.4l2.3 4.8 5.2.7-3.8 3.6 1 5.2-4.7-2.5-4.7 2.5 1-5.2-3.8-3.6 5.2-.7z"/>',
  excellent: '<path d="M5.4 11h2.7v7H5.4zM9.2 11l2.9-5.7c1.6 0 2.3 1 2 2.5l-.5 2.2h3.8c1 0 1.7.9 1.5 1.9l-1 4.6c-.2.9-.9 1.5-1.8 1.5H9.2z"/>',
  good: '<path class="stroke" d="M6.8 12.6l3.5 3.4 7-7.6"/>',
  inaccuracy: glyph("?!"),
  mistake: glyph("?"),
  miss: '<path class="stroke" d="M8 8l8 8M16 8l-8 8"/>',
  blunder: glyph("??"),
};
/** A round coloured icon for a rating. */
export const gradeIcon = (kind) => `<svg viewBox="0 0 24 24" width="24" height="24" class="grade-icon" data-grade="${kind}" aria-hidden="true"><circle cx="12" cy="12" r="11.5"/>${ICONS[kind]}</svg>`;

const FROM_PGN = { "??": "blunder", "?": "mistake", "?!": "inaccuracy" };

/** {kind, mark, label} for a move, or null. The PGN's own mark wins over the engine's. */
export function gradeFor(node, settings) {
  if (node.glyph) {
    const kind = FROM_PGN[node.glyph];
    return kind ? { kind, ...GRADES[kind] } : { kind: "noted", mark: node.glyph, label: "Marked in the PGN" };
  }
  if (node.verdict) return { kind: node.verdict, ...GRADES[node.verdict] };
  const kind = settings.liveAnnotations && settings.mainline ? grade(node) : null;
  return kind && { kind, ...GRADES[kind] };
}

const moveNumber = (node) => `${Math.ceil(node.ply / 2)}${node.ply % 2 ? "." : "\u2026"}`;

export class MoveList {
  constructor(root, { onSelect, onMenu }) {
    this.root = root;
    this.views = new Map(); // node -> { button, badge, ev }
    const nodeAt = (event) => {
      const button = event.target.closest(".move");
      return button && [...this.views].find(([, view]) => view.button === button)?.[0];
    };
    root.addEventListener("click", (event) => {
      const node = nodeAt(event);
      if (node) onSelect(node);
    });
    root.addEventListener("contextmenu", (event) => {
      const node = nodeAt(event);
      if (!node) return;
      event.preventDefault();
      onMenu(node, event.clientX, event.clientY);
    });
  }

  render(tree, current, settings, result) {
    this.settings = settings;
    this.root.classList.toggle("plain", !settings.moveGrades);
    this.views.clear();
    const content = [];
    if (!tree.root.children.length) content.push(el("p", "empty", "Play a move on the board to begin."));
    else if (settings.inline) {
      const box = el("div", "inline");
      this.flow(box, tree.root, true);
      content.push(box);
    } else {
      this.columns(content, tree.root);
    }
    if (result) content.push(el("p", "result", result));
    this.root.replaceChildren(...content);
    this.refresh(current);
    this.reveal(current);
  }

  reveal(node) {
    this.views.get(node)?.button.scrollIntoView({ block: "nearest" });
  }

  /** Cheap update while the engine is thinking. */
  refresh(current) {
    for (const [node, view] of this.views) {
      const { button, badge, ev } = view;
      button.classList.toggle("current", node === current);
      if (node === current) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
      let found = this.settings.moveGrades ? gradeFor(node, this.settings) : null;
      if (found?.kind === "excellent" || found?.kind === "good") found = null; // ordinary moves stay plain
      const kind = found?.kind ?? "";
      if (view.mark !== kind + found?.mark) {
        view.mark = kind + found?.mark;
        button.dataset.grade = kind;
        if (ICONS[kind]) badge.innerHTML = gradeIcon(kind);
        else badge.textContent = found?.mark ?? "";
        button.title = found?.label ?? "";
        button.setAttribute("aria-label", found ? `${node.san}, ${found.label}` : node.san);
      }
      ev.textContent = this.settings.mainline && node.ev ? formatEval(node.ev) : "";
    }
  }

  button(node) {
    const button = el("button", "move");
    button.type = "button";
    button.dataset.grade = "";
    button.setAttribute("aria-label", node.san);
    const view = { button, badge: el("span", "grade"), ev: el("span", "ev") };
    const name = el("span", "san");
    const piece = /^[KQRBN]/.exec(node.san)?.[0];
    if (piece) name.innerHTML = pieceSvg(node.ply % 2 ? piece : piece.toLowerCase());
    name.append(piece ? node.san.slice(1) : node.san);
    button.append(view.badge, name, view.ev);
    this.views.set(node, view);
    return button;
  }

  /** The next move, then its alternatives. Without nesting, only the line being viewed is listed. */
  following(node) {
    return this.settings.nested ? node.children : [nextOf(node)];
  }

  columns(out, start) {
    let row = null;
    for (let node = start; node.children.length; ) {
      const [main, ...others] = this.following(node);
      const white = main.ply % 2 === 1;
      if (white || !row) {
        const number = Math.ceil(main.ply / 2);
        row = el("div", `turn-row${number % 2 ? "" : " even"}`);
        row.append(el("span", "num", number));
        if (!white) row.append(el("span", "gap", "\u2026"));
        out.push(row);
      }
      row.append(this.button(main));
      if (main.comment || others.length) {
        if (white && main.children.length) row.append(el("span", "gap", "\u2026"));
        if (main.comment) out.push(el("p", "comment", main.comment));
        for (const other of others) out.push(this.variation(other));
        row = null;
      }
      node = main;
    }
  }

  variation(first) {
    const box = el("div", "variation");
    if (this.settings.hideVariations) {
      const fold = el("button", "fold", first.collapsed ? "Show" : "Hide");
      fold.type = "button";
      fold.setAttribute("aria-expanded", String(!first.collapsed));
      fold.addEventListener("click", () => {
        first.collapsed = !first.collapsed;
        box.replaceWith(this.variation(first));
        this.refresh(this.currentNode?.());
      });
      box.append(fold);
    }
    this.single(box, first, true);
    if (this.settings.hideVariations && first.collapsed) box.append(" \u2026");
    else this.flow(box, first, Boolean(first.comment));
    return box;
  }

  single(box, node, showNumber) {
    if (showNumber || node.ply % 2) box.append(el("span", "num", moveNumber(node)));
    box.append(this.button(node));
    if (node.comment) box.append(el("span", "comment", ` ${node.comment} `));
  }

  flow(box, start, showNumber) {
    for (let node = start; node.children.length; ) {
      const [main, ...others] = this.following(node);
      this.single(box, main, showNumber);
      for (const other of others) box.append(this.variation(other));
      showNumber = others.length > 0 || Boolean(main.comment);
      node = main;
    }
  }
}
