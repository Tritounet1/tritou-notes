import { unzipSync } from "fflate";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiFetch } from "../api";
import { serializeDocumentImage } from "../utils/documentImages";
import { notifyDocumentsChanged } from "../utils/documentEvents";
import { importRows, parseDatabase } from "../utils/database";
import { csvToCells, parseCsv, planImport, resolvePath, rewriteImported, type ImportFile } from "../utils/importExport";
import { Dialog } from "./Dialog";

// Imports Markdown files, CSV files or a Notion export (.zip: pages, sub-pages, links between
// them, images and databases as CSV) as pages of the workspace.

const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
const MAX_PAGES = 300;

const decoder = new TextDecoder();

/** Readable files of the selection (zip archives opened, nested zips too, as Notion makes). */
const readSelection = async (selected: File[]) => {
  const texts: ImportFile[] = [];
  const binaries = new Map<string, Uint8Array>();
  const add = (path: string, bytes: Uint8Array) => {
    const name = path.replace(/^\/+/, "");
    if (name.startsWith("__MACOSX/") || name.endsWith("/")) return;
    const ext = name.split(".").pop()?.toLowerCase() ?? "";
    if (ext === "zip") return Object.entries(unzipSync(bytes)).forEach(([inner, data]) => add(inner, data));
    if (ext === "md" || ext === "markdown" || ext === "txt") texts.push({ path: name, kind: "markdown", content: decoder.decode(bytes) });
    else if (ext === "csv" && !name.endsWith("_all.csv")) texts.push({ path: name, kind: "csv", content: decoder.decode(bytes) });
    else if (IMAGE_TYPES[ext]) binaries.set(name, bytes);
  };
  for (const file of selected) add(file.name, new Uint8Array(await file.arrayBuffer()));
  return { texts, binaries };
};

/** A Tritou Notes workspace export (.zip with its manifest): imported as is by the server. */
const isWorkspaceExport = async (file: File) => {
  if (!file.name.toLowerCase().endsWith(".zip")) return false;
  try {
    const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: (entry) => entry.name === "manifest.json" });
    return entries["manifest.json"] ? JSON.parse(decoder.decode(entries["manifest.json"])).format === "tritou-notes-workspace" : false;
  } catch {
    return false;
  }
};

export const ImportDialog = ({ onClose }: { onClose: () => void }) => {
  const navigate = useNavigate();
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // CSV files (Notion databases too) become databases by default, or spreadsheets.
  const [csvAs, setCsvAs] = useState<"DATABASE" | "EXCEL">("DATABASE");

  const run = async () => {
    setBusy(true);
    setError("");
    try {
      if (files.length === 1 && (await isWorkspaceExport(files[0]))) {
        setProgress("Import de l’espace : pages, dossiers, images et fichiers…");
        const body = new FormData();
        body.append("archive", files[0]);
        const res = await apiFetch("/api/documents/import", { method: "POST", body });
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.message ?? "L’import a échoué.");
        notifyDocumentsChanged();
        onClose();
        navigate(`/document/${data.firstId}`);
        return;
      }
      const { texts, binaries } = await readSelection(files);
      if (!texts.length) throw new Error("Aucun fichier Markdown ou CSV trouvé dans la sélection.");
      if (texts.length > MAX_PAGES) throw new Error(`${texts.length} pages : ${MAX_PAGES} au maximum par import.`);
      const plan = planImport(texts);
      const ids = new Map<string, number>();
      // 1. The pages, parents first (so sub-pages land under them).
      for (const [index, node] of plan.entries()) {
        setProgress(`Création des pages : ${index + 1} / ${plan.length}`);
        const parentId = node.parent ? ids.get(node.parent) : undefined;
        const res = await apiFetch("/api/documents", {
          method: "POST",
          body: JSON.stringify({ title: node.title.slice(0, 200), type: node.kind === "csv" ? csvAs : "TEXT", ...(parentId && { parentId }) }),
        });
        if (!res.ok) throw new Error(`Création impossible : ${node.title}`);
        ids.set(node.path, (await res.json()).id);
      }
      // 2. Their content: links between them rewritten, images uploaded into each page.
      for (const [index, node] of plan.entries()) {
        setProgress(`Import du contenu : ${index + 1} / ${plan.length}`);
        const id = ids.get(node.path)!;
        let text: string;
        if (node.kind === "csv") {
          text = JSON.stringify(csvAs === "DATABASE" ? importRows(parseDatabase(""), parseCsv(node.content)) : csvToCells(parseCsv(node.content)));
        } else {
          const uploaded = new Map<string, string>();
          const refs = [...node.content.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)].map((match) => match[1]).filter((href) => !/^https?:/i.test(href));
          for (const href of refs) {
            const path = resolvePath(node.path, href);
            const bytes = binaries.get(path);
            if (!bytes || uploaded.has(path)) continue;
            const ext = path.split(".").pop()!.toLowerCase();
            const body = new FormData();
            body.append("image", new File([bytes as BlobPart], path.split("/").pop()!, { type: IMAGE_TYPES[ext] }));
            const res = await apiFetch(`/api/documents/${id}/images`, { method: "POST", body });
            if (res.ok) {
              const data = await res.json();
              uploaded.set(path, serializeDocumentImage({ id: data.id, caption: "", alt: String(data.filename ?? "").slice(0, 255), width: 100 }));
            }
          }
          text = rewriteImported(node, ids, (path) => (uploaded.has(path) ? `\n${uploaded.get(path)}\n` : null));
        }
        await apiFetch(`/api/documents/${id}`, { method: "PUT", body: JSON.stringify({ text }) });
      }
      notifyDocumentsChanged();
      const first = ids.get(plan[0].path);
      onClose();
      if (first) navigate(`/document/${first}`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "L’import a échoué.");
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  return (
    <Dialog onClose={() => !busy && onClose()} className="modal flex max-w-md flex-col gap-4 p-6" labelledBy="import-title">
      <div className="flex flex-col gap-1">
        <h2 id="import-title" className="section-title">Importer</h2>
        <p className="text-[13px] text-muted">
          Un export Tritou Notes (.zip, réimporté sans perte), des fichiers Markdown (.md), des tableaux CSV ou un export Notion (.zip « Markdown & CSV ») : pages, sous-pages, liens entre elles, images et bases de données.
        </p>
      </div>
      <label className="flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border-[1.5px] border-dashed border-line-strong px-4 py-6 text-center text-sm text-ink-2 hover:border-indigo hover:bg-indigo-tint/40">
        <input type="file" multiple accept=".md,.markdown,.txt,.csv,.zip" className="sr-only" onChange={(event) => setFiles(Array.from(event.target.files ?? []))} />
        <span className="font-medium text-ink">{files.length ? `${files.length} fichier${files.length > 1 ? "s" : ""} sélectionné${files.length > 1 ? "s" : ""}` : "Choisir des fichiers"}</span>
        <span className="text-xs text-muted">{files.map((file) => file.name).join(", ") || ".md, .csv ou .zip"}</span>
      </label>
      <fieldset className="flex flex-wrap items-center gap-3 text-[13px] text-ink-2">
        <legend className="sr-only">Les fichiers CSV deviennent</legend>
        <span>Les CSV deviennent :</span>
        {([["DATABASE", "des bases de données"], ["EXCEL", "des tableurs"]] as const).map(([value, label]) => (
          <label key={value} className="flex cursor-pointer items-center gap-1.5">
            <input type="radio" name="csv-as" checked={csvAs === value} onChange={() => setCsvAs(value)} className="accent-[var(--color-indigo)]" />
            {label}
          </label>
        ))}
      </fieldset>
      {progress && <p role="status" className="text-sm text-ink-2">{progress}</p>}
      {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} disabled={busy} className="btn-secondary">Annuler</button>
        <button type="button" onClick={run} disabled={busy || !files.length} className="btn-primary">{busy ? "Import…" : "Importer"}</button>
      </div>
    </Dialog>
  );
};
