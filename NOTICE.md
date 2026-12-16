# Third-party attribution

This app distributes compiled WebAssembly builds of, and vendors build
scripts for, the following open-source projects:

- **whisper.cpp** — https://github.com/ggml-org/whisper.cpp — MIT License
- **sherpa-onnx** — https://github.com/k2-fsa/sherpa-onnx — Apache License 2.0
- **coi-serviceworker** — https://github.com/gzuidhof/coi-serviceworker — MIT License

The graphics card (WebGPU) engine loads **Transformers.js**
(https://github.com/huggingface/transformers.js, Apache License 2.0) from
jsDelivr at runtime, with ONNX Whisper models from huggingface.co/onnx-community.
Whisper models are by OpenAI (https://github.com/openai/whisper, MIT License).
Translation loads Meta's NLLB-200 distilled 600M
(https://huggingface.co/facebook/nllb-200-distilled-600M, CC-BY-NC-4.0) as the
Transformers.js export Xenova/nllb-200-distilled-600M, at runtime.
Pseudonymizing loads Davlan's bert-base-multilingual-cased-ner-hrl
(https://huggingface.co/Davlan/bert-base-multilingual-cased-ner-hrl, Academic
Free License 3.0) as the Transformers.js export
Xenova/bert-base-multilingual-cased-ner-hrl, at runtime.
The Parakeet v3 tier loads NVIDIA's parakeet-tdt-0.6b-v3
(https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3, CC-BY-4.0) in ggml
format from huggingface.co/ggml-org/parakeet-GGUF (listed there as MIT), at
runtime.
Skipping silence loads the Silero VAD v5.1.2 model
(https://github.com/snakers4/silero-vad, MIT License) in ggml format from
huggingface.co/ggml-org/whisper-vad, at runtime.
Opening a PDF loads Mozilla's **pdf.js** (https://github.com/mozilla/pdf.js,
Apache License 2.0, npm package pdfjs-dist) from jsDelivr at runtime.

The University of Twente and BMS Lab logos in `logos/` are the property of
their owners and are not covered by this project's licences.

The sherpa-onnx pyannote segmentation-3.0 / NeMo TitaNet speaker-embedding
models used by this app are downloaded from their original publishers
(Hugging Face) at build time — see `engines-build/sherpa/build.sh` for
exact sources. All three Whisper models (tiny, small, medium) are fetched
by the app at runtime from huggingface.co/ggerganov/whisper.cpp (MIT).

`coi-serviceworker.js` is based on coi-serviceworker v0.1.7 (npm package
`coi-serviceworker`), extended with an offline cache for the app shell,
copyright (c) 2021 Guido Zuidhof, MIT
License.
