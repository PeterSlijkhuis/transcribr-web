// engines/translate-worker.js -- module worker that translates transcript
// lines between any two languages with Meta's NLLB-200 (distilled 600M)
// via Transformers.js: on the graphics card (WebGPU, 4-bit weights with
// fp16 maths, about 1.25 GB) when the app asks for it and the card has fp16
// shaders, otherwise on the processor (8-bit, about 900 MB). The text never
// leaves the browser; only the model is downloaded, into Transformers.js's
// own cache like the GPU Whisper models.
//
// Protocol, like the other engines:
//   in  {type:"load", gpu, powerPreference}    -> progress {label, loaded, total}*,
//                                                 progress {preparing}, {type:"loaded", device}
//   in  {type:"translate", texts, src, tgt}    -> progress {done, total}*, {type:"result", texts}
// src/tgt are NLLB codes (shared.js NLLB_CODES).
import { pipeline, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js";

const MODEL = "Xenova/nllb-200-distilled-600M";
// Lines per call. On the processor a line takes seconds, so small batches
// keep the bar moving instead of sitting still for a minute; the graphics
// card gains from bigger ones.
let batch = 2;
let translator = null;

async function load({ gpu, powerPreference }) {
  let device = "wasm";
  let dtype = "q8";
  if (gpu) {
    const adapter = navigator.gpu && (await navigator.gpu.requestAdapter({ powerPreference }));
    // Without fp16 shaders the card would need the 4-bit fp32 model (2.3 GB),
    // so it stays on the processor.
    if (adapter && adapter.features.has("shader-f16")) {
      env.backends.onnx.webgpu.powerPreference = powerPreference;
      env.backends.onnx.webgpu.adapter = adapter;
      device = "webgpu";
      dtype = "q4f16";
      batch = 8;
    }
  }
  const files = {};
  translator = await pipeline("translation", MODEL, {
    device,
    dtype,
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
  return device;
}

async function translate(texts, src, tgt) {
  const out = texts.slice();
  // Blank lines stay blank; the model would invent text for them.
  const todo = texts.map((t, i) => [t.trim(), i]).filter(([t]) => t);
  self.postMessage({ type: "progress", done: 0, total: todo.length });
  for (let b = 0; b < todo.length; b += batch) {
    const lines = todo.slice(b, b + batch);
    const res = await translator(lines.map(([t]) => t), { src_lang: src, tgt_lang: tgt });
    res.forEach((r, k) => (out[lines[k][1]] = r.translation_text));
    self.postMessage({ type: "progress", done: Math.min(b + batch, todo.length), total: todo.length });
  }
  return out;
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  try {
    if (msg.type === "load") {
      self.postMessage({ type: "loaded", device: await load(msg) });
    } else if (msg.type === "translate") {
      self.postMessage({ type: "result", texts: await translate(msg.texts, msg.src, msg.tgt) });
    }
  } catch (err) {
    self.postMessage({ type: "error", error: String((err && err.message) || err) });
  }
};
