import { createContext } from "react";
import type { SubPage } from "../components/SubPageBlock";

export interface EditorBlocksContext {
  documentId: number;
  subPages: SubPage[];
  /** Link block whose options open on mount (a URL just pasted). */
  pendingLinkId: string | null;
  onLinkOpened: () => void;
  /** AI extraction from an image or a PDF block (text or tasks), inserted after the block; absent without the assistant. */
  onExtract?: (source: { kind: "image" | "file"; id: string }, mode: "text" | "tasks", after: number) => Promise<void>;
}

export const BlocksContext = createContext<EditorBlocksContext>({ documentId: 0, subPages: [], pendingLinkId: null, onLinkOpened: () => {} });
