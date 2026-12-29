// Runs Maia-3 off the main thread. In: { id, tokens, rating, opponent }. Out: { id, logits } or { id, error }.
import * as ort from "/engine/ort.wasm.min.mjs";

ort.env.wasm.wasmPaths = "/engine/";
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) >> 1)) : 1;

const session = ort.InferenceSession.create("/engine/maia3-23m.onnx", { executionProviders: ["wasm"] });
session.catch(() => {}); // reported with the first request

let queue = Promise.resolve();
self.onmessage = ({ data: { id, tokens, rating, opponent } }) => {
  queue = queue.then(async () => {
    try {
      const out = await (await session).run({
        tokens: new ort.Tensor("float32", tokens, [1, 64, 12]),
        elo_self: new ort.Tensor("float32", Float32Array.of(rating), [1]),
        elo_oppo: new ort.Tensor("float32", Float32Array.of(opponent), [1]),
      });
      self.postMessage({ id, logits: out.logits_move.data });
    } catch (error) {
      self.postMessage({ id, error: String(error?.message ?? error) });
    }
  });
};
