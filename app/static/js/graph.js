// Game graph: White's expected share of the point after each move of the main line.
import { nodeShare } from "./insights.js";

const SVG = "http://www.w3.org/2000/svg";
const make = (name, attrs) => {
  const el = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
};

export class Graph {
  constructor(root, { onSelect }) {
    this.root = root;
    this.svg = root.appendChild(make("svg", { "aria-hidden": "true" }));
    this.nodes = [];
    root.addEventListener("click", (event) => {
      const box = root.getBoundingClientRect();
      const index = Math.round(((event.clientX - box.left) / box.width) * (this.nodes.length - 1));
      const node = this.nodes[Math.max(0, Math.min(index, this.nodes.length - 1))];
      if (node) onSelect(node);
    });
  }

  /** nodes: root followed by the main line. gradeOf(node) -> {kind} or null. */
  draw(nodes, current, gradeOf) {
    this.nodes = nodes;
    const shares = nodes.map(nodeShare);
    this.root.hidden = shares.filter((share) => share !== null).length < 3;
    if (this.root.hidden) return;
    const width = this.root.clientWidth;
    const height = this.root.clientHeight;
    const x = (i) => (i / (nodes.length - 1)) * width;
    const y = (share) => 4 + (1 - share / 100) * (height - 8);
    const known = shares.flatMap((share, i) => (share === null ? [] : [[i, share]]));
    const line = known.map(([i, share]) => `${x(i).toFixed(1)},${y(share).toFixed(1)}`);
    const parts = [
      make("polygon", { class: "graph-area", points: `${x(known[0][0])},${height} ${line.join(" ")} ${x(known.at(-1)[0])},${height}` }),
      make("line", { class: "graph-middle", x1: 0, x2: width, y1: height / 2, y2: height / 2 }),
      make("polyline", { class: "graph-line", points: line.join(" ") }),
    ];
    const at = nodes.indexOf(current);
    if (at >= 0) parts.push(make("line", { class: "graph-now", x1: x(at), x2: x(at), y1: 0, y2: height }));
    for (const [i, share] of known) {
      const kind = gradeOf(nodes[i])?.kind;
      if (!kind || ["best", "excellent", "good", "noted"].includes(kind)) continue;
      parts.push(make("circle", { class: "graph-dot", "data-grade": kind, cx: x(i), cy: y(share), r: 4 }));
    }
    this.svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    this.svg.replaceChildren(...parts);
  }
}
