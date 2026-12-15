// engines/translate-worker.js -- module worker that translates transcript
// lines between any two languages with Meta's NLLB-200 (distilled 600M,
// 8-bit), via Transformers.js on the processor. Runs on demand from the
// editor; the text never leaves the browser, only the model is downloaded
// (about 900 MB, kept in Transformers.js's own cache like the GPU models).
//
// Protocol, like the other engines:
//   in  {type:"load"}                          -> progress {label, loaded, total}*,
//                                                 progress {preparing}, {type:"loaded"}
//   in  {type:"translate", texts, src, tgt}    -> progress {done, total}*, {type:"result", texts}
// src/tgt are NLLB codes (shared.js NLLB_CODES).
import { pipeline } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js";

const MODEL = "Xenova/nllb-200-distilled-600M";
// Lines per call. On the processor a line takes seconds, so small batches
// keep the bar moving instead of sitting still for a minute.
const BATCH = 2;
let translator = null;

async function load() {
  const files = {};
  translator = await pipeline("translation", MODEL, {
    dtype: "q8",
    progress_callback: (p) => {
      // Once every file is in, the model is still being set up in memory,
      // which reports nothing and takes a while for 900 MB.
      if (p.status === "done" && Object.values(files).every((f) => f.loaded >= f.total)) {
        return self.postMessage({ type: "progress", preparing: true });
      }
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
  self.postMessage({ type: "progress", done: 0, total: todo.length });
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
