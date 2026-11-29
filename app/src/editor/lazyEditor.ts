import { createElement } from "react";
import { preloadable } from "../utils/preloadable";

/** The text page editor (TipTap), loaded on demand: also preloaded by App when a document opens. */
export const TextDocumentEditor = preloadable(
  () => import("./TextDocumentEditor"),
  (module) => module.TextDocumentEditor,
  createElement("p", { className: "text-muted" }, "Chargement de l’éditeur…"),
);
