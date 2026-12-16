// engines/whisper-worker.js against a stand-in engine: the api 2 output
// ("[seg]", "[tok]", "[done]") becomes segments with words, and the call
// passes the skip-silence model and the prompt.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";

test("whisper worker reads words and probabilities from an api 2 engine", async () => {
  const posted = [];
  let args = null;
  const ctx = {
    console,
    URL: { createObjectURL: () => "blob:x" },
    transcribrFetchCached: { fetchCachedBlob: async () => ({ arrayBuffer: async () => new ArrayBuffer(1) }) },
    importScripts() {
      // The "engine": its glue calls onRuntimeInitialized; full_default prints.
      const M = ctx.self.Module;
      if (!M) return;
      Object.assign(M, {
        init: () => 1, free() {}, FS_createDataFile() {}, FS_unlink() {},
        full_default: (...a) => {
          args = a;
          setTimeout(() => {
            M.print("[00:00:00.000 --> 00:00:02.000]   Hallo daar.");
            for (const l of ["[seg]\t0\t0\t200\t Hallo daar.", "[tok]\t0\t0\t80\t0.9500\t Hallo", "[tok]\t0\t80\t190\t0.2000\t da", "[tok]\t0\t120\t190\t0.9000\tar", "[tok]\t0\t190\t200\t0.9900\t.", "[seg]\t1\t250\t300\t [BLANK_AUDIO]", "[done]"]) M.print(l);
            M.printErr("whisper_print_timings:    total time =  1.0 ms");
          });
          return 0;
        },
      });
      M.onRuntimeInitialized();
    },
  };
  ctx.self = ctx;
  ctx.self.navigator = { hardwareConcurrency: 4 };
  ctx.self.postMessage = (m) => posted.push(m);
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../engines/whisper-worker.js", import.meta.url), "utf8"), ctx);
  const manifest = { whisper: { libJsUrl: "a", wasmUrl: "b", vadUrl: "c", api: 2 } };
  await ctx.self.onmessage({ data: { type: "load", manifest, version: "v" } });
  await ctx.self.onmessage({ data: { type: "transcribe", samples: new Float32Array(32000), language: "nl", modelUrl: "m", prompt: "Enschede" } });
  assert.deepEqual(args.slice(2), ["nl", 3, false, "vad.bin", "Enschede"]);
  const result = posted.find((m) => m.type === "result");
  assert.equal(result.segments.length, 1); // [BLANK_AUDIO] dropped
  assert.deepEqual(JSON.parse(JSON.stringify(result.segments[0].words)), [
    { text: "Hallo", t0: 0, t1: 0.8, p: 0.95 },
    { text: "daar.", t0: 0.8, t1: 2, p: 0.2 },
  ]);
});

test("whisper worker runs a Parakeet model through parakeet_full and reports progress", async () => {
  const posted = [];
  const calls = [];
  const ctx = {
    console,
    URL: { createObjectURL: () => "blob:x" },
    transcribrFetchCached: { fetchCachedBlob: async () => ({ arrayBuffer: async () => new ArrayBuffer(1) }) },
    importScripts() {
      const M = ctx.self.Module;
      if (!M) return;
      Object.assign(M, {
        FS_createDataFile() {}, FS_unlink() {},
        init: () => { calls.push("init"); return 1; },
        free: () => calls.push("free"),
        parakeet_init: () => { calls.push("parakeet_init"); return 2; },
        parakeet_free: () => calls.push("parakeet_free"),
        parakeet_full: (...a) => {
          calls.push(["parakeet_full", a[0], a[2], a[3]]);
          setTimeout(() => {
            for (const l of ["[seg]\t0\t3000\t3200\tGoedemorgen.", "[tok]\t0\t3000\t3150\t0.9800\t Goed", "[tok]\t0\t3150\t3190\t0.3000\temorgen", "[tok]\t0\t3190\t3190\t0.9900\t.", "[tok]\t0\t3200\t3210\t0.9000\t ", "[tok]\t0\t3210\t3250\t0.9000\t30", "[tok]\t0\t3250\t3260\t0.9000\te", "[prog]\t100", "[done]"]) M.print(l);
          });
          return 0;
        },
      });
      M.onRuntimeInitialized();
    },
  };
  ctx.self = ctx;
  ctx.self.navigator = { hardwareConcurrency: 4 };
  ctx.self.postMessage = (m) => posted.push(m);
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../engines/whisper-worker.js", import.meta.url), "utf8"), ctx);
  await ctx.self.onmessage({ data: { type: "load", manifest: { whisper: { libJsUrl: "a", wasmUrl: "b", vadUrl: "c", api: 3 } }, version: "v" } });
  await ctx.self.onmessage({ data: { type: "transcribe", samples: new Float32Array(16000), language: "nl", modelUrl: "w" } });
  await ctx.self.onmessage({ data: { type: "transcribe", samples: new Float32Array(16000), language: "nl", modelUrl: "p", engine: "parakeet", prompt: "ignored" } });
  // The Whisper model is freed before Parakeet loads; Parakeet gets the VAD model, no prompt.
  assert.deepEqual(JSON.parse(JSON.stringify(calls.slice(0, 3))), ["init", "free", "parakeet_init"]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[3])), ["parakeet_full", 2, 3, "vad.bin"]);
  assert.ok(posted.some((m) => m.type === "progress" && m.fraction === 1));
  const result = posted.filter((m) => m.type === "result").pop();
  assert.deepEqual(JSON.parse(JSON.stringify(result.segments[0].words)), [
    { text: "Goedemorgen.", t0: 30, t1: 31.9, p: 0.3 },
    // A bare-space token starts a new word: "30e" must not glue onto "Goedemorgen.".
    { text: "30e", t0: 32.1, t1: 32.6, p: 0.9 },
  ]);
});
