// Opening names by position, plus a hand-picked set to learn from.
// openings.json is built from lichess-org/chess-openings (public domain, CC0).

const line = (text) => text.split(" ");

/** `family` is what an opening's variations are matched on when it differs from the title. */
export const FEATURED = [
  { title: "Italian Game", side: "w", moves: line("e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O"), idea: "Point the bishop at f7, castle early, then build up slowly for d4." },
  { title: "London System", family: /London System/, side: "w", moves: line("d4 d5 Bf4 Nf6 e3 c5 c3 Nc6 Nd2 e6 Ngf3 Bd6 Bg3 O-O Bd3"), idea: "The same solid setup against almost anything: bishop to f4, then a pawn triangle on c3, d4 and e3." },
  { title: "Ruy Lopez", side: "w", moves: line("e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O"), idea: "Pressure the knight that guards e5 and play for a long squeeze in the center." },
  { title: "Queen's Gambit", family: /^Queen's Gambit/, side: "w", moves: line("d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6"), idea: "Offer the c-pawn to pull Black's d-pawn away and take over the center." },
  { title: "Scotch Game", side: "w", moves: line("e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6 bxc6 e5 Qe7 Qe2 Nd5 c4"), idea: "Open the center on move three and get active pieces straight away." },
  { title: "Vienna Game", family: /^Vienna G/, side: "w", moves: line("e4 e5 Nc3 Nf6 f4 d5 fxe5 Nxe4 Nf3 Be7 d4 O-O Bd3"), idea: "Hold back the king's knight so the f-pawn can charge first." },
  { title: "King's Gambit", family: /^King's Gambit/, side: "w", moves: line("e4 e5 f4 exf4 Nf3 g5 h4 g4 Ne5 Nf6 Bc4 d5 exd5 Bd6"), idea: "Give up a pawn for the open f-file and a direct attack. Sharp and risky." },
  { title: "English Opening", side: "w", moves: line("c4 e5 Nc3 Nf6 Nf3 Nc6 g3 d5 cxd5 Nxd5 Bg2 Nb6 O-O Be7"), idea: "Control the center from the side, with a strong bishop on g2." },
  { title: "Catalan Opening", side: "w", moves: line("d4 Nf6 c4 e6 g3 d5 Bg2 Be7 Nf3 O-O O-O dxc4 Qc2 a6"), idea: "A Queen's Gambit with the bishop on g2, leaning on the long diagonal." },

  { title: "Sicilian Defense", side: "b", moves: line("e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be2 e5 Nb3 Be7"), idea: "Trade a side pawn for a center pawn and play for the win." },
  { title: "French Defense", side: "b", moves: line("e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7 e5 Nfd7 Bxe7 Qxe7 f4 O-O Nf3 c5"), idea: "Let White take space, then chip away at the pawn chain with c5." },
  { title: "Caro-Kann Defense", side: "b", moves: line("e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7"), idea: "As solid as the French, but the light-squared bishop gets out first." },
  { title: "Dutch Defense", side: "b", moves: line("d4 f5 g3 Nf6 Bg2 e6 Nf3 Be7 O-O O-O c4 d6"), idea: "Grab the e4 square with the f-pawn and aim for an attack on the king." },
  { title: "King's Indian Defense", side: "b", moves: line("d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7"), idea: "Give White the center, castle, then hit back with e5 and a kingside storm." },
  { title: "Nimzo-Indian Defense", side: "b", moves: line("d4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5 Nf3 c5 O-O Nc6"), idea: "Pin the knight to stop e4, and be happy to swap bishop for knight." },
  { title: "Slav Defense", side: "b", moves: line("d4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4 Bb4"), idea: "Back up d5 with the c-pawn and keep the light-squared bishop free." },
  { title: "Grünfeld Defense", side: "b", moves: line("d4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Nf3 c5"), idea: "Invite a big white center, then attack it with pieces and the c-pawn." },
  { title: "Scandinavian Defense", side: "b", moves: line("e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 c6 Bc4 Bf5"), idea: "Challenge e4 at once. Simple plans and not much to memorize." },
  { title: "Petrov's Defense", side: "b", moves: line("e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5 Bd3 Nc6 O-O Be7"), idea: "Copy White's attack on the center pawn and steer for calm, equal play." },
];
for (const item of FEATURED) item.family ??= new RegExp(`^${item.title}`);

// Setups the data files under several parents, gathered under their everyday name.
const KNOWN = [...FEATURED, ...["Colle System", "Torre Attack", "Trompowsky Attack"].map((title) => ({ title, family: new RegExp(title) }))];

let entries = []; // { eco, name, title, detail, side, moves, family }
const byPosition = new Map();

const keyOf = (fen) => fen.split(" ", 2).join(" ");

/** Splits "Family: Variation", using the everyday name for the featured openings. */
function split(name) {
  const known = KNOWN.find((item) => item.family.test(name));
  if (known) {
    const detail = name.replace(known.title, "").replace(/^[:,\s]+|[:,\s]+$/g, "").replace(/\s+,/g, ",").replace(/:,/g, ":");
    return { title: known.title, detail, family: known.family };
  }
  const [, title, rest] = /^(.*?)((?: Accepted| Declined|, |: ).*|(?: Accepted| Declined))?$/.exec(name);
  return { title, detail: (rest ?? "").replace(/^[:,\s]+/, ""), family: { test: (other) => split(other).title === title } };
}

export const ready = fetch("/openings.json").then((response) => {
  if (!response.ok) throw new Error(`openings.json: ${response.status}`);
  return response.json();
}).then((rows) => {
  entries = rows.map(([eco, name, moves, key]) => {
    const list = moves.split(" ");
    const entry = { eco, name, ...split(name), side: list.length % 2 ? "w" : "b", moves: list };
    byPosition.set(key, entry);
    return entry;
  });
});

export const allEntries = () => entries;

/** The moves to `node` as the book would order them, so a transposition still finds its page. */
export function bookLine(node) {
  const rest = [];
  for (let n = node; n; n = n.parent) {
    const entry = byPosition.get(keyOf(n.fen));
    if (entry) return [...entry.moves, ...rest];
    if (n.san) rest.unshift(n.san);
  }
  return rest;
}

/** The most specific name reached on the way to `node`, or null. */
export function openingAt(node) {
  if (!entries.length) return null;
  for (let n = node; n; n = n.parent) {
    n.opening ??= byPosition.get(keyOf(n.fen)) ?? false;
    if (n.opening) return n.opening;
  }
  return null;
}

const plain = (text) => text.normalize("NFD").replace(/[\u0300-\u036f'’]/g, "").toLowerCase().replaceAll("defence", "defense").replaceAll("-", " ");

/** One entry per name, keeping its shortest line. */
function unique(list) {
  const seen = new Map();
  for (const entry of list) {
    const old = seen.get(entry.name);
    if (!old || entry.moves.length < old.moves.length) seen.set(entry.name, entry);
  }
  return [...seen.values()];
}

export function search(query, limit = 80) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  const matches = (text) => words.every((word) => plain(text).includes(word));
  const featured = FEATURED.filter((item) => matches(item.title));
  const rest = unique(entries.filter((entry) => matches(`${entry.name} ${entry.eco}`)));
  rest.sort((a, b) => a.moves.length - b.moves.length || a.name.localeCompare(b.name));
  return [...featured, ...rest].slice(0, limit);
}

export function variations(item) {
  return unique(entries.filter((entry) => item.family.test(entry.name) && entry.detail)).sort((a, b) => a.detail.localeCompare(b.detail));
}
