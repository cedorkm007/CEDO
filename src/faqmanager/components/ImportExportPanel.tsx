// Bring many FAQs in from an Excel / CSV file (check first, then save) and take them all out to Excel.
import { useMemo, useState } from "react";
import { Download, Upload } from "lucide-react";
import { buildXlsx, readXlsx } from "@/lib/xlsxLite";
import { parseCsv, toCsv } from "@/sead/csvUtils";
import * as api from "../faqApi";
import { exportCells, FAQ_FILE_HEADERS, readFaqFile, TEMPLATE_EXAMPLE, topicChoices, type ReadRow, type Topic } from "../faqLogic";
import { Btn, ErrorLine, Hint, inputAuto, inputClass, OkLine, Pill, saveFile, XLSX_TYPE } from "./faqUi";

const WIDTHS = [38, 20, 20, 40, 60, 40, 60, 40, 60, 36, 12, 14, 18, 30, 18];

export function ImportExportPanel({ topics, onChanged }: { topics: Topic[]; onChanged: () => void }) {
  const [rows, setRows] = useState<(ReadRow & { action?: string })[]>([]);
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const [saved, setSaved] = useState(false);
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [exStatus, setExStatus] = useState("");
  const [exTopic, setExTopic] = useState("");
  const choices = useMemo(() => topicChoices(topics), [topics]);
  const ready = rows.filter(r => !r.error);
  const bad = rows.filter(r => r.error);

  async function template() {
    const bytes = await buildXlsx({ name: "FAQs", rows: [FAQ_FILE_HEADERS.map(h => ({ value: h, style: "header" as const })), TEMPLATE_EXAMPLE.map(v => ({ value: v, style: "box" as const }))], widths: WIDTHS });
    saveFile("faq-template.xlsx", bytes as BlobPart, XLSX_TYPE);
  }

  async function choose(file: File | undefined) {
    if (!file) return;
    setRows([]); setError(""); setOk(""); setSaved(false); setOnlyErrors(false); setFileName(file.name);
    if (file.size > 5 * 1024 * 1024) { setError("The file is larger than 5 MB. Please split it."); return; }
    setBusy("Reading the file…");
    try {
      const grid = /\.csv$/i.test(file.name) ? parseCsv((await file.text()).replace(/^﻿/, "")) : await readXlsx(await file.arrayBuffer());
      const read = readFaqFile(grid);
      if (read.problem) { setError(read.problem); setBusy(""); return; }
      setBusy("Checking the rows (nothing is saved yet)…");
      const out = await api.importRows(read.rows.map(r => r.data), true);
      if (out.ok === false) { setError(out.error); setBusy(""); return; }
      setRows(read.rows.map((r, i) => ({ ...r, error: out.data.rows[i]?.ok ? "" : (out.data.rows[i]?.error ?? "Not accepted."), action: out.data.rows[i]?.action })));
    } catch (e) {
      setError(e instanceof Error ? e.message : "The file could not be read.");
    }
    setBusy("");
  }

  async function save() {
    setBusy("Saving…"); setError("");
    const out = await api.importRows(ready.map(r => r.data), false);
    setBusy("");
    if (out.ok === false) { setError(`Nothing was saved. ${out.error}`); return; }
    if (out.data.saved < ready.length) { setError(`Only ${out.data.saved} of ${ready.length} rows were saved. Check the list again by choosing the file once more.`); }
    setSaved(true);
    setOk(`${out.data.saved} FAQ(s) saved. New ones are drafts unless the file said otherwise; open the FAQs tab to review them.`);
    onChanged();
  }

  function report() {
    saveFile("faq-import-problems.csv", "﻿" + toCsv(["Row", "Question", "Problem"], bad.map(r => [r.line, r.data.question, r.error])), "text/csv;charset=utf-8");
  }

  async function exportAll() {
    setBusy("Preparing the file…"); setError(""); setOk("");
    const filter: Partial<api.FaqFilter> = { status: exStatus, topic_id: exTopic };
    const all: ReturnType<typeof exportCells>[] = [];
    let offset = 0, total = 1;
    while (offset < total) {
      const out = await api.exportRows(filter, offset);
      if (out.ok === false) { setError(out.error); setBusy(""); return; }
      total = out.data.total;
      if (!out.data.rows.length) break;
      out.data.rows.forEach(r => all.push(exportCells(r)));
      offset += out.data.rows.length;
    }
    const bytes = await buildXlsx({ name: "FAQs", rows: [FAQ_FILE_HEADERS.map(h => ({ value: h, style: "header" as const })), ...all.map(r => r.map(v => ({ value: v, style: "box" as const })))], widths: WIDTHS });
    saveFile(`faqs-${new Date().toISOString().slice(0, 10)}.xlsx`, bytes as BlobPart, XLSX_TYPE);
    setBusy("");
    setOk(`${all.length} FAQ(s) saved to the file. The ID column lets you change them and bring the file back.`);
  }

  const shown = (onlyErrors ? bad : rows).slice(0, 300);
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="space-y-3 rounded-xl border border-border bg-white p-4">
        <h3 className="flex items-center gap-2 text-[14px] font-bold"><Upload size={16} /> Bring FAQs in from a file</h3>
        <Hint>One FAQ per row, Excel (.xlsx) or CSV, at most 500 rows at a time. Download the template to see the columns. The topic and sub-topic must already exist (create them under Topics). Leave the ID empty for a new FAQ: a new row never replaces an existing FAQ. To change an existing FAQ, export first and keep its ID.</Hint>
        <div className="flex flex-wrap items-center gap-2">
          <Btn kind="ghost" onClick={() => void template()}><Download size={14} /> Download the template</Btn>
          <input type="file" accept=".xlsx,.csv" aria-label="Choose the file" disabled={!!busy} onChange={e => { void choose(e.target.files?.[0]); e.target.value = ""; }} className="text-[13px]" />
        </div>
        {fileName && <p className="text-[12px] text-muted-foreground">{fileName}</p>}
        {busy && <p role="status" className="text-[13px] font-bold">{busy}</p>}
        <ErrorLine>{error}</ErrorLine>
        <OkLine>{ok}</OkLine>
        {rows.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone="green">{ready.length} ready</Pill>
            <Pill tone={bad.length ? "red" : "grey"}>{bad.length} with problems</Pill>
            <Btn disabled={!ready.length || !!busy || saved} onClick={() => void save()}>{saved ? "Saved" : `Save the ${ready.length} ready row(s)`}</Btn>
            {bad.length > 0 && <Btn kind="ghost" onClick={report}>Download the problem list</Btn>}
            {bad.length > 0 && <label className="flex items-center gap-1.5 text-[12.5px]"><input type="checkbox" checked={onlyErrors} onChange={e => setOnlyErrors(e.target.checked)} /> Only problems</label>}
          </div>
        )}
      </section>

      <section className="space-y-3 rounded-xl border border-border bg-white p-4">
        <h3 className="flex items-center gap-2 text-[14px] font-bold"><Download size={16} /> Take FAQs out to Excel</h3>
        <Hint>All FAQs, or only some. The file has every language, the keywords and each FAQ's ID. Useful for a backup, for translating, or for review by another office.</Hint>
        <div className="flex flex-wrap gap-2">
          <select value={exTopic} onChange={e => setExTopic(e.target.value)} aria-label="Topic to export" className={`${inputAuto}`}>
            <option value="">All topics</option>
            {choices.map(c => <option key={c.id} value={c.id}>{c.main ? c.label : `   ${c.label}`}</option>)}
          </select>
          <select value={exStatus} onChange={e => setExStatus(e.target.value)} aria-label="Status to export" className={`${inputAuto}`}>
            <option value="">Any status</option><option value="published">Published</option><option value="draft">Draft</option><option value="archived">Archived</option>
          </select>
          <Btn disabled={!!busy} onClick={() => void exportAll()}><Download size={14} /> Download Excel file</Btn>
        </div>
      </section>

      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-border bg-white lg:col-span-2">
          <table className="w-full min-w-[640px] text-left text-[13px]">
            <thead className="bg-muted text-[11.5px] uppercase tracking-wide text-muted-foreground"><tr><th className="px-3 py-2">Row</th><th className="px-3 py-2">Question</th><th className="px-3 py-2">Topic</th><th className="px-3 py-2">Result</th></tr></thead>
            <tbody>
              {shown.map(r => (
                <tr key={r.line} className="border-t border-border align-top">
                  <td className="px-3 py-2">{r.line}</td>
                  <td className="px-3 py-2">{r.data.question}</td>
                  <td className="px-3 py-2 text-[12.5px]">{[r.data.topic, r.data.subtopic].filter(Boolean).join(" › ")}</td>
                  <td className="px-3 py-2">{r.error ? <><Pill tone="red">Problem</Pill> <span className="text-red-700">{r.error}</span></> : <Pill tone="green">{saved ? "Saved" : r.action === "update" ? "Ready (changes an existing FAQ)" : "Ready (new)"}</Pill>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {(onlyErrors ? bad : rows).length > shown.length && <p className="px-3 py-2 text-[12px] text-muted-foreground">Showing the first {shown.length} rows.</p>}
        </div>
      )}
    </div>
  );
}
