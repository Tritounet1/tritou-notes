// Files attached to text pages: `::file[<JSON>]::` blocks (id, name, size, PDF or not).

export interface DocumentFileBlock {
  id: string;
  name: string;
  size: number;
  pdf: boolean;
}

export const MAX_FILE_SIZE = 25 * 1024 * 1024;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const serializeDocumentFile = (file: DocumentFileBlock) => `::file[${encodeURIComponent(JSON.stringify(file))}]::`;

export const parseDocumentFile = (source: string): DocumentFileBlock | null => {
  const match = /^::file\[(.*)\]::$/.exec(source);
  if (!match || match[1].length > 4000) return null;
  try {
    const value = JSON.parse(decodeURIComponent(match[1]));
    if (!value || typeof value.id !== "string" || !uuid.test(value.id) || typeof value.name !== "string" || value.name.length > 255 || typeof value.size !== "number") return null;
    return { id: value.id, name: value.name, size: value.size, pdf: value.pdf === true };
  } catch {
    return null;
  }
};

export const fileEndpoint = (documentId: number, fileId: string) => `/api/documents/${documentId}/files/${fileId}`;

export const formatSize = (bytes: number) =>
  bytes < 1024 ? `${bytes} o` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} Ko` : `${(bytes / 1024 / 1024).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Mo`;
