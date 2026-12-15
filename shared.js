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
