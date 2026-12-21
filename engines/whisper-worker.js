// engines/whisper-worker.js -- classic worker that owns the whisper.cpp
// WASM runtime. It gets a worker of its own (sherpa-onnx gets another)
// because Emscripten's non-modularized glue declares its runtime as
// globals (Module, HEAPU8, PThread, run, ...): two engines importScripts()'d
// into one scope would overwrite each other's memory views.
//
// Protocol (app.js is the only caller):
//   in  {type: "load", manifest, version}
//   out {type: "progress", label, loaded, total} ... then {type: "loaded"}
//   in  {type: "transcribe", samples: Float32Array (16kHz mono), language,
//        modelUrl, engine?, prompt}  engine "parakeet": a Parakeet model (api 3)
//   out {type: "progress", label, loaded, total} while a new model downloads
//   out {type: "progress", started: true} once the model is ready
//   out {type: "progress", fraction} ... then {type: "result", segments: [{t0, t1, text, words?}], language}
//       words: [{text, t0, t1, p}] from engines with manifest whisper.api >= 2
//   out {type: "error", error, fatal?} for either request
importScripts("fetch-cached.js");

(function () {
  let instance = 0;
  let kind = "whisper"; // which kind the loaded model is: "whisper" or "parakeet"
  let modelUrl = null;
  let vadReady = false;
  let cacheVersion = null;
  let vadUrl = null; // manifest whisper.vadUrl: only engines built with skip-silence support have it
  let api = 1; // manifest whisper.api: 2 = takes a prompt and reports words (engines-build/whisper/build.sh)
  let segLines = []; // api 2: {i, t0, t1, text, words} per "[seg]" line
  let segments = [];
  let detected = null; // language whisper.cpp auto-detected, if it did
  let durationSec = 0;
  let finish = null;

  // whisper.cpp prints "[hh:mm:ss.mmm --> hh:mm:ss.mmm]  text" per segment
  // (params.print_realtime + print_timestamps in its emscripten.cpp).
  function parseSegmentLine(line) {
    const m = line.match(/^\[(\d\d):(\d\d):(\d\d)\.(\d\d\d) --> (\d\d):(\d\d):(\d\d)\.(\d\d\d)\]\s*(.*)$/);
    if (!m) return null;
    const t0 = +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000;
    const t1 = +m[5] * 3600 + +m[6] * 60 + +m[7] + +m[8] / 1000;
    return { t0, t1, text: m[9].trim() };
  }

  // Whisper emits "[BLANK_AUDIO]", "(music)", "*laughs*" etc. for non-speech.
  function isNoise(text) {
    return text === "" || /^\[[^\]]*\]$/.test(text) || /^\([^)]*\)$/.test(text) || /^\*[^*]*\*$/.test(text);
  }

  // api 2, after the run: "[seg]\ti\tt0\tt1\ttext", "[tok]\ti\tt0\tt1\tp\ttext"
  // (times in centiseconds), then "[done]". A token that starts with a
  // space starts a new word; others (punctuation, word pieces) join the last.
  function onWordLine(line) {
    const f = line.split("\t");
    if (f[0] === "[seg]") segLines.push({ t0: f[2] / 100, t1: f[3] / 100, text: f.slice(4).join("\t").trim(), words: [] });
    else if (f[0] === "[tok]") {
      const seg = segLines[+f[1]];
      const text = f.slice(5).join("\t");
      if (!seg || !text) return;
      // A bare space (Parakeet "▁" before a number) only marks a word start.
      if (!text.trim()) return void (seg.space = true);
      const tok = { t0: f[2] / 100, t1: f[3] / 100, p: +f[4] };
      const last = seg.words[seg.words.length - 1];
      const gap = seg.space;
      seg.space = false;
      if (last && !gap && !/^\s/.test(text)) {
        last.text += text;
        last.t1 = tok.t1;
        last.p = Math.min(last.p, tok.p);
      } else if (text.trim()) seg.words.push({ text: text.trim(), ...tok });
    } else if (f[0] === "[prog]") self.postMessage({ type: "progress", fraction: f[1] / 100 });
    else if (line === "[done]" && finish) {
      const f2 = finish;
      finish = null;
      f2();
    }
  }

  function onPrint(line) {
    if (api >= 2 && /^\[(seg|tok|prog|done)\]/.test(line)) return onWordLine(line);
    const seg = parseSegmentLine(line);
    if (!seg || isNoise(seg.text)) return;
    segments.push(seg);
    if (durationSec > 0) self.postMessage({ type: "progress", fraction: Math.min(1, seg.t1 / durationSec) });
  }

  // full_default() returns as soon as it has handed the audio to a
  // background thread; that thread calls whisper_print_timings() once
  // whisper_full() is done, which logs "whisper_print_timings: total time"
  // to stderr. That line is the completion signal.
  function onPrintErr(line) {
    // Where the time went (load, mel, encode, decode, ...), for the CI log
    // and the browser console.
    if (/^whisper_print_timings:/.test(line)) console.log(line);
    // "whisper_full_with_state: auto-detected language: nl (p = 0.97)"
    const lang = line.match(/auto-detected language: (\w+)/);
    if (lang) detected = lang[1];
    if (api < 2 && finish && /whisper_print_timings:\s+total time/.test(line)) {
      const f = finish;
      finish = null;
      f();
    }
  }

  const progress = (label) => (loaded, total) => self.postMessage({ type: "progress", label, loaded, total });

  async function load(manifest, version) {
    const w = manifest.whisper;
    cacheVersion = version;
    const jsUrl = URL.createObjectURL(await transcribrFetchCached.fetchCachedBlob(w.libJsUrl, version, progress("whisper engine")));
    const wasmUrl = URL.createObjectURL(await transcribrFetchCached.fetchCachedBlob(w.wasmUrl, version, progress("whisper engine")));

    vadUrl = w.vadUrl || null;
    api = w.api || 1;
    await new Promise((resolve, reject) => {
      self.Module = {
        print: onPrint,
        printErr: onPrintErr,
        locateFile: (path) => (path.endsWith(".wasm") ? wasmUrl : path),
        // pthread workers re-load the main script; without this they would
        // load this file (self.location) instead of the engine glue.
        mainScriptUrlOrBlob: jsUrl,
        onRuntimeInitialized: resolve,
        onAbort: (what) => {
          if (!self.Module.full_default) return reject(new Error("whisper engine failed to start: " + what));
          // Aborted after startup: the runtime is dead, so report it as
          // fatal and let app.js replace this worker.
          finish = null;
          self.postMessage({ type: "error", fatal: true, error: "whisper engine stopped: " + what });
        },
      };
      importScripts(jsUrl);
    });
  }

  // Swap in a different model only when asked for one; the loaded one is
  // reused across jobs.
  async function ensureModel(url, engine) {
    if (url === modelUrl) return;
    const Module = self.Module;
    if (engine === "parakeet" && !Module.parakeet_init) throw new Error("this engine build can't run Parakeet");
    const blob = await transcribrFetchCached.fetchCachedBlob(url, cacheVersion, progress("whisper model"));
    if (instance) {
      (kind === "parakeet" ? Module.parakeet_free : Module.free)(instance);
      instance = 0;
      modelUrl = null;
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    try { Module.FS_unlink("whisper.bin"); } catch (e) {}
    Module.FS_createDataFile("/", "whisper.bin", bytes, true, true);
    kind = engine === "parakeet" ? "parakeet" : "whisper";
    instance = kind === "parakeet" ? Module.parakeet_init("whisper.bin") : Module.init("whisper.bin");
    // init() has read the model into wasm memory; drop the in-memory file copy.
    try { Module.FS_unlink("whisper.bin"); } catch (e) {}
    if (!instance) throw new Error("whisper engine could not load its model");
    modelUrl = url;
  }

  // The small Silero model that finds speech, so silent stretches aren't
  // encoded. Only for engines whose full_default() takes it as 6th argument.
  async function ensureVad() {
    if (!vadUrl || vadReady) return;
    const blob = await transcribrFetchCached.fetchCachedBlob(vadUrl, cacheVersion, progress("silence model"));
    try { self.Module.FS_unlink("vad.bin"); } catch (e) {}
    self.Module.FS_createDataFile("/", "vad.bin", new Uint8Array(await blob.arrayBuffer()), true, true);
    vadReady = true;
  }

  async function transcribe(samples, language, url, prompt, engine) {
    await ensureModel(url, engine);
    await ensureVad();
    self.postMessage({ type: "progress", started: true });
    segments = [];
    segLines = [];
    detected = null;
    durationSec = samples.length / 16000;
    return new Promise((resolve, reject) => {
      // api 2: the "[seg]" lines, with words, replace the live ones.
      finish = () => resolve({ segments: api >= 2 ? segLines.filter((s) => !isNoise(s.text)) : segments.slice(), language: detected });
      const nthreads = Math.max(1, Math.min(8, (self.navigator.hardwareConcurrency || 4) - 1));
      // full_default() copies the audio in through Module.HEAPU8. When an
      // earlier file grew the engine's memory from one of its threads, that
      // view still covers the old, smaller memory, and the copy fails with
      // "Invalid typed array length: <samples>". The glue's own
      // growMemViews() re-points the views at the current memory.
      if (typeof self.growMemViews === "function") self.growMemViews();
      // Never Whisper's own translate (last argument): the app translates
      // the text afterwards with a proper translation model.
      const args = [instance, samples, language || "auto", nthreads, false];
      if (api >= 2) args.push(vadUrl ? "vad.bin" : "", prompt || "");
      else if (vadUrl) args.push("vad.bin");
      // Parakeet finds its own language and takes no prompt.
      const ret = kind === "parakeet"
        ? self.Module.parakeet_full(instance, samples, nthreads, vadUrl ? "vad.bin" : "")
        : self.Module.full_default(...args);
      if (ret !== 0) {
        finish = null;
        reject(new Error("whisper engine refused the audio (code " + ret + ")"));
      }
    });
  }

  self.onmessage = async (ev) => {
    const msg = ev.data;
    try {
      if (msg.type === "load") {
        await load(msg.manifest, msg.version);
        self.postMessage({ type: "loaded" });
      } else if (msg.type === "transcribe") {
        self.postMessage({ type: "result", ...(await transcribe(msg.samples, msg.language, msg.modelUrl, msg.prompt, msg.engine)) });
      }
    } catch (err) {
      self.postMessage({ type: "error", error: String((err && err.message) || err) });
    }
  };
})();
