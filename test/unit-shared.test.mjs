import assert from "node:assert/strict";
import { test } from "node:test";
import { fmtClock, toTurns, speakerCount, renameSpeakers, timeLeft, estimate, NLLB_CODES, collapseRepeats, nerEntities, pseudonymize, PLACEHOLDER_RE, keyFromRows } from "../shared.js";

test("fmtClock formats mm:ss", () => {
  assert.equal(fmtClock(65), "01:05");
  assert.equal(fmtClock(0), "00:00");
});

test("toTurns collapses consecutive same-speaker rows", () => {
  const rows = [
    { speaker_id: "Speaker 1", timestamp_start: 0, timestamp_end: 1, transcribed_text: "hello" },
    { speaker_id: "Speaker 1", timestamp_start: 1, timestamp_end: 2, transcribed_text: "world" },
    { speaker_id: "Speaker 2", timestamp_start: 2, timestamp_end: 3, transcribed_text: "hi" },
  ];
  const turns = toTurns(rows);
  assert.equal(turns.length, 2);
  assert.equal(turns[0].transcribed_text, "hello world");
  assert.equal(turns[0].timestamp_end, 2);
  assert.equal(turns[1].speaker_id, "Speaker 2");
});

test("speakerCount counts distinct speakers", () => {
  const rows = [{ speaker_id: "Speaker 1" }, { speaker_id: "Speaker 1" }, { speaker_id: "Speaker 2" }];
  assert.equal(speakerCount(rows), 2);
});

test("renameSpeakers maps labels, keeps blanks, and lets toTurns merge speakers given one name", () => {
  const rows = [
    { speaker_id: "Speaker 1", timestamp_start: 0, timestamp_end: 1, transcribed_text: "a" },
    { speaker_id: "Speaker 2", timestamp_start: 1, timestamp_end: 2, transcribed_text: "b" },
    { speaker_id: "Speaker 3", timestamp_start: 2, timestamp_end: 3, transcribed_text: "c" },
  ];
  const renamed = renameSpeakers(rows, { "Speaker 1": " Interviewer ", "Speaker 2": "  " , "Speaker 3": "Speaker 2" });
  assert.deepEqual(renamed.map((r) => r.speaker_id), ["Interviewer", "Speaker 2", "Speaker 2"]);
  assert.equal(rows[0].speaker_id, "Speaker 1"); // input untouched
  assert.equal(toTurns(renamed).length, 2);
});

test("timeLeft extrapolates from the pace so far", () => {
  assert.equal(timeLeft(2, 0.5), "");
  assert.equal(timeLeft(60, 0.02), "");
  assert.equal(timeLeft(60, 0.25), "about 3 min left");
  assert.equal(timeLeft(30, 0.9), "under a minute left");
});

test("estimate counts the slower of transcription and speaker detection", () => {
  assert.equal(estimate(30, 4, 2), "under a minute");
  assert.equal(estimate(600, 1, 2), "about 10 min");
  assert.equal(estimate(600, 6, 2), "about 5 min");
  assert.equal(estimate(600, 6, Infinity), "about 2 min"); // one speaker: no speaker detection
});

test("NLLB_CODES maps each Whisper language to its own NLLB code", () => {
  const codes = Object.values(NLLB_CODES);
  assert.ok(codes.every((c) => /^[a-z]{3}_[A-Z][a-z]{3}$/.test(c)));
  assert.equal(new Set(codes).size, codes.length);
  assert.equal(NLLB_CODES.nl, "nld_Latn");
});

test("collapseRepeats keeps one copy of a looping phrase and leaves normal text alone", () => {
  assert.equal(collapseRepeats("Repair, check the engine, check the engine, check the engine, the end."), "Repair, check the engine, the end.");
  assert.equal(collapseRepeats("I'm really, really, really, really, really,"), "I'm really,");
  assert.equal(collapseRepeats("It's very, very strict."), "It's very, very strict.");
  assert.equal(collapseRepeats("Ixo. Ixo. Ixo. Ixo"), "Ixo");
  assert.equal(collapseRepeats("Hallo wereld."), "Hallo wereld.");
  assert.equal(collapseRepeats("How are you, how are you, how are you?"), "How are you?");
});

test("nerEntities joins word pieces and B/I tags into whole words", () => {
  const text = "Ik sprak Jan de Vries en Peters in Enschede.";
  const tokens = [
    { entity: "B-PER", index: 3, word: "Jan" }, { entity: "I-PER", index: 4, word: "de" }, { entity: "I-PER", index: 5, word: "V" }, { entity: "I-PER", index: 6, word: "##ries" },
    { entity: "B-PER", index: 8, word: "Peter" },
    { entity: "B-LOC", index: 11, word: "En" }, { entity: "B-LOC", index: 12, word: "##schede" },
    { entity: "B-DATE", index: 14, word: "maandag" },
  ];
  assert.deepEqual(nerEntities(text, tokens), [
    { type: "PERSON", text: "Jan de Vries" }, { type: "PERSON", text: "Peters" }, { type: "PLACE", text: "Enschede" },
  ]);
});

test("pseudonymize replaces entities and patterns consistently", () => {
  const texts = ["Jan de Vries woont in 7522 NB Enschede.", "Mail jan@ut.nl of bel 06-12345678, IBAN NL91 ABNA 0417 1643 00. Groet, jan de vries en Jan."];
  const { texts: out, key } = pseudonymize(texts, [[{ type: "PERSON", text: "Jan de Vries" }, { type: "PLACE", text: "Enschede" }], [{ type: "PERSON", text: "Jan" }]]);
  assert.equal(out[0], "[PERSON 1] woont in [POSTCODE 1] [PLACE 1].");
  assert.equal(out[1], "Mail [EMAIL 1] of bel [PHONE 1], IBAN [IBAN 1]. Groet, [PERSON 1] en [PERSON 2].");
  // The same key carries the numbering into another text.
  assert.equal(pseudonymize(["Jan belde."], [], key).texts[0], "[PERSON 2] belde.");
  assert.equal(out.join(" ").match(PLACEHOLDER_RE).length, 8);
});

test("pseudonymize twice never nests placeholders, and ignores placeholder-like originals", () => {
  const first = pseudonymize(["Jan de Vries woont in Enschede."], [[{ type: "PERSON", text: "Jan de Vries" }, { type: "PLACE", text: "Enschede" }]]);
  const second = pseudonymize(first.texts, [[{ type: "PLACE", text: "PLACE 1" }, { type: "PERSON", text: "PERSON 1" }]], first.key);
  assert.equal(second.texts[0], "[PERSON 1] woont in [PLACE 1].");
  assert.equal(second.key.size, 2);
  assert.equal(keyFromRows([["[PLACE 3]", "ORGANISATION", "PLACE 1"], ["[PERSON 1]", "PERSON", "Jan"]]).size, 1);
});
