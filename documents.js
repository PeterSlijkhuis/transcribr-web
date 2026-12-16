// documents.js -- reads text documents (txt, md, csv, docx, PDF with a text
// layer) into paragraphs for the editor, in the browser. Scanned PDFs need
// text recognition (OCR), which isn't done. pdf.js is loaded from jsDelivr
// only when a PDF is opened.

const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.min.mjs";

export function isDocument(file) {
  return /\.(txt|md|csv|tsv|docx|pdf)$/i.test(file.name);
}

/// The file's paragraphs, in order. Throws with a message for the file card.
export async function readDocument(file) {
  const ext = file.name.split(".").pop().toLowerCase();
  let paras;
  if (ext === "docx") paras = docxParagraphs(new TextDecoder().decode(await unzipEntry(await file.arrayBuffer(), "word/document.xml")));
  else if (ext === "pdf") paras = await pdfParagraphs(await file.arrayBuffer());
  else if (ext === "csv" || ext === "tsv") paras = csvRows(await file.text());
  else paras = textParagraphs(await file.text());
  if (!paras.length) throw new Error(ext === "pdf" ? "this PDF has no text to read. A scanned PDF needs text recognition (OCR), which this app doesn't do" : "the file has no text");
  return paras;
}

/// Plain text: blank lines separate paragraphs (lines within one are joined,
/// as in hard-wrapped text); without blank lines every line is a paragraph.
export function textParagraphs(text) {
  const t = text.replace(/\r\n?/g, "\n");
  const blocks = /\n[ \t]*\n/.test(t) ? t.split(/\n[ \t]*\n/).map((b) => b.replace(/\s*\n\s*/g, " ")) : t.split("\n");
  return blocks.map((s) => s.trim()).filter(Boolean);
}

/// CSV or TSV: one paragraph per row, cells joined with " | ".
export function csvRows(text) {
  return csvCells(text).map((r) => r.map((c) => c.replace(/\s+/g, " ").trim()).filter(Boolean).join(" | ")).filter(Boolean);
}

/// CSV or TSV -> rows of cells, quotes undone. The separator (comma,
/// semicolon as in Dutch Excel, or tab) is the one the first line uses most.
export function csvCells(text) {
  const first = text.split("\n", 1)[0];
  const sep = [",", ";", "\t"].map((s) => [s, first.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

/// word/document.xml -> paragraph texts (tables give one per cell).
export function docxParagraphs(xml) {
  const entities = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
  const out = [];
  for (const m of xml.matchAll(/<w:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:p>)/g)) {
    const text = (m[1] || "")
      .replace(/<w:tab\/>/g, "\t")
      .replace(/<w:(?:br|cr)\/>/g, " ")
      .replace(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<[^>]+>/g, (_, t) => t ?? "")
      .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (e, dec, hex, name) =>
        dec ? String.fromCodePoint(+dec) : hex ? String.fromCodePoint(parseInt(hex, 16)) : entities[name] ?? e
      )
      .trim();
    if (text) out.push(text);
  }
  return out;
}

/// One file out of a zip archive (a .docx is one), inflated with the
/// browser's own DecompressionStream.
async function unzipEntry(buf, name) {
  const v = new DataView(buf);
  let end = buf.byteLength - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("not a Word .docx file");
  let p = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    const nameLen = v.getUint16(p + 28, true);
    if (new TextDecoder().decode(new Uint8Array(buf, p + 46, nameLen)) === name) {
      const method = v.getUint16(p + 10, true);
      const local = v.getUint32(p + 42, true);
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const data = new Uint8Array(buf, start, v.getUint32(p + 20, true));
      if (method === 0) return data;
      if (method !== 8) throw new Error("this .docx is compressed in a way the app can't read");
      return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
    }
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  throw new Error("not a Word .docx file (no word/document.xml)");
}

async function pdfParagraphs(buf) {
  const pdfjs = await import(PDFJS);
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS.replace("pdf.min.mjs", "pdf.worker.min.mjs");
  const pdf = await pdfjs.getDocument({ data: buf }).promise;
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const { items } = await (await pdf.getPage(n)).getTextContent();
    pages.push(items.map((it) => it.str + (it.hasEOL ? "\n" : "")).join("").split("\n"));
  }
  return pdfLinesToParagraphs(pages);
}

/// A PDF only has lines. A paragraph ends at a line that ends a sentence
/// and stops short of the page's usual line length, at a much shorter line
/// (a heading), or at a page end after a sentence. Words split with a
/// hyphen at a line end are joined; bare page numbers are dropped.
/// ponytail: character counts stand in for line widths; use item widths
/// from pdf.js if columns or mixed font sizes break paragraphs badly.
export function pdfLinesToParagraphs(pages) {
  const out = [];
  let para = "";
  const push = () => {
    if (para.trim()) out.push(para.trim());
    para = "";
  };
  for (const lines of pages) {
    const kept = lines.map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => l && !/^\d{1,4}$/.test(l));
    const lengths = kept.map((l) => l.length).sort((a, b) => a - b);
    const usual = lengths[Math.floor(lengths.length * 0.75)] || 0;
    for (const line of kept) {
      para = /\p{L}-$/u.test(para) && /^\p{Ll}/u.test(line) ? para.slice(0, -1) + line : para ? `${para} ${line}` : line;
      if ((/[.!?:]["'”’)]?$/.test(line) && line.length < usual * 0.8) || line.length < usual * 0.5) push();
    }
    if (/[.!?:]["'”’)]?$/.test(para)) push();
  }
  push();
  return out;
}
