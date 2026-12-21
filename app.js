// app.js -- main thread: compatibility check, audio decode, file queue,
// engine coordination, the transcript editor and its downloads.
//
// Each engine runs in its own worker (engines/whisper-worker.js,
// engines/sherpa-worker.js). Jobs run one at a time: decode here, then
// diarize in the sherpa worker while transcribing in the whisper worker,
// merge here.
import { assignSpeakers } from "./merge.js";
import { speakerCount, fmtClock, renameSpeakers, timeLeft, estimate, NLLB_CODES, collapseRepeats, pseudonymize, PLACEHOLDER_RE, apaMethod, apaMethodText, ownEntities, keyToCsv, keyFromRows } from "./shared.js";
import { downloadCsv } from "./export/csv.js";
import { putTranscript, deleteTranscript, allTranscripts, transcriptRecord } from "./saved.js";
import { downloadJson } from "./export/json.js";
import { downloadSrt } from "./export/srt.js";
import { downloadDocx } from "./export/docx.js";
import { downloadQda } from "./export/qda.js";
import { triggerDownload } from "./export/download.js";
import { isDocument, readDocument, csvCells } from "./documents.js";

const SAMPLE_RATE = 16000; // both engines take 16kHz mono
const LONG_RECORDING_WARN_SEC = 60 * 60; // soft warning threshold, see spec
// whisper.cpp's language codes (g_lang in its src/whisper.cpp). Any other
// code makes it log "unknown language" and return no text at all, so the
// language is picked from this list rather than typed.
const LANGUAGES = (
  "en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta no th ur hr bg lt la mi ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr pa si km sn yo so af oc ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su yue"
).split(" ");

const compatBanner = document.getElementById("compat-banner");
const engineBanner = document.getElementById("engine-banner");
const engineStatus = document.getElementById("engine-status");
const engineProgress = document.getElementById("engine-progress");
const fileInput = document.getElementById("file-input");
// Two drop zones (recordings, documents); either one takes any file and
// queueFiles sends documents to the editor and the rest to transcription.
const dropzones = [
  [document.getElementById("dropzone"), fileInput],
  [document.getElementById("doc-dropzone"), document.getElementById("doc-input")],
];
const jobList = document.getElementById("job-list");
const numSpeakersInput = document.getElementById("num-speakers");
const languageInput = document.getElementById("language");
const modelSelect = document.getElementById("model");
const modelHint = document.getElementById("model-hint");
const engineSelect = document.getElementById("engine");
const engineHint = document.getElementById("engine-hint");
const gpuPrefSelect = document.getElementById("gpu-pref");
const gpuPrefHint = document.getElementById("gpu-pref-hint");
const translateFrom = document.getElementById("translate-from");
const translateTo = document.getElementById("translate-to");

// Language names in the visitor's own language, sorted; the code is the
// fallback where the browser has no name for it. whisper.cpp says "jw" for
// Javanese, whose standard code is "jv".
{
  let names = null;
  try { names = new Intl.DisplayNames([navigator.language, "en"], { type: "language" }); } catch (e) {}
  // Chromium has no name for these two, and shows the bare code.
  const ENGLISH = { ba: "Bashkir", bo: "Tibetan" };
  const nameOf = (code) => {
    try {
      const name = names && names.of(code === "jw" ? "jv" : code);
      return name && name !== code ? name : ENGLISH[code] || code;
    } catch (e) { return ENGLISH[code] || code; }
  };
  const sorted = LANGUAGES.map((code) => [code, nameOf(code)]).sort((a, b) => a[1].localeCompare(b[1]));
  sorted.forEach(([code, name]) => languageInput.add(new Option(name, code)));
  // The editor's Translate pickers: the same names, minus the few the
  // translation model doesn't know.
  for (const select of [translateFrom, translateTo]) {
    sorted.filter(([code]) => NLLB_CODES[code]).forEach(([code, name]) => select.add(new Option(name, code)));
  }
  translateTo.value = NLLB_CODES[savedSetting("translate-to")] ? savedSetting("translate-to") : "en";
  // Remembered per browser, like the model: most people transcribe one language.
  // English until the visitor picks another (or Detect, saved as "").
  const saved = savedSetting("language");
  languageInput.value = saved === "" || LANGUAGES.includes(saved) ? saved : "en";
  languageInput.addEventListener("change", () => {
    try { localStorage.setItem("language", languageInput.value); } catch (e) {}
  });
}

// ---- Compatibility -------------------------------------------------------

// Smallest module using a SIMD instruction (from wasm-feature-detect); both
// engines are SIMD builds.
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

function disablePicker(text) {
  for (const [zone, input] of dropzones) {
    input.disabled = true;
    zone.textContent = text;
    zone.style.opacity = "0.5";
  }
}

function showCompatError(text) {
  compatBanner.hidden = false;
  compatBanner.textContent = text;
}

/// Returns true when the engines can run here.
function checkCompat() {
  let simd = false;
  try {
    simd = WebAssembly.validate(SIMD_PROBE);
  } catch (e) {}
  if (!simd) {
    showCompatError("This browser can't run Transcribr (no WebAssembly SIMD). Use a current desktop Chrome, Edge, Firefox or Safari.");
    disablePicker("Unsupported browser, see the message above.");
    return false;
  }
  if (!self.crossOriginIsolated || typeof SharedArrayBuffer === "undefined") {
    // coi-serviceworker.js reloads the page once to become isolated; only
    // report a failure if that hasn't happened after a few seconds.
    disablePicker("Setting up, the page may reload once...");
    setTimeout(() => {
      showCompatError(
        "This browser can't run Transcribr (no cross-origin isolation / SharedArrayBuffer). " +
          "Use a current desktop Chrome, Edge, Firefox or Safari, and make sure the page isn't opened from a file:// path."
      );
      disablePicker("Unsupported browser, see the message above.");
    }, 5000);
    return false;
  }
  return true;
}

// ---- Engines -------------------------------------------------------------

class Engine {
  constructor(script, name, type = "classic") {
    this.script = script;
    this.name = name;
    this.type = type;
    this.worker = null;
    this.loading = null;
    this.pending = null;
  }

  spawn() {
    this.worker = new Worker(this.script, { name: this.name, type: this.type });
    this.worker.onmessage = (ev) => this.onMessage(ev.data);
    this.worker.onerror = (ev) => {
      ev.preventDefault();
      this.crash(new Error(`${this.name} crashed: ${ev.message || "unknown error"}`));
    };
  }

  // A crashed or failed-to-load worker is thrown away; the next job gets a
  // fresh one (and the Cache API makes the reload cheap).
  crash(err) {
    if (this.worker) this.worker.terminate();
    this.worker = null;
    this.loading = null;
    const p = this.pending;
    this.pending = null;
    if (p) p.reject(err);
  }

  onMessage(msg) {
    const p = this.pending;
    if (!p) return;
    if (msg.type === "error" && msg.fatal) {
      // The engine's runtime aborted; only a fresh worker can recover.
      this.crash(new Error(msg.error));
    } else if (msg.type === "progress") {
      if (p.onProgress) p.onProgress(msg);
    } else if (msg.type === "error") {
      this.pending = null;
      p.reject(new Error(msg.error));
    } else {
      this.pending = null;
      p.resolve(msg);
    }
  }

  request(msg, transfer, onProgress) {
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject, onProgress };
      this.worker.postMessage(msg, transfer || []);
    });
  }

  load(manifest, onProgress, extra = {}) {
    if (!this.loading) {
      this.spawn();
      this.loading = this.request({ type: "load", manifest, version: manifest.version, ...extra }, [], onProgress).catch((err) => {
        this.crash(err);
        throw err;
      });
    }
    return this.loading;
  }
}

const whisper = new Engine("engines/whisper-worker.js", "whisper engine");
const sherpa = new Engine("engines/sherpa-worker.js", "diarization engine");
const gpu = new Engine("engines/gpu-worker.js", "GPU engine", "module");
let manifest = null;

// Cache names used by engines/fetch-cached.js, one per manifest version.
const ENGINE_CACHE_PREFIX = "transcribr-web-engines-";

async function pruneOldEngineCaches(version) {
  try {
    for (const name of await caches.keys()) {
      if (name.startsWith(ENGINE_CACHE_PREFIX) && name !== ENGINE_CACHE_PREFIX + version) await caches.delete(name);
    }
  } catch (e) {}
}

// The engine and GPU model downloads (Transformers.js keeps its own cache).
// The site shares its origin with other github.io pages of the same
// account, so only these caches are counted or deleted, never all of them.
function isOurCache(name) {
  return name.startsWith(ENGINE_CACHE_PREFIX) || name === "transformers-cache";
}

async function cachedBytes() {
  let total = 0;
  for (const name of (await caches.keys()).filter(isOurCache)) {
    const cache = await caches.open(name);
    for (const req of await cache.keys()) {
      const res = await cache.match(req);
      total += Number(res.headers.get("content-length")) || (await res.blob()).size;
    }
  }
  return total;
}

function mb(bytes) {
  return Math.round(bytes / 1e6);
}

function showEngineProgress({ label, loaded, total }) {
  engineBanner.hidden = false;
  engineStatus.textContent = total
    ? `Downloading ${label}: ${mb(loaded)} of ${mb(total)} MB (cached after the first time)`
    : `Downloading ${label}: ${mb(loaded)} MB (cached after the first time)`;
  engineProgress.hidden = !total;
  if (total) engineProgress.value = loaded / total;
}

async function loadManifest() {
  if (!manifest) {
    // Same wording as engines/fetch-cached.js, so the job offers Retry.
    const res = await fetch("engines/manifest.json").catch(() => {
      throw new Error("download failed (network error): engines/manifest.json");
    });
    if (!res.ok) throw new Error(`download failed (HTTP ${res.status}): engines/manifest.json`);
    manifest = await res.json();
    pruneOldEngineCaches(manifest.version);
  }
  return manifest;
}

// ---- Updated models -----------------------------------------------------------
// The weekly check bumps manifest.modelsVersion when a model file was replaced
// upstream. What a visitor has saved keeps being used, since it may be the one
// their earlier transcripts came from; the banner's button drops the saved
// copies so the next file downloads the new ones.

const modelsBanner = document.getElementById("models-banner");
const modelsUpdate = document.getElementById("models-update");
const modelsBannerText = document.getElementById("models-banner-text");
const MODELS_NOTE = modelsBannerText.textContent;

async function savedModelUrls(m) {
  try {
    const cache = await caches.open(ENGINE_CACHE_PREFIX + m.version);
    const urls = [];
    for (const model of m.whisper.models) if (await cache.match(model.url)) urls.push(model.url);
    return urls;
  } catch (e) {
    return [];
  }
}

function rememberModelsVersion(m) {
  try { localStorage.setItem("modelsVersion", m.modelsVersion); } catch (e) {}
}

async function checkModelUpdate(m) {
  if (!m.modelsVersion) return;
  const seen = savedSetting("modelsVersion");
  if (seen === m.modelsVersion) return;
  // First visit, or nothing saved: whatever downloads next is the current one.
  if (seen === null || !(await savedModelUrls(m)).length) return rememberModelsVersion(m);
  modelsBanner.hidden = false;
}

modelsUpdate.addEventListener("click", async () => {
  if (active > 0) {
    modelsBannerText.textContent = "Wait for the running files to finish, then press Update models.";
    return;
  }
  const cache = await caches.open(ENGINE_CACHE_PREFIX + manifest.version);
  for (const url of await savedModelUrls(manifest)) await cache.delete(url);
  // The engine keeps the model it loaded; a fresh one loads the new file.
  whisper.crash(new Error("models updated"));
  rememberModelsVersion(manifest);
  modelsBannerText.textContent = MODELS_NOTE;
  modelsBanner.hidden = true;
});

// ---- Picking the fastest setup for this device ----------------------------

// What this device offers, detected once. A software ("fallback") WebGPU
// adapter is no faster than the CPU, so it doesn't count as a GPU.
const hardware = {
  cores: navigator.hardwareConcurrency || 4,
  memoryGb: navigator.deviceMemory, // Chrome/Edge only, capped at 8
  gpu: false,
};
// With a built-in and a dedicated card, the browser picks one by this
// preference; pages can't list cards or choose one by name.
function gpuPref() {
  return savedSetting("gpuPref") === "low-power" ? "low-power" : "high-performance";
}

async function detectGpu() {
  try {
    // Some systems answer a power preference with no adapter at all while a
    // plain request still gets one, so ask again without it.
    const a = navigator.gpu && ((await navigator.gpu.requestAdapter({ powerPreference: gpuPref() })) || (await navigator.gpu.requestAdapter()));
    hardware.gpu = Boolean(a) && !(a.isFallbackAdapter || (a.info && a.info.isFallbackAdapter));
    const info = (a && a.info) || {};
    hardware.gpuName = info.description || [info.vendor, info.architecture].filter(Boolean).join(" ");
  } catch (e) {}
}
const hardwareReady = detectGpu();
// How long the GPU worker may stay silent while downloading or preparing a
// model before it's treated as hung. ponytail: fixed guess; first-run shader
// compiles on slow GPUs could exceed it, tune if real users trip it.
const GPU_QUIET_LIMIT_MS = 180000;
// Set when the GPU engine fails on this device; Automatic then sticks to
// the CPU for the rest of the visit.
let gpuFailed = false;

function gpuAvailable() {
  return hardware.gpu && !gpuFailed;
}

// "auto" picks Parakeet on 4+ cores with 4+ GB when the language is set to
// one it knows (manifest `languages`): it is more accurate there and skips
// Whisper's fixed 30 s windows. Otherwise Standard where it runs at least
// about real time (a GPU, or 4+ cores with 4+ GB), else Fast. It never picks
// Accurate: on the CPU it's slower than the recording.
function selectedModel(choice = modelSelect.value, language = languageInput.value) {
  const models = manifest.whisper.models;
  if (choice !== "auto") return models.find((m) => m.id === choice) || models.find((m) => m.default);
  const cpuStrong = hardware.cores >= 4 && (hardware.memoryGb || 8) >= 4;
  const parakeet = models.find((m) => m.engine === "parakeet" && m.languages.includes(language));
  if (cpuStrong && parakeet) return parakeet;
  return models.find((m) => m.id === (gpuAvailable() || cpuStrong ? "small" : "tiny"));
}

// The GPU engine only covers tiers with an ONNX export (manifest `onnx`);
// anything else stays on whisper.cpp.
function useGpu(model) {
  return engineSelect.value !== "cpu" && gpuAvailable() && Boolean(model.onnx);
}

function asrEngine(job) {
  const opts = job ? job.opts : {};
  return useGpu(selectedModel(opts.model, opts.language)) ? gpu : whisper;
}

// Seconds of audio handled per second, for the estimate shown before a file
// starts. ponytail: starting guesses from one tested laptop and the CI runs;
// each finished file replaces them with what this device actually did.
// ponytail: parakeet:cpu is a guess (no browser run yet); it fixes itself after one file.
const DEFAULT_SPEED = { "parakeet:cpu": 2, "tiny:cpu": 4, "tiny:gpu": 10, "small:cpu": 1, "small:gpu": 5, "medium:cpu": 0.7, "medium:gpu": 3, diar: 2 };

function speed(key) {
  return Number(savedSetting(`speed:${key}`)) || DEFAULT_SPEED[key];
}

function saveSpeed(key, audioSec, workSec) {
  if (workSec < 1) return;
  try { localStorage.setItem(`speed:${key}`, (audioSec / workSec).toFixed(2)); } catch (e) {}
}

function updateEstimate(li) {
  if (!manifest || !li.durationSec) return;
  const model = selectedModel(li.querySelector(".staged-model").value, li.querySelector(".staged-language").value);
  const onGpu = useGpu(model);
  const solo = li.querySelector(".staged-speakers").value === "1"; // no speaker detection
  const unset = [!li.querySelector(".staged-language").value && "the language", li.querySelector(".staged-speakers").value === "0" && "the number of speakers"].filter(Boolean);
  li.querySelector(".staged-advice").textContent = unset.length ? `Set ${unset.join(" and ")} for a better transcript.` : "";
  li.querySelector(".staged-estimate").textContent =
    `Takes ${estimate(li.durationSec, speed(`${model.id}:${onGpu ? "gpu" : "cpu"}`), solo ? Infinity : speed("diar"))} with ${model.label.split(" (")[0]} on the ${onGpu ? "graphics card" : "processor"}`;
}

function describeHardware() {
  const parts = [`${hardware.cores} CPU cores`];
  if (hardware.memoryGb) parts.push(`${hardware.memoryGb}${hardware.memoryGb >= 8 ? "+" : ""} GB memory`);
  parts.push(hardware.gpu ? "a WebGPU graphics card" : "no usable GPU in this browser");
  return parts.join(", ");
}

function updateModelHint() {
  if (!manifest) return;
  const model = selectedModel();
  const where = useGpu(model) ? "the graphics card" : "the processor";
  modelHint.textContent =
    modelSelect.value === "auto"
      ? `Using ${model.label.split(" (")[0]} on ${where}, picked for this device (${describeHardware()}).`
      : useGpu(model)
        ? `Runs on the graphics card (${model.onnx.split("/")[1]}).`
        : `Runs on the processor. Recommended hardware: ${model.hardware}`;
  gpuPrefHint.textContent = hardware.gpu
    ? `In use: ${hardware.gpuName || "a graphics card the browser doesn't name"}. If that's the wrong one, set your browser to "High performance" in Windows Settings > System > Display > Graphics.`
    : "No usable graphics card in this browser.";
  engineHint.textContent = !hardware.gpu
    ? "This browser has no usable GPU (WebGPU), so everything runs on the processor. A recent Chrome or Edge may have one. If it worked before, restart the browser: after a graphics card problem, Chrome switches it off for a site until then."
    : selectedModel().onnx
      ? "The graphics card was about 3x faster on a tested laptop. Its first run downloads a separate copy of the model."
      : "This model has no GPU version, so it runs on the processor.";
  for (const li of document.querySelectorAll(".staged")) updateEstimate(li);
}
languageInput.addEventListener("input", () => updateModelHint());

// The model choice is remembered per browser, like the theme.
function savedModel() {
  try { return localStorage.getItem("model"); } catch (e) { return null; }
}

function savedSetting(key) {
  try { return localStorage.getItem(key); } catch (e) { return null; }
}

async function fillModelPicker(m) {
  if (!modelSelect.options.length) {
    modelSelect.add(new Option("Automatic (best for this device)", "auto"));
    for (const model of m.whisper.models) modelSelect.add(new Option(model.label, model.id));
    const saved = savedModel();
    if (m.whisper.models.some((x) => x.id === saved)) modelSelect.value = saved;
    if (["gpu", "cpu"].includes(savedSetting("engine"))) engineSelect.value = savedSetting("engine");
    for (const [select, key] of [[modelSelect, "model"], [engineSelect, "engine"]]) {
      select.addEventListener("change", () => {
        try { localStorage.setItem(key, select.value); } catch (e) {}
        updateModelHint();
      });
    }
  }
  await hardwareReady;
  gpuPrefSelect.value = gpuPref();
  engineSelect.querySelector('option[value="gpu"]').disabled = !hardware.gpu;
  if (!hardware.gpu && engineSelect.value === "gpu") engineSelect.value = "auto";
  updateModelHint();
}

// Loads the GPU engine on the preferred card. A worker started for the other
// card is replaced; the caller holds the transcription turn, so it's idle.
function loadGpu(onProgress) {
  if (gpu.loading && gpu.pref !== gpuPref() && !gpu.pending) gpu.crash(new Error("graphics card preference changed"));
  if (!gpu.loading) gpu.pref = gpuPref();
  return gpu.load(manifest, onProgress, { powerPreference: gpu.pref });
}

// If the GPU engine won't start (driver trouble, blocked WebGPU), fall back
// to the CPU engine rather than failing the job.
async function loadAsr(asr, onProgress) {
  if (asr !== gpu) return whisper.load(manifest, onProgress);
  try {
    await loadGpu(onProgress);
  } catch (err) {
    console.warn("GPU engine failed, using the CPU:", err);
    gpuFailed = true;
    updateModelHint();
    await whisper.load(manifest, onProgress);
  }
}

async function ensureEngines(job) {
  await fillModelPicker(await loadManifest());
  const asr = asrEngine(job);
  if (sherpa.loading && asr.loading) {
    // Already loaded by an earlier job (jobs run one at a time).
    await Promise.all([sherpa.loading, asr.loading]);
    return;
  }
  engineBanner.hidden = false;
  engineStatus.textContent = "Loading engines...";
  engineProgress.hidden = true;
  // The engine download reports real loaded/total bytes -- mirror that
  // onto the job's own bar too, not just the page-level banner.
  const onProgress = (p) => {
    showEngineProgress(p);
    if (job) setStatus(job, `Downloading ${p.label}`, p.total ? p.loaded / p.total : undefined);
  };
  try {
    // One at a time so the banner shows a single, meaningful progress bar.
    await sherpa.load(manifest, onProgress);
    await loadAsr(asr, onProgress);
  } catch (err) {
    engineStatus.textContent = "Loading the engines failed: " + err.message;
    engineProgress.hidden = true;
    if (job && job.cancelled) engineBanner.hidden = true;
    throw err;
  }
  engineBanner.hidden = true;
}

// ---- Jobs ----------------------------------------------------------------

const queue = [];
let active = 0;

// Speaker detection for several files at once. On the graphics card,
// transcription leaves the processor nearly idle and speaker detection
// becomes the slow step, so the next files diarize while one transcribes.
// On the processor whisper already takes all but one core, so it stays
// one file at a time. Each extra file costs a few hundred MB of memory.
const MAX_PARALLEL_FILES = 3;
const diarizers = [sherpa];

function parallelFiles(next) {
  if (!manifest || !next || !useGpu(selectedModel(next.opts.model, next.opts.language))) return 1;
  return Math.max(1, Math.min(MAX_PARALLEL_FILES, hardware.cores - 2));
}

function takeDiarizer() {
  let d = diarizers.find((e) => !e.busy);
  if (!d) diarizers.push((d = new Engine("engines/sherpa-worker.js", "diarization engine")));
  d.busy = true;
  return d;
}

// Files transcribe one at a time, in the order they get here.
let asrQueue = Promise.resolve();
function asrTurn() {
  let release;
  const prev = asrQueue;
  asrQueue = new Promise((r) => (release = r));
  return prev.then(() => release);
}

async function decodeFileTo16kMono(file) {
  const arrayBuffer = await file.arrayBuffer();
  // Decoding straight to 16kHz (decodeAudioData resamples to the context's
  // rate) keeps a long 48kHz stereo recording from needing gigabytes.
  const ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
  let decoded;
  try {
    decoded = await ctx.decodeAudioData(arrayBuffer);
  } finally {
    ctx.close();
  }
  // Rendering through a 1-channel OfflineAudioContext downmixes to mono.
  const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * SAMPLE_RATE)), SAMPLE_RATE);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start(0);
  const rendered = await offline.startRendering();
  return { samples: rendered.getChannelData(0), durationSec: decoded.duration };
}

function setStatus(job, stage, fraction) {
  job.stage = stage;
  job.el.querySelector(".job-status").textContent =
    fraction === undefined ? stage : `${stage} (${Math.round(fraction * 100)}%)`;
  const bar = job.el.querySelector(".job-progress");
  bar.hidden = fraction === undefined;
  if (fraction !== undefined) bar.value = fraction;
}

// Decoding reports no progress of its own (the browser's AudioContext is a
// black box until it resolves), so estimate against a rough expected duration
// instead of leaving the bar hidden for the whole step. Eases toward 92%;
// past that the estimate was wrong, so it switches to an animated bar and
// an elapsed clock rather than sitting on a number that looks frozen.
function startEstimatedProgress(job, stage, estimatedMs) {
  stopEstimatedProgress(job);
  const start = performance.now();
  setStatus(job, stage, 0);
  job.estimateTimer = setInterval(() => {
    const elapsed = performance.now() - start;
    const fraction = 1 - Math.exp((-3 * elapsed) / estimatedMs);
    if (fraction < 0.92) return setStatus(job, stage, fraction);
    setStatus(job, `${stage}, still working (${fmtClock(elapsed / 1000)} so far)`);
    const bar = job.el.querySelector(".job-progress");
    bar.hidden = false;
    bar.removeAttribute("value");
  }, 200);
}

function stopEstimatedProgress(job) {
  if (job.estimateTimer) {
    clearInterval(job.estimateTimer);
    job.estimateTimer = null;
  }
}

function updateDoneStatus(job) {
  if (job.status !== "done") return;
  const n = speakerCount(job.rows);
  if (job.kind === "document") return setStatus(job, `Opened: ${job.rows.length} paragraph${job.rows.length === 1 ? "" : "s"}`);
  const took = job.tookSec ? `, took ${fmtClock(job.tookSec)}` : "";
  setStatus(job, job.rows.length ? `Done: ${n} speaker${n === 1 ? "" : "s"}, ${fmtClock(job.durationSec)} long${took}` : "Done: no speech found");
}

// ---- Downloads -------------------------------------------------------------
// One "Download" menu instead of four buttons; the same menu sits on the
// file's card and in the editor's toolbar.

function exportMenu(job, summaryClass) {
  const menu = document.createElement("details");
  menu.className = "menu";
  menu.innerHTML = `
    <summary class="${summaryClass}">Download</summary>
    <div class="menu-list">
      <button type="button" class="export-docx">Word document <small>.docx</small></button>
      <button type="button" class="export-original" hidden>Word document <small>.docx</small></button>
      <button type="button" class="export-txt" hidden>Text <small>.txt</small></button>
      <button type="button" class="export-srt">Subtitles <small>.srt</small></button>
      <button type="button" class="export-csv">Spreadsheet <small>.csv</small></button>
      <button type="button" class="export-json">Data <small>.json</small></button>
      <button type="button" class="export-nvivo">NVivo <small>.txt</small></button>
      <button type="button" class="export-maxqda">MAXQDA <small>.txt</small></button>
      <button type="button" class="export-key" hidden>Key <small>.csv</small></button>
      <label class="menu-check" hidden><input type="checkbox" class="include-key" checked /> Add the key to downloads</label>
    </div>
  `;
  const baseName = job.name.replace(/\.[^.]+$/, "");
  // The Word heading comes from the file name: pseudonymize it too once a key exists.
  const title = () => (job.pseudoKey && job.pseudoKey.size ? pseudonymize([baseName], [], job.pseudoKey).texts[0] : baseName);
  const rows = () => renameSpeakers(job.rows, job.names);
  // An opened document has no speakers or times: Word and plain text only.
  const doc = job.kind === "document";
  const suffix = doc ? "_edited" : "_transcript";
  const lang = () => (job.translatedTo ? "_" + job.translatedTo : "");
  for (const kind of ["srt", "csv", "json", "nvivo", "maxqda"]) menu.querySelector(`.export-${kind}`).hidden = doc;
  // How it was made: inside the Word, JSON, MAXQDA and text files; next to
  // the formats whose importers would choke on extra lines.
  const appUrl = location.origin + location.pathname;
  const method = (j = job) => apaMethod(j, languageName, appUrl);
  const methodText = () => apaMethodText(job, languageName, appUrl);
  const withMethod = (file) => triggerDownload(new Blob([methodText()], { type: "text/plain;charset=utf-8" }), file.replace(/\.[^.]+$/, "_method.txt"));
  menu.querySelector(".export-txt").hidden = !doc;
  const file = {
    docx: () => `${baseName}${suffix}${lang()}.docx`,
    original: () => `${baseName}${suffix}_${job.original.language || "original"}.docx`,
    txt: () => `${baseName}${suffix}${lang()}.txt`,
    srt: () => `${baseName}_transcript${lang()}.srt`,
    csv: () => `${baseName}_transcript${lang()}.csv`,
    json: () => `${baseName}_transcript${lang()}.json`,
    nvivo: () => `${baseName}_nvivo${lang()}.txt`,
    maxqda: () => `${baseName}_maxqda${lang()}.txt`,
  };
  const actions = {
    docx: () => downloadDocx(title(), rows(), file.docx(), editorLayout.value === "lines", doc, method()),
    // The original-language copy: as transcribed and corrected, before translation.
    original: () => downloadDocx(title(), renameSpeakers(job.original.rows, job.names), file.original(), editorLayout.value === "lines", doc, method({ ...job, translatedTo: null })),
    txt: () => triggerDownload(new Blob([job.rows.map((r) => r.transcribed_text).join("\n\n") + "\n\n\n" + methodText()], { type: "text/plain" }), file.txt()),
    srt: () => { downloadSrt(rows(), file.srt()); withMethod(file.srt()); },
    csv: () => { downloadCsv(rows(), file.csv()); withMethod(file.csv()); },
    json: () => downloadJson(job.name, job.durationSec, rows(), { model: job.model, translatedTo: job.translatedTo, method: method() }, file.json()),
    nvivo: () => { downloadQda("nvivo", rows(), file.nvivo()); withMethod(file.nvivo()); },
    maxqda: () => downloadQda("maxqda", rows(), file.maxqda(), methodText()),
  };
  // After pseudonymizing, the key comes along as an extra file named after
  // the download, unless unticked (for sharing the transcript).
  const keyBox = menu.querySelector(".include-key");
  const keyEntry = menu.querySelector(".export-key");
  const hasKey = () => Boolean(job.pseudoKey && job.pseudoKey.size);
  keyEntry.addEventListener("click", () => {
    menu.open = false;
    downloadKey(job, baseName);
  });
  // A translated transcript offers the original-language Word document too.
  // Checked on opening, as translating in the editor happens after the menu
  // is made.
  menu.addEventListener("toggle", () => {
    const both = Boolean(job.translatedTo && job.original);
    menu.querySelector(".export-original").hidden = !both;
    keyEntry.hidden = keyBox.parentElement.hidden = !hasKey();
    menu.querySelector(".export-docx").firstChild.textContent = both ? `Word document, ${languageName(job.translatedTo)} ` : "Word document ";
    if (both) menu.querySelector(".export-original").firstChild.textContent = `Word document, ${job.original.language ? languageName(job.original.language) : "original language"} `;
  });
  for (const [kind, run] of Object.entries(actions)) {
    menu.querySelector(`.export-${kind}`).addEventListener("click", () => {
      menu.open = false;
      run();
      if (hasKey() && keyBox.checked) downloadKey(job, file[kind]());
    });
  }
  return menu;
}

// Menus close on a click elsewhere or Esc, like any app menu.
function closeMenus(except) {
  for (const m of document.querySelectorAll("details.menu[open]")) if (m !== except) m.open = false;
}
document.addEventListener("click", (e) => closeMenus(e.target.closest("details.menu")));

// ---- Editor ----------------------------------------------------------------
// A full-page view over the file list, with its own history entry so the
// browser's Back button closes it. The transcript is always editable, one
// text box per line, and the keyboard does the structural edits (Enter
// splits, Backspace joins), so there's no edit mode and no per-line buttons.
// Edits write straight into job.rows, which every export reads at download
// time.

const editor = document.getElementById("editor");
const editorName = document.getElementById("editor-name");
const editorMeta = document.getElementById("editor-meta");
const editorExport = document.getElementById("editor-export");
const editorSpeakers = document.getElementById("editor-speakers");
const editorTranscript = document.getElementById("editor-transcript");
const editorAudio = document.getElementById("editor-audio");
const editorSpeed = document.getElementById("editor-speed");
const editorLayout = document.getElementById("editor-layout");
editorLayout.value = savedSetting("layout") === "lines" ? "lines" : "turns";
editorLayout.addEventListener("change", () => {
  try { localStorage.setItem("layout", editorLayout.value); } catch (e) {}
  if (current) render(current);
});
const undoBtn = document.getElementById("undo");
const findToggle = document.getElementById("find-toggle");
const findBar = document.getElementById("find-bar");
const findText = document.getElementById("find-text");
const replaceText = document.getElementById("replace-text");
const findCount = document.getElementById("find-count");
let current = null; // the job open in the editor

// A transcript restored from an earlier session has no audio: picking the
// recording again turns playback back on.
const editorAudioPick = document.getElementById("editor-audio-pick");
editorAudioPick.querySelector("input").addEventListener("change", (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file || !current) return;
  current.file = file;
  current.url = URL.createObjectURL(file);
  editorAudio.src = current.url;
  editorAudioPick.hidden = true;
});

function openEditor(job) {
  current = job;
  editor.classList.toggle("doc", job.kind === "document");
  editorName.textContent = job.name;
  editorExport.replaceChildren(exportMenu(job, "btn btn-sm"));
  if (!job.url) editorAudio.removeAttribute("src");
  else if (editorAudio.src !== job.url) editorAudio.src = job.url;
  editorAudioPick.hidden = !!job.url || job.kind === "document";
  editorAudio.playbackRate = +editorSpeed.value;
  undoBtn.disabled = !job.undo.length;
  findCount.textContent = "";
  if (!pseudoBar.hidden) {
    checkPseudoLanguage(job);
    renderPseudoKey(job);
  }
  if (!editor.open) {
    history.pushState({ editor: true }, "", "#transcript");
    editor.showModal();
  }
  // After showModal: the text boxes size themselves to the laid-out page.
  render(job);
  for (const el of editor.querySelectorAll(".editor-body, .editor-scroll")) el.scrollTop = 0;
}

// However it closes (the toolbar's Back, Esc, the browser's Back), drop the
// history entry openEditor pushed, if it's still there.
editor.addEventListener("close", () => {
  editorAudio.pause();
  if (current) saveJob(current, 0);
  current = null;
  if (history.state && history.state.editor) history.back();
});
window.addEventListener("popstate", () => {
  if (editor.open) editor.close();
});
// A reload can't bring the editor back (the file lived in memory), so drop
// a stale #transcript from the address.
if (location.hash === "#transcript") history.replaceState(null, "", location.pathname + location.search);

editor.querySelector(".editor-back").addEventListener("click", () => editor.close());
// Esc closes the innermost thing first: a menu, then the find bar, then the editor.
editor.addEventListener("cancel", (e) => {
  if (editor.querySelector("details.menu[open]")) {
    e.preventDefault();
    closeMenus();
  } else if (!findBar.hidden) {
    e.preventDefault();
    showFind(false);
  } else if (!translateBar.hidden) {
    e.preventDefault();
    showTranslate(false);
  } else if (!pseudoBar.hidden) {
    e.preventDefault();
    showPseudo(false);
  }
});

function render(job) {
  const n = speakerCount(job.rows);
  editorMeta.textContent = job.kind === "document"
    ? `Document · ${job.rows.length} paragraph${job.rows.length === 1 ? "" : "s"}`
    : `${n} speaker${n === 1 ? "" : "s"} · ${fmtClock(job.durationSec)}`;
  renderSpeakers(job);
  renderTranscript(job);
}

// Re-render after any change to rows or speakers.
function changed(job) {
  updateDoneStatus(job);
  saveJob(job);
  render(job);
}

// ---- Undo ------------------------------------------------------------------
// Snapshots of the whole edit state. Typing is grouped per line (a new
// group after a 2-second pause), so one Ctrl+Z undoes a burst of typing,
// not a single letter.

// auto: a translation or pseudonymization, not a correction by hand (the
// downloads say whether the text was corrected).
function checkpoint(job, auto = false) {
  if (!auto) job.edited = true;
  const { rows, names, extraSpeakers, translatedTo, translatedFrom, translation, original, pseudonymized, ownNames, pseudoKey } = job;
  job.undo.push(structuredClone({ rows, names, extraSpeakers, translatedTo, translatedFrom, translation, original, pseudonymized, ownNames, pseudoKey }));
  if (job.undo.length > 200) job.undo.shift();
  job.typingKey = null;
  undoBtn.disabled = false;
}

function checkpointTyping(job, key) {
  const now = Date.now();
  if (job.typingKey !== key || now - job.typedAt > 2000) {
    checkpoint(job);
    job.typingKey = key;
  }
  job.typedAt = now;
}

function undo(job) {
  const snap = job.undo.pop();
  if (!snap) return;
  Object.assign(job, snap);
  job.typingKey = null;
  undoBtn.disabled = !job.undo.length;
  changed(job);
  renderPseudoKey(job);
  if (!pseudoBar.hidden) checkPseudoLanguage(job);
}
undoBtn.addEventListener("click", () => undo(current));

// ---- Speakers --------------------------------------------------------------

// Speakers actually used by a row, plus any added but not yet assigned to
// one -- so a freshly added speaker still shows up as a choice. Sorted, so
// the list (and Alt+1-9) keeps a stable order.
function allSpeakerIds(job) {
  return [...new Set([...job.rows.map((r) => r.speaker_id), ...job.extraSpeakers])].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true })
  );
}

function speakerHue(index) {
  return String((index * 137 + 210) % 360);
}

function addSpeaker(job) {
  checkpoint(job);
  const used = allSpeakerIds(job);
  let n = used.length + 1;
  while (used.includes(`Speaker ${n}`)) n++;
  job.extraSpeakers.push(`Speaker ${n}`);
  changed(job);
  editorSpeakers.querySelector(`input[data-speaker="Speaker ${n}"]`).focus();
}
document.getElementById("add-speaker").addEventListener("click", () => addSpeaker(current));

// Removing a speaker moves its lines onto another speaker: the one picked
// in "Merge into", else whichever sorts first. The last remaining speaker
// can't be removed, so there's always somewhere for them to go.
function removeSpeaker(job, id, into) {
  const others = allSpeakerIds(job).filter((s) => s !== id);
  if (!others.length) return;
  const target = others.includes(into) ? into : others[0];
  checkpoint(job);
  for (const row of job.rows) {
    if (row.speaker_id === id) row.speaker_id = target;
  }
  delete job.names[id];
  job.extraSpeakers = job.extraSpeakers.filter((s) => s !== id);
  changed(job);
}

function renderSpeakers(job) {
  const ids = allSpeakerIds(job);
  editorSpeakers.replaceChildren(
    ...ids.map((id, i) => {
      const li = document.createElement("li");
      li.className = "speaker-item";
      li.style.setProperty("--hue", speakerHue(i));
      const input = document.createElement("input");
      input.type = "text";
      input.placeholder = id;
      input.dataset.speaker = id;
      input.value = job.names[id] || "";
      input.setAttribute("aria-label", `Name for ${id}`);
      input.addEventListener("input", () => {
        checkpointTyping(job, "name:" + id);
        job.names[id] = input.value;
        renderTranscript(job);
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "speaker-remove";
      remove.textContent = "×";
      remove.title = `Remove ${job.names[id] || id} (their lines go to another speaker)`;
      remove.disabled = ids.length < 2;
      remove.addEventListener("click", () => removeSpeaker(job, id));
      // Automatic detection often splits one person in two: merge that
      // speaker into the right one instead of whichever sorts first.
      const merge = document.createElement("select");
      merge.className = "speaker-merge";
      merge.setAttribute("aria-label", `Merge ${job.names[id] || id} into another speaker`);
      merge.title = "Give this speaker's lines to another speaker and remove this one";
      merge.add(new Option("Merge into", ""));
      for (const other of ids) if (other !== id) merge.add(new Option(job.names[other] || other, other));
      merge.hidden = ids.length < 2;
      merge.addEventListener("change", () => removeSpeaker(job, id, merge.value));
      li.append(input, merge, remove);
      return li;
    })
  );
}

// ---- Transcript ------------------------------------------------------------

function assignSpeaker(job, i, id) {
  if (!id || job.rows[i].speaker_id === id) return;
  checkpoint(job);
  job.rows[i].speaker_id = id;
  changed(job);
}

// Joins row i+1 onto row i, keeping row i's speaker.
function mergeRowWithNext(job, i) {
  const rows = job.rows;
  if (i + 1 >= rows.length) return;
  checkpoint(job);
  const a = rows[i];
  const b = rows[i + 1];
  a.transcribed_text = [a.transcribed_text, b.transcribed_text].filter(Boolean).join(" ");
  a.timestamp_end = b.timestamp_end;
  if (b.unsure) a.unsure = [...(a.unsure || []), ...b.unsure];
  rows.splice(i + 1, 1);
  changed(job);
}

// Splits row i's text into two rows at a character offset. Whisper only
// gives a start/end for the whole segment, so the time boundary is
// estimated proportionally by text length -- close enough to navigate by,
// not a claim of exact timing.
function splitRow(job, i, splitAt) {
  const row = job.rows[i];
  const text = row.transcribed_text;
  const before = text.slice(0, splitAt).trim();
  const after = text.slice(splitAt).trim();
  if (!before || !after) return false;
  checkpoint(job);
  const mid = row.timestamp_start + (row.timestamp_end - row.timestamp_start) * (splitAt / text.length);
  job.rows.splice(
    i,
    1,
    { ...row, transcribed_text: before, timestamp_end: mid },
    { ...row, transcribed_text: after, timestamp_start: mid }
  );
  changed(job);
  return true;
}

function focusRow(i, offset) {
  const text = editorTranscript.querySelectorAll(".seg-text")[i];
  if (!text) return;
  text.focus();
  const at = offset === "end" ? text.value.length : offset;
  text.setSelectionRange(at, at);
}

function autosize(text) {
  text.style.height = "auto";
  text.style.height = text.scrollHeight + "px";
}
window.addEventListener("resize", () => editorTranscript.querySelectorAll(".seg-text").forEach(autosize));

// Word-processor keys on a line's text box.
function onLineKey(job, i, text, e) {
  const pos = text.selectionStart;
  const caret = pos === text.selectionEnd;
  const last = job.rows.length - 1;
  if (e.key === "Enter") {
    // Lines are paragraphs; a newline inside one would end up in exports.
    e.preventDefault();
    if (caret && splitRow(job, i, pos)) focusRow(i + 1, 0);
  } else if (e.key === "Backspace" && caret && pos === 0 && i > 0) {
    e.preventDefault();
    const above = job.rows[i - 1].transcribed_text;
    const join = above.length + (above && text.value ? 1 : 0);
    mergeRowWithNext(job, i - 1);
    focusRow(i - 1, join);
  } else if (e.key === "Delete" && caret && pos === text.value.length && i < last) {
    e.preventDefault();
    const join = pos + (text.value && job.rows[i + 1].transcribed_text ? 1 : 0);
    mergeRowWithNext(job, i);
    focusRow(i, join);
  } else if (e.key === "ArrowUp" && caret && pos === 0 && i > 0) {
    e.preventDefault();
    focusRow(i - 1, "end");
  } else if (e.key === "ArrowDown" && caret && pos === text.value.length && i < last) {
    e.preventDefault();
    focusRow(i + 1, 0);
  } else if (e.altKey && /^Digit[1-9]$/.test(e.code) && job.kind !== "document") {
    e.preventDefault();
    assignSpeaker(job, i, allSpeakerIds(job)[+e.code.slice(5) - 1]);
    focusRow(i, pos);
  }
}

/// One paragraph per row: a gutter with the speaker (a picker, shown where
/// the speaker changes and on hover elsewhere) and a timestamp that plays
/// from there, then the editable text.
function renderTranscript(job) {
  const ids = allSpeakerIds(job);
  const frag = document.createDocumentFragment();
  job.rows.forEach((row, i) => {
    const seg = document.createElement("div");
    seg.className = "seg";
    if (editorLayout.value === "turns" && i > 0 && job.rows[i - 1].speaker_id === row.speaker_id) seg.classList.add("cont");
    seg.style.setProperty("--hue", speakerHue(ids.indexOf(row.speaker_id)));
    seg.dataset.start = row.timestamp_start;
    seg.dataset.end = row.timestamp_end;

    const gutter = document.createElement("div");
    gutter.className = "seg-gutter";
    const select = document.createElement("select");
    select.className = "seg-speaker";
    select.setAttribute("aria-label", "Speaker");
    for (const id of ids) select.add(new Option(job.names[id] || id, id, false, id === row.speaker_id));
    select.addEventListener("change", () => assignSpeaker(job, i, select.value));
    const when = document.createElement("button");
    when.type = "button";
    when.className = "seg-time";
    when.textContent = fmtClock(row.timestamp_start);
    when.title = "Play from here";
    when.addEventListener("click", () => {
      editorAudio.currentTime = row.timestamp_start;
      editorAudio.play();
    });
    gutter.append(select, when);

    const text = document.createElement("textarea");
    text.className = "seg-text";
    text.rows = 1;
    text.spellcheck = true;
    text.value = row.transcribed_text;
    text.setAttribute("aria-label", `Line ${i + 1}`);
    text.addEventListener("input", () => {
      checkpointTyping(job, row);
      row.transcribed_text = text.value;
      saveJob(job);
      autosize(text);
      refreshFind();
    });
    text.addEventListener("keydown", (e) => onLineKey(job, i, text, e));

    // Find's highlights, drawn over the text in the same layout.
    const body = document.createElement("div");
    body.className = "seg-body";
    const marks = document.createElement("div");
    marks.className = "seg-marks";
    marks.setAttribute("aria-hidden", "true");
    body.append(text, marks);
    seg.append(gutter, body);
    frag.append(seg);
  });
  editorTranscript.replaceChildren(frag);
  editorTranscript.querySelectorAll(".seg-text").forEach(autosize);
  refreshFind();
  followPlayback();
}

// ---- Playback --------------------------------------------------------------
// The original file is still in memory, so the editor plays it. The line
// being played is highlighted and kept in view, unless you're typing.

function followPlayback() {
  const t = editorAudio.currentTime;
  if (!t) return;
  const view = editor.querySelector(".editor-body").getBoundingClientRect();
  for (const el of editorTranscript.children) {
    const on = t >= +el.dataset.start && t < +el.dataset.end;
    if (on === el.classList.contains("playing")) continue;
    el.classList.toggle("playing", on);
    if (on && !(document.activeElement && document.activeElement.classList.contains("seg-text"))) {
      const r = el.getBoundingClientRect();
      if (r.top < view.top || r.bottom > view.bottom) el.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }
}
editorAudio.addEventListener("timeupdate", followPlayback);
editorSpeed.addEventListener("change", () => (editorAudio.playbackRate = +editorSpeed.value));

// Editor-wide keys: Ctrl+Space plays/pauses even while typing, Ctrl+Z is
// the editor's undo (it also covers speaker changes, splits and joins, which
// a text box's own undo can't), Ctrl+F opens find.
editor.addEventListener("keydown", (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (e.ctrlKey && e.code === "Space") {
    e.preventDefault();
    // Resume a little earlier, to hear the words that were cut off.
    if (editorAudio.paused) {
      editorAudio.currentTime = Math.max(0, editorAudio.currentTime - 2);
      editorAudio.play();
    }
    else editorAudio.pause();
  } else if (mod && !e.shiftKey && e.key.toLowerCase() === "z" && !findBar.contains(e.target)) {
    e.preventDefault();
    undo(current);
  } else if (mod && (e.key.toLowerCase() === "f" || e.key.toLowerCase() === "h")) {
    e.preventDefault();
    showFind(true);
    if (e.key.toLowerCase() === "h") replaceText.focus();
  }
});


// ---- Find & replace --------------------------------------------------------
// Every match is highlighted in a layer drawn over the text boxes (a
// textarea can't highlight part of its own text); the current one stands
// out. Enter/Shift+Enter step through them, Replace changes the current one
// and moves on.

const findCase = document.getElementById("find-case");
let matches = []; // { row, start, end }, in reading order
let matchAt = -1;

function findMatches(job) {
  const needle = findText.value;
  if (!needle || !job) return [];
  const re = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), findCase.checked ? "g" : "gi");
  const out = [];
  job.rows.forEach((r, row) => {
    for (const m of r.transcribed_text.matchAll(re)) out.push({ row, start: m.index, end: m.index + m[0].length });
  });
  return out;
}

// `list` is find's matches, or with find closed the placeholders
// Pseudonymize put in (class "pseudo"), for review.
function paintMarks(list, at, cls = "") {
  for (const marks of editorTranscript.querySelectorAll(".seg-marks")) marks.replaceChildren();
  let prev = null;
  list.forEach((m, k) => {
    const marks = editorTranscript.children[m.row]?.querySelector(".seg-marks");
    if (!marks) return;
    const text = current.rows[m.row].transcribed_text;
    const mark = document.createElement("mark");
    mark.textContent = text.slice(m.start, m.end);
    mark.className = k === at ? "current" : m.cls || cls;
    marks.append(text.slice(prev && prev.row === m.row ? prev.end : 0, m.start), mark);
    prev = m;
  });
}

function placeholderMatches(job) {
  return job.rows.flatMap((r, row) => [...r.transcribed_text.matchAll(PLACEHOLDER_RE)].map((m) => ({ row, start: m.index, end: m.index + m[0].length })));
}

// Words Whisper was unsure of (row.unsure, merge.js), for checking by ear.
function unsureMatches(job) {
  return job.rows.flatMap((r, row) =>
    (r.unsure || []).flatMap((w) => [...r.transcribed_text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "gu"))].map((m) => ({ row, start: m.index, end: m.index + m[0].length, cls: "unsure" })))
  );
}

// With find closed: placeholders and unsure words, in text order, never
// overlapping (a placeholder wins).
function idleMarks(job) {
  const all = [...placeholderMatches(job).map((m) => ({ ...m, cls: "pseudo" })), ...unsureMatches(job)].sort((a, b) => a.row - b.row || a.start - b.start || (a.cls === "pseudo" ? -1 : 1));
  let last = null;
  return all.filter((m) => {
    if (last && last.row === m.row && m.start < last.end) return false;
    last = m;
    return true;
  });
}

function paintMatches() {
  paintMarks(matches, matchAt);
  findCount.textContent = !findText.value ? "" : matches.length ? `${matchAt + 1} of ${matches.length}` : "No matches";
  for (const id of ["find-prev", "find-next", "replace-one", "replace-all"]) document.getElementById(id).disabled = !matches.length;
}

// Re-find after the text changed. `from` keeps the place: the first match
// at or after that spot becomes the current one.
function refreshFind(from) {
  if (!current) return;
  if (findBar.hidden) return paintMarks(idleMarks(current), -1);
  matches = findMatches(current);
  if (!matches.length) matchAt = -1;
  else if (from) {
    const k = matches.findIndex((m) => m.row > from.row || (m.row === from.row && m.start >= from.start));
    matchAt = k < 0 ? 0 : k;
  } else matchAt = Math.min(Math.max(matchAt, 0), matches.length - 1);
  paintMatches();
}

function goToMatch(step) {
  if (!matches.length) return;
  matchAt = (matchAt + step + matches.length) % matches.length;
  paintMatches();
  const seg = editorTranscript.children[matches[matchAt].row];
  const view = editor.querySelector(".editor-body").getBoundingClientRect();
  const r = seg.getBoundingClientRect();
  if (r.top < view.top + 40 || r.bottom > view.bottom) seg.scrollIntoView({ block: "center" });
}

function showFind(show) {
  findBar.hidden = !show;
  findToggle.setAttribute("aria-expanded", String(show));
  if (show) {
    // Text selected in a line becomes the search, as in a word processor.
    const box = document.activeElement;
    if (box && box.classList.contains("seg-text") && box.selectionEnd > box.selectionStart) {
      findText.value = box.value.slice(box.selectionStart, box.selectionEnd);
    }
    findText.focus();
    findText.select();
    matchAt = -1;
    refreshFind();
    goToMatch(0);
  } else {
    // Leave the caret on the current match, so you can carry on typing there.
    const m = matches[matchAt];
    matches = [];
    paintMatches();
    refreshFind();
    const box = m && editorTranscript.children[m.row]?.querySelector(".seg-text");
    if (box) {
      box.focus();
      box.setSelectionRange(m.start, m.end);
    }
  }
}
findToggle.addEventListener("click", () => showFind(findBar.hidden));
document.getElementById("find-close").addEventListener("click", () => showFind(false));
document.getElementById("find-next").addEventListener("click", () => goToMatch(1));
document.getElementById("find-prev").addEventListener("click", () => goToMatch(-1));

// Typing a search jumps to its first match, like a browser's find.
for (const el of [findText, findCase]) {
  el.addEventListener("input", () => {
    matchAt = -1;
    refreshFind();
    goToMatch(0);
  });
}

findText.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  goToMatch(e.shiftKey ? -1 : 1);
});

function replaceCurrent() {
  const m = matches[matchAt];
  if (!m) return;
  const row = current.rows[m.row];
  checkpoint(current);
  row.transcribed_text = row.transcribed_text.slice(0, m.start) + replaceText.value + row.transcribed_text.slice(m.end);
  changed(current);
  // Carry on after the replacement, so it isn't found again.
  refreshFind({ row: m.row, start: m.start + replaceText.value.length });
  goToMatch(0);
}
document.getElementById("replace-one").addEventListener("click", replaceCurrent);
replaceText.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  replaceCurrent();
});

document.getElementById("replace-all").addEventListener("click", () => {
  const n = matches.length;
  if (!n) return;
  checkpoint(current);
  // Back to front, so earlier positions stay valid.
  for (const m of [...matches].reverse()) {
    const row = current.rows[m.row];
    row.transcribed_text = row.transcribed_text.slice(0, m.start) + replaceText.value + row.transcribed_text.slice(m.end);
  }
  changed(current);
  findCount.textContent = `Replaced ${n}`;
});

// ---- Translate -------------------------------------------------------------
// Any-to-any translation of the open transcript, in the browser
// (engines/translate-worker.js). It rewrites the lines in place, so the
// editor and every download show the translation; Undo brings the original
// back. Translating again starts from the original, not from the previous
// translation, so errors don't pile up. It only runs here, after the text has
// been corrected: Whisper's own "Translate to English" only goes one way, and
// mistakes in the transcript would carry into the translation.

const translator = new Engine("engines/translate-worker.js", "translation engine", "module");
const translateBar = document.getElementById("translate-bar");
const translateToggle = document.getElementById("translate-toggle");
const translateRun = document.getElementById("translate-run");
const translateStatus = document.getElementById("translate-status");
const translateProgress = document.getElementById("translate-progress");
let translating = null; // the job being translated in the editor
let translatorTurn = Promise.resolve();
let translatorGpuFailed = false;

// The name the language pickers show for a code, e.g. "Dutch".
function languageName(code) {
  return languageInput.querySelector(`option[value="${code}"]`)?.textContent || code;
}

// Keeps the transcript as it is before its first translation, for the
// original-language Word download. After Undo back to the original
// (translatedTo cleared), the next translation takes a fresh copy.
function keepOriginal(job) {
  if (!job.translatedTo) job.original = { language: job.language, rows: structuredClone(job.rows) };
}

// One translation at a time: the worker answers one request at once, and
// files finishing in parallel or the editor may all ask. src may be unknown
// (auto-detect on the graphics card); the model then reads it as English
// but usually still translates. ponytail: GPU Whisper doesn't report the
// language it detected; pass it through gpu-worker.js if this guess hurts.
// It runs on the graphics card under the same settings as Whisper, and
// falls back to the processor for good if the card fails.
// Resolves to {texts, gpu}: gpu says where it ran, for the downloads.
function translateTexts(texts, src, tgt, onProgress) {
  const attempt = async () => {
    const gpu = !translatorGpuFailed && engineSelect.value !== "cpu" && gpuAvailable();
    try {
      const loaded = await translator.load(await loadManifest(), onProgress, { gpu, powerPreference: gpuPref() });
      const msg = { type: "translate", texts, src: NLLB_CODES[src], tgt: NLLB_CODES[tgt] };
      const out = (await translator.request(msg, [], onProgress)).texts;
      const onCard = (loaded && loaded.device ? loaded.device : gpu ? "webgpu" : "wasm") === "webgpu";
      return { texts: out, gpu: onCard };
    } catch (err) {
      if (!gpu) throw err;
      console.warn("Translation on the graphics card failed, using the processor:", err);
      translatorGpuFailed = true;
      translator.crash(err);
      return attempt();
    }
  };
  const run = translatorTurn.then(attempt);
  translatorTurn = run.catch(() => {});
  return run;
}

function showTranslate(show) {
  translateBar.hidden = !show;
  translateToggle.setAttribute("aria-expanded", String(show));
  if (!show || translating) return;
  // Start from the original's language, when it's known.
  const lang = current.translatedTo ? current.original?.language : current.language;
  if (NLLB_CODES[lang]) translateFrom.value = lang;
  translateStatus.textContent = current.translatedTo
    ? `Now in ${languageName(current.translatedTo)}. Translating again starts from the original${current.original?.language ? ` (${languageName(current.original.language)})` : ""}.`
    : "";
  translateFrom.focus();
}
translateToggle.addEventListener("click", () => showTranslate(translateBar.hidden));
document.getElementById("translate-close").addEventListener("click", () => showTranslate(false));
translateTo.addEventListener("change", () => {
  try { localStorage.setItem("translate-to", translateTo.value); } catch (e) {}
});

// Turns the translation worker's progress into [status text, fraction],
// the fraction undefined where there's nothing to measure. One per run, as
// it times the translating for the time-left guess.
function translationStatus() {
  let since = null;
  return (p) => {
    if (p.preparing) return ["Preparing the translation model, which can take a minute", undefined];
    if (p.done === undefined) {
      const size = p.total ? `: ${mb(p.loaded)} of ${mb(p.total)} MB` : "";
      return [`Downloading the translation model${size} (first time only)`, p.total ? p.loaded / p.total : undefined];
    }
    since ??= performance.now();
    const left = timeLeft((performance.now() - since) / 1000, p.done / p.total);
    return [`Translating line ${p.done} of ${p.total}${left ? `, ${left}` : ""}`, p.done / p.total];
  };
}

translateRun.addEventListener("click", async () => {
  const job = current;
  const src = translateFrom.value;
  const tgt = translateTo.value;
  if (src === tgt) {
    translateStatus.textContent = "Pick two different languages.";
    return;
  }
  // A translated transcript is translated again from its original. Lines are
  // matched back by object, so edits made meanwhile don't shift them.
  const again = Boolean(job.translatedTo && job.original);
  const rows = again ? structuredClone(job.original.rows) : job.rows.slice();
  translating = job;
  translateRun.disabled = true;
  translateStatus.textContent = "Starting the translation model\u2026";
  try {
    const status = translationStatus();
    const { texts, gpu: onCard } = await translateTexts(rows.map((r) => r.transcribed_text), src, tgt, (p) => {
      const [text, fraction] = status(p);
      translateStatus.textContent = text;
      translateProgress.hidden = fraction === undefined;
      if (fraction !== undefined) translateProgress.value = fraction;
    });
    keepOriginal(job);
    checkpoint(job, true);
    rows.forEach((r, i) => (r.transcribed_text = texts[i]));
    if (again) job.rows = rows;
    job.translatedTo = tgt;
    job.translatedFrom = src;
    job.translation = { gpu: onCard };
    if (current === job) changed(job);
    else saveJob(job, 0);
    translateStatus.textContent = "Translated. Undo brings back the original.";
    if (current === job && !pseudoBar.hidden) checkPseudoLanguage(job);
  } catch (err) {
    console.error("translation failed:", err);
    translateStatus.textContent = `Translation failed: ${err.message}`;
  } finally {
    translating = null;
    translateRun.disabled = false;
    translateProgress.hidden = true;
  }
});

// ---- Pseudonymize ----------------------------------------------------------
// Names, places and organisations (a recognition model in
// engines/pseudonymize-worker.js) and contact details (patterns) become
// placeholders like [PERSON 1], the same one every time, across the lines,
// the original-language copy and the speaker names, so no download keeps
// them. The list of what was replaced stays in memory, never saved.

const pseudonymizer = new Engine("engines/pseudonymize-worker.js", "name recognition engine", "module");
const pseudoBar = document.getElementById("pseudo-bar");
const pseudoToggle = document.getElementById("pseudo-toggle");
const pseudoRun = document.getElementById("pseudo-run");
const pseudoStatus = document.getElementById("pseudo-status");
const pseudoProgress = document.getElementById("pseudo-progress");
const pseudoKey = document.getElementById("pseudo-key");
const pseudoLang = document.getElementById("pseudo-lang");
const pseudoNames = document.getElementById("pseudo-names");
const pseudoKeySave = document.getElementById("pseudo-key-save");
const pseudoReview = document.getElementById("pseudo-review");
const pseudoKeyStep = document.getElementById("pseudo-keystep");
const pseudoKeyLoad = document.getElementById("pseudo-key-load");
// The languages the name recognition model was trained on.
const NER_LANGUAGES = ["ar", "de", "en", "es", "fr", "it", "lv", "nl", "pt", "zh"];

// Names in other languages are found far less often, so before running,
// say so and offer to translate to English first (the placeholders then
// go into the original-language copy too, by matching the names found).
function checkPseudoLanguage(job) {
  const lang = job.translatedTo || job.language;
  const known = lang && lang !== "auto";
  pseudoLang.hidden = known && NER_LANGUAGES.includes(lang);
  const list = NER_LANGUAGES.map(languageName).join(", ");
  pseudoLang.firstChild.textContent = known
    ? `The name recognition model doesn't know ${languageName(lang)}, so it will miss many names. It works in ${list}.`
    : `The name recognition model works in ${list}. In other languages it misses many names.`;
}
pseudoLang.querySelector("button").addEventListener("click", () => {
  showTranslate(true);
  translateTo.value = "en";
  translateRun.focus();
});

function showPseudo(show) {
  pseudoBar.hidden = !show;
  pseudoToggle.setAttribute("aria-expanded", String(show));
  if (show && !pseudoRun.disabled) {
    pseudoStatus.textContent = "";
    checkPseudoLanguage(current);
    renderPseudoKey(current);
  }
}
pseudoToggle.addEventListener("click", () => showPseudo(pseudoBar.hidden));
document.getElementById("pseudo-close").addEventListener("click", () => showPseudo(false));

function renderPseudoKey(job) {
  const items = job.pseudoKey ? [...job.pseudoKey.values()] : [];
  pseudoReview.hidden = !job.pseudonymized;
  pseudoKeyStep.hidden = !items.length;
  pseudoKey.querySelector("summary").textContent = `${items.length} replaced`;
  pseudoKey.querySelector("ul").replaceChildren(...items.map((it) => {
    const li = document.createElement("li");
    li.textContent = `${it.placeholder} ${it.text}`;
    return li;
  }));
}

function pseudoProgressText(p) {
  if (p.preparing) return ["Preparing the name recognition model", undefined];
  if (p.done === undefined) {
    const size = p.total ? `: ${mb(p.loaded)} of ${mb(p.total)} MB` : "";
    return [`Downloading the name recognition model${size} (first time only)`, p.total ? p.loaded / p.total : undefined];
  }
  return [`Looking for names, line ${p.done} of ${p.total}`, p.done / p.total];
}

pseudoRun.addEventListener("click", async () => {
  const job = current;
  // Lines are matched back by object, so edits made meanwhile don't shift them.
  const rows = job.rows.slice();
  pseudoRun.disabled = true;
  pseudoStatus.textContent = "Starting the name recognition model\u2026";
  const onProgress = (p) => {
    const [text, fraction] = pseudoProgressText(p);
    pseudoStatus.textContent = text;
    pseudoProgress.hidden = fraction === undefined;
    if (fraction !== undefined) pseudoProgress.value = fraction;
  };
  try {
    await pseudonymizer.load(await loadManifest(), onProgress);
    const { entities } = await pseudonymizer.request({ type: "find", texts: rows.map((r) => r.transcribed_text) }, [], onProgress);
    checkpoint(job, true);
    job.pseudoKey ??= new Map();
    const before = job.pseudoKey.size;
    const own = ownEntities(pseudoNames.value);
    const apply = (list) => {
      const { texts } = pseudonymize(list.map((r) => r.transcribed_text), list === rows ? [own, ...entities] : [], job.pseudoKey);
      list.forEach((r, i) => (r.transcribed_text = texts[i]));
    };
    apply(rows);
    if (job.original) apply(job.original.rows);
    for (const id of Object.keys(job.names)) job.names[id] = pseudonymize([job.names[id]], [], job.pseudoKey).texts[0];
    job.pseudonymized = true;
    if (own.length) job.ownNames = true;
    if (current === job) changed(job);
    else saveJob(job, 0);
    const n = job.pseudoKey.size - before;
    pseudoStatus.textContent = n
      ? `Replaced ${n} name${n === 1 ? "" : "s"} and details. Read the rest too: the model misses some.`
      : "Found nothing new to replace. Read the text anyway: the model misses some.";
    if (current === job) renderPseudoKey(job);
  } catch (err) {
    console.error("pseudonymizing failed:", err);
    pseudoStatus.textContent = `Pseudonymizing failed: ${err.message}`;
  } finally {
    pseudoRun.disabled = false;
    pseudoProgress.hidden = true;
  }
});

// The key as its own file, named after the transcript it belongs to.
function downloadKey(job, file) {
  triggerDownload(new Blob(["\ufeff" + keyToCsv(job.pseudoKey)], { type: "text/csv;charset=utf-8" }), file.replace(/\.[^.]+$/, "") + "_pseudonymize_key.csv");
}
pseudoKeySave.addEventListener("click", () => downloadKey(current, current.name));

// A key from an earlier interview: its placeholders are used again, and new
// names get the next free number.
pseudoKeyLoad.addEventListener("change", async () => {
  const file = pseudoKeyLoad.files[0];
  pseudoKeyLoad.value = "";
  if (!file || !current) return;
  const loaded = keyFromRows(csvCells((await file.text()).replace(/^\ufeff/, "")));
  if (!loaded.size) {
    pseudoStatus.textContent = "That file has no placeholders in it. Load a key downloaded from here.";
    return;
  }
  checkpoint(current, true);
  current.pseudoKey = new Map([...loaded, ...(current.pseudoKey || [])]);
  pseudoStatus.textContent = `Loaded ${loaded.size} placeholder${loaded.size === 1 ? "" : "s"}. Replace names to use them.`;
  renderPseudoKey(current);
});

// ---- Finished jobs -----------------------------------------------------------

function finishJob(job) {
  job.status = "done";
  updateDoneStatus(job);
  job.el.dataset.status = "done";
  if (!job.rows.length) return;
  if (job.file) job.url = URL.createObjectURL(job.file);
  saveJob(job, 0);
  const actions = job.el.querySelector(".job-actions");
  if (job.kind === "document") actions.querySelector(".job-open").textContent = "Open document";
  actions.querySelector(".job-open").addEventListener("click", () => openEditor(job));
  actions.append(exportMenu(job, "btn btn-sm btn-ghost"));
  actions.hidden = false;
}

function failJob(job, message) {
  stopEstimatedProgress(job);
  job.status = "error";
  job.el.dataset.status = "error";
  setStatus(job, "Failed");
  job.el.querySelector(".job-error").textContent = message;
  // Download failures (network drop, storage quota) are worth retrying;
  // an undecodable file is not.
  const retryEl = job.el.querySelector(".job-retry");
  retryEl.hidden = !message.startsWith("download failed");
  retryEl.onclick = () => {
    retryEl.hidden = true;
    job.el.querySelector(".job-error").textContent = "";
    enqueue(job);
  };
}

function askLongRecording(job) {
  return new Promise((resolve) => {
    const warn = document.createElement("div");
    warn.className = "job-warning";
    warn.innerHTML = `
      <p>Recordings over about an hour may be slow or run out of memory in this browser tab.
      For longer files, consider splitting the file or using the desktop app.</p>
      <button class="btn btn-sm proceed">Process anyway</button>
      <button class="btn btn-sm btn-ghost skip">Skip this file</button>
    `;
    job.el.appendChild(warn);
    warn.querySelector(".proceed").onclick = () => { warn.remove(); resolve(true); };
    warn.querySelector(".skip").onclick = job.skipLong = () => { warn.remove(); resolve(false); };
  });
}

async function processJob(job) {
  job.status = "processing";
  job.el.dataset.status = "processing";
  const { language, numSpeakers } = job.opts;
  const jobStart = performance.now();

  startEstimatedProgress(job, "Decoding audio", 1500);
  let decoded;
  try {
    decoded = await decodeFileTo16kMono(job.file);
  } catch (err) {
    stopEstimatedProgress(job);
    throw new Error("could not decode this file: " + ((err && err.message) || err));
  }
  stopEstimatedProgress(job);
  if (job.cancelled) return;
  const { samples, durationSec } = decoded;
  job.durationSec = durationSec;
  if (durationSec > LONG_RECORDING_WARN_SEC && !job.longOk && !job.opts.longOk) {
    setStatus(job, "Waiting for you");
    if (!(await askLongRecording(job))) {
      job.status = "skipped";
      job.el.dataset.status = "skipped";
      setStatus(job, "Skipped");
      return;
    }
    job.longOk = true;
  }

  setStatus(job, "Loading engines");
  await ensureEngines(job);
  if (job.cancelled) return;
  runQueue(); // the engines and this device are known now: start more files if it pays

  // Speaker detection runs alongside transcription: neither needs the
  // other's output, and whisper leaves one core free (or runs on the GPU).
  // It gets its own copy, since whisper takes the samples.
  // Its progress shows while the file waits for its turn to transcribe and
  // after transcription; during transcription it's only kept.
  // With one speaker there is nobody to tell apart, so skip detection.
  const solo = numSpeakers === 1;
  const diarizer = solo ? null : takeDiarizer();
  job.diarizer = diarizer;
  const diarSamples = solo ? null : samples.slice();
  let diarFraction = 0;
  let diarStage = solo ? "Waiting to transcribe" : "Detecting speakers, transcribes next";
  let showDiar = !solo;
  const diarizing = solo ? Promise.resolve({ segments: [] }) : diarizer.load(manifest).then(async () => {
    const start = performance.now();
    const result = await diarizer.request({ type: "diarize", samples: diarSamples, numSpeakers }, [diarSamples.buffer], (p) => {
      diarFraction = p.fraction;
      if (showDiar) setStatus(job, diarStage, diarFraction);
    });
    saveSpeed("diar", durationSec, (performance.now() - start) / 1000);
    return result;
  });
  diarizing.catch(() => {}); // awaited below; don't report it as unhandled meanwhile

  const transcribe = async () => {
    const model = selectedModel(job.opts.model, language);
    const onGpu = useGpu(model);
    const engine = onGpu ? gpu : whisper;
    job.model = onGpu ? `${model.onnx} (GPU)` : model.name;
    // For the downloads' method paragraph (shared.js apaMethod). The GPU
    // worker's default weights: encoder fp32, decoder 4-bit.
    const dtype = Object.entries(model.onnxDtype || { encoder_model: "fp32", decoder_model_merged: "q4" }).map(([part, t]) => `${part.split("_")[0]} ${t}`).join(", ");
    const parakeet = model.engine === "parakeet";
    job.asr = onGpu ? { gpu: true, onnx: model.onnx, dtype } : parakeet ? { gpu: false, parakeet: true, file: model.name } : { gpu: false, size: model.id, file: model.name };
    job.vad = !onGpu && Boolean(manifest.whisper.vadUrl);
    job.prompted = !onGpu && !parakeet && (manifest.whisper.api || 1) >= 2 && Boolean(job.opts.prompt);
    setStatus(job, "Transcribing");
    let transcribeStart = null;
    // Preparing a model on some GPUs never finishes and never errors. If
    // the GPU worker goes quiet before transcription starts, kill it so the
    // CPU fallback below takes over.
    let watchdog = null;
    const arm = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => gpu.crash(new Error("the graphics card stopped responding while preparing the model")), GPU_QUIET_LIMIT_MS);
    };
    const onProgress = (p) => {
      if (onGpu) p.started ? clearTimeout(watchdog) : arm();
      if (p.label) {
        setStatus(job, `Downloading ${p.label}`, p.total ? p.loaded / p.total : undefined);
      } else if (p.preparing) {
        setStatus(job, "Preparing the model on the graphics card");
      } else if (p.started) {
        transcribeStart = performance.now();
        setStatus(job, "Transcribing");
      } else {
        transcribeStart ??= performance.now();
        const left = timeLeft((performance.now() - transcribeStart) / 1000, p.fraction);
        setStatus(job, left ? `Transcribing, ${left}` : "Transcribing", p.fraction);
      }
    };
    // Settings can change after ensureEngines, so this engine may not be
    // the one it loaded. load() is a no-op if it is.
    await (onGpu ? loadGpu(onProgress) : engine.load(manifest, onProgress));
    if (onGpu) arm();
    try {
      const result = await engine.request(
        { type: "transcribe", samples, language, modelUrl: onGpu ? model.onnx : model.url, engine: model.engine, dtype: model.onnxDtype, prompt: job.opts.prompt },
        // Keep a copy while on the GPU, in case it fails and the CPU retries.
        onGpu ? [] : [samples.buffer],
        onProgress
      );
      if (transcribeStart) saveSpeed(`${model.id}:${onGpu ? "gpu" : "cpu"}`, durationSec, (performance.now() - transcribeStart) / 1000);
      return result;
    } finally {
      clearTimeout(watchdog);
    }
  };

  try {
    setStatus(job, diarStage);
    const release = await asrTurn();
    job.asrHeld = true;
    let tr;
    try {
      if (job.cancelled) return;
      showDiar = false;
      try {
        tr = await transcribe();
      } catch (err) {
        // A GPU that loaded but can't run the model (out of graphics memory,
        // a driver bug): finish this file on the CPU and stay there.
        if (job.cancelled || !job.model.endsWith("(GPU)") || engineSelect.value === "gpu") throw err;
        console.warn("GPU transcription failed, retrying on the CPU:", err);
        gpuFailed = true;
        updateModelHint();
        tr = await transcribe();
      }
    } finally {
      job.asrHeld = false;
      release();
    }

    if (!solo) {
      showDiar = true;
      diarStage = "Detecting speakers";
      setStatus(job, diarStage, diarFraction);
    }
    const diar = await diarizing;
    const dsegs = diar.segments.map((s) => ({ s: s.start, e: s.end, spk: s.speaker }));

    // Whisper loops on music and noise ("check the engine, check the
    // engine, ..."); keep one copy of the phrase.
    // A collapsed segment's words no longer match its text: drop them, so
    // the merge estimates its word times instead.
    const segments = tr.segments.map((seg) => {
      const text = collapseRepeats(seg.text);
      return text === seg.text ? seg : { t0: seg.t0, t1: seg.t1, text };
    });
    job.rows = assignSpeakers(segments, dsegs);
    job.language = language !== "auto" ? language : tr.language;
    job.method = { asr: job.asr, vad: job.vad, prompted: job.prompted, words: Boolean(tr.segments.some((s) => s.words)), language: language || "auto", speakers: numSpeakers };
    job.tookSec = (performance.now() - jobStart) / 1000;
    finishJob(job);
  } finally {
    // Let the diarization worker finish before another file uses it.
    await diarizing.catch(() => {});
    if (diarizer) diarizer.busy = false;
    job.diarizer = null;
  }
}

function runQueue() {
  while (queue.length && active < parallelFiles(queue[0])) {
    const job = queue.shift();
    active++;
    processJob(job)
      .catch((err) => {
        if (!job.cancelled) failJob(job, String((err && err.message) || err));
      })
      .finally(() => {
        active--;
        // Extra speaker workers hold their models in memory; drop them when idle.
        if (!active && !queue.length) for (const d of diarizers.splice(1)) d.crash(new Error("idle"));
        runQueue();
      });
  }
}

function enqueue(job) {
  job.status = "queued";
  job.el.dataset.status = "queued";
  setStatus(job, "Queued");
  queue.push(job);
  runQueue();
}

// Removing a running file stops it: a worker can't be interrupted mid-call,
// so the engines it is using are thrown away and the next file reloads them
// (from the cache, so in seconds). Other files keep theirs.
function removeJob(job) {
  const i = queue.indexOf(job);
  if (i >= 0) queue.splice(i, 1);
  if (job.status === "processing") {
    job.cancelled = true;
    if (job.skipLong) job.skipLong();
    if (job.diarizer) job.diarizer.crash(new Error("cancelled"));
    if (job.asrHeld) for (const engine of [whisper, gpu]) engine.crash(new Error("cancelled"));
  }
  stopEstimatedProgress(job);
  if (job.url) URL.revokeObjectURL(job.url);
  clearTimeout(job.saveTimer);
  job.removed = true;
  deleteTranscript(job.id).catch((e) => console.warn("Saved transcript not deleted:", e));
  job.el.remove();
}

// Finished transcripts and their edits are kept in this browser (saved.js).
// Typing saves after a short pause rather than on every key.
const keepTranscripts = document.getElementById("keep-transcripts");
keepTranscripts.checked = savedSetting("keepTranscripts") !== "no";
keepTranscripts.addEventListener("change", async () => {
  try { localStorage.setItem("keepTranscripts", keepTranscripts.checked ? "yes" : "no"); } catch (e) {}
  // Off: what is kept goes (the files stay in this tab); on: keep the open ones.
  for (const li of jobList.querySelectorAll(".job")) {
    const job = li.job;
    if (!job) continue;
    if (keepTranscripts.checked) saveJob(job, 0);
    else deleteTranscript(job.id).catch((e) => console.warn("Saved transcript not deleted:", e));
  }
});

function saveJob(job, delayMs = 500) {
  if (!keepTranscripts.checked || job.status !== "done" || !job.rows.length || job.removed) return;
  clearTimeout(job.saveTimer);
  job.saveTimer = setTimeout(() => {
    if (!keepTranscripts.checked || job.removed) return; // turned off or removed meanwhile
    putTranscript(transcriptRecord(job)).catch((e) => console.warn("Transcript not saved:", e));
  }, delayMs);
}

function jobElement(name) {
  const li = document.createElement("li");
  li.className = "job";
  li.innerHTML = `
    <button type="button" class="btn btn-sm btn-ghost job-remove">Remove</button>
    <div class="job-name"></div>
    <div class="job-status"></div>
    <progress class="job-progress" max="1" value="0" hidden></progress>
    <div class="job-error"></div>
    <button class="btn btn-sm job-retry" hidden>Retry</button>
    <div class="job-actions" hidden>
      <button type="button" class="btn btn-sm job-open">Open transcript</button>
    </div>
  `;
  li.querySelector(".job-name").textContent = name;
  li.querySelector(".job-remove").setAttribute("aria-label", `Remove ${name}`);
  jobList.appendChild(li);
  return li;
}

function addJob(file, opts) {
  const job = { id: crypto.randomUUID(), created: Date.now(), name: file.name, file, opts, rows: [], names: {}, extraSpeakers: [], durationSec: 0, undo: [] };
  showJob(job);
  enqueue(job);
}

// A text document skips transcription: its paragraphs open straight in the
// editor, without player, speakers or times, to edit, translate and
// pseudonymize.
async function openDocument(file) {
  const job = { id: crypto.randomUUID(), created: Date.now(), name: file.name, kind: "document", rows: [], names: {}, extraSpeakers: [], durationSec: 0, undo: [] };
  showJob(job);
  setStatus(job, "Reading the document");
  try {
    job.rows = (await readDocument(file)).map((t) => ({ speaker_id: "", timestamp_start: 0, timestamp_end: 0, transcribed_text: t }));
    finishJob(job);
  } catch (err) {
    console.error("document not opened:", err);
    failJob(job, `Can't open this file: ${(err && err.message) || err}`);
  }
}

function showJob(job) {
  job.el = jobElement(job.name);
  job.el.job = job;
  job.el.querySelector(".job-remove").onclick = () => removeJob(job);
}

// Transcripts saved in an earlier session come back as finished files.
allTranscripts()
  .then((saved) => {
    for (const record of saved) {
      const job = { ...record, undo: [] };
      showJob(job);
      finishJob(job);
    }
  })
  .catch((e) => console.warn("Saved transcripts not loaded:", e));

// Collapsing an element animates (CSS grid-rows trick on .collapsible-inner)
// instead of an instant `hidden` toggle; `inert` keeps it out of the tab
// order and off-limits while collapsed, since layout alone doesn't.
function setCollapsed(el, collapsed) {
  el.toggleAttribute("data-collapsed", collapsed);
  el.toggleAttribute("inert", collapsed);
}

// Added files wait in step 1, each with its own model, speakers and
// language (starting from the values above the list), until Start.
const stagedBox = document.getElementById("staged");
const stagedList = document.getElementById("staged-list");
const startButton = document.getElementById("start");

function updateStaged() {
  const n = stagedList.children.length;
  stagedBox.hidden = !n;
  startButton.textContent = `Start transcribing ${n} file${n === 1 ? "" : "s"}`;
}

function stageFile(file) {
  const li = document.createElement("li");
  li.className = "staged";
  li.innerHTML = `
    <div class="staged-name"><strong></strong><span class="hint"></span><span class="hint staged-estimate"></span><span class="hint staged-advice"></span></div>
    <label class="staged-field">Model </label>
    <label class="staged-field">Speakers <input type="number" class="staged-speakers" min="0" max="20" /></label>
    <label class="staged-field">Language </label>
    <button type="button" class="btn btn-sm btn-ghost">Remove</button>
  `;
  li.querySelector("strong").textContent = file.name;
  const info = li.querySelector(".hint");
  info.textContent = `${mb(file.size).toLocaleString()} MB`;
  // The length, when the browser can read it without decoding everything.
  const media = document.createElement("audio");
  media.preload = "metadata";
  media.src = URL.createObjectURL(file);
  media.onloadedmetadata = () => {
    if (Number.isFinite(media.duration)) {
      info.textContent = `${fmtClock(media.duration)} · ${info.textContent}`;
      li.durationSec = media.duration;
      // Say so before Start, not after the file has been decoded.
      if (media.duration > LONG_RECORDING_WARN_SEC) {
        const warn = document.createElement("span");
        warn.className = "hint staged-long";
        warn.textContent = "Over an hour: may be slow or run out of memory in this tab. Splitting the file helps.";
        li.querySelector(".staged-name").append(warn);
      }
      updateEstimate(li);
    }
    URL.revokeObjectURL(media.src);
  };
  media.onerror = () => URL.revokeObjectURL(media.src);
  li.querySelector(".staged-speakers").value = numSpeakersInput.value;
  li.querySelector(".staged-speakers").oninput = () => updateEstimate(li);
  const language = languageInput.cloneNode(true);
  language.removeAttribute("id");
  language.className = "staged-language";
  language.value = languageInput.value;
  li.querySelectorAll(".staged-field")[2].appendChild(language);
  const model = modelSelect.cloneNode(true);
  model.removeAttribute("id");
  model.className = "staged-model";
  for (const o of model.options) o.textContent = o.textContent.split(" (")[0]; // the row has little room
  model.value = modelSelect.value;
  model.onchange = () => updateEstimate(li);
  language.onchange = () => updateEstimate(li);
  li.querySelectorAll(".staged-field")[0].appendChild(model);
  li.querySelector("button").setAttribute("aria-label", `Remove ${file.name}`);
  li.querySelector("button").onclick = () => {
    li.remove();
    updateStaged();
  };
  li.file = file;
  stagedList.appendChild(li);
}

startButton.addEventListener("click", () => {
  for (const li of [...stagedList.children]) {
    addJob(li.file, {
      numSpeakers: Math.min(20, Math.max(0, parseInt(li.querySelector(".staged-speakers").value, 10) || 0)),
      language: li.querySelector(".staged-language").value || "auto",
      model: li.querySelector(".staged-model").value,
      longOk: li.querySelector(".staged-long") !== null, // warned in the list, so don't stop the queue to ask again
      prompt: document.getElementById("prompt").value.trim(),
    });
    li.remove();
  }
  updateStaged();
});

// The fields above set every file in the list; a file's own row changes
// only that file.
for (const [input, cls, prop] of [
  [modelSelect, "staged-model", "value"],
  [numSpeakersInput, "staged-speakers", "value"],
  [languageInput, "staged-language", "value"],
]) {
  input.addEventListener("input", () => {
    for (const li of stagedList.children) {
      li.querySelector("." + cls)[prop] = input[prop];
      updateEstimate(li);
    }
  });
}

function queueFiles(fileList) {
  if (fileInput.disabled) return;
  // Ask the browser not to clear the saved engines and models when disk
  // space runs low. Chrome decides silently, Firefox asks once.
  navigator.storage?.persisted?.().then((kept) => kept || navigator.storage.persist()).catch((e) => console.warn("Persistent storage request failed:", e));
  for (const file of fileList) {
    if (isDocument(file)) openDocument(file);
    else stageFile(file);
  }
  updateStaged();
}

for (const [zone, input] of dropzones) {
  input.addEventListener("change", () => {
    queueFiles(input.files);
    input.value = "";
  });
  zone.addEventListener("dragover", (e) => {
    e.preventDefault();
    zone.classList.add("dragover");
  });
  zone.addEventListener("dragleave", () => zone.classList.remove("dragover"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("dragover");
    queueFiles(e.dataTransfer.files);
  });
}

document.querySelectorAll(".panel-toggle").forEach((toggle) => {
  toggle.addEventListener("click", () => {
    const body = document.getElementById(toggle.getAttribute("aria-controls"));
    const wasExpanded = toggle.getAttribute("aria-expanded") !== "false";
    toggle.setAttribute("aria-expanded", String(!wasExpanded));
    setCollapsed(body, wasExpanded);
  });
});

const settingsDialog = document.getElementById("settings-dialog");
const themeSelect = document.getElementById("theme");
document.getElementById("settings-open").addEventListener("click", () => {
  themeSelect.value = themePref(); // themePref/setTheme: inline script in index.html
  settingsDialog.showModal();
  showCacheSize();
});

const aboutDialog = document.getElementById("about-dialog");
document.getElementById("about-open").addEventListener("click", () => aboutDialog.showModal());

const cacheSize = document.getElementById("cache-size");
const cacheClear = document.getElementById("cache-clear");
async function showCacheSize() {
  // Deleting mid-run would only make the running file download again.
  cacheClear.disabled = active > 0;
  try {
    const bytes = await cachedBytes();
    cacheSize.textContent = bytes ? `${mb(bytes).toLocaleString()} MB stored in this browser.` : "Nothing stored.";
    if (!bytes) cacheClear.disabled = true;
  } catch (e) {
    cacheSize.textContent = "This browser doesn't keep downloads (private window?).";
    cacheClear.disabled = true;
  }
}
cacheClear.addEventListener("click", async () => {
  try {
    for (const name of (await caches.keys()).filter(isOurCache)) await caches.delete(name);
  } catch (e) {}
  showCacheSize();
});

const clearDone = document.getElementById("clear-done");
const FINISHED = ["done", "skipped", "error"];
function finishedJobs() {
  return [...jobList.querySelectorAll(".job")].map((li) => li.job).filter((job) => job && FINISHED.includes(job.el.dataset.status));
}
function updateClearDone() {
  clearDone.hidden = !finishedJobs().length;
}
clearDone.addEventListener("click", () => {
  const jobs = finishedJobs();
  const n = jobs.length;
  if (!confirm(`Remove ${n} finished file${n === 1 ? "" : "s"}? Their transcripts are deleted from this browser for good unless you downloaded them.`)) return;
  for (const job of jobs) removeJob(job);
  updateClearDone();
});
new MutationObserver(updateClearDone).observe(jobList, { subtree: true, attributes: true, attributeFilter: ["data-status"], childList: true });

// Finished transcripts are saved, but files still waiting or running are
// not, so ask before the tab closes with any of those in the list.
window.addEventListener("beforeunload", (e) => {
  if (finishedJobs().length === jobList.children.length) return;
  e.preventDefault();
  e.returnValue = "";
});
themeSelect.addEventListener("change", () => setTheme(themeSelect.value));

if (checkCompat()) {
  engineBanner.hidden = false;
  engineStatus.textContent =
    "The first file you add downloads the transcription and speaker engines (about 320 MB with the standard model). They are cached for next time.";
}
loadManifest()
  .then(async (m) => {
    await fillModelPicker(m);
    await checkModelUpdate(m);
  })
  .catch(() => {}); // ensureEngines retries and reports

gpuPrefSelect.addEventListener("change", async () => {
  try { localStorage.setItem("gpuPref", gpuPrefSelect.value); } catch (e) {}
  await detectGpu();
  updateModelHint();
});
