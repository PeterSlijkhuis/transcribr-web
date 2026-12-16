import { test } from "node:test";
import assert from "node:assert/strict";
import { transcriptRecord } from "../saved.js";

test("transcriptRecord keeps the transcript and drops the audio and UI state", () => {
  const job = { id: "a", created: 1, name: "x.wav", durationSec: 3, rows: [{ speaker_id: "S1" }], names: { S1: "Ann" }, extraSpeakers: [], model: "small", language: "nl", translatedTo: "en", original: { language: "nl", rows: [] }, tookSec: 2, file: {}, url: "blob:", el: {}, undo: [1] };
  const rec = transcriptRecord(job);
  assert.deepEqual(Object.keys(rec).sort(), ["created", "durationSec", "edited", "extraSpeakers", "id", "kind", "language", "method", "model", "name", "names", "original", "ownNames", "pseudonymized", "rows", "tookSec", "translatedFrom", "translatedTo", "translation"]);
  assert.equal(rec.names.S1, "Ann");
  structuredClone(rec); // IndexedDB stores only cloneable data
});
