# Transcribr: data processing statement

For ethics committee applications, data management plans and data protection
impact assessments (DPIA). It describes the published app at
https://peterslijkhuis.github.io/transcribr-web/ and any copy of it built
from this repository.

## What happens to the data

| Data | Where it is processed | Where it is stored | Who else receives it |
| --- | --- | --- | --- |
| Audio and video recordings | In the researcher's browser tab, on their own computer (processor or graphics card) | Nowhere. Held in the tab's memory only while open. | Nobody |
| Transcripts and edits | In the browser tab | In that browser's local storage (IndexedDB, unencrypted) on that computer, unless *Settings → Keep finished transcripts in this browser* is off; deleted with **Remove**, **Clear finished files** or by turning that setting off | Nobody |
| Text documents opened in the editor | In the browser tab | As transcripts above | Nobody |
| Pseudonymization key (real name to placeholder) | In the browser tab | Nowhere, unless the researcher downloads it: with **Download the key**, or as an extra `_pseudonymize_key.csv` file next to each download of a pseudonymized transcript (can be switched off in the Download menu). Never saved in the browser, so it is gone when the tab closes. | Nobody |
| Names typed under *Always replace these* | In the browser tab | Nowhere; gone when the tab closes | Nobody |
| Downloads (Word, CSV, JSON, SRT, NVivo, MAXQDA, key) | Written by the browser | Wherever the researcher saves them | Whoever the researcher shares them with |

There is no server, account, login, analytics, cookie or tracking. The site
is static files on GitHub Pages.

## Network traffic

All requests are downloads of program code and models; none carries
recordings, transcripts or names:

- The page itself and `engines/manifest.json` (GitHub Pages).
- Speech, silence and speaker engines and models (huggingface.co), cached
  in the browser after the first use.
- On a graphics card, or when translating or pseudonymizing: Transformers.js
  (cdn.jsdelivr.net) and the ONNX models (huggingface.co), cached likewise.
- When a PDF is opened: pdf.js (cdn.jsdelivr.net).

As with any website, GitHub, Hugging Face and jsDelivr see the visitor's IP
address and which file was downloaded. This can be checked in the browser's
developer tools (Network tab) while a file is processed.

## Models and licences

| Step | Model | Licence |
| --- | --- | --- |
| Transcription | OpenAI Whisper tiny, small, medium (whisper.cpp) or tiny, small, large-v3-turbo (ONNX, graphics card) | MIT |
| Transcription (Parakeet tier) | NVIDIA Parakeet TDT 0.6B v3, 8-bit, via whisper.cpp | CC-BY-4.0 (model) |
| Skipping silence | Silero VAD 5.1.2 | MIT |
| Speaker detection | pyannote segmentation-3.0 and NeMo TitaNet-large, via sherpa-onnx 2.0.4 | MIT (pyannote), CC-BY-4.0 (TitaNet), Apache-2.0 (sherpa-onnx) |
| Translation | Meta NLLB-200 distilled 600M | CC-BY-NC-4.0: non-commercial use only. Commissioned or commercial research needs another translation route. |
| Pseudonymization | Davlan bert-base-multilingual-cased-ner-hrl | AFL-3.0 |

Every download names the models and settings that produced it, in an APA
style methods paragraph with references.

## Limits to state in a protocol

- Automatic transcripts contain errors; they need checking against the
  recording before analysis or quotation.
- Pseudonymization is automatic and misses names, especially in spoken
  language and in languages other than Arabic, Chinese, Dutch, English,
  French, German, Italian, Latvian, Portuguese and Spanish. The text must be
  read in full before it is shared. It is pseudonymization, not
  anonymization: the key, and the recording, still identify people.
- On a shared computer, turn off keeping transcripts in the browser, and
  delete downloads from that computer after moving them to secure storage.
