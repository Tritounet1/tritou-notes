import { useRef, useState } from "react";
import { apiFetch } from "../api";
import { downloadFrom } from "../utils/download";

// "Exporter" / "Importer" buttons for a JSON export (scrapers, schedulers): the export is
// downloaded, an imported file is sent as is and the server checks it.

const Svg = ({ d }: { d: string }) => (
  <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true">
    <path d={d} />
  </svg>
);

export const JsonTransfer = ({ path, fileName, what, canImport, onImported }: { path: string; fileName: string; what: string; canImport: boolean; onImported: (message: string) => void }) => {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "L’opération a échoué.");
    } finally {
      setBusy(false);
    }
  };

  const importFile = (file: File) =>
    run(async () => {
      let body: unknown;
      try {
        body = JSON.parse(await file.text());
      } catch {
        throw new Error("Ce fichier n’est pas un JSON valide.");
      }
      const res = await apiFetch(`${path}/import`, { method: "POST", body: JSON.stringify(body) });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message ?? "L’import a échoué.");
      const count = data?.created?.length ?? 0;
      onImported(`${count} ${what} importé${count > 1 ? "s" : ""}, désactivé${count > 1 ? "s" : ""} : vérifiez-les avant de les activer.`);
    });

  return (
    <>
      <button type="button" disabled={busy} onClick={() => run(() => downloadFrom(`${path}/export`, fileName))} className="btn-secondary" title={`Exporter les ${what} (JSON)`}>
        <Svg d="M12 4v11M7 10l5 5 5-5M5 20h14" />
        Exporter
      </button>
      {canImport && (
        <>
          <button type="button" disabled={busy} onClick={() => input.current?.click()} className="btn-secondary" title={`Importer des ${what} (JSON)`}>
            <Svg d="M12 20V9M7 14l5-5 5 5M5 4h14" />
            {busy ? "Import…" : "Importer"}
          </button>
          <input
            ref={input}
            type="file"
            accept=".json,application/json"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void importFile(file);
            }}
          />
        </>
      )}
      {error && (
        <p role="alert" className="basis-full text-right text-sm text-danger-ink">
          {error}
        </p>
      )}
    </>
  );
};
