// engines/translate-worker.js -- module worker that translates transcript
// lines between any two languages with Meta's NLLB-200 (distilled 600M,
// 8-bit), via Transformers.js on the processor. Runs on demand from the
// editor; the text never leaves the browser, only the model is downloaded
// (about 900 MB, kept in Transformers.js's own cache like the GPU models).
//
// Protocol, like the other engines:
//   in  {type:"load"}                          -> progress*, {type:"loaded"}
//   in  {type:"translate", texts, src, tgt}    -> progress*, {type:"result", texts}
// src/tgt are NLLB codes (shared.js NLLB_CODES).
import { pipeline } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js";

const MODEL = "Xenova/nllb-200-distilled-600M";
// Lines per call: enough to batch, small enough for the bar to move.
const BATCH = 8;
let translator = null;

async function load() {
  const files = {};
  translator = await pipeline("translation", MODEL, {
    dtype: "q8",
    progress_callback: (p) => {
      if (p.status !== "progress" || !p.total) return;
      files[p.file] = p;
      const all = Object.values(files);
      self.postMessage({
        type: "progress",
        label: "translation model",
        loaded: all.reduce((n, f) => n + f.loaded, 0),
        total: all.reduce((n, f) => n + f.total, 0),
      });
    },
  });
}

async function translate(texts, src, tgt) {
  const out = texts.slice();
  // Blank lines stay blank; the model would invent text for them.
  const todo = texts.map((t, i) => [t.trim(), i]).filter(([t]) => t);
  for (let b = 0; b < todo.length; b += BATCH) {
    const batch = todo.slice(b, b + BATCH);
    const res = await translator(batch.map(([t]) => t), { src_lang: src, tgt_lang: tgt });
    res.forEach((r, k) => (out[batch[k][1]] = r.translation_text));
    self.postMessage({ type: "progress", done: Math.min(b + BATCH, todo.length), total: todo.length });
  }
  return out;
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  try {
    if (msg.type === "load") {
      await load();
      self.postMessage({ type: "loaded" });
    } else if (msg.type === "translate") {
      self.postMessage({ type: "result", texts: await translate(msg.texts, msg.src, msg.tgt) });
    }
  } catch (err) {
    self.postMessage({ type: "error", error: String((err && err.message) || err) });
  }
};
