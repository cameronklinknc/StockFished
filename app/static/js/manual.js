// The pocket manual: a second window for browsing openings. It talks to the main board over a BroadcastChannel.
// The page is chosen by the address (#d4_d5_Bf4), so back and forward work, including the mouse side buttons.
import { Chess } from "../vendor/chess.js";
import { Board } from "./board.js";
import { FEATURED, allEntries, ready, search, variations } from "./openings.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

/** One line on what each opening is for. The featured ones carry their own in openings.js. */
const NOTES = {
  "Semi-Slav Defense": "Both c6 and e6 behind the d5 pawn: solid, but it can turn very sharp.",
  "Queen's Pawn Game": "Quieter d-pawn setups where White doesn't rush c4.",
  "Benoni Defense": "Hit d4 with the c-pawn and accept an unbalanced pawn structure.",
  "Queen's Indian Defense": "Put a bishop on b7 to fight for the e4 square.",
  "Alekhine Defense": "Tempt White's pawns forward with the knight, then attack them.",
  "Indian Defense": "Black starts with the knight and keeps every setup open.",
  "Four Knights Game": "All the knights come out first. Sound and easy to learn.",
  "Zukertort Opening": "Start with the king's knight and choose a plan later.",
  "Philidor Defense": "Guard e5 with the d-pawn. Sturdy but a little cramped.",
  "R\u00e9ti Opening": "Let Black have the center, then pressure d5 from the side.",
  "Nimzowitsch Defense": "An offbeat knight move that gets White out of known lines early.",
  "Bishop's Opening": "Aim at f7 right away and keep the f-pawn free.",
  "Modern Defense": "Bishop to g7 first, and challenge the center later.",
  "King's Pawn Game": "Sidelines that begin with the king's pawns facing off.",
  "Pterodactyl Defense": "Bishop on g7 with an early c5 and queen to a5. Tricky and rare.",
  "Van Geet Opening": "Start with the queen's knight. Flexible and unusual.",
  "Bird Opening": "The Dutch Defense with colors reversed: grab the e5 square.",
  "Pirc Defense": "Let White build a big center, then strike at it.",
  "Tarrasch Defense": "Accept a lone d-pawn in return for active pieces.",
  "Neo-Gr\u00fcnfeld Defense": "Gr\u00fcnfeld ideas against White's quieter setups.",
  "Polish Opening": "Grab queenside space with the b-pawn on move one.",
  "Blackmar-Diemer Gambit": "Give a pawn for fast development and a kingside attack.",
  "Bogo-Indian Defense": "Check on b4 early to simplify and castle quickly.",
  "Grob Opening": "A risky g-pawn push that relies on surprise.",
  "King's Indian Attack": "One setup against nearly anything: knight f3, bishop g2, castle, then e4.",
  "Hungarian Opening": "Bishop to g2 first, and decide on the center later.",
  "Nimzo-Larsen Attack": "Bishop to b2, aimed down the long diagonal at e5.",
  "Center Game": "Open the center on move two, even if the queen comes out early.",
  "Latvian Gambit": "A wild counter-gambit. Fun, but risky for Black.",
  "Ponziani Opening": "Prepare d4 with the c-pawn, and set a few traps along the way.",
  "Old Indian Defense": "Like the King's Indian, but the bishop goes to e7.",
  "Trompowsky Attack": "Bishop to g5 on move two to dodge the main lines.",
  "Benko Gambit": "Give up a pawn for long-lasting pressure on the a and b files.",
  "Englund Gambit": "A trappy gambit that White can handle with care.",
  "Richter-Veresov Attack": "Knight c3 and bishop g5, hoping to push e4.",
  "Torre Attack": "An easy system with the bishop on g5 and a solid center.",
  "Danish Gambit": "Offer up to two pawns for two powerful bishops.",
  "Colle System": "Build quietly with e3 and bishop d3, then break with e4.",
  "Owen Defense": "Answer e4 with a bishop on b7, pointed straight at it.",
  "Rapport-Jobava System": "A London with the knight on c3. More aggressive.",
  "Elephant Gambit": "Hit back in the center at once. Surprising, but not quite sound.",
};

const channel = new BroadcastChannel("stockfished");
const board = new Board($("board"), {
  onMove: ({ from, to }) => replies.find((r) => r.uci.startsWith(from + to))?.open(),
  onTarget: (square) => shown.find((r) => r.uci.slice(2, 4) === square)?.open(),
});
let book = { children: new Map(), count: 0, entry: null }; // every line in the manual, move by move
const families = new Map(); // title -> { title, base, side, first, count }
let first = "e4"; // contents tab
let replies = []; // every move the manual knows from here
let shown = []; // the few that get an arrow on the board
let position = null; // what the board goes back to after a preview
let line = [];
let beyond = null; // { key, text } when the main board has gone past the manual

// ---- the book ----

function build() {
  for (const entry of allEntries()) {
    let node = book;
    for (const san of entry.moves) {
      if (!node.children.has(san)) node.children.set(san, { children: new Map(), count: 0, entry: null });
      node = node.children.get(san);
      node.count++;
    }
    node.entry = entry;
    const family = families.get(entry.title) ?? { title: entry.title, names: new Set(), entries: [] };
    family.names.add(entry.name);
    family.entries.push(entry);
    families.set(entry.title, family);
  }
  // The main lines run through a few positions that have no name of their own.
  for (const { moves } of FEATURED) {
    let node = book;
    for (const san of moves) {
      if (!node.children.has(san)) node.children.set(san, { children: new Map(), count: 0, entry: null });
      node = node.children.get(san);
    }
  }
  const shortest = (list) => list.reduce((a, b) => (b.moves.length < a.moves.length ? b : a));
  for (const family of families.values()) {
    const main = FEATURED.find((item) => item.title === family.title);
    const onMain = main ? family.entries.filter((entry) => entry.moves.every((san, i) => san === main.moves[i])) : [];
    family.base = shortest(onMain.length ? onMain : family.entries).moves;
    const byName = /Defense/.test(family.title) ? "b" : /Attack|Opening|Game|Colle/.test(family.title) ? "w" : null;
    family.side = main?.side ?? byName ?? (family.base.length % 2 ? "w" : "b");
    family.first = ["e4", "d4"].includes(family.base[0]) ? family.base[0] : "other";
    family.count = family.names.size;
    family.main = main?.moves ?? null;
    family.note = main?.idea ?? NOTES[family.title] ?? "";
  }
}

/** The part of a line that the manual knows. */
function known(moves) {
  let node = book;
  const out = [];
  for (const san of moves) {
    node = node.children.get(san);
    if (!node) break;
    out.push(san);
  }
  return out;
}

function lookup(moves) {
  let node = book;
  let entry = null;
  for (const san of moves) {
    node = node.children.get(san);
    entry = node.entry ?? entry;
  }
  return { node, entry };
}

const numbered = (moves) => moves.map((san, i) => (i % 2 ? san : `${i / 2 + 1}. ${san}`)).join(" ");
const fullName = (entry) => (entry.detail ? `${entry.title}: ${entry.detail}` : entry.title);

// ---- pages ----

const toHash = (moves) => `#${moves.map(encodeURIComponent).join("_")}`;
const go = (moves) => {
  clearSearch();
  if (location.hash === toHash(moves) || (!moves.length && !location.hash)) render();
  else location.hash = toHash(moves);
};

function clearSearch() {
  $("search").value = "";
}

function render() {
  const query = $("search").value.trim();
  let wanted = [];
  try {
    wanted = location.hash.slice(1).split("_").filter(Boolean).map(decodeURIComponent);
  } catch { /* a mangled address opens the contents */ }
  line = known(wanted);
  replies = shown = [];
  $("results").hidden = !query;
  $("home").hidden = Boolean(query) || line.length > 0;
  $("line").hidden = Boolean(query) || !line.length;
  $("layout").classList.toggle("browsing", Boolean(query) || !line.length);
  if (query) renderResults(query);
  else if (line.length) renderLine();
  else renderHome();
}

/** The position after some moves, without anything to play. */
function peek(moves) {
  const chess = new Chess();
  let last = null;
  for (const san of moves) last = chess.move(san);
  board.set({ fen: chess.fen(), lastMove: last && [last.from, last.to] });
  board.setShapes([]);
}

/** Puts the page's own position on the board, with its moves playable. */
function restore() {
  const dests = new Map();
  for (const { uci } of replies) dests.set(uci.slice(0, 2), [...(dests.get(uci.slice(0, 2)) ?? []), { to: uci.slice(2, 4) }]);
  board.set({ ...position, dests });
  drawReplies();
}

/** Arrows for the main replies, numbered like the list. Pointing at one fades the others and can add the move after it. */
function drawReplies(active = null, after = null) {
  const all = active && !shown.includes(active) ? [...shown, active] : shown;
  const taken = new Map();
  const badges = [];
  const arrows = all.map((reply, i) => {
    const [from, to] = [reply.uci.slice(0, 2), reply.uci.slice(2, 4)];
    const shift = taken.get(to) ?? 0;
    taken.set(to, shift + 1);
    if (line.length && i < shown.length) badges.push({ type: "badge", square: to, shift, text: String(i + 1), tone: reply.main ? "main" : "alt" });
    return { type: "arrow", from, to, tone: reply.main ? "best" : "alt", width: reply === active ? 0.21 : 0.16, opacity: !active ? 0.6 : reply === active ? 0.8 : 0.13 };
  }).reverse();
  if (after) arrows.push({ type: "arrow", from: after.uci.slice(0, 2), to: after.uci.slice(2, 4), tone: "branch", width: 0.16, opacity: 0.85 });
  board.setShapes([...arrows, ...badges]);
  for (const reply of replies) reply.row?.classList.toggle("on", reply === active);
}

/** The known moves after `node`: the main line first, then the busiest. */
function movesFrom(node, chess, path, main) {
  return [...node.children].sort(([sanA, a], [sanB, b]) => (sanB === main) - (sanA === main) || b.count - a.count).map(([san, child]) => {
    const { from, to, promotion = "" } = new Chess(chess.fen()).move(san);
    return { san, child, main: san === main, uci: from + to + promotion, open: () => go([...path, san]) };
  });
}

/** Shows a position on the big board while browsing the contents or search results. */
function preview(moves, title, detail, idea) {
  board.setFlipped(false);
  peek(moves);
  $("title").textContent = title;
  $("detail").textContent = detail;
  $("idea").textContent = idea;
  $("moves").textContent = numbered(moves);
  $("beyond").textContent = "";
  $("buttons").hidden = true;
}

function previewOn(row, ...details) {
  for (const type of ["pointerenter", "focus"]) row.addEventListener(type, () => preview(...details));
}

function familyRow(family) {
  const row = el("button", { type: "button", className: "m-entry" }, el("b", { textContent: family.title }), el("span", { className: "san", textContent: numbered(family.base) }));
  if (family.note) row.append(el("small", { textContent: family.note }));
  previewOn(row, family.base, family.title, "", family.note);
  row.addEventListener("click", () => go(family.base));
  return row;
}

function renderHome() {
  document.title = "Openings manual";
  for (const tab of document.querySelectorAll("[data-first]")) tab.setAttribute("aria-pressed", String(tab.dataset.first === first));
  const chapter = (title, side) => {
    const all = [...families.values()].filter((family) => family.first === first && family.side === side).sort((a, b) => Boolean(b.main) - Boolean(a.main) || b.count - a.count);
    const rest = all.splice(6);
    const section = el("section", {}, el("h2", { textContent: title }), ...all.map(familyRow));
    if (rest.length) section.append(el("details", {}, el("summary", { textContent: `${rest.length} more` }), ...rest.map(familyRow)));
    return all.length ? [section] : [];
  };
  const versus = { e4: "Black's defenses to 1. e4", d4: "Black's defenses to 1. d4", other: "Black's defenses" }[first];
  $("chapters").replaceChildren(...chapter("White's openings", "w"), ...chapter(versus, "b"));
  replies = movesFrom(book, new Chess(), []);
  shown = replies.slice(0, 4);
  position = { fen: new Chess().fen() };
  showStart();
}

function showStart() {
  // A narrow window has no room for the board here.
  preview([], "Openings manual", "", $("board").offsetWidth ? "Play a first move on the board, or pick an opening from the list." : "Pick an opening from the list.");
  restore();
}

function renderResults(query) {
  const plain = (text) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const direct = [...families.values()].filter((family) => plain(family.title).includes(plain(query))).sort((a, b) => b.count - a.count);
  const seen = new Set(direct.map((family) => family.base.join(" ")));
  const rest = search(query, 100).filter((item) => item.eco && !seen.has(item.moves.join(" ")));
  const rows = rest.map((entry) => {
    const row = el("button", { type: "button", className: "m-entry" }, el("b", { textContent: fullName(entry) }), el("small", { textContent: numbered(entry.moves) }));
    previewOn(row, entry.moves, entry.title, entry.detail, families.get(entry.title).note);
    row.addEventListener("click", () => go(entry.moves));
    return row;
  });
  $("results").replaceChildren(...direct.map(familyRow), ...rows);
  if (!direct.length && !rows.length) $("results").append(el("p", { className: "note", textContent: "Nothing in the manual with that name." }));
}

function renderLine() {
  const { node, entry } = lookup(line);
  const family = families.get(entry?.title);
  const key = line.join(" ");
  document.title = entry ? `${entry.title} - Openings manual` : "Openings manual";
  $("buttons").hidden = false;
  $("title").textContent = entry?.title ?? numbered(line);
  $("detail").textContent = entry?.detail ?? "";
  $("idea").textContent = family?.note ?? "";
  $("beyond").textContent = beyond?.key === key ? beyond.text : "";

  const chess = new Chess();
  let last;
  for (const san of line) last = chess.move(san);
  const fen = chess.fen();

  // Moves so far, then the rest of the main line in grey.
  const ahead = family?.main && key === family.main.slice(0, line.length).join(" ") ? family.main : line;
  $("moves").replaceChildren(...ahead.flatMap((san, i) => {
    const button = el("button", { type: "button", textContent: san, className: i === line.length - 1 ? "now" : i >= line.length ? "ahead" : "" });
    const target = ahead.slice(0, i + 1);
    button.addEventListener("click", () => go(target));
    return i % 2 ? [button, " "] : [el("span", { className: "m-move" }, el("i", { textContent: `${i / 2 + 1}.` }), " ", button), " "];
  }));
  $("practice").onclick = () => send("practice", { moves: ahead, title: entry.title, side: family.side });
  $("show").onclick = () => send("show", { moves: line, title: entry.title, side: family.side });
  $("practice").disabled = $("show").disabled = !entry;

  renderReplies(node, entry, chess, ahead[line.length]);
  $("next").disabled = !replies.length;
  board.setFlipped(family?.side === "b");
  position = { fen, lastMove: [last.from, last.to] };
  restore();

  $("filter").value = "";
  renderVariations();
}

/** What a move is called or where it leads, given the entry whose name is already in the heading. */
function describe({ san, child, main }, entry) {
  let name = child.entry;
  let lead = "";
  if (!name || name.name === entry?.name) {
    // No name of its own: say where it's heading.
    const names = [];
    (function collect(at, depth) {
      if (at.entry && at.entry.name !== entry?.name) names.push([depth, at.entry]);
      else for (const next of at.children.values()) collect(next, depth + 1);
    })({ children: child.children, entry: null }, 0);
    names.sort((a, b) => a[0] - b[0]);
    if (names[0]) [name, lead] = [names[0][1], "towards "];
  }
  // A busy move without a name leads all over the place, so naming one destination would mislead.
  if (lead && child.count > 8) [name, lead] = [null, ""];
  if (!name) return main ? "Main line" : "Many variations";
  const label = name.title === entry?.title && name.detail ? name.detail : fullName(name);
  // The heading already says "Smith-Morra Gambit", so the row only needs "Declined, Alapin Formation".
  const repeats = entry?.detail && name.title === entry.title && label.startsWith(entry.detail) && /^[\s,:]/.test(label.slice(entry.detail.length));
  return lead + (repeats ? label.slice(entry.detail.length).replace(/^[\s,:]+/, "") : label);
}

/** At the end of a line: the nearest earlier moves where either side could have gone another way. */
function renderForks() {
  const rows = [];
  for (let at = line.length - 1; at > 0 && rows.length < 6; at--) {
    const before = line.slice(0, at);
    const { node, entry } = lookup(before);
    const chess = new Chess();
    for (const san of before) chess.move(san);
    const others = movesFrom(node, chess, before).filter((reply) => reply.san !== line[at]);
    for (const reply of others.slice(0, Math.min(3, 6 - rows.length))) {
      // The names are read away from their own position, so they aren't shortened.
      const row = el("button", { type: "button", className: "m-move-row m-fork" },
        el("b", { textContent: `${Math.floor(at / 2) + 1}${at % 2 ? "\u2026" : ". "}${reply.san}` }),
        el("span", { textContent: describe(reply, entry && { ...entry, detail: "" }) }));
      for (const type of ["pointerenter", "focus"]) row.addEventListener(type, () => peek([...before, reply.san]));
      for (const type of ["pointerleave", "blur"]) row.addEventListener(type, restore);
      row.addEventListener("click", reply.open);
      rows.push(row);
    }
  }
  $("replies-section").hidden = !rows.length;
  $("replies-title").textContent = "This line ends here";
  $("replies-note").textContent = "Try a different move from earlier in the line:";
  $("replies").replaceChildren(...rows);
}

/** What can be played next, and what the other side plays after that. The first few are also arrows on the board. */
function renderReplies(node, entry, chess, main) {
  replies = movesFrom(node, chess, line, main);
  shown = replies.slice(0, 5);
  const mainLine = families.get(entry?.title)?.main;
  if (!replies.length) return renderForks();
  $("replies-section").hidden = false;
  $("replies-title").textContent = chess.turn() === "b" ? "How Black can answer" : "How White can continue";
  $("replies-note").textContent = "Click a move here or its arrow on the board, or press its number.";
  const rows = replies.map((reply, i) => {
    const { san, child, open } = reply;
    const label = describe(reply, entry);
    const move = el("button", { type: "button", className: "m-move-row" },
      el("i", { className: i < shown.length ? "m-key" : "", textContent: i < shown.length ? String(i + 1) : "" }),
      el("b", { textContent: `${line.length % 2 ? "\u2026" : ""}${san}` }),
      el("span", { textContent: label }),
      el("small", { textContent: [reply.main && label !== "Main line" && "main line", child.count > 1 && `${child.count} lines`].filter(Boolean).join(", ") }));
    move.addEventListener("click", open);
    const row = reply.row = el("div", { className: `m-reply${reply.main ? " main" : ""}` }, move);

    const path = [...line, san];
    const after = new Chess(chess.fen());
    after.move(san);
    const answers = movesFrom(child, after, path, reply.main ? mainLine?.[path.length] : null).slice(0, 4);
    if (answers.length) {
      row.append(el("div", { className: "m-then" }, `then ${after.turn() === "w" ? "White" : "Black"}:`, ...answers.map((answer) => {
        const chip = el("button", { type: "button", textContent: answer.san });
        chip.addEventListener("click", answer.open);
        for (const type of ["pointerenter", "focus"]) chip.addEventListener(type, () => drawReplies(reply, answer));
        chip.addEventListener("pointerleave", () => drawReplies(reply));
        return chip;
      })));
    }
    row.addEventListener("pointerenter", () => drawReplies(reply));
    row.addEventListener("pointerleave", () => drawReplies());
    move.addEventListener("focus", () => drawReplies(reply));
    row.addEventListener("focusout", () => drawReplies());
    return row;
  });
  const top = rows.splice(0, shown.length);
  $("replies").replaceChildren(...top);
  if (rows.length) $("replies").append(el("details", {}, el("summary", { textContent: `${rows.length} less common` }), ...rows));
}

/** Named lines that go on from this position, one per name, nearest first. */
function namedFrom(node, entry) {
  const names = new Map();
  let level = [...node.children.values()];
  while (level.length) {
    for (const { entry: item } of level) if (item && item.name !== entry?.name && !names.has(item.name)) names.set(item.name, item);
    level = level.flatMap((child) => [...child.children.values()]);
  }
  return [...names.values()];
}

function variationButton(item, label) {
  const sofar = line.every((san, i) => san === item.moves[i]) ? line.length : 0;
  const rest = item.moves.slice(sofar).map((san, i) => ((sofar + i) % 2 ? (i ? san : `${Math.ceil((sofar + i) / 2)}\u2026 ${san}`) : `${(sofar + i) / 2 + 1}. ${san}`)).join(" ");
  const button = el("button", { type: "button" }, label[0].toUpperCase() + label.slice(1), el("small", { textContent: rest }));
  for (const type of ["pointerenter", "focus"]) button.addEventListener(type, () => peek(item.moves));
  for (const type of ["pointerleave", "blur"]) button.addEventListener(type, restore);
  button.addEventListener("click", () => go(item.moves));
  return button;
}

/** Folded away until wanted: the names that can still come up from here, or a search through all of the opening's. */
function renderVariations() {
  const { node, entry } = lookup(line);
  const all = entry ? variations(entry) : [];
  const here = namedFrom(node, entry);
  const labelOf = (item) => (item.title === entry?.title && item.detail ? item.detail : fullName(item));
  $("variations-section").hidden = !all.length && !here.length;
  $("variations-title").textContent = here.length ? `Named variations from here (${here.length})` : "Find another variation";
  $("filter").hidden = !all.length;
  $("filter").placeholder = `Search all ${all.length} ${entry?.title} variations`;

  const words = $("filter").value.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) {
    const found = all.filter((item) => words.every((word) => item.detail.toLowerCase().includes(word)));
    $("variations").replaceChildren(...found.map((item) => variationButton(item, item.detail)));
    if (!found.length) $("variations").append(el("p", { className: "note", textContent: "No variation matches that." }));
    return;
  }
  // "Stanley Variation, Eifel Gambit" goes under "Stanley Variation".
  const groups = new Map();
  for (const item of here) {
    const name = labelOf(item).split(/[,:]/)[0];
    groups.set(name, [...(groups.get(name) ?? []), item]);
  }
  const sorted = [...groups].sort(([, a], [, b]) => b.length - a.length);
  $("variations").replaceChildren(...sorted.map(([name, items]) => {
    if (items.length === 1) return variationButton(items[0], labelOf(items[0]));
    return el("details", {}, el("summary", { textContent: `${name} (${items.length})` }),
      el("div", { className: "m-list" }, ...items.map((item) => variationButton(item, labelOf(item).slice(name.length).replace(/^[,:\s]+/, "") || name))));
  }));
}

// ---- talking to the main board ----

let answerTimer = 0;
function send(type, data) {
  clearTimeout(answerTimer);
  answerTimer = setTimeout(() => status("The main board isn't open. Start Stockfished, then try again."), 700);
  channel.postMessage({ type, ...data });
  window.opener?.focus();
}

let statusTimer = 0;
function status(text) {
  $("status").textContent = text;
  $("status").hidden = !text;
  clearTimeout(statusTimer);
  if (text) statusTimer = setTimeout(status, 6000, "");
}

let lastPosition = "";
channel.addEventListener("message", ({ data }) => {
  if (data.type === "done") {
    clearTimeout(answerTimer);
    status("");
  }
  if (data.type !== "position" || !$("follow").checked) return;
  const key = data.moves.join(" ");
  if (key === lastPosition) return;
  lastPosition = key;
  const page = known(data.moves);
  if (!page.length) return; // a fresh board has no page of its own, so stay on this one
  beyond = page.length < data.moves.length ? { key: page.join(" "), text: `Your game leaves the manual after ${Math.ceil(page.length / 2)}${page.length % 2 ? "." : "\u2026"} ${page.at(-1)}.` } : null;
  clearSearch();
  if (location.hash.slice(1) === toHash(page).slice(1)) render();
  else location.replace(toHash(page));
});

const askPosition = () => {
  lastPosition = "";
  channel.postMessage({ type: "hello" });
};

// ---- start ----

// Reopen at the size and place it was left.
addEventListener("pagehide", () => {
  if (window.opener) localStorage.setItem("stockfished.manual", JSON.stringify({ width: innerWidth, height: innerHeight, left: screenX, top: screenY }));
});

const back = () => line.length && go(line.slice(0, -1));
const forward = () => line.length && replies[0]?.open(); // the main line comes first
$("back").addEventListener("click", back);
$("next").addEventListener("click", forward);
$("chapters").addEventListener("pointerleave", () => !$("home").hidden && showStart());
$("contents").addEventListener("click", () => go([]));
$("search").addEventListener("input", render);
$("filter").addEventListener("input", renderVariations);
$("follow").checked = localStorage.getItem("stockfished.follow") !== "off";
$("follow").addEventListener("change", () => {
  localStorage.setItem("stockfished.follow", $("follow").checked ? "on" : "off");
  if ($("follow").checked) askPosition();
});
for (const tab of document.querySelectorAll("[data-first]")) {
  tab.addEventListener("click", () => {
    first = tab.dataset.first;
    renderHome();
  });
}
addEventListener("hashchange", () => {
  clearSearch();
  render();
  scrollTo(0, 0);
  $("panel").scrollTop = 0;
});
addEventListener("keydown", (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === "Escape" && $("search").value) {
    clearSearch();
    render();
  }
  if (event.target.closest?.("input")) return;
  if (event.key === "/") {
    event.preventDefault();
    $("search").focus();
  } else if (event.key === "ArrowLeft") back();
  else if (event.key === "ArrowRight") forward();
  else if (line.length && /^[1-9]$/.test(event.key)) shown[event.key - 1]?.open();
});

// Pointing at the end of an arrow lights up its row, the same as pointing at the row does.
let pointed = null;
$("board").addEventListener("pointermove", (event) => {
  if (!line.length || board.drag) return;
  const square = board.squareAt(event);
  const reply = shown.find((item) => item.uci.slice(2, 4) === square) ?? null;
  $("board").style.cursor = reply ? "pointer" : "";
  if (reply !== pointed) drawReplies(pointed = reply);
});
$("board").addEventListener("pointerleave", () => {
  if (pointed) drawReplies(pointed = null);
});

ready.then(() => {
  build();
  render();
  if ($("follow").checked && !line.length) askPosition();
}, () => status("Couldn't load the openings. Reload to try again."));
