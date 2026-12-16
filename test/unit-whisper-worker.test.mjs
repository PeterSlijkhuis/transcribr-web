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
