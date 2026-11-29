import { useState } from "react";
import { API_URL } from "../api";
import { fileEndpoint, formatSize, type DocumentFileBlock } from "../utils/documentFiles";
import { ExtractButton } from "./ExtractButton";

// A file attached to a page: name, size, download; a PDF can be previewed in the page.

interface Props {
  documentId: number;
  data: DocumentFileBlock;
  readOnly: boolean;
  onDelete?: () => void;
  onExtract?: (mode: "text" | "tasks") => Promise<void>;
}

const extension = (name: string) => (name.includes(".") ? name.split(".").pop()!.slice(0, 4).toUpperCase() : "FICH");

export const FileBlock = ({ documentId, data, readOnly, onDelete, onExtract }: Props) => {
  const [preview, setPreview] = useState(false);
  const url = `${API_URL}${fileEndpoint(documentId, data.id)}`;
  return (
    <div className="my-3 flex flex-col gap-2" onClick={(event) => event.stopPropagation()}>
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-paper-soft px-3.5 py-3">
        <span aria-hidden="true" className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl font-mono text-[10px] font-bold ${data.pdf ? "bg-danger-tint text-danger-ink" : "bg-chip text-ink-2"}`}>{extension(data.name)}</span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium text-ink">{data.name}</span>
          <span className="text-xs text-muted">{formatSize(data.size)}</span>
        </span>
        <span className="flex flex-wrap items-center gap-1 text-xs">
          {data.pdf && (
            <button type="button" onClick={() => setPreview(!preview)} aria-expanded={preview} className="cursor-pointer rounded-lg px-2 py-1 font-medium text-ink-2 hover:bg-chip hover:text-ink">
              {preview ? "Masquer l’aperçu" : "Aperçu"}
            </button>
          )}
          <a href={`${url}?download`} className="rounded-lg px-2 py-1 font-medium text-ink-2 hover:bg-chip hover:text-ink">Télécharger</a>
          {data.pdf && onExtract && !readOnly && <ExtractButton onExtract={onExtract} />}
          {!readOnly && onDelete && (
            <button type="button" onClick={onDelete} className="cursor-pointer rounded-lg px-2 py-1 text-danger-ink hover:bg-danger-tint">Retirer</button>
          )}
        </span>
      </div>
      {preview && <iframe src={url} title={`Aperçu de ${data.name}`} className="h-[70vh] w-full rounded-2xl border border-line bg-paper" />}
    </div>
  );
};
