// The spreadsheet of a FormSheet, looking like a form's response sheet: Arial, purple header row, white and light-grey rows, frozen header,
// real dates and numbers. Text is written as inline strings, never as formulas, so what a respondent typed can not run in Excel.
import { excelSerial, type FormSheet } from "./surveyForm";
import { columnLetters } from "./xlsxLite";

export const SHEET_NAME = "CEDO PORTAL Responses";

const escapeXml = (s: string) => s
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// styles: 1 header, 2 row, 3 shaded row, 4 date, 5 shaded date
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="m/d/yyyy h:mm:ss"/></numFmts>
<fonts count="2"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF5B3F86"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF8F9FA"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FF5B3F86"/></left><right style="thin"><color rgb="FF5B3F86"/></right><top style="thin"><color rgb="FF5B3F86"/></top><bottom style="thin"><color rgb="FF5B3F86"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="164" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

const widthOf = (header: string) => (header === "Scholar ID" ? 16 : header === "Scholar Name" ? 30 : header === "Timestamp" ? 18.88 : header === "Email Address" ? 26 : header.length > 40 ? 37.63 : header.length > 12 ? 18.88 : 13);

export function formSheetXml(sheet: FormSheet): string {
  const cellsOf = (row: FormSheet["rows"][number] | string[], r: number) => row.map((cell, c) => {
    const ref = `${columnLetters(c)}${r}`;
    const header = r === 1;
    const shaded = !header && r % 2 === 1;
    const style = header ? 1 : shaded ? 3 : 2;
    if (cell === null || cell === "") return `<c r="${ref}" s="${style}"/>`;
    if (typeof cell === "number") return `<c r="${ref}" s="${style}"><v>${cell}</v></c>`;
    if (typeof cell === "object") return `<c r="${ref}" s="${shaded ? 5 : 4}"><v>${excelSerial(cell.date)}</v></c>`;
    const text = cell.length > 32767 ? `${cell.slice(0, 32766)}…` : cell;
    return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
  }).join("");
  const rows = [sheet.headers, ...sheet.rows].map((row, i) => `<row r="${i + 1}" ht="22.5" customHeight="1">${cellsOf(row, i + 1)}</row>`).join("");
  const cols = sheet.headers.map((h, i) => `<col min="${i + 1}" max="${i + 1}" width="${widthOf(h)}" customWidth="1"/>`).join("");
  const range = `A1:${columnLetters(sheet.headers.length - 1)}${sheet.rows.length + 1}`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15.75"/>
<cols>${cols}</cols>
<sheetData>${rows}</sheetData>
<autoFilter ref="${range}"/>
</worksheet>`;
}

export async function buildFormXlsx(sheet: FormSheet): Promise<Uint8Array> {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${SHEET_NAME}" sheetId="1" r:id="rId1"/></sheets>
<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${SHEET_NAME}'!$A$1:$${columnLetters(sheet.headers.length - 1)}$${sheet.rows.length + 1}</definedName></definedNames></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file("xl/styles.xml", STYLES);
  zip.file("xl/worksheets/sheet1.xml", formSheetXml(sheet));
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
