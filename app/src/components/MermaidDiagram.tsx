import { useEffect, useId, useState } from "react";

// A Mermaid diagram drawn from its code (flowchart, sequence…). The library is loaded only
// when a page has one, and runs in "strict" mode: no scripts or HTML from the diagram text.

type MermaidModule = typeof import("mermaid").default;
let loading: Promise<MermaidModule> | null = null;
const loadMermaid = () =>
  (loading ??= import("mermaid").then((module) => module.default).catch((error) => {
    loading = null;
    throw error;
  }));

const isDark = () => document.documentElement.dataset.theme === "dark";

export const MermaidDiagram = ({ code }: { code: string }) => {
  const id = `mermaid-${useId().replace(/[^\w-]/g, "")}`;
  const [result, setResult] = useState<{ svg?: string; error?: string } | null>(null);

  useEffect(() => {
    let active = true;
    // Redrawn a moment after the code stops changing.
    const timer = setTimeout(async () => {
      try {
        const mermaid = await loadMermaid();
        mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: isDark() ? "dark" : "default", fontFamily: "inherit" });
        const { svg } = await mermaid.render(id, code.trim() || "flowchart LR\n  A");
        if (active) setResult({ svg });
      } catch (error) {
        document.getElementById(`d${id}`)?.remove();
        if (active) setResult({ error: error instanceof Error ? error.message.split("\n")[0] : "Diagramme invalide." });
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [code, id]);

  if (!result) return <p className="px-4 py-6 text-center text-xs text-muted">Dessin du diagramme…</p>;
  if (result.error) return <p role="alert" className="px-4 py-3 font-mono text-xs text-danger-ink">Diagramme invalide : {result.error}</p>;
  return <div className="mermaid-diagram flex justify-center overflow-x-auto bg-paper px-4 py-5 [&_svg]:h-auto [&_svg]:max-w-full" dangerouslySetInnerHTML={{ __html: result.svg ?? "" }} />;
};
