// Bulk upload of questions: download the template, choose the file, check every row, then save the ready ones.
import { useState } from "react";
import { Button, Card, ErrorText, OkText } from "../ui";
import { buildXlsx, readXlsx } from "../../lib/xlsxLite";
import { parseCsv, toCsv } from "../../sead/csvUtils";
import * as api from "./adminApi";
import { readUpload, showDay, TEMPLATE_EXAMPLE, TEMPLATE_HEADERS, type Subject, type UploadRow } from "./adminLogic";
import { Badge, PageTitle, saveFile, Table, XLSX_TYPE } from "./parts";

export function Upload({ subjects }: { subjects: Subject[] }) {
  const [rows, setRows] = useState<UploadRow[]>([]);
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [saved, setSaved] = useState(false);
  const ready = rows.filter(r => !r.error);
  const bad = rows.filter(r => r.error);

  async function template() {
    const bytes = await buildXlsx({ name: "Questions", rows: [TEMPLATE_HEADERS.map(v => ({ value: v, style: "header" as const })), TEMPLATE_EXAMPLE], widths: [14, 12, 18, 10, 14, 12, 44, 14, 14, 14, 14, 14, 14, 15, 44] });
    saveFile("bridging-questions-template.xlsx", bytes as BlobPart, XLSX_TYPE);
  }

  async function choose(file: File | undefined) {
    if (!file) return;
    setRows([]); setError(""); setOk(""); setSaved(false); setOnlyErrors(false); setFileName(file.name);
    if (file.size > 5 * 1024 * 1024) { setError("The file is larger than 5 MB. Please split it."); return; }
    setBusy("Reading the file…");
    try {
      const grid = /\.csv$/i.test(file.name) ? parseCsv((await file.text()).replace(/^﻿/, "")) : await readXlsx(await file.arrayBuffer());
      const read = readUpload(grid, subjects);
      if (read.problem) { setError(read.problem); setBusy(""); return; }
      // the database checks the rows that passed here (topic length, repeats, already in the bank). Nothing is saved.
      setBusy("Checking the rows…");
      const sent = read.rows.filter(r => !r.error);
      if (sent.length) {
        const out = await api.importRows(sent.map(r => r.data), true);
        if (out.ok === false) { setError(out.error); setBusy(""); return; }
        out.data.rows.forEach(r => { if (!r.ok) sent[r.i - 1].error = r.error ?? "Not accepted."; });
      }
      setRows(read.rows);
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
    setSaved(true);
    setOk(`${out.data.saved} question(s) saved as drafts. Review and publish them in the Question bank; rows with a Set / Day or a Quest date were put in their quest set under Schedules, where you publish it.`);
  }

  function report() {
    saveFile("bridging-upload-errors.csv", "﻿" + toCsv(["Row", "Question", "Problem"], bad.map(r => [r.line, r.question, r.error])), "text/csv;charset=utf-8");
  }

  const shown = (onlyErrors ? bad : rows).slice(0, 300);
  return (
    <div className="space-y-4">
      <PageTitle title="Bulk upload" note="Excel (.xlsx) or CSV. At most 2,000 questions at a time.">
        <Button variant="gold" onClick={() => void template()}>Download the template</Button>
      </PageTitle>
      <Card className="space-y-3">
        <p className="text-[14px] text-slate-700">One question per row. Subject: Mathematics, Science, English or ICT. Level: Grade 7 … Grade 12, College 1st Year …, ALS – Junior High School. Tier: Easy, Intermediate or Difficult. Correct answer: the letter (A–F). Topic, Set / Day and Quest date are optional.</p>
        <p className="text-[14px] text-slate-700">Quest date: write it like 2027-01-05. The quest is open only on that day. Rows with the same subject, level, tier and Set / Day form one quest set; leave Set / Day empty to name it by its date.</p>
        <input type="file" accept=".xlsx,.csv" aria-label="Choose the file" disabled={!!busy} onChange={e => { void choose(e.target.files?.[0]); e.target.value = ""; }} className="text-[14px]" />
        {fileName && <p className="text-[13px] text-slate-500">{fileName}</p>}
        {busy && <p role="status" className="text-[14px] font-bold text-[#1e3a5f]">{busy}</p>}
        <ErrorText>{error}</ErrorText>
        <OkText>{ok}</OkText>
        {rows.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <Badge tone="green">{ready.length} ready</Badge>
            <Badge tone={bad.length ? "red" : "grey"}>{bad.length} with errors</Badge>
            <Button disabled={!ready.length || !!busy || saved} onClick={() => void save()}>{saved ? "Saved" : `Save ready rows (${ready.length})`}</Button>
            {bad.length > 0 && <Button variant="ghost" onClick={report}>Download the error report</Button>}
            {bad.length > 0 && (
              <label className="flex items-center gap-2 text-[13.5px] text-slate-700"><input type="checkbox" checked={onlyErrors} onChange={e => setOnlyErrors(e.target.checked)} /> Show only errors</label>
            )}
          </div>
        )}
      </Card>
      {rows.length > 0 && (
        <Table heads={["Row", "Question", "Quest date", "Result"]} count={shown.length} empty="No rows.">
          {shown.map(r => (
            <tr key={r.line}>
              <td>{r.line}</td>
              <td className="line-clamp-2">{r.question}</td>
              <td className="whitespace-nowrap">{showDay(r.data.date)}</td>
              <td>{r.error ? <><Badge tone="red">Error</Badge> <span className="text-red-700">{r.error}</span></> : <Badge tone="green">{saved ? "Saved" : "Ready"}</Badge>}</td>
            </tr>
          ))}
        </Table>
      )}
      {(onlyErrors ? bad : rows).length > shown.length && <p className="text-[13px] text-white/75">Showing the first {shown.length} rows.</p>}
    </div>
  );
}
