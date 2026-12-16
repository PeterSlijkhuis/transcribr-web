// export/qda.js -- transcripts for qualitative analysis software, linked to
// the recording by their timestamps. One entry per speaker turn.
//   NVivo: tab-delimited Timespan, Speaker, Content (the NVivo Transcription
//     layout; import with "Tab Delimited Line", no header row).
//   MAXQDA: "Speaker: text #hh:mm:ss.s#", a timestamp closing each paragraph
//     (Import > Transcripts > Transcript with Timestamps).
import { triggerDownload } from "./download.js";
import { toTurns } from "../shared.js";

function clock(sec) {
  const t = Math.max(0, Math.round(sec * 10)) / 10;
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = (t % 60).toFixed(1).padStart(4, "0");
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${s}`;
}

// Tabs and line breaks would add columns or rows.
const oneLine = (s) => s.replace(/[\t\r\n]+/g, " ").trim();

export function toNvivo(rows) {
  return toTurns(rows).map((r) => `${clock(r.timestamp_start)}-${clock(r.timestamp_end)}\t${oneLine(r.speaker_id)}\t${oneLine(r.transcribed_text)}`).join("\r\n") + "\r\n";
}

export function toMaxqda(rows) {
  return toTurns(rows).map((r) => `${oneLine(r.speaker_id)}: ${oneLine(r.transcribed_text)} #${clock(r.timestamp_end)}#`).join("\r\n") + "\r\n";
}

/// method: MAXQDA only, plain text appended after the transcript (NVivo
/// would read extra lines as rows).
export function downloadQda(kind, rows, filename, method = "") {
  const text = kind === "nvivo" ? toNvivo(rows) : toMaxqda(rows) + (method ? "\r\n" + method : "");
  // BOM so both programs read the file as UTF-8, not the Windows code page.
  triggerDownload(new Blob(["﻿" + text], { type: "text/plain;charset=utf-8" }), filename);
}
