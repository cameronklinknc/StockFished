// Chess board: original SVG pieces, drag or click to move, and an arrow/marker layer.

const SVG = "http://www.w3.org/2000/svg";
const FILES = "abcdefgh";

// Drawn for this app on a 100x100 grid. a = body, s = shaded side, d = detail line, e = eye.
const bar = (x, y, w, h) => `<rect class="a" x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2.3}"/>`;
const orb = (x, y, r) => `<circle class="a" cx="${x}" cy="${y}" r="${r}"/>`;
const SHAPES = {
  p: '<path class="a" d="M43 50H57C57 63 62 72 70 80H30C38 72 43 63 43 50Z"/><path class="s" d="M52 53H56C56 64 61 72 67 78H58C54 70 52 62 52 53Z"/>' + bar(35, 46, 30, 8) + orb(50, 31, 16) + '<path class="s" d="M57 18C67 24 67 41 53 45C61 38 62 27 57 18Z"/>',
  r: '<path class="a" d="M35 40H65L69 78H31Z"/><path class="s" d="M55 43H63L66 74H57Z"/><path class="a" d="M25 17H38V26H44V17H56V26H62V17H75V34L67 43H33L25 34Z"/><path class="s" d="M64 20H72V33L66 40H57C63 36 65 29 64 20Z"/>' + bar(27, 70, 46, 9),
  n: '<path class="a" d="M72 79H29C28 65 42 59 46 48C40 50 37 56 30 57C22 57 18 49 21 43L34 28L36 12L48 20C69 22 80 45 72 79Z"/><path class="s" d="M58 27C75 37 76 59 69 76H60C67 58 67 41 58 27Z"/><path class="d" d="M52 27C61 36 64 47 61 60"/><circle class="e" cx="41" cy="34" r="3.4"/>',
  b: '<path class="a" d="M43 60H57C58 69 62 75 69 80H31C38 75 42 69 43 60Z"/><path class="s" d="M52 64H56C57 71 60 75 65 78H57C54 73 52 69 52 64Z"/><path class="a" d="M50 17C67 29 71 45 61 57H39C29 45 33 29 50 17Z"/><path class="s" d="M57 26C67 35 67 47 59 54H52C61 46 62 35 57 26Z"/><path class="d" d="M54 28L45 42"/>' + bar(33, 55, 34, 8) + orb(50, 13, 6),
  q: '<path class="a" d="M19 31L34 48L37 23L50 43L63 23L66 48L81 31L70 68H30Z"/><path class="s" d="M68 51L76 41L68 65H57C63 62 66 57 68 51Z"/>' + orb(19, 28, 5.5) + orb(37, 19, 5.5) + orb(63, 19, 5.5) + orb(81, 28, 5.5) + '<path class="a" d="M34 71H66L71 80H29Z"/>' + bar(28, 63, 44, 9),
  k: '<path class="a" d="M46 5H54V12H61V19H54V30H46V19H39V12H46Z"/><path class="a" d="M50 31C61 23 81 29 78 46C76 56 69 60 68 69H32C31 60 24 56 22 46C19 29 39 23 50 31Z"/><path class="s" d="M67 31C78 35 76 47 70 53C66 58 65 62 65 66H56C58 53 70 47 67 31Z"/><path class="d" d="M50 33V58"/><path class="a" d="M34 71H66L71 80H29Z"/>' + bar(28, 64, 44, 9),
};
const BASE = bar(22, 78, 56, 13);

export const pieceSvg = (piece) =>
  `<svg viewBox="0 0 100 100" class="piece-art ${piece === piece.toUpperCase() ? "is-white" : "is-black"}" aria-hidden="true">${SHAPES[piece.toLowerCase()]}${BASE}</svg>`;

export function readPlacement(fen) {
  const map = new Map();
  fen.split(" ")[0].split("/").forEach((row, r) => {
    let file = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) file += Number(ch);
      else map.set(FILES[file++] + (8 - r), ch);
    }
  });
  return map;
}

const svgEl = (name, attrs, text) => {
  const el = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  if (text) el.textContent = text;
  return el;
};

export class Board {
  /** onMove({from, to, promotion}) for legal moves; onSquare(square) replaces moving (used by the editor).
      onTarget(square) hears clicks on a square with nothing to pick up (the manual plays the arrow that ends there). */
  constructor(root, { onMove, onSquare, onTarget } = {}) {
    Object.assign(this, { root, onMove, onSquare, onTarget });
    this.flipped = false;
    this.pieces = new Map(); // square -> { code, el }
    this.dests = new Map();
    this.shapes = [];
    this.heat = new Map(); // square -> class names for the attacked-square tint
    this.selected = null;
    this.drag = null;

    root.classList.add("board");
    this.grid = root.appendChild(document.createElement("div"));
    this.grid.className = "board-grid";
    this.layer = root.appendChild(document.createElement("div"));
    this.layer.className = "board-pieces";
    this.overlay = root.appendChild(svgEl("svg", { viewBox: "0 0 8 8", class: "board-overlay", "aria-hidden": "true" }));
    this.drawGrid();

    root.addEventListener("pointerdown", (e) => this.down(e));
    root.addEventListener("pointermove", (e) => this.moveDrag(e));
    root.addEventListener("pointerup", (e) => this.up(e));
    root.addEventListener("pointercancel", () => this.endDrag());
    root.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  xy(square) {
    const file = FILES.indexOf(square[0]);
    const rank = Number(square[1]) - 1;
    return this.flipped ? [7 - file, rank] : [file, 7 - rank];
  }

  squareAt(event) {
    const box = this.root.getBoundingClientRect();
    const x = Math.floor(((event.clientX - box.left) / box.width) * 8);
    const y = Math.floor(((event.clientY - box.top) / box.height) * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    return this.flipped ? FILES[7 - x] + (y + 1) : FILES[x] + (8 - y);
  }

  drawGrid() {
    this.squares = new Map();
    this.grid.replaceChildren();
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const square = this.flipped ? FILES[7 - x] + (y + 1) : FILES[x] + (8 - y);
        const el = document.createElement("div");
        el.className = `sq ${(x + y) % 2 ? "dark" : "light"}`;
        if (x === 0) el.dataset.rank = square[1];
        if (y === 7) el.dataset.file = square[0];
        this.squares.set(square, el);
        el.append(document.createElement("i"));
        this.grid.append(el);
      }
    }
  }

  setFlipped(flipped) {
    if (this.flipped === flipped) return;
    this.flipped = flipped;
    this.drawGrid();
    for (const [square, piece] of this.pieces) this.place(piece.el, square);
    this.paint();
    this.setShapes(this.shapes);
    this.setHeat(this.heat);
  }

  place(el, square) {
    const [x, y] = this.xy(square);
    el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
  }

  /** dests: Map(from -> [{to, promotion}]) */
  set({ fen, lastMove = null, check = null, dests = new Map() }) {
    this.closePromotion();
    this.endDrag();
    const next = readPlacement(fen);
    const spare = [];
    for (const [square, piece] of this.pieces) {
      if (next.get(square) !== piece.code) {
        spare.push({ square, ...piece });
        this.pieces.delete(square);
      }
    }
    for (const [square, code] of next) {
      if (this.pieces.has(square)) continue;
      // Reuse the piece that left another square so it slides into place.
      const index = spare.findIndex((piece) => piece.code === code);
      let el;
      if (index >= 0) {
        [{ el }] = spare.splice(index, 1);
      } else {
        el = document.createElement("div");
        el.className = "piece";
        el.innerHTML = pieceSvg(code);
        this.layer.append(el);
      }
      this.place(el, square);
      this.pieces.set(square, { code, el });
    }
    for (const piece of spare) piece.el.remove();
    Object.assign(this, { lastMove, check, dests, selected: null });
    this.paint();
  }

  paint() {
    const targets = new Set((this.dests.get(this.selected) ?? []).map((d) => d.to));
    for (const [square, el] of this.squares) {
      el.classList.toggle("last", this.lastMove?.includes(square) ?? false);
      el.classList.toggle("check", this.check === square);
      el.classList.toggle("selected", this.selected === square);
      el.classList.toggle("dest", targets.has(square) && !this.pieces.has(square));
      el.classList.toggle("take", targets.has(square) && this.pieces.has(square));
    }
  }

  setHeat(heat) {
    this.heat = heat;
    for (const [square, el] of this.squares) {
      const name = `heat ${heat.get(square) ?? ""}`.trim();
      if (el.firstChild.className !== name) el.firstChild.className = name;
    }
  }

  // ---- input ----

  down(event) {
    if (event.button !== 0 || event.target.closest(".promotion")) return;
    const square = this.squareAt(event);
    if (!square) return;
    event.preventDefault();
    if (this.onSquare) {
      this.onSquare(square);
      return;
    }
    if (this.promotion) this.closePromotion();
    if (this.selected && this.tryMove(this.selected, square)) return;
    if (!this.dests.has(square)) {
      const idle = !this.selected;
      this.selected = null;
      this.paint();
      if (idle) this.onTarget?.(square);
      return;
    }
    this.drag = { square, el: this.pieces.get(square).el, wasSelected: this.selected === square, moved: false, x: event.clientX, y: event.clientY };
    this.root.setPointerCapture(event.pointerId);
    this.selected = square;
    this.paint();
  }

  moveDrag(event) {
    const drag = this.drag;
    if (!drag) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 4) return;
    drag.moved = true;
    const box = this.root.getBoundingClientRect();
    const size = box.width / 8;
    drag.el.classList.add("dragging");
    drag.el.style.transform = `translate(${event.clientX - box.left - size / 2}px, ${event.clientY - box.top - size / 2}px)`;
  }

  up(event) {
    const drag = this.drag;
    if (!drag) return;
    const target = this.squareAt(event);
    this.endDrag();
    if (drag.moved) {
      if (target && target !== drag.square) this.tryMove(drag.square, target);
    } else if (drag.wasSelected) {
      this.selected = null;
      this.paint();
    }
  }

  endDrag() {
    if (!this.drag) return;
    const { el, square } = this.drag;
    this.drag = null;
    this.place(el, square);
    el.getBoundingClientRect(); // commit the position before transitions return
    el.classList.remove("dragging");
  }

  tryMove(from, to) {
    const options = (this.dests.get(from) ?? []).filter((d) => d.to === to);
    if (!options.length) return false;
    if (options[0].promotion) this.askPromotion(from, to);
    else this.onMove?.({ from, to });
    return true;
  }

  askPromotion(from, to) {
    const white = to[1] === "8";
    const [x, y] = this.xy(to);
    const box = document.createElement("div");
    box.className = "promotion";
    box.style.left = `${x * 12.5}%`;
    box.style[y === 0 ? "top" : "bottom"] = "0";
    for (const [type, name] of [["q", "queen"], ["n", "knight"], ["r", "rook"], ["b", "bishop"]]) {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("aria-label", `Promote to ${name}`);
      button.innerHTML = pieceSvg(white ? type.toUpperCase() : type);
      button.addEventListener("click", () => {
        this.closePromotion();
        this.onMove?.({ from, to, promotion: type });
      });
      box.append(button);
    }
    this.promotion = this.root.appendChild(box);
    box.firstChild.focus();
  }

  closePromotion() {
    this.promotion?.remove();
    this.promotion = null;
  }

  // ---- arrows and markers ----

  /** shapes: {type: arrow|ring|line|badge|icon, ...} using square names, so flipping just redraws. */
  setShapes(shapes) {
    this.shapes = shapes;
    const center = (square) => this.xy(square).map((v) => v + 0.5);
    this.overlay.replaceChildren(...shapes.flatMap((shape) => {
      if (shape.type === "arrow") return [this.arrow(center(shape.from), center(shape.to), shape)];
      if (shape.type === "line") {
        const [[x1, y1], [x2, y2]] = [center(shape.from), center(shape.to)];
        return [svgEl("line", { x1, y1, x2, y2, class: `mark ${shape.tone}` })];
      }
      const [cx, cy] = center(shape.square);
      if (shape.type === "ring") return [svgEl("rect", { x: cx - 0.45, y: cy - 0.45, width: 0.9, height: 0.9, rx: 0.16, class: `mark ${shape.tone}` })];
      const bx = Math.min(cx + 0.36, 7.78) - (shape.shift ?? 0) * 0.42; // several badges on one square sit side by side
      const by = Math.max(cy - 0.36, 0.22);
      if (shape.type === "icon") {
        const icon = svgEl("g", { transform: `translate(${bx - 0.22} ${by - 0.22}) scale(${0.44 / 24})` });
        icon.innerHTML = shape.svg;
        return [icon];
      }
      return [
        svgEl("circle", { cx: bx, cy: by, r: 0.2, class: `badge ${shape.tone}` }),
        svgEl("text", { x: bx, y: by + 0.085, class: "badge-text" }, shape.text),
      ];
    }));
  }

  // Straight shaft with a wide head, drawn as one shape so the transparency is even.
  arrow([x1, y1], [x2, y2], { tone, width = 0.17, opacity = 0.6 }) {
    const length = Math.hypot(x2 - x1, y2 - y1);
    const [ux, uy] = [(x2 - x1) / length, (y2 - y1) / length];
    const at = (along, side) => `${(x1 + ux * along - uy * side).toFixed(3)},${(y1 + uy * along + ux * side).toFixed(3)}`;
    const tip = length + 0.05;
    const neck = tip - width * 2.7;
    const shaft = width / 2;
    const head = width * 1.8;
    const points = [at(0, shaft), at(neck, shaft), at(neck, head), at(tip, 0), at(neck, -head), at(neck, -shaft), at(0, -shaft)];
    return svgEl("polygon", { points: points.join(" "), class: `arrow ${tone}`, opacity });
  }
}
