import type { Editor } from "@tiptap/react";
import { useEffect, useState } from "react";
import { apiFetch } from "../api";
import type { AiRequest } from "./aiActions";

// AI actions on the selected text (format bar "IA"): the result is shown before it replaces the
// selection or goes below it.

/** Result panel under the selection: loading, result with Remplacer / Insérer dessous, or error. */
export const AiSelectionResult = ({ editor, request, onClose }: { editor: Editor; request: AiRequest; onClose: () => void }) => {
  const [state, setState] = useState<{ result?: string; error?: string }>({});
  useEffect(() => {
    let alive = true;
    apiFetch("/api/ai/transform", { method: "POST", body: JSON.stringify({ action: request.action, text: request.text, language: request.language }) })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.message ?? "L’IA n’a pas pu répondre.");
        if (alive) setState({ result: String(data.result ?? "") });
      })
      .catch((error) => alive && setState({ error: error instanceof Error ? error.message : "L’IA n’a pas pu répondre." }));
    return () => {
      alive = false;
    };
  }, [request]);

  useEffect(() => {
    const escape = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [onClose]);

  // Below the end of the selection, kept on screen.
  const coords = editor.view.coordsAtPos(Math.min(request.to, editor.state.doc.content.size));
  const top = Math.min(coords.bottom + 8, window.innerHeight - 280);
  const left = Math.max(12, Math.min(coords.left - 40, window.innerWidth - 492));

  const apply = (mode: "replace" | "below") => {
    if (!state.result) return;
    const chain = editor.chain().focus();
    if (mode === "replace") chain.insertContentAt({ from: request.from, to: request.to }, state.result, { contentType: "markdown" }).run();
    else {
      // After the block holding the end of the selection.
      const $end = editor.state.doc.resolve(request.to);
      const after = $end.depth > 0 ? $end.after(1) : request.to;
      chain.insertContentAt(after, state.result, { contentType: "markdown" }).run();
    }
    onClose();
  };

  return (
    <div role="dialog" aria-label={`IA : ${request.label}`} style={{ top, left }} className="fixed z-50 flex w-[480px] max-w-[calc(100vw-24px)] flex-col gap-3 rounded-2xl bg-paper p-4 shadow-[0_24px_60px_-16px_rgba(28,27,25,0.45),0_0_0_1px_var(--color-line-strong)]">
      <div className="flex items-center justify-between gap-2">
        <span className="eyebrow">✨ {request.label}</span>
        <button type="button" onClick={onClose} aria-label="Fermer" className="cursor-pointer px-1 text-muted hover:text-ink">×</button>
      </div>
      {state.error ? (
        <p role="alert" className="text-sm text-danger-ink">{state.error}</p>
      ) : state.result === undefined ? (
        <p className="flex items-center gap-2 text-sm text-muted"><span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-indigo" />L’IA rédige…</p>
      ) : (
        <>
          <div className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-xl bg-paper-soft px-3 py-2.5 text-sm leading-relaxed text-ink">{state.result}</div>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => void navigator.clipboard?.writeText(state.result ?? "")} className="btn-secondary min-h-8 px-2.5 text-xs">Copier</button>
            <button type="button" onClick={() => apply("below")} className="btn-secondary min-h-8 px-2.5 text-xs">Insérer dessous</button>
            {request.action !== "explain" && <button type="button" onClick={() => apply("replace")} className="btn-primary min-h-8 px-3 text-xs">Remplacer</button>}
          </div>
        </>
      )}
    </div>
  );
};
