import { createContext } from "react";
import type { SubPage } from "../components/SubPageBlock";

export interface EditorBlocksContext {
  documentId: number;
  subPages: SubPage[];
  /** Link block whose options open on mount (a URL just pasted). */
  pendingLinkId: string | null;
  onLinkOpened: () => void;
}

export const BlocksContext = createContext<EditorBlocksContext>({ documentId: 0, subPages: [], pendingLinkId: null, onLinkOpened: () => {} });
