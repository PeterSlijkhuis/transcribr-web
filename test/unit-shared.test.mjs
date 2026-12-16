import assert from "node:assert/strict";
import { test } from "node:test";
import { fmtClock, toTurns, speakerCount, renameSpeakers, timeLeft, estimate, NLLB_CODES, collapseRepeats } from "../shared.js";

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
