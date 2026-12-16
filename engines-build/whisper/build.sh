#!/usr/bin/env bash
# engines-build/whisper/build.sh
# Builds whisper.cpp's official wasm example from source, pinned to the
# commit this pipeline's harness was verified against (bumping it means
# re-verifying test.spec.mjs still passes). Vendored source and build
# output are gitignored — regenerate via this script.
set -euo pipefail
cd "$(dirname "$0")"

PIN=4523d0ce373ee4b2176b3251fff29fd4864fcf38
if [ ! -d src ]; then
  git clone https://github.com/ggml-org/whisper.cpp src
fi
if [ "$(git -C src rev-parse HEAD)" != "$PIN" ]; then
  git -C src fetch --all
  git -C src checkout "$PIN"
fi

source ../emsdk/emsdk_env.sh

cd src
# Patches to examples/whisper.wasm/emscripten.cpp, each applied once (the
# src checkout is cached by CI, so an older cache may hold only the first).
# 1. Skip silence: full_default() gets a 6th argument, the path of a Silero
#    VAD model in the engine's filesystem ("" = off). whisper.cpp then drops
#    the silent stretches before encoding and maps timestamps back, so the
#    encoder (about 90% of the time on the CPU) runs on fewer 30 s windows.
# 2. Prompt and words: a 7th argument, a prompt ("" = none) that steers
#    spelling, names, jargon and style; token timestamps on; and once the
#    run is done, every segment and token on stdout as tab-separated lines
#    ("[seg]", "[tok]" with time in centiseconds and probability), then
#    "[done]". engines/whisper-worker.js reads them when the manifest says
#    "api": 2.
python3 - <<'PY'
from pathlib import Path
p = Path("examples/whisper.wasm/emscripten.cpp")
s = p.read_text()
if "vad_model" not in s:
    a = "int nthreads, bool translate)"
    b = "        params.offset_ms        = 0;\n"
    assert s.count(a) == 1 and s.count(b) == 1, "emscripten.cpp changed: update this patch"
    s = s.replace(a, "int nthreads, bool translate, const std::string & vad_model)")
    s = s.replace(b, b + "        if (!vad_model.empty()) {\n            params.vad            = true;\n            params.vad_model_path = strdup(vad_model.c_str());\n        }\n")
if "initial_prompt" not in s:
    a = "const std::string & vad_model)"
    b = "        params.offset_ms        = 0;\n"
    c = "                whisper_full(g_contexts[index], params, pcmf32.data(), pcmf32.size());\n"
    assert s.count(a) == 1 and s.count(b) == 1 and s.count(c) == 1, "emscripten.cpp changed: update this patch"
    s = s.replace(a, "const std::string & vad_model, const std::string & prompt)")
    s = s.replace(b, b + "        params.token_timestamps = true;\n        if (!prompt.empty()) {\n            params.initial_prompt = strdup(prompt.c_str());\n        }\n")
    s = s.replace(c, c + r"""                {
                    whisper_context * ctx = g_contexts[index];
                    const whisper_token eot = whisper_token_eot(ctx);
                    auto clean = [](const char * t) {
                        std::string out(t);
                        for (char & ch : out) if (ch == '\t' || ch == '\n' || ch == '\r') ch = ' ';
                        return out;
                    };
                    const int n_seg = whisper_full_n_segments(ctx);
                    for (int i = 0; i < n_seg; ++i) {
                        printf("[seg]\t%d\t%lld\t%lld\t%s\n", i, (long long) whisper_full_get_segment_t0(ctx, i), (long long) whisper_full_get_segment_t1(ctx, i), clean(whisper_full_get_segment_text(ctx, i)).c_str());
                        const int n_tok = whisper_full_n_tokens(ctx, i);
                        for (int j = 0; j < n_tok; ++j) {
                            if (whisper_full_get_token_id(ctx, i, j) >= eot) continue; // timestamps and other special tokens
                            printf("[tok]\t%d\t%lld\t%lld\t%.4f\t%s\n", i, (long long) whisper_full_get_token_t0(ctx, i, j), (long long) whisper_full_get_token_t1(ctx, i, j), whisper_full_get_token_p(ctx, i, j), clean(whisper_full_get_token_text(ctx, i, j)).c_str());
                        }
                    }
                    printf("[done]\n");
                    fflush(stdout);
                }
""")
    s = s.replace("                if (is_multilingual) {\n                    free((void*)params.language);\n                }\n",
                  "                if (is_multilingual) {\n                    free((void*)params.language);\n                }\n                if (params.initial_prompt) {\n                    free((void*)params.initial_prompt);\n                }\n")
    assert "free((void*)params.initial_prompt)" in s, "emscripten.cpp changed: update this patch"
    p.write_text(s)
PY
mkdir -p build-em
cd build-em
emcmake cmake -DWHISPER_WASM_SINGLE_FILE=OFF ..
# The libmain example's own CMakeLists hardcodes -sMAXIMUM_MEMORY=2000MB via
# LINK_FLAGS, which the medium model's per-thread compute buffers exceed
# ("Invalid typed array length" at runtime, since it's baked into the wasm
# binary's own memory import and can't be raised from the app's JS). Emscripten
# appends EMCC_CFLAGS to every invocation and the last -s for a given setting
# wins, so this overrides it without patching the vendored CMakeLists.
export EMCC_CFLAGS="-sMAXIMUM_MEMORY=4000MB"
emmake make -j"$(nproc)"

mkdir -p ../../dist
cp bin/libmain.js bin/libmain.wasm ../../dist/
echo "built to engines-build/whisper/dist/"
