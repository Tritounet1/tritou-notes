import { useState } from "react";

// "✨ Extraire" on an image or PDF block: the AI reads it and writes its text, or its tasks,
// below the block.

export const ExtractButton = ({ onExtract }: { onExtract: (mode: "text" | "tasks") => Promise<void> }) => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"text" | "tasks" | null>(null);
  const [error, setError] = useState("");
  const run = async (mode: "text" | "tasks") => {
    setOpen(false);
    setBusy(mode);
    setError("");
    try {
      await onExtract(mode);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "L’extraction a échoué.");
    } finally {
      setBusy(null);
    }
  };
  return (
    <span className="relative inline-flex items-center gap-2">
      <button type="button" disabled={busy !== null} onClick={() => setOpen(!open)} aria-expanded={open} className="cursor-pointer rounded-lg px-2 py-1 font-medium text-indigo hover:bg-indigo-tint disabled:opacity-60">
        {busy ? (busy === "text" ? "Lecture du texte…" : "Recherche des tâches…") : "✨ Extraire avec l’IA"}
      </button>
      {open && (
        <span role="menu" className="absolute top-full right-0 z-30 mt-1 flex w-56 flex-col rounded-xl bg-paper p-1 shadow-[0_18px_50px_-12px_rgba(28,27,25,0.35),0_0_0_1px_var(--color-line-strong)]">
          <button type="button" role="menuitem" onClick={() => void run("text")} className="cursor-pointer rounded-lg px-2.5 py-2 text-left text-[13px] text-ink-2 hover:bg-paper-soft hover:text-ink">Le texte (en Markdown)</button>
          <button type="button" role="menuitem" onClick={() => void run("tasks")} className="cursor-pointer rounded-lg px-2.5 py-2 text-left text-[13px] text-ink-2 hover:bg-paper-soft hover:text-ink">Les tâches à faire (liste)</button>
        </span>
      )}
      {error && <span role="alert" className="text-danger-ink">{error}</span>}
    </span>
  );
};
