// engines/pseudonymize-worker.js -- module worker that finds names, places
// and organisations in transcript lines with a multilingual recognition
// model (Davlan's bert-base-multilingual-cased-ner-hrl, 8-bit, about 180 MB)
// via Transformers.js, on the processor. Trained on news in Arabic, Chinese,
// Dutch, English, French, German, Italian, Latvian, Portuguese and Spanish;
// other languages work less well. The text never leaves the browser; only
// the model is downloaded, into Transformers.js's own cache.
//
// Protocol, like the other engines:
//   in  {type:"load"}            -> progress {label, loaded, total}*, progress {preparing}, {type:"loaded"}
//   in  {type:"find", texts}     -> progress {done, total}*, {type:"result", entities}
// entities[i] is shared.js nerEntities' list for texts[i].
import { pipeline } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js";
import { nerEntities } from "../shared.js";

const MODEL = "Xenova/bert-base-multilingual-cased-ner-hrl";
let ner = null;

async function load() {
  const files = {};
  ner = await pipeline("token-classification", MODEL, {
    device: "wasm",
    dtype: "q8",
    progress_callback: (p) => {
      if (p.status === "done" && Object.values(files).every((f) => f.loaded >= f.total)) {
        return self.postMessage({ type: "progress", preparing: true });
      }
      if (p.status !== "progress" || !p.total) return;
      files[p.file] = p;
      const all = Object.values(files);
      self.postMessage({
        type: "progress",
        label: "name recognition model",
        loaded: all.reduce((n, f) => n + f.loaded, 0),
        total: all.reduce((n, f) => n + f.total, 0),
      });
    },
  });
}

// A sentence at a time: the model reads at most 512 word pieces, and a
// speaker turn can be longer.
async function find(texts) {
  const sentences = new Intl.Segmenter(undefined, { granularity: "sentence" });
  const out = [];
  self.postMessage({ type: "progress", done: 0, total: texts.length });
  for (const [i, line] of texts.entries()) {
    const found = [];
    for (const { segment } of sentences.segment(line)) {
      if (segment.trim()) found.push(...nerEntities(segment, await ner(segment)));
    }
    out.push(found);
    self.postMessage({ type: "progress", done: i + 1, total: texts.length });
  }
  return out;
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  try {
    if (msg.type === "load") {
      await load();
      self.postMessage({ type: "loaded" });
    } else if (msg.type === "find") {
      self.postMessage({ type: "result", entities: await find(msg.texts) });
    }
  } catch (err) {
    self.postMessage({ type: "error", error: String((err && err.message) || err) });
  }
};
