import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateRawSync } from "node:zlib";
import { textParagraphs, csvRows, docxParagraphs, pdfLinesToParagraphs, readDocument } from "../documents.js";
import { buildDocx } from "../export/docx.js";

test("textParagraphs: blank lines split, or every line is one", () => {
  assert.deepEqual(textParagraphs("One\nwrapped line.\r\n\r\nTwo.\n"), ["One wrapped line.", "Two."]);
  assert.deepEqual(textParagraphs("a\nb\n"), ["a", "b"]);
});

test("csvRows handles quotes, semicolons and empty cells", () => {
  assert.deepEqual(csvRows('id;answer\n1;"Ja; prima, ""echt"""\n2;\n'), ["id | answer", '1 | Ja; prima, "echt"', "2"]);
  assert.deepEqual(csvRows("a,b\n\"x\ny\",z"), ["a | b", "x y | z"]);
});

test("docxParagraphs reads runs, tabs and entities", () => {
  const xml = '<w:body><w:p><w:pPr><w:tabs><w:tab w:val="left"/></w:tabs></w:pPr><w:r><w:t>Hallo </w:t></w:r><w:r><w:t xml:space="preserve">Jan &amp; Piet</w:t></w:r></w:p><w:p/><w:p><w:r><w:t>A</w:t><w:tab/><w:t>B</w:t></w:r></w:p></w:body>';
  assert.deepEqual(docxParagraphs(xml), ["Hallo Jan & Piet", "A\tB"]);
});

test("pdfLinesToParagraphs ends paragraphs at short sentence ends", () => {
  const page = ["Heading", "This is a long line of text that goes on and", "on until the end of a para-", "graph which is short.", "Next paragraph starts here and is long enough", "to wrap onto a second line."];
  assert.deepEqual(pdfLinesToParagraphs([[...page, "12"]]), [
    "Heading",
    "This is a long line of text that goes on and on until the end of a paragraph which is short.",
    "Next paragraph starts here and is long enough to wrap onto a second line.",
  ]);
});

test("readDocument opens a .docx, stored or deflated", async () => {
  const rows = [{ transcribed_text: "Eerste alinea." }, { transcribed_text: "Tweede." }];
  const stored = buildDocx("Titel", rows, false, true);
  assert.deepEqual(await readDocument(new File([stored], "a.docx")), ["Titel", "Eerste alinea.", "Tweede."]);
  // The same archive with word/document.xml deflated, as Word writes it.
  const xml = new TextEncoder().encode('<w:document><w:body><w:p><w:r><w:t>Ingepakt</w:t></w:r></w:p></w:body></w:document>');
  const data = deflateRawSync(xml);
  const name = Buffer.from("word/document.xml");
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(xml.length, 22); local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(xml.length, 24); central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  const cdStart = 30 + name.length + data.length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(cdStart, 16);
  const zip = Buffer.concat([local, name, data, central, name, end]);
  assert.deepEqual(await readDocument(new File([zip], "b.docx")), ["Ingepakt"]);
});
