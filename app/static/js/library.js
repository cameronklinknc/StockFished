// The openings dialog: browse or search, watch a line play out, then load or practise it.
import { Chess } from "../vendor/chess.js";
import { Board } from "./board.js";
import { FEATURED, search, variations } from "./openings.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

export class Library {
  /** onPractise(item, side) and onShow(item, side) run after the dialog closes. */
  constructor({ onPractise, onShow }) {
    this.item = null;
    this.timer = 0;
    this.dialog = $("openings");
    $("openings-search").addEventListener("input", () => this.drawList());
    $("opening-practise").addEventListener("click", () => this.leave(onPractise));
    $("opening-show").addEventListener("click", () => this.leave(onShow));
    $("opening-replay").addEventListener("click", () => this.playThrough());
    this.dialog.addEventListener("close", () => clearTimeout(this.timer));
  }

  open(item = null) {
    this.board ??= new Board($("opening-board"));
    $("openings-search").value = "";
    this.drawList();
    this.dialog.showModal();
    this.select(item ?? this.item ?? FEATURED[0]);
    $("openings-list").querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }

  leave(callback) {
    this.dialog.close();
    callback(this.item, $("opening-side").value);
  }

  row(item, label, note) {
    const button = el("button", { type: "button" }, el("span", { textContent: label }));
    if (note) button.append(el("small", { textContent: note }));
    button.addEventListener("click", () => this.select(item));
    button.item = item;
    return button;
  }

  drawList() {
    const query = $("openings-search").value.trim();
    const list = $("openings-list");
    if (query) {
      const found = search(query);
      list.replaceChildren(...found.map((item) => this.row(item, item.title, item.detail)));
      if (!found.length) list.append(el("p", { className: "note", textContent: "No opening with that name." }));
    } else {
      const group = (title, side) => [el("h3", { textContent: title }), ...FEATURED.filter((item) => item.side === side).map((item) => this.row(item, item.title))];
      list.replaceChildren(...group("Playing White", "w"), ...group("Playing Black", "b"));
    }
    list.scrollTop = 0;
    this.mark();
  }

  mark() {
    for (const button of this.dialog.querySelectorAll("#openings-list button, #opening-variations button")) {
      button.setAttribute("aria-current", String(button.item === this.item));
    }
  }

  select(item) {
    const sameFamily = this.item?.title === item.title && $("opening-variations").childElementCount;
    this.item = item;
    $("opening-title").textContent = item.title;
    $("opening-detail").textContent = item.detail || "";
    $("opening-idea").textContent = item.idea ?? FEATURED.find((other) => other.title === item.title)?.idea ?? "";
    $("opening-side").value = item.side;
    this.board.setFlipped(item.side === "b");

    const chess = new Chess();
    this.steps = [{ fen: chess.fen(), lastMove: null }];
    $("opening-moves").replaceChildren(...item.moves.flatMap((san, i) => {
      const move = chess.move(san);
      this.steps.push({ fen: chess.fen(), lastMove: [move.from, move.to] });
      const text = el("span", { textContent: move.san });
      return i % 2 ? [text, " "] : [el("i", { textContent: `${i / 2 + 1}.` }), " ", text, " "];
    }));

    if (!sameFamily) {
      const list = variations(item);
      $("opening-variations").replaceChildren(...list.map((entry) => this.row(entry, entry.detail)));
      $("opening-variations").scrollTop = 0;
      $("opening-variations-title").textContent = `Variations (${list.length})`;
      $("opening-variations-title").hidden = !list.length;
    }
    this.mark();
    this.playThrough();
  }

  /** Plays the line out on the preview board, one move at a time. */
  playThrough() {
    clearTimeout(this.timer);
    const last = this.steps.length - 1;
    const spans = $("opening-moves").querySelectorAll("span");
    const show = (index) => {
      this.board.set(this.steps[index]);
      spans.forEach((span, i) => span.classList.toggle("now", i === index - 1));
      if (index < last) this.timer = setTimeout(show, 420, index + 1);
    };
    show(matchMedia("(prefers-reduced-motion: reduce)").matches ? last : 0);
  }
}
