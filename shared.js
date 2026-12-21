// shared.js -- pure helpers used by the UI and the exporters. Ported from
// Wisprflow's src/Shared/Shared.fs (toTurns) and src/Main/Merge.fs
// (speakerCount).

/// mm:ss clock, used by the transcript view and the DOCX turn labels.
export function fmtClock(sec) {
  const s = Math.floor(sec);
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

/// Remaining time from the pace so far, e.g. "about 4 min left". Empty
/// until there's enough progress for the guess to settle.
export function timeLeft(elapsedSec, fraction) {
  if (fraction < 0.05 || elapsedSec < 5) return "";
  const left = (elapsedSec * (1 - fraction)) / fraction;
  return left < 60 ? "under a minute left" : `about ${Math.round(left / 60)} min left`;
}

/// Rough total time for a file before it starts. Transcription and speaker
/// detection run side by side, so the slower of the two counts, plus a few
/// seconds to decode and load. Speeds are seconds of audio per second.
export function estimate(durationSec, asrSpeed, diarSpeed) {
  const sec = Math.max(durationSec / asrSpeed, durationSec / diarSpeed) + 10;
  return sec < 60 ? "under a minute" : `about ${Math.round(sec / 60)} min`;
}

/// Collapse consecutive same-speaker rows into conversational turns.
export function toTurns(rows) {
  const acc = [];
  for (const r of rows) {
    const last = acc[acc.length - 1];
    if (last && last.speaker_id === r.speaker_id) {
      acc[acc.length - 1] = {
        ...last,
        timestamp_end: r.timestamp_end,
        transcribed_text: (last.transcribed_text + " " + r.transcribed_text).trim(),
      };
    } else {
      acc.push({ ...r });
    }
  }
  return acc;
}

export function speakerCount(rows) {
  return new Set(rows.map((r) => r.speaker_id)).size;
}

/// Apply user-chosen speaker names ({"Speaker 1": "Interviewer"}); blank
/// names keep the original label.
export function renameSpeakers(rows, names) {
  return rows.map((r) => {
    const name = (names[r.speaker_id] || "").trim();
    return name ? { ...r, speaker_id: name } : r;
  });
}

/// Whisper language code -> NLLB-200 code, for translating transcripts
/// (engines/translate-worker.js). Latin, Breton and Hawaiian have no NLLB
/// model, so they can't be translated from or to.
export const NLLB_CODES = {
  en: "eng_Latn", zh: "zho_Hans", de: "deu_Latn", es: "spa_Latn", ru: "rus_Cyrl", ko: "kor_Hang", fr: "fra_Latn",
  ja: "jpn_Jpan", pt: "por_Latn", tr: "tur_Latn", pl: "pol_Latn", ca: "cat_Latn", nl: "nld_Latn", ar: "arb_Arab",
  sv: "swe_Latn", it: "ita_Latn", id: "ind_Latn", hi: "hin_Deva", fi: "fin_Latn", vi: "vie_Latn", he: "heb_Hebr",
  uk: "ukr_Cyrl", el: "ell_Grek", ms: "zsm_Latn", cs: "ces_Latn", ro: "ron_Latn", da: "dan_Latn", hu: "hun_Latn",
  ta: "tam_Taml", no: "nob_Latn", th: "tha_Thai", ur: "urd_Arab", hr: "hrv_Latn", bg: "bul_Cyrl", lt: "lit_Latn",
  mi: "mri_Latn", ml: "mal_Mlym", cy: "cym_Latn", sk: "slk_Latn", te: "tel_Telu", fa: "pes_Arab", lv: "lvs_Latn",
  bn: "ben_Beng", sr: "srp_Cyrl", az: "azj_Latn", sl: "slv_Latn", kn: "kan_Knda", et: "est_Latn", mk: "mkd_Cyrl",
  eu: "eus_Latn", is: "isl_Latn", hy: "hye_Armn", ne: "npi_Deva", mn: "khk_Cyrl", bs: "bos_Latn", kk: "kaz_Cyrl",
  sq: "als_Latn", sw: "swh_Latn", gl: "glg_Latn", mr: "mar_Deva", pa: "pan_Guru", si: "sin_Sinh", km: "khm_Khmr",
  sn: "sna_Latn", yo: "yor_Latn", so: "som_Latn", af: "afr_Latn", oc: "oci_Latn", ka: "kat_Geor", be: "bel_Cyrl",
  tg: "tgk_Cyrl", sd: "snd_Arab", gu: "guj_Gujr", am: "amh_Ethi", yi: "ydd_Hebr", lo: "lao_Laoo", uz: "uzn_Latn",
  fo: "fao_Latn", ht: "hat_Latn", ps: "pbt_Arab", tk: "tuk_Latn", nn: "nno_Latn", mt: "mlt_Latn", sa: "san_Deva",
  lb: "ltz_Latn", my: "mya_Mymr", bo: "bod_Tibt", tl: "tgl_Latn", mg: "plt_Latn", as: "asm_Beng", tt: "tat_Cyrl",
  ln: "lin_Latn", ha: "hau_Latn", ba: "bak_Cyrl", jw: "jav_Latn", su: "sun_Latn", yue: "yue_Hant",
};

/// Collapses a phrase said three or more times in a row to one ("check the
/// engine, check the engine, check the engine," -> "check the engine,").
/// Two in a row ("very, very") is ordinary speech and stays.
/// Whisper loops like that on music and noise, and the translation model
/// sometimes does too.
export function collapseRepeats(text) {
  return text.replace(/(\S.{0,80}?)(?:[\s,.!?;:]+\1){2,}/giu, "$1");
}

// ---- Pseudonymizing --------------------------------------------------------
// Names, places and organisations come from a recognition model
// (engines/pseudonymize-worker.js); email addresses, phone numbers, IBANs
// and Dutch postcodes from patterns. Each is replaced by a numbered
// placeholder, the same one everywhere it appears.

const PLACEHOLDER_LIKE = /^(?:PERSON|PLACE|ORGANISATION|EMAIL|PHONE|IBAN|POSTCODE)(?:\s*\d+)?$/i;
export const PLACEHOLDER_RE = /\[(?:PERSON|PLACE|ORGANISATION|EMAIL|PHONE|IBAN|POSTCODE) \d+\]/g;

const NER_TYPES = { PER: "PERSON", LOC: "PLACE", ORG: "ORGANISATION" };
const PATTERNS = [
  ["EMAIL", /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu],
  ["IBAN", /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g],
  ["PHONE", /(?:\+|\b00)\d{1,3}(?:[ .-]?\(?\d+\)?){2,6}|\b0\d(?:[ .-]?\d){8}\b/g],
  ["POSTCODE", /\b\d{4} ?[A-Z]{2}\b/g],
];
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/// The model's tokens for one sentence ({entity: "B-PER", index, word},
/// word pieces starting "##") -> the entities as written in it, each
/// stretched to whole words: [{type: "PERSON", text: "Jan de Vries"}].
export function nerEntities(text, tokens) {
  const groups = [];
  let last = null;
  for (const t of tokens) {
    const [bio, tag] = t.entity.split("-");
    const type = NER_TYPES[tag];
    const glued = t.word.startsWith("##");
    const piece = t.word.replace(/^##/, "");
    if (last && t.index === last.index + 1 && (glued || (bio === "I" && type === last.type))) {
      last.pieces.push(piece);
      last.index = t.index;
    } else if (type && !glued) {
      last = { type, pieces: [piece], index: t.index };
      groups.push(last);
    } else last = null;
  }
  const out = [];
  let from = 0;
  for (const g of groups) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${g.pieces.map(escapeRe).join("\\s*")}[\\p{L}\\p{M}\\p{N}]*`, "gu");
    re.lastIndex = from;
    const m = re.exec(text);
    if (!m) continue;
    from = m.index + m[0].length;
    if (m[0].replace(/[^\p{L}]/gu, "").length >= 2) out.push({ type: g.type, text: m[0] });
  }
  return out;
}

/// Replaces the entities (per text, from nerEntities) and pattern matches
/// in every text. `key` maps each found item to its placeholder; pass the
/// same Map again to keep the numbering (and to replace items found before).
export function pseudonymize(texts, entities = [], key = new Map()) {
  const found = [];
  for (const [type, re] of PATTERNS) for (const t of texts) for (const m of t.matchAll(re)) found.push({ type, text: m[0].trim() });
  found.push(...entities.flat());
  for (const { type, text } of found) {
    if (PLACEHOLDER_LIKE.test(text)) continue; // "PLACE 1" inside "[PLACE 1]": never a name
    const k = text.toLowerCase().replace(/\s+/g, " ");
    if (key.has(k)) continue;
    // Highest number so far + 1, not a count: a key loaded from a file can
    // have gaps, and a count would hand out a placeholder already in use.
    const n = Math.max(0, ...[...key.values()].filter((v) => v.type === type).map((v) => +v.placeholder.match(/\d+/))) + 1;
    key.set(k, { type, text, placeholder: `[${type} ${n}]` });
  }
  // Longest first, so "Jan de Vries" goes before "Jan".
  const items = [...key.values()].filter((it) => !PLACEHOLDER_LIKE.test(it.text)).sort((a, b) => b.text.length - a.text.length);
  const res = items.map((it) => [new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(it.text).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])`, "giu"), it.placeholder]);
  // Split on existing placeholders (a second run) and leave them untouched.
  const split = new RegExp(`(${PLACEHOLDER_RE.source})`);
  const apply = (t) => t.split(split).map((part, i) => (i % 2 ? part : res.reduce((s, [re, p]) => s.replace(re, p), part))).join("");
  return { texts: texts.map(apply), key };
}

/// The researcher's own list ("Jan de Vries", or "PLACE: Enschede" for
/// another type), one per line or comma-separated -> entities that are
/// always replaced, whether or not the model finds them.
export function ownEntities(list) {
  return list
    .split(/[\n,;]/)
    .map((s) => s.trim())
    .filter((s) => s.replace(/[^\p{L}\p{N}]/gu, "").length >= 2)
    .map((s) => {
      const m = s.match(/^(PERSON|PLACE|ORGANISATION|EMAIL|PHONE|IBAN|POSTCODE)\s*:\s*(.+)$/i);
      return m ? { type: m[1].toUpperCase(), text: m[2].trim() } : { type: "PERSON", text: s };
    });
}

const csvCell = (s) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/// The pseudonymization key as CSV (placeholder, type, original), to keep
/// apart from the transcript as the data management plan requires.
export function keyToCsv(key) {
  const items = [...key.values()].sort((a, b) => a.type.localeCompare(b.type) || +a.placeholder.match(/\d+/) - +b.placeholder.match(/\d+/));
  return "placeholder,type,original\r\n" + items.map((it) => [it.placeholder, it.type, it.text].map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/// Rows of cells from such a CSV (documents.js csvCells) -> a key Map, so a
/// series of interviews keeps the same placeholder per person.
export function keyFromRows(rows) {
  const key = new Map();
  for (const [placeholder, type, text] of rows) {
    if (!/^\[[A-Z]+ \d+\]$/.test(placeholder || "") || !text || PLACEHOLDER_LIKE.test(text.trim())) continue; // header, blank lines, bogus rows from a double run
    key.set(text.toLowerCase().replace(/\s+/g, " "), { type, text, placeholder });
  }
  return key;
}

// ---- How the transcript was made ---------------------------------------------
// A methods paragraph and reference list in APA 7th edition style, ready to
// paste into a paper, for every download. *text* marks italics (Word renders
// it, plain text drops the asterisks). The references were checked against
// Crossref and the publishers' pages in Dec 2026. The engine versions
// follow engines-build/*/build.sh and engines/manifest.json: bump them together.

const REFS = {
  transcribr: (url) => `Slijkhuis, P. J. H. (2026). *Transcribr* [Computer software]. BMS Lab, University of Twente. ${url}`,
  whisper: "Radford, A., Kim, J. W., Xu, T., Brockman, G., McLeavey, C., & Sutskever, I. (2023). Robust speech recognition via large-scale weak supervision. *Proceedings of the 40th International Conference on Machine Learning*, *202*, 28492–28518. https://proceedings.mlr.press/v202/radford23a.html",
  whispercpp: "ggml-org. (2026). *whisper.cpp* (Commit 4523d0c) [Computer software]. GitHub. https://github.com/ggml-org/whisper.cpp",
  tjs: "Hugging Face. (2025). *Transformers.js* (Version 3.8.1) [Computer software]. GitHub. https://github.com/huggingface/transformers.js",
  silero: "Silero Team. (2024). *Silero VAD: Pre-trained enterprise-grade voice activity detector* (Version 5.1.2) [Computer software]. GitHub. https://github.com/snakers4/silero-vad",
  sherpa: "k2-fsa. (2026). *sherpa-onnx* (Version 2.0.4) [Computer software]. GitHub. https://github.com/k2-fsa/sherpa-onnx",
  pyannote: "Plaquet, A., & Bredin, H. (2023). Powerset multi-class cross entropy loss for neural speaker diarization. In *Proceedings of Interspeech 2023* (pp. 3222–3226). https://doi.org/10.21437/Interspeech.2023-205",
  titanet: "Koluguri, N. R., Park, T., & Ginsburg, B. (2022). TitaNet: Neural model for speaker representation with 1D depth-wise separable convolutions and global context. In *ICASSP 2022 – 2022 IEEE International Conference on Acoustics, Speech and Signal Processing* (pp. 8102–8106). https://doi.org/10.1109/ICASSP43922.2022.9746806",
  nllb: "NLLB Team. (2024). Scaling neural machine translation to 200 languages. *Nature*, *630*(8018), 841–846. https://doi.org/10.1038/s41586-024-07335-x",
  parakeet: "Sekoyan, M., Koluguri, N. R., Tadevosyan, N., Zelasko, P., Bartley, T., Karpov, N., Balam, J., & Ginsburg, B. (2025). *Canary-1B-v2 & Parakeet-TDT-0.6B-v3: Efficient and high-performance models for multilingual ASR and AST* (arXiv:2509.14128). arXiv. https://doi.org/10.48550/arXiv.2509.14128",
  ner: "Davlan. (n.d.). *bert-base-multilingual-cased-ner-hrl* [Computer software]. Hugging Face. https://huggingface.co/Davlan/bert-base-multilingual-cased-ner-hrl",
};

/// job.method (set when transcription finishes) and the job's later steps
/// -> {paragraph, references}. name(code) gives a language's English name;
/// url is where this copy of Transcribr runs.
export function apaMethod(job, name = (c) => c, url = "") {
  const m = job.method || {};
  const cite = new Set(["transcribr"]);
  const s = [];
  const doc = job.kind === "document";
  if (doc) s.push("The text was prepared with Transcribr (Slijkhuis, 2026), a web application that runs entirely in the browser, so the text was not uploaded to any server.");
  else {
    s.push("The recording was transcribed automatically with Transcribr (Slijkhuis, 2026), a web application that runs entirely in the browser, so the recording was not uploaded to any server.");
    const a = m.asr;
    if (a && a.gpu) {
      cite.add("whisper").add("tjs");
      s.push(`Speech was transcribed with OpenAI's Whisper (Radford et al., 2023), in the ONNX export ${a.onnx} (${a.dtype}), with Transformers.js (Hugging Face, 2025) on the computer's graphics card (WebGPU).`);
    } else if (a) {
      if (a.parakeet) {
        cite.add("parakeet").add("whispercpp");
        s.push(`Speech was transcribed with NVIDIA's Parakeet TDT 0.6B v3 (Sekoyan et al., 2025; file ${a.file}, 8-bit weights), with whisper.cpp (ggml-org, 2026) on the computer's processor, in stretches of at most 30 seconds.`);
      } else {
        cite.add("whisper").add("whispercpp");
        s.push(`Speech was transcribed with OpenAI's Whisper (Radford et al., 2023), model ${a.size} (file ${a.file}, quantized weights), with whisper.cpp (ggml-org, 2026) on the computer's processor.`);
      }
      if (m.vad) {
        cite.add("silero");
        s.push("Silent stretches were skipped with Silero VAD (Silero Team, 2024) before transcription.");
      }
      if (m.prompted) s.push("A prompt listing expected names and terms was given to the model to guide spelling.");
      if (m.words) s.push("Word-level timestamps were used to split the text between speakers, and words recognized with low confidence were highlighted for checking.");
    } else if (job.model) s.push(`Speech was transcribed with Whisper (${job.model}).`);
    if (a && a.parakeet) s.push(`Parakeet identifies the language of each stretch of speech itself, among 25 European languages, so recordings mixing these languages were transcribed in each language spoken${m.language && m.language !== "auto" ? `; the language setting (${name(m.language)}) was only used to choose the model` : ""}.`);
    else if (m.language) s.push(m.language === "auto" ? `The language was detected automatically${job.language && job.language !== "auto" ? ` as ${name(job.language)}` : ""}.` : `The language was set to ${name(m.language)}.`);
    if (m.speakers === 1) s.push("The recording was treated as one speaker; no speaker detection was run.");
    else if (m.asr) {
      cite.add("sherpa").add("pyannote").add("titanet");
      s.push(`Speakers were identified with sherpa-onnx (k2-fsa, 2026), using the pyannote segmentation-3.0 model (Plaquet & Bredin, 2023) and TitaNet-large speaker embeddings (Koluguri et al., 2022); the number of speakers was ${m.speakers > 0 ? `set to ${m.speakers}` : "estimated automatically"}.`);
    }
  }
  s.push(job.edited ? `The ${doc ? "text" : "transcript"} was then checked and corrected by hand.` : `The ${doc ? "text" : "transcript"} was not corrected by hand.`);
  if (job.translatedTo) {
    cite.add("nllb").add("tjs");
    const from = job.translatedFrom || (job.original && job.original.language);
    const t = job.translation || {};
    s.push(`It was machine-translated ${from ? `from ${name(from)} ` : ""}to ${name(job.translatedTo)} with NLLB-200 (distilled, 600M parameters; NLLB Team, 2024) via Transformers.js (Hugging Face, 2025)${t.gpu === undefined ? "" : t.gpu ? ", using 4-bit weights on the graphics card" : ", using 8-bit weights on the processor"}.`);
  }
  if (job.pseudonymized) {
    cite.add("ner").add("tjs");
    s.push(`Names of persons, places and organisations were detected with a multilingual named-entity recognition model (Davlan, n.d.) via Transformers.js (Hugging Face, 2025)${job.ownNames ? ", supplemented by a list of names entered by the researcher," : ""} and were replaced, together with e-mail addresses, phone numbers, IBANs and Dutch postcodes found by pattern matching, by placeholders such as [PERSON 1].`);
  }
  const references = [...cite].map((k) => (k === "transcribr" ? REFS.transcribr(url) : REFS[k])).sort((x, y) => x.localeCompare(y, "en", { sensitivity: "base" }));
  return { paragraph: s.join(" "), references };
}

/// The same as plain text, asterisks dropped.
export function apaMethodText(job, name, url) {
  const { paragraph, references } = apaMethod(job, name, url);
  const plain = (t) => t.replace(/\*/g, "");
  return `Method\r\n\r\n${plain(paragraph)}\r\n\r\nReferences\r\n\r\n${references.map(plain).join("\r\n")}\r\n`;
}
