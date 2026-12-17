<div align="center">

# Transcribr

**Transcribe, translate and pseudonymize interviews and documents, entirely in your browser.**
No server, no install, no upload. Your recordings and texts never leave your machine.

[![Test and deploy](https://github.com/PeterSlijkhuis/transcribr-web/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/PeterSlijkhuis/transcribr-web/actions/workflows/deploy-pages.yml)
[![Live on GitHub Pages](https://img.shields.io/badge/demo-live-brightgreen)](https://peterslijkhuis.github.io/transcribr-web/)

### [→ Try it live](https://peterslijkhuis.github.io/transcribr-web/)

<sub>Desktop Chrome, Edge, Firefox or Safari</sub>

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/transcript-dark.png" />
  <img src="docs/images/transcript-light.png" alt="The transcript editor: a document with two speakers, one renamed to Interviewer, a speaker panel, and a player at the bottom" width="720" />
</picture>

</div>

## Contents

- [What it does](#what-it-does)
- [How to use it](#how-to-use-it)
- [Privacy](#privacy)
- [Choosing a model](#choosing-a-model)
- [FAQ](#faq)
- [For developers](#for-developers)
- [Credits](#credits)

## What it does

Drop in an audio or video file and get back a transcript with speaker labels,
ready to export. Once it's corrected, translate it into another language or
replace the names in it with placeholders. Word, PDF, txt and csv documents
skip the transcribing and go straight to translating or pseudonymizing. [Whisper](https://github.com/ggml-org/whisper.cpp) and a
speaker-diarization pipeline ([sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx))
are compiled to WebAssembly and run on your own processor, or on your graphics
card through WebGPU, inside the browser tab. Translation into another language
runs the same way, with Meta's [NLLB-200](https://huggingface.co/facebook/nllb-200-distilled-600M).

| | |
| --- | --- |
| 🎙️ **Transcription** | Whisper in three sizes, in about 100 languages, or NVIDIA Parakeet v3 for 25 European languages |
| 🌐 **Translation** | From and to any of 97 languages with NLLB-200, in the editor once the transcript is corrected, in the browser |
| 🖥️ **Graphics card** | Runs Whisper and the translation on WebGPU when your device has a usable GPU, several times faster |
| 👥 **Speaker detection** | Finds who spoke when, automatically or for a fixed number of speakers |
| ▶️ **Listen along** | Built-in player; click any timestamp to play from there, and the line being played is highlighted |
| 🕶️ **Pseudonymizing** | Replaces names, places, organisations and contact details with placeholders like [PERSON 1], in the browser |
| 📄 **Documents** | Opens Word, PDF (with a text layer), txt, Markdown and csv files in the editor to translate or pseudonymize them |
| ✏️ **Editing** | Rename speakers, reassign a sentence, fix wording, split or merge lines, find & replace, one line per speaker turn or per sentence |
| 📄 **Export** | Word (DOCX), CSV, JSON, SRT subtitles, NVivo and MAXQDA, each with an APA-style methods paragraph and references naming every model used |
| 📦 **Batch queue** | Drop several files at once; on a graphics card the next files detect speakers while one transcribes |
| 🔒 **Private** | No backend, no analytics, no upload |
| 💾 **Kept** | Finished transcripts and your edits stay in this browser between visits; recordings are never stored |
| ⚡ **Cached** | Engines and models download once, then load from the browser cache |
| 📲 **Installable** | Install it from the browser's address bar to open it like a desktop app |

## How to use it

The page walks you through two numbered steps.

**1. Add your files.** Two drop zones sit side by side:

- **Recordings** takes audio or video. Drag it in or click to choose;
  anything your browser can play works (MP3, WAV, M4A, MP4, WebM, ...). Each
  file then waits in a list with its length, a rough time estimate, and its
  own model, speaker count and language, starting from the values set above
  the list.
- **Documents** takes Word (`.docx`), PDF, `.txt`, `.md`, `.csv` and `.tsv`.
  These skip the list and the transcribing: they appear under **Queue &
  results** at once, and open as a document without player, speakers or
  times, so you can edit, translate or pseudonymize them and download Word or
  plain text. A PDF needs real text in it: scanned PDFs would need text
  recognition (OCR), which the app doesn't do. A csv row becomes one
  paragraph with its cells joined by ` | `.

Both zones say what comes next: after transcribing, the editor can **translate**
the transcript into any of 97 languages and **pseudonymize** it. Either zone
accepts any supported file and sends it the right way.
The model starts on *Automatic*, which picks the best one for your device.

> **Set the language and the number of speakers.** Transcribr works best
> when you tell it both. **Speakers** starts at 1 (no speaker detection);
> enter 2 for a typical interview. "Detect automatically" is a fallback:
> language detection listens to the first seconds and can guess wrong
> (accents, code-switching, a quiet start), and only a set language lets
> *Automatic* choose Parakeet, the most accurate model for 25 European
> languages. Speaker detection with the count at 0 often finds too many
> speakers in busy conversations, or merges similar voices. Each file's row
> reminds you when either is still on detect.

**Words to expect** (optional) takes names, places and terms as they should
be spelled; written like speech ("Eh, ja, nou...") it also makes Whisper keep
hesitations. It works with Whisper on the processor only (not with Parakeet) and is never saved.
Press **Start transcribing** when the list is right. Your
default model is remembered in your browser; light/dark appearance and the
processor or graphics card choice live under **Settings** at the top right.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/start-dark.png" />
  <img src="docs/images/start-light.png" alt="The start of the page: the header with Transcribe, Translate and Pseudonymize, and the two drop zones for recordings and documents" width="640" />
</picture>

**2. Review and download.** Each file shows live progress, then **Open
transcript** takes you to a full-page editor: the transcript as one
document, a player for the original recording at the bottom, and the
speakers on the side. Click a timestamp to hear that line (the line being
played is highlighted), and press **Ctrl+Space** to play or pause, even
while typing (it resumes 2 seconds back). Words Whisper was unsure of have a
wavy red underline: check those by ear first. Every line is editable in place, like a word processor:
**Enter** splits a line, **Backspace** at its start joins it to the one
above, **Alt+1-9** gives it to another speaker, and **Ctrl+Z** undoes any
of it. **Lines** switches between one line per speaker turn and one line
per sentence (each with its own speaker and time; the Word download follows
it). **Translate** turns the corrected transcript into another language,
**Undo** brings the original back, and translating again into a third
language starts from the original, not from the earlier translation.
**Pseudonymize** opens a short flow. **1 Replace**: one button replaces names,
places, organisations, email addresses, phone numbers, IBANs and Dutch
postcodes with placeholders like `[PERSON 1]`, the same one every time, in
the lines, the speaker names and the original-language copy. Under
*Optional*, type names the model should always catch (participants,
organisations) and **Load a key** from an earlier interview so the same
person keeps the same placeholder. **2 Review**: the placeholders are
highlighted. The model misses some names, so this is pseudonymizing, not
anonymizing: read the whole text before you share it. **3 Keep the key**:
the key links each placeholder to the real name, which makes it personal
data, so store it apart from the transcripts as your data management plan
requires. It lives only in the tab (it is never saved in the browser), so
**Download the key** before you leave. Every download of a pseudonymized
transcript also gets the key as an extra file named after it, for example
`interview_transcript_pseudonymize_key.csv`; untick **Add the key to
downloads** in the Download menu when you share the transcript. The menu also
has a **Key** entry for the key alone. A transcript reopened in a later
session keeps its placeholders but not the key.

<img src="docs/images/pseudonymize.png" alt="The editor with Pseudonymize open: names and places in the transcript replaced by highlighted placeholders such as [PERSON 1]" width="720" />
 Pseudonymize after
translating, so the translation model never sees the placeholders. Rename "Speaker 1" to "Interviewer" in the side panel, fix a
misheard name with **Find** (Ctrl+F): every match is highlighted, **Enter**
and **Shift+Enter** (or the arrows) step through them, and **Replace** or
**Replace all** fixes them. Then
pick a format from **Download**. Edits apply to every export immediately;
there is no separate save step. **NVivo** and **MAXQDA** give timestamped
text files those programs link to the recording (NVivo: *Import Rows* as
tab-delimited lines, mapped Timespan, Speaker, Content; MAXQDA: *Import >
Transcripts > Transcript with Timestamps*). Every download carries a
**Method** paragraph and **References** in APA 7 style, naming the model
and settings of each step (transcription, silence skipping, speaker
detection, translation, pseudonymizing) and whether the text was corrected
by hand, ready for a methods section. Word, JSON, MAXQDA and text have it
inside; CSV, SRT and NVivo, whose importers would read it as data, come
with a `_method.txt` next to them.

## Privacy

**Your audio and video files are never uploaded anywhere: not to GitHub,
not to us, not to anyone.** Transcribr is a static page with no backend
and no analytics.

You don't have to take that on trust. The app makes exactly five kinds of
network request, all one-directional *downloads*, and your files appear in
none of them:

1. `engines/manifest.json`, a small same-origin file listing engine URLs.
2. The WASM engines, the Whisper or Parakeet model you pick and the small Silero
   silence model, downloaded once from Hugging Face and cached by the
   browser.
3. `coi-serviceworker.js` re-issues the page's own requests with extra
   response headers (needed for `SharedArrayBuffer`). It never adds a new
   destination or new data.
4. On a graphics card, or when you translate or pseudonymize:
   Transformers.js from jsDelivr and the ONNX Whisper, NLLB-200 or name
   recognition model from Hugging Face, also downloaded once and cached.
5. When you open a PDF: pdf.js from jsDelivr.

Your audio is decoded locally (`AudioContext`) and handed to the engines
only as in-memory `postMessage` data between your tab and its workers.
Check it yourself: open DevTools → Network while transcribing, or read
`app.js` and `engines/*.js`. For an ethics committee or a data protection
impact assessment, [docs/data-processing.md](docs/data-processing.md) sums
this up on one page.

What stays on your computer: finished transcripts and your edits are kept in
this browser (IndexedDB, unencrypted), so they are still there after a reload.
On a shared computer, turn off **Settings → Keep finished transcripts in
this browser**: that deletes the kept ones, and new ones then live only in
the tab. Your
recordings are never stored; to play a reopened transcript, add the
recording again. Files still waiting or running are lost on reload, and the
page asks before it closes with any in the list. **Remove** on a file, or
**Clear finished files**, deletes its transcript from the browser, and
**Settings → Delete downloads** frees the space the cached engines and
models take.

## Choosing a model

The model is picked automatically for your device; to choose one yourself, use **Model** in step 1 (for all new files) or in a file's row (for that file only). **Which model should I pick?** below it explains each one. Rule of thumb: start with
**Standard**; drop to **Fast** on an older laptop, step up to **Accurate**
for hard audio (accents, noise, crosstalk) if you can wait.

| Tier | On the processor | Parameters | Download | Good on | Speed | On a graphics card |
| --- | --- | --- | --- | --- | --- | --- |
| Fast | `tiny`, 5-bit (`ggml-tiny-q5_1`) | 39 M | 32 MB | Any laptop from the last decade | Real-time or faster on one core | `whisper-tiny` |
| Standard (default) | `small`, 5-bit (`ggml-small-q5_1`) | 244 M | 190 MB | A 4+ core CPU from the last ~5 years | Roughly real-time with 4 threads | `whisper-small` |
| Accurate | `medium`, 5-bit (`ggml-medium-q5_0`) | 769 M | 514 MB | An 8+ core CPU | Several times slower than real-time | `whisper-large-v3-turbo` (809 M, about 1.6 GB) |
| Parakeet v3 | NVIDIA `parakeet-tdt-0.6b-v3`, 8-bit (`ggml-parakeet-tdt-0.6b-v3-q8_0`) | 600 M | 669 MB | A 4+ core CPU with 4+ GB | Not measured in a browser yet | none |

**Parakeet v3** is a different model, not a Whisper size. It knows 25
European languages (Bulgarian, Croatian, Czech, Danish, Dutch, English,
Estonian, Finnish, French, German, Greek, Hungarian, Italian, Latvian,
Lithuanian, Maltese, Polish, Portuguese, Romanian, Slovak, Slovenian,
Spanish, Swedish, Russian, Ukrainian) and makes fewer errors than Whisper in
them on NVIDIA's published benchmarks (Sekoyan et al., 2025,
[arXiv:2509.14128](https://doi.org/10.48550/arXiv.2509.14128)). It runs in
the same whisper.cpp engine, on stretches of speech of up to 30 seconds
found by the silence model, and gives word timestamps like Whisper. It finds
the language itself and ignores **Words to expect**.

**Mixed-language recordings: use Parakeet.** Parakeet v3 has no fixed
language: it recognizes each stretch of speech in whichever of its 25
languages is spoken, so an interview that moves between, say, Dutch and
English comes out in both. Whisper cannot do this here: it transcribes the
whole recording in one language (the one you set, or the one it detects in
the first 30 seconds), and speech in another language comes out garbled or
translated into that one. Switching *within* a sentence is harder for any
model; check a few such passages by hand.

*Automatic* picks it
when the file's language is set to one of these 25 and the device has 4+
cores; with the language on *Detect* or any other language it stays on
Whisper. Check it against Whisper on a few of your own recordings before a
whole study switches.

On a graphics card the app runs the
[onnx-community](https://huggingface.co/onnx-community) ONNX exports of
the models in the last column (encoder fp32, or fp16 for large-v3-turbo;
decoder 4-bit), so the first GPU run downloads its own copy.

### What actually differs between the tiers

All three are the same OpenAI Whisper architecture, trained on the same
data, in different sizes. A bigger model has more capacity, so it:

- makes fewer word errors, especially on accents, background noise,
  overlapping speech, names and jargon;
- is better at languages other than English, where `tiny` degrades fastest;
- punctuates and capitalizes more reliably;
- hallucinates less (inventing or repeating text during silence or music).

The cost is roughly linear in size: about 6x more compute and memory from
Fast to Standard, and another 3x from Standard to Accurate. On the
processor that cost is your wait time; a graphics card shrinks it.

### Why these models

- **Multilingual, not English-only.** Whisper also ships `.en` variants
  that are slightly better on English, but they can't transcribe other
  languages, so the app uses the multilingual models.
- **5-bit quantized.** The weights are compressed from 16-bit to about
  5-bit, cutting downloads and memory roughly 3x for a small accuracy cost.
  In a browser tab, where memory is capped and everything downloads first,
  that trade is worth it.
- **Standard is `small`, not `base`.** The app used `base` early on;
  `small` is clearly more accurate and still runs around real-time on a
  normal laptop, so it became the default.
- **No `large` tier on the processor.** `large-v3` has about 1.5 B
  parameters, twice `medium`. `large-v3-turbo` (5-bit, 574 MB) does run on
  the processor in Chromium, Firefox and WebKit, but in CI it took about 3x
  as long as `medium` on the same 12-second file (430 s against 122 s in
  Chromium, 2026-10-13), so Accurate keeps `medium` there. On a graphics
  card Accurate is `large-v3-turbo`.
- **Models come straight from the source.** All three are the official
  whisper.cpp conversions on Hugging Face
  ([`ggerganov/whisper.cpp`](https://huggingface.co/ggerganov/whisper.cpp)),
  not re-hosted copies. The URLs are in `engines/manifest.json`.

### Speaker detection models

Speaker detection is the same for every tier and runs before
transcription:

| Model | Job |
| --- | --- |
| [pyannote segmentation-3.0](https://huggingface.co/pyannote/segmentation-3.0) | Finds where speech is and where the speaker changes |
| [NVIDIA NeMo TitaNet-large](https://catalog.ngc.nvidia.com/orgs/nvidia/teams/nemo/models/titanet_large) | Turns each speech chunk into a "voiceprint" so chunks from the same person cluster together |

Both are the ONNX exports from the sherpa-onnx project, bundled into the
diarization engine (sherpa-onnx 2.0.4, about 100 MB), and they always run
on the processor. A first run with the Standard model therefore downloads
roughly 320 MB in total. After that it is cached.

### Translation model

Translation uses Meta's
[NLLB-200 distilled 600M](https://huggingface.co/Xenova/nllb-200-distilled-600M)
through Transformers.js, only when you press **Translate** in the editor.
You correct the transcript in the spoken language first, then translate the
text, which is
far better than Whisper's own translate mode and works between any two of 97
languages, not only into English. It follows the **Run on** setting: on a
graphics card with fp16 support it's about 1.25 GB (`q4f16`), on the
processor about 900 MB (`q8`). If the graphics card fails, it falls back to
the processor. No smaller browser model we tried matched it for
any-to-any translation.

### Name recognition model

**Pseudonymize** uses
[bert-base-multilingual-cased-ner-hrl](https://huggingface.co/Davlan/bert-base-multilingual-cased-ner-hrl)
by Davlan (AFL-3.0), as the Transformers.js export
[Xenova/bert-base-multilingual-cased-ner-hrl](https://huggingface.co/Xenova/bert-base-multilingual-cased-ner-hrl),
8-bit, about 180 MB, on the processor. It finds people, places and
organisations and was trained on news in Arabic, Chinese, Dutch, English,
French, German, Italian, Latvian, Portuguese and Spanish; in other languages
it finds fewer. Email addresses, phone numbers, IBANs and Dutch postcodes
are found with patterns instead.

## FAQ

<details>
<summary><strong>Why does it run in the browser instead of on a server?</strong></summary>

Privacy and cost. A server means uploading your recordings to someone else's
machine, which is a non-starter for interviews, medical or legal audio, or
anything confidential. It also means someone pays for GPUs. Running Whisper
as WebAssembly on your own CPU removes both problems: there is nothing to
upload to and nothing to host except static files. The tradeoff is speed;
see below.
</details>

<details>
<summary><strong>Is this WhisperX?</strong></summary>

No. WhisperX is a Python pipeline that needs a GPU server. Transcribr
uses the same idea (Whisper for words, a separate diarization model for
speakers, then a merge by time overlap) but built from
[whisper.cpp](https://github.com/ggml-org/whisper.cpp) and
[sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), which compile to
WebAssembly. Diarization uses pyannote segmentation plus TitaNet speaker
embeddings.
</details>

<details>
<summary><strong>Why isn't there a "large" model?</strong></summary>

There is, on a graphics card: pick **Accurate** and it runs Whisper
large-v3-turbo through WebGPU (a 1.6 GB download, cached after the first
time). On the processor Accurate stays on `medium`, because large inside a
browser tab would be very slow for most machines and close to the engine's
memory limit (see [Why these models](#why-these-models)).
</details>

<details>
<summary><strong>Which browsers work?</strong></summary>

Current desktop **Chrome**, **Edge**, **Firefox** and **Safari**. CI runs the
full end-to-end check, with the real engines, in Chromium, Firefox and WebKit
(Safari's engine). The engines need WebAssembly SIMD and `SharedArrayBuffer`
(cross-origin isolation); the page checks both on load and tells you if your
browser falls short. Phones and tablets usually don't have the memory.
</details>

<details>
<summary><strong>How long will my file take?</strong></summary>

It depends on your CPU and the model. On a typical modern laptop with the
Standard model, expect roughly the length of the recording. Fast is quicker,
Accurate can take a 10-minute file 10 to 20 minutes. Speaker detection adds
a bit on top.
</details>

<details>
<summary><strong>Can it use my GPU?</strong></summary>

Yes, and by default it does so on its own. With
**Model** left at *Automatic* and **Run on** at *Automatic* in Settings, the app
checks your device and picks Standard on the graphics card when there is a
usable one, Standard on the processor with 4+ cores, and Fast below that. If
the graphics card fails, the file finishes on the processor. With the language set to one of Parakeet's 25, Automatic picks Parakeet on the processor instead (see Choosing a model). Automatic never
picks Accurate: on a graphics card it means large-v3-turbo, a 1.6 GB
download, and on a processor it's slower than the recording. The GPU path runs
Whisper through WebGPU ([Transformers.js](https://github.com/huggingface/transformers.js)
with the ONNX exports of the same models), so it needs a recent Chrome or
Edge. On one tested laptop, Standard went from 1.9x to 5.4x faster than real
time. The first GPU run downloads its own copy of the model. CUDA and ROCm
can't be used from a web page; WebGPU is the browser's route to the GPU.
Speaker detection still runs on the CPU, so on the graphics card the app
detects speakers for up to three files at once while one transcribes.

With both built-in and separate graphics, **Graphics card** in Settings asks
the browser for the fastest or the power-saving one and shows which it got.
A web page can't list the cards or pick one by name, so if the wrong one is
used, set your browser to "High performance" in Windows Settings > System >
Display > Graphics.
</details>

<details>
<summary><strong>Is there a file size or length limit?</strong></summary>

No hard limit, but everything happens in one browser tab's memory. The app
warns before processing recordings longer than about an hour, since those
can be slow or run out of memory. Splitting very long recordings helps.
</details>

<details>
<summary><strong>Does it work offline?</strong></summary>

After the first run, yes: the page, engines and models are kept in the
browser's cache, so it opens and transcribes without a connection. Picking
a model you haven't used before, or translating for the first time,
downloads it once. You can also install it as an app from the browser's
address bar.
</details>

<details>
<summary><strong>Are my edits saved?</strong></summary>

Yes, in this browser. Finished transcripts and every edit are saved
automatically (IndexedDB) and come back when you reopen the page. Nothing is
stored on a server (there isn't one), and the recordings themselves are not
kept, so add the recording again to play along. Clearing the browser's site
data, or **Remove** on a file, deletes the saved transcript, so download
anything you need to keep.
</details>

<details>
<summary><strong>Which languages are supported?</strong></summary>

Everything Whisper supports (about 100 languages). Leave the language on
*Detect automatically*, or pick one if detection guesses wrong.

To translate, open the transcript, correct it, and press **Translate** in the
editor. Translating the corrected text avoids carrying Whisper's mistakes
into the translation. It uses
Meta's NLLB-200 model, which is far better than Whisper's own built-in
translation and isn't limited to English. It runs where Whisper runs, per
the graphics card setting: on a graphics card it's a one-time download of
about 1.25 GB, on the processor about 900 MB. Either way it runs in the
browser, so the text never leaves your computer. **Undo** brings back the
original, and translating again into another language starts from the
original. Latin, Breton and Hawaiian can be transcribed
but not translated.
</details>

<details>
<summary><strong>The speakers are wrong. What can I do?</strong></summary>

If you know how many people speak, set **Speakers** to that number before
adding the file; that's the biggest accuracy win. Afterwards, open the
transcript and pick another speaker on any line (or press Alt+1-9), or
remove a speaker to fold its lines into another.
</details>

<details>
<summary><strong>How do I clear the downloaded engines?</strong></summary>

**Settings → Delete downloads** shows how much space they take and
deletes them; the next file downloads what it needs again. Saved
transcripts are not touched. Old engine versions are cleaned up
automatically when the app updates.
</details>

## For developers

### Run it locally

```sh
npm install
node test/serve.mjs        # http://localhost:8090/
```

Any static server works if it sends
`Cross-Origin-Opener-Policy: same-origin` and
`Cross-Origin-Embedder-Policy: require-corp` (needed for WASM threads). On
hosts that can't set headers, like GitHub Pages, `coi-serviceworker.js` adds
them client-side. Opening `index.html` via `file://` does not work.

### Tests

```sh
npm test          # unit tests: merge logic and exporters
npm run e2e       # real engines + fixture audio, headless (BROWSER=chromium|firefox|webkit)
```

`.github/workflows/deploy-pages.yml` runs both, the e2e check in all three browsers, on every pull request and on
`master`, then deploys to GitHub Pages from `master`. To redeploy without a
new commit, run it manually (Actions → Test and deploy → Run workflow).

### How it works

```mermaid
flowchart LR
  F[Your file] --> D[Decode to 16 kHz mono<br/>AudioContext]
  D --> S[sherpa-onnx worker<br/>who spoke when]
  D --> W[whisper.cpp worker<br/>what was said]
  S --> M[merge.js<br/>max time overlap]
  W --> M
  M --> E[Editor + exports<br/>CSV · JSON · SRT · DOCX]
  E <--> T[translate worker<br/>NLLB-200, optional]
  E <--> P[pseudonymize worker<br/>names, places, orgs]
  E --> K[saved.js<br/>IndexedDB]
```

- One Web Worker per engine. Emscripten's runtime exposes globals
  (`Module`, `HEAPU8`, ...), so two engines can't share a worker.
- `engines/whisper-worker.js` runs whisper.cpp and watches stderr for
  `whisper_print_timings: total time` to know a run finished.
- `engines/gpu-worker.js` runs Whisper on WebGPU with Transformers.js
  instead, when the graphics card is used; on failure the file finishes on
  `whisper-worker.js`.
- `engines/sherpa-worker.js` runs sherpa-onnx diarization at 16 kHz.
- `engines/translate-worker.js` translates the edited lines with
  NLLB-200 on WebGPU or WASM.
- `engines/pseudonymize-worker.js` finds names, places and organisations
  with a multilingual BERT recognition model on WASM; `shared.js`
  `pseudonymize` adds the patterns and swaps in the placeholders.
- `merge.js` gives each transcript segment to the speaker that overlaps it
  most, splits segments that straddle a speaker change, and numbers
  speakers by first appearance.
- The editor changes the same rows every exporter reads, so edits show up
  in every export with no save step. `saved.js` keeps finished transcripts
  in IndexedDB (never the audio).
- `coi-serviceworker.js` adds the cross-origin isolation headers and
  caches the app shell, so the page works offline and can be installed
  (`manifest.webmanifest`).
- `export/` writes CSV, JSON, SRT, and a hand-built minimal DOCX. The
  CSV/JSON schema matches a companion desktop app, so output from either
  feeds the same analysis pipeline.

See `docs/superpowers/specs/` for the full design.

### Layout

| Path | What's there |
| --- | --- |
| `index.html`, `styles.css`, `app.js` | The page, file queue and rendering |
| `engines/` | The worker wrappers (whisper.cpp, WebGPU, sherpa-onnx, translation, name recognition), cached-fetch helper, engine manifest |
| `merge.js`, `shared.js` | Speaker/transcript merge logic, formatting helpers, language codes |
| `saved.js` | Saved transcripts in IndexedDB |
| `coi-serviceworker.js`, `manifest.webmanifest` | Cross-origin isolation, offline cache, install |
| `export/` | CSV, JSON, SRT, DOCX, NVivo and MAXQDA writers |
| `engines-build/` | CI-only scripts that build and publish the WASM engines |
| `test/` | Unit tests, the Playwright e2e check, a local dev server |
| `docs/images/` | README screenshots |

## Credits

Transcribr is developed by dr. P.J.H. Slijkhuis at the
[BMS Lab](https://bmslab.utwente.nl/), [University of Twente](https://www.utwente.nl/en/).

<p>
  <a href="https://www.utwente.nl/en/"><img src="logos/utwente.png" alt="University of Twente" height="48" /></a>
  &nbsp;&nbsp;
  <a href="https://bmslab.utwente.nl/"><img src="logos/bmslab.png" alt="The BMS Lab" height="48" /></a>
</p>

Built on:

- [whisper.cpp](https://github.com/ggml-org/whisper.cpp) (MIT) running OpenAI's
  [Whisper](https://github.com/openai/whisper) models (MIT)
- [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache-2.0) with the
  pyannote segmentation-3.0 and NeMo TitaNet speaker models
- [Transformers.js](https://github.com/huggingface/transformers.js) (Apache-2.0)
  for the graphics card engine and translation
- Meta's [NLLB-200](https://huggingface.co/facebook/nllb-200-distilled-600M)
  (CC-BY-NC-4.0) for translation
- Davlan's [bert-base-multilingual-cased-ner-hrl](https://huggingface.co/Davlan/bert-base-multilingual-cased-ner-hrl)
  (AFL-3.0) for pseudonymizing
- [pdf.js](https://github.com/mozilla/pdf.js) (Apache-2.0) for reading PDFs
- [coi-serviceworker](https://github.com/gzuidhof/coi-serviceworker) (MIT) for
  cross-origin isolation

Full attribution in `NOTICE.md`. The University of Twente and BMS Lab logos
belong to their owners and are not covered by this project's licences.
