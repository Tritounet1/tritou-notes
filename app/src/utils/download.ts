import { apiFetch } from "../api";

/** The file name of a Content-Disposition header (filename="…"), or the fallback. */
export const dispositionFileName = (header: string | null, fallback: string) => /filename="([^"]+)"/.exec(header ?? "")?.[1] ?? fallback;

/** Saves a blob as a file. */
export const saveBlob = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

/** Downloads an API resource (session cookie, API on another origin) and saves it as a file. */
export const downloadFrom = async (path: string, fallback: string) => {
  const res = await apiFetch(path);
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? "Le téléchargement a échoué.");
  saveBlob(await res.blob(), dispositionFileName(res.headers.get("Content-Disposition"), fallback));
};
