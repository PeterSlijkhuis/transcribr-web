import assert from "node:assert/strict";
import { test } from "node:test";
import { apaMethod, apaMethodText, ownEntities, keyToCsv, keyFromRows, pseudonymize } from "../shared.js";
import { csvCells } from "../documents.js";
import { toNvivo, toMaxqda } from "../export/qda.js";
import { buildDocx } from "../export/docx.js";

const names = { nl: "Dutch", en: "English" };
const name = (c) => names[c] || c;

test("apaMethod names every model used and cites exactly those", () => {
  const job = {
    method: { asr: { gpu: false, size: "small", file: "ggml-small-q5_1" }, vad: true, language: "auto", speakers: 2 },
    language: "nl", edited: true, translatedTo: "en", translatedFrom: "nl", translation: { gpu: false }, pseudonymized: true,
  };
  const { paragraph, references } = apaMethod(job, name, "https://example.org/transcribr/");
  for (const s of ["Radford et al., 2023", "ggml-small-q5_1", "Silero Team, 2024", "detected automatically as Dutch", "set to 2", "corrected by hand", "from Dutch to English", "8-bit weights on the processor", "Davlan, n.d."]) assert.ok(paragraph.includes(s), s);
  assert.equal(references.length, 10);
  assert.deepEqual(references, [...references].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })));
  assert.ok(references.some((r) => r.includes("https://example.org/transcribr/")));
});

test("apaMethod on the GPU, one speaker, untouched: no whisper.cpp, VAD or diarization refs", () => {
  const job = { method: { asr: { gpu: true, onnx: "onnx-community/whisper-small", dtype: "encoder fp32, decoder q4" }, vad: false, language: "nl", speakers: 1 } };
  const { paragraph, references } = apaMethod(job, name);
  assert.ok(paragraph.includes("onnx-community/whisper-small") && paragraph.includes("not corrected"));
  assert.ok(!references.some((r) => /whisper\.cpp|Silero|sherpa|Plaquet|NLLB/.test(r)));
  assert.ok(!apaMethodText(job, name).includes("*"));
});

test("own names, key CSV round trip, and numbering after a loaded key with gaps", () => {
  assert.deepEqual(ownEntities("Jan de Vries, PLACE: Enschede\nx"), [{ type: "PERSON", text: "Jan de Vries" }, { type: "PLACE", text: "Enschede" }]);
  const key = keyFromRows(csvCells(keyToCsv(new Map([["a", { type: "PERSON", text: "Ann, Jr.", placeholder: "[PERSON 3]" }]]))));
  assert.equal(key.get("ann, jr.").placeholder, "[PERSON 3]");
  const { texts } = pseudonymize(["Ann, Jr. met Bob"], [[{ type: "PERSON", text: "Bob" }]], key);
  assert.equal(texts[0], "[PERSON 3] met [PERSON 4]");
});

test("NVivo and MAXQDA layouts", () => {
  const rows = [{ speaker_id: "I", timestamp_start: 0, timestamp_end: 3.26, transcribed_text: "a\tb" }, { speaker_id: "R", timestamp_start: 3.3, timestamp_end: 3725.04, transcribed_text: "c" }];
  assert.equal(toNvivo(rows), "00:00:00.0-00:00:03.3\tI\ta b\r\n00:00:03.3-01:02:05.0\tR\tc\r\n");
  assert.equal(toMaxqda(rows), "I: a b #00:00:03.3#\r\nR: c #01:02:05.0#\r\n");
});

test("Word gets the method paragraph with italics and hanging-indent references", () => {
  const zip = buildDocx("t", [{ speaker_id: "S", timestamp_start: 0, timestamp_end: 1, transcribed_text: "x" }], false, false, { paragraph: "Used *X*.", references: ["A. (2020). *T*."] });
  const xml = new TextDecoder().decode(zip);
  assert.ok(xml.includes("<w:i/></w:rPr><w:t xml:space=\"preserve\">X</w:t>") && xml.includes('w:hanging="720"') && xml.includes(">References<"));
});

test("apaMethod for Parakeet cites Sekoyan et al. and not Whisper", () => {
  const job = { method: { asr: { gpu: false, parakeet: true, file: "ggml-parakeet-tdt-0.6b-v3-q8_0" }, vad: true, language: "nl", speakers: 1 } };
  const { paragraph, references } = apaMethod(job, name);
  for (const s of ["Parakeet TDT 0.6B v3", "Sekoyan et al., 2025", "ggml-parakeet-tdt-0.6b-v3-q8_0", "Silero Team, 2024", "language setting (Dutch) was only used to choose the model", "each language spoken"]) assert.ok(paragraph.includes(s), s);
  assert.ok(!paragraph.includes("Radford"));
  assert.ok(references.some((r) => r.includes("10.48550/arXiv.2509.14128")));
  assert.ok(!references.some((r) => r.includes("Radford")));
});
