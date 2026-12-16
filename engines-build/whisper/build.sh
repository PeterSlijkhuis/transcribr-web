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
# 3. Parakeet: parakeet_init/parakeet_free/parakeet_full bindings for NVIDIA's
#    Parakeet TDT models, which whisper.cpp runs through its own parakeet
#    library. parakeet_full() finds speech with the Silero model, transcribes
#    it in stretches of up to 30 s (fixed 30 s windows without that model),
#    and prints the same "[seg]"/"[tok]" lines plus "[prog]\tpercent" per
#    stretch, then "[done]". Manifest "api": 3.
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
if "parakeet_full" not in s:
    a = '#include "whisper.h"\n'
    b = "EMSCRIPTEN_BINDINGS(whisper) {\n"
    assert s.count(a) == 1 and s.count(b) == 1, "emscripten.cpp changed: update this patch"
    s = s.replace(a, a + '#include "parakeet.h"\n')
    s = s.replace(b, "std::vector<struct parakeet_context *> g_parakeet(4, nullptr);\n\n" + b + r"""    emscripten::function("parakeet_init", emscripten::optional_override([](const std::string & path_model) {
        if (g_worker.joinable()) {
            g_worker.join();
        }
        for (size_t i = 0; i < g_parakeet.size(); ++i) {
            if (g_parakeet[i] == nullptr) {
                g_parakeet[i] = parakeet_init_from_file_with_params(path_model.c_str(), parakeet_context_default_params());
                return g_parakeet[i] != nullptr ? i + 1 : (size_t) 0;
            }
        }
        return (size_t) 0;
    }));

    emscripten::function("parakeet_free", emscripten::optional_override([](size_t index) {
        if (g_worker.joinable()) {
            g_worker.join();
        }
        --index;
        if (index < g_parakeet.size()) {
            parakeet_free(g_parakeet[index]);
            g_parakeet[index] = nullptr;
        }
    }));

    emscripten::function("parakeet_full", emscripten::optional_override([](size_t index, const emscripten::val & audio, int nthreads, const std::string & vad_model) {
        if (g_worker.joinable()) {
            g_worker.join();
        }
        --index;
        if (index >= g_parakeet.size()) {
            return -1;
        }
        if (g_parakeet[index] == nullptr) {
            return -2;
        }

        std::vector<float> pcmf32;
        const int n = audio["length"].as<int>();
        emscripten::val heap = emscripten::val::module_property("HEAPU8");
        emscripten::val memory = heap["buffer"];
        pcmf32.resize(n);
        emscripten::val memoryView = audio["constructor"].new_(memory, reinterpret_cast<uintptr_t>(pcmf32.data()), n);
        memoryView.call<void>("set", audio);

        const int n_threads = std::min(nthreads, std::min(16, mpow2(std::thread::hardware_concurrency())));

        g_worker = std::thread([index, n_threads, vad_model, pcmf32 = std::move(pcmf32)]() {
            parakeet_context * ctx = g_parakeet[index];
            const int n = (int) pcmf32.size();
            const int max_span = 30 * PARAKEET_SAMPLE_RATE;
            const int cs = PARAKEET_SAMPLE_RATE / 100; // samples per centisecond
            // Stretches [start, end) in samples: speech runs joined while they fit in 30 s.
            std::vector<std::pair<int, int>> spans;
            bool vad_ok = false;
            if (!vad_model.empty()) {
                whisper_vad_context_params vcp = whisper_vad_default_context_params();
                vcp.n_threads = n_threads;
                vcp.use_gpu = false;
                whisper_vad_context * vctx = whisper_vad_init_from_file_with_params(vad_model.c_str(), vcp);
                if (vctx) {
                    whisper_vad_params vp = whisper_vad_default_params();
                    vp.max_speech_duration_s = 29.0f;
                    whisper_vad_segments * segs = whisper_vad_segments_from_samples(vctx, vp, pcmf32.data(), n);
                    if (segs) {
                        vad_ok = true;
                        for (int i = 0; i < whisper_vad_segments_n_segments(segs); ++i) {
                            const int s0 = std::max(0, (int) whisper_vad_segments_get_segment_t0(segs, i) * cs);
                            const int s1 = std::min(n, (int) whisper_vad_segments_get_segment_t1(segs, i) * cs);
                            if (s1 <= s0) continue;
                            if (!spans.empty() && s1 - spans.back().first <= max_span) spans.back().second = s1;
                            else spans.push_back({s0, s1});
                        }
                        whisper_vad_free_segments(segs);
                    }
                    whisper_vad_free(vctx);
                }
            }
            if (!vad_ok) {
                for (int s0 = 0; s0 < n; s0 += max_span) spans.push_back({s0, std::min(n, s0 + max_span)});
            }

            auto clean = [](std::string out) {
                for (char & ch : out) if (ch == '\t' || ch == '\n' || ch == '\r') ch = ' ';
                return out;
            };
            int n_out = 0;
            for (size_t k = 0; k < spans.size(); ++k) {
                const int s0 = spans[k].first;
                struct parakeet_full_params fp = parakeet_full_default_params(PARAKEET_SAMPLING_GREEDY);
                fp.n_threads  = n_threads;
                fp.no_context = true;
                if (parakeet_full(ctx, fp, pcmf32.data() + s0, spans[k].second - s0) == 0) {
                    const long long off = s0 / cs;
                    for (int i = 0; i < parakeet_full_n_segments(ctx); ++i, ++n_out) {
                        printf("[seg]\t%d\t%lld\t%lld\t%s\n", n_out, off + (long long) parakeet_full_get_segment_t0(ctx, i), off + (long long) parakeet_full_get_segment_t1(ctx, i), clean(parakeet_full_get_segment_text(ctx, i)).c_str());
                        for (int j = 0; j < parakeet_full_n_tokens(ctx, i); ++j) {
                            const parakeet_token_data td = parakeet_full_get_token_data(ctx, i, j);
                            char text[256];
                            // "▁" (word start) becomes a leading space, as in Whisper's tokens.
                            parakeet_token_to_text(parakeet_token_to_str(ctx, td.id), false, text, sizeof(text));
                            if (!text[0]) continue;
                            printf("[tok]\t%d\t%lld\t%lld\t%.4f\t%s\n", n_out, off + (long long) td.t0, off + (long long) td.t1, td.p, clean(text).c_str());
                        }
                    }
                } else {
                    fprintf(stderr, "parakeet_full: stretch %d failed\n", (int) k);
                }
                printf("[prog]\t%d\n", (int) ((k + 1) * 100 / spans.size()));
                fflush(stdout);
            }
            printf("[done]\n");
            fflush(stdout);
        });

        return 0;
    }));

""")
    p.write_text(s)
c = Path("examples/whisper.wasm/CMakeLists.txt")
cs = c.read_text()
if "parakeet" not in cs:
    a = "target_link_libraries(${TARGET} PRIVATE\n    whisper\n    )"
    assert cs.count(a) == 1, "whisper.wasm/CMakeLists.txt changed: update this patch"
    c.write_text(cs.replace(a, "target_link_libraries(${TARGET} PRIVATE\n    whisper\n    parakeet\n    )"))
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
