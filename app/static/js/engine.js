// UCI wrapper around the Stockfish web workers.
//
// Only one search runs at a time. A new job sends `stop` and starts once the
// engine answers with `bestmove`, so output can never be credited to the wrong
// position.

export const FLAVORS = {
  full: { label: "Stockfish 19 (99 MB, strongest)", short: "Stockfish 19", file: "stockfish-19.js", threaded: true },
  lite: { label: "Stockfish 19 Lite (2 MB)", short: "Stockfish 19 Lite", file: "stockfish-19-lite.js", threaded: true },
  single: { label: "Stockfish 19 Lite, single thread", short: "Stockfish 19 Lite", file: "stockfish-19-lite-single.js", threaded: false },
};

export const canThread = () => globalThis.crossOriginIsolated === true && typeof SharedArrayBuffer !== "undefined";

const INFO = /\bdepth (\d+).*?\bmultipv (\d+) score (cp|mate) (-?\d+)( lowerbound| upperbound)?.*?\bnodes (\d+) nps (\d+).*? pv (.+)$/;

export class Engine {
  constructor({ onInfo, onDone, onStatus }) {
    Object.assign(this, { onInfo, onDone, onStatus });
    this.worker = null;
    this.flavor = null;
    this.status = "off"; // off | loading | ready | error
    this.options = { Threads: 1, Hash: 32 };
    this.reset();
  }

  reset() {
    this.job = null; // what we want searched
    this.active = null; // what the engine is searching now
    this.sent = {};
  }

  load(flavor) {
    if (this.flavor === flavor && this.status !== "error" && this.worker) return;
    const wanted = this.job;
    this.worker?.terminate();
    this.reset();
    this.job = wanted;
    this.flavor = flavor;
    this.setStatus("loading");
    const worker = new Worker(`/engine/${FLAVORS[flavor].file}`);
    this.worker = worker;
    worker.onmessage = (event) => {
      if (worker !== this.worker || typeof event.data !== "string") return;
      for (const line of event.data.split("\n")) this.receive(line.trim());
    };
    worker.onerror = (event) => {
      if (worker !== this.worker) return;
      event.preventDefault?.();
      this.setStatus("error", event.message || "The engine stopped unexpectedly.");
      worker.terminate();
      this.worker = null;
      this.reset();
    };
    this.post("uci");
  }

  setStatus(status, message = "") {
    this.status = status;
    this.onStatus?.(status, message);
  }

  post(command) {
    this.worker?.postMessage(command);
  }

  /** job: { kind, node, fen, moves, turn, multipv, limit, elo? } */
  analyse(job) {
    this.job = job;
    if (this.status !== "ready") return;
    if (this.active) this.post("stop");
    else this.begin();
  }

  stop() {
    this.job = null;
    if (this.active) this.post("stop");
  }

  setOption(name, value) {
    if (this.sent[name] === value) return;
    this.sent[name] = value;
    this.post(`setoption name ${name} value ${value}`);
  }

  begin() {
    const job = this.job;
    this.active = job;
    this.batch = []; // lines of the pass being reported
    this.stats = null;
    this.setOption("Threads", FLAVORS[this.flavor].threaded ? this.options.Threads : 1);
    this.setOption("Hash", this.options.Hash);
    this.setOption("MultiPV", job.multipv ?? 1);
    this.setOption("UCI_LimitStrength", Boolean(job.elo));
    if (job.elo) this.setOption("UCI_Elo", job.elo);
    this.post(`position fen ${job.fen}${job.moves?.length ? ` moves ${job.moves.join(" ")}` : ""}`);
    this.post(`go ${job.limit}`);
  }

  receive(line) {
    if (line === "uciok") {
      this.post("isready");
    } else if (line === "readyok") {
      this.setStatus("ready");
      if (this.job && !this.active) this.begin();
    } else if (line.startsWith("bestmove")) {
      const finished = this.active;
      this.commit();
      this.active = null;
      if (this.job && this.job !== finished) {
        this.begin();
      } else if (this.job) {
        this.job = null;
        this.onDone?.(finished, line.split(" ")[1]);
      }
    } else if (line.startsWith("info ")) {
      this.readInfo(line);
    }
  }

  readInfo(line) {
    const job = this.active;
    if (!job || job !== this.job) return; // stale output while stopping
    const match = INFO.exec(line);
    if (!match || match[5]) return;
    const [, depth, index, type, value, , nodes, nps, pv] = match;
    // A new pass starts at line 1. Publishing only whole passes avoids showing a move twice
    // while the engine is reordering its lines.
    if (index === "1" && this.batch.length) this.commit();
    const sign = job.turn === "w" ? 1 : -1; // store everything from White's side
    this.batch[index - 1] = {
      depth: Number(depth),
      cp: type === "cp" ? sign * Number(value) : null,
      mate: type === "mate" ? sign * Number(value) : null,
      pv: pv.trim().split(/\s+/),
    };
    this.stats = { nodes: Number(nodes), nps: Number(nps) };
    if (Number(index) === (job.multipv ?? 1)) this.commit();
  }

  commit() {
    const lines = (this.batch ?? []).filter(Boolean);
    const complete = Boolean(this.batch?.[0]);
    this.batch = [];
    if (!complete || !this.active || this.active !== this.job) return;
    this.onInfo?.(this.active, { depth: lines[0].depth, ...this.stats, lines });
  }
}
