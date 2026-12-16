// merge.js -- combine diarization turns with whisper segments into
// speaker-labeled rows. Ported from Wisprflow's src/Main/Merge.fs (the same
// max-overlap speaker-assignment algorithm the desktop app uses).
// whisper.wasm's embind API has no equivalent to whisper-cli's -ml/-sow
// segment-length cap, so splitAtBoundaries is the only mechanism
// apportioning a longer whisper segment across a speaker change inside it.
// Engines with manifest whisper.api >= 2 report words with times and
// probabilities (segment.words); without them a cut's word position is
// estimated from time (evenly spaced words). Either way it is then snapped
// to nearby punctuation, as diarization's own boundary is rough.

const SENTENCE_END = /[.?!\u2026\u3002\uff1f\uff01]["')\]]*$/;
const CLAUSE_END = /[,;:\u2014-]["')\]]*$/;
const SNAP_SEC = 1.5;
// A sentence with no end punctuation in sight still gets a new line at the
// next whisper segment end once it runs this long.
const MAX_LINE_SEC = 30;
// A word whose least likely token Whisper gave less than this probability is
// listed in its row's `unsure`, for the editor to highlight. ponytail: one
// fixed value; tune it on corrected transcripts (fraction of flagged words
// that were wrong vs. of wrong words flagged).
export const UNSURE_P = 0.4;

// The word index to cut before, given the time-estimated one: the nearest
// sentence end within SNAP_SEC of speech, else the nearest clause end, else
// the estimate. A speaker change inside a sentence is rare; the estimate's
// error (diarization's boundary plus uneven speaking rate) usually isn't.
// Limit: a fixed window. Word timestamps (token-level whisper output) would
// remove the guessing if the mid-sentence cuts persist.
function snapCut(tokens, idx, lo, hi, wordsPerSec) {
  const reach = Math.max(2, Math.round(SNAP_SEC * wordsPerSec));
  for (const re of [SENTENCE_END, CLAUSE_END]) {
    for (let d = 0; d <= reach; d++) {
      for (const k of [idx - d, idx + d]) {
        if (k >= lo && k <= hi && re.test(tokens[k - 1])) return k;
      }
    }
  }
  return idx;
}

// Whisper's segments end where its timestamp tokens fall (roughly every few
// seconds of audio), not at punctuation, so one row per segment cuts most
// sentences in half. Re-cut each same-speaker run at sentence ends instead.
// Word times are spread evenly inside their source segment, the same
// estimate splitAtBoundaries uses.
// ponytail: "Dr." or "e.g." ends a line; an abbreviation list fixes that
// if it shows up in practice.
export function regroupSentences(rows) {
  const out = [];
  let cur = null;
  const flush = () => {
    if (cur) out.push({ spk: cur.spk, t0: cur.t0, t1: cur.t1, text: cur.words.join(" "), unsure: cur.unsure });
    cur = null;
  };
  for (const r of rows) {
    if (cur && (cur.spk !== r.spk || r.t0 - cur.t0 > MAX_LINE_SEC)) flush();
    // Real word times where the engine gave them, else spread evenly.
    const words = r.words || r.text.trim().split(/\s+/).filter((t) => t !== "").map((text) => ({ text }));
    const step = (r.t1 - r.t0) / Math.max(1, words.length);
    words.forEach((w, k) => {
      if (!cur) cur = { spk: r.spk, t0: r.words ? Math.max(r.t0, w.t0) : r.t0 + step * k, words: [], unsure: [] };
      cur.words.push(w.text);
      if (w.p < UNSURE_P) cur.unsure.push(w.text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""));
      cur.t1 = r.words ? Math.min(r.t1, w.t1) : r.t0 + step * (k + 1);
      if (SENTENCE_END.test(w.text)) flush();
    });
  }
  flush();
  return out;
}

function round3(x) {
  return Math.round(x * 1000) / 1000;
}

export function splitAtBoundaries(dsegs, w) {
  const dur = w.t1 - w.t0;
  if (dsegs.length < 2 || dur <= 0.4) return [w];

  const boundaries = [];
  for (let i = 0; i < dsegs.length - 1; i++) {
    const a = dsegs[i], b = dsegs[i + 1];
    if (a.spk !== b.spk) {
      const cut = (a.e + b.s) / 2;
      if (cut > w.t0 + dur * 0.15 && cut < w.t1 - dur * 0.15) boundaries.push(cut);
    }
  }
  const uniqSorted = [...new Set(boundaries)].sort((a, b) => a - b);
  if (uniqSorted.length === 0) return [w];

  const tokens = w.words ? w.words.map((x) => x.text) : w.text.trim().split(" ").filter((t) => t !== "");
  if (tokens.length < 2) return [w];

  const pieces = [];
  let startT = w.t0;
  let startI = 0;
  for (const b of uniqSorted) {
    // The first word that is mostly after the boundary; or estimated.
    const after = w.words ? w.words.findIndex((x) => (x.t0 + x.t1) / 2 >= b) : -1;
    const raw = w.words ? (after < 0 ? tokens.length : after) : Math.round((tokens.length * (b - w.t0)) / dur);
    const lo = startI + 1, hi = tokens.length - 1;
    const idx = snapCut(tokens, Math.max(lo, Math.min(hi, raw)), lo, hi, tokens.length / dur);
    if (idx > startI) {
      pieces.push({ t0: startT, t1: b, text: tokens.slice(startI, idx).join(" "), words: w.words && w.words.slice(startI, idx) });
      startT = b;
      startI = idx;
    }
  }
  if (startI < tokens.length) {
    pieces.push({ t0: startT, t1: w.t1, text: tokens.slice(startI).join(" "), words: w.words && w.words.slice(startI) });
  }
  return pieces;
}

/// Assign each whisper segment the speaker whose diarization turn overlaps
/// it the most; fall back to the nearest-midpoint turn when there is no
/// overlap. Ties favor whichever diarization segment comes first.
export function assignSpeakers(wsegs, dsegs) {
  function speakerOf(w) {
    if (dsegs.length === 0) return 0;
    let best = dsegs[0];
    let bestOverlap = -Infinity;
    for (const d of dsegs) {
      const overlap = Math.max(0, Math.min(w.t1, d.e) - Math.max(w.t0, d.s));
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        best = d;
      }
    }
    if (bestOverlap > 0) return best.spk;
    const mid = (w.t0 + w.t1) / 2;
    let nearest = dsegs[0];
    let nearestDist = Infinity;
    for (const d of dsegs) {
      const dist = Math.abs((d.s + d.e) / 2 - mid);
      if (dist < nearestDist) {
        nearestDist = dist;
        nearest = d;
      }
    }
    return nearest.spk;
  }

  const sorted = [...wsegs].sort((a, b) => a.t0 - b.t0);
  const split = sorted.flatMap((w) => splitAtBoundaries(dsegs, w));
  // Number speakers by first appearance in the transcript: diarization's
  // cluster ids can skip values (a cluster with no speech assigned), which
  // would otherwise show "Speaker 2" and "Speaker 3" with no "Speaker 1".
  const order = new Map();
  const numberOf = (spk) => {
    if (!order.has(spk)) order.set(spk, order.size + 1);
    return order.get(spk);
  };
  const lines = regroupSentences(split.map((w) => ({ ...w, spk: speakerOf(w) })));
  return lines.map((w) => ({
    speaker_id: `Speaker ${numberOf(w.spk)}`,
    timestamp_start: round3(w.t0),
    timestamp_end: round3(w.t1),
    transcribed_text: w.text.trim(),
    ...(w.unsure.filter(Boolean).length ? { unsure: w.unsure.filter(Boolean) } : {}),
  }));
}
