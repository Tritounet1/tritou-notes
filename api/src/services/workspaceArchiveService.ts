import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { strToU8, unzipSync, zipSync, strFromU8, type Zippable } from "fflate";
import { prisma } from "../config/prismaClient";
import type { DocumentType } from "../generated/prisma/client";
import { toCsv } from "../utils/csv";
import { parseDatabase } from "../utils/database";
import { filePath, FILE_ID_PATTERN, MAX_FILE_SIZE, storeFile } from "../utils/documentFileStorage";
import { IMAGE_ID_PATTERN, imagePath, prepareImage, removeDocumentImages, storeImage } from "../utils/documentImageStorage";
import { httpError } from "../utils/httpError";
import { todosOf } from "../utils/todos";
import { ACTIVE } from "./documentService";

// The whole workspace as a .zip, and back:
// - manifest.json: folders, pages (tree, type, icon, cover…), their images and attached files;
// - content/<id>.txt: each page's exact stored content (what the import reads: lossless);
// - pages/…: the same pages readable anywhere (Markdown, checklists, CSV), in the folder and
//   sub-page tree;
// - assets/images/<id>.webp, assets/files/<id>: images and attachments.
// The import creates new folders and pages (never reusing the archive's ids), rewrites the links
// between pages and the image / file blocks, re-encodes images, all in one transaction.

export const WORKSPACE_FORMAT = "tritou-notes-workspace";
export const MAX_ARCHIVE_SIZE = 300 * 1024 * 1024;
const MAX_UNZIPPED = 1024 * 1024 * 1024;
const MAX_ENTRIES = 20_000;
const MAX_PAGES = 5000;
const MAX_FOLDERS = 1000;
const MAX_CONTENT = 10 * 1024 * 1024;
const TYPES: DocumentType[] = ["TEXT", "EXCEL", "TODO", "DATABASE"];

interface ManifestAsset {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  path: string;
  width?: number;
  height?: number;
}

interface ManifestDocument {
  id: number;
  title: string;
  type: DocumentType;
  icon: string | null;
  cover: string | null;
  public: boolean;
  parentId: number | null;
  folderId: number | null;
  position?: number;
  created_at: string;
  content: string;
  readable: string;
  images: ManifestAsset[];
  files: ManifestAsset[];
}

interface Manifest {
  format: typeof WORKSPACE_FORMAT;
  version: 1;
  exported_at: string;
  folders: { id: number; name: string; parentId: number | null }[];
  documents: ManifestDocument[];
}

// ---- Export ----

/** A file or folder name valid everywhere (Windows included). */
const safeName = (name: string) =>
  name
    .replace(/[\\/:*?"<>|\p{Cc}]/gu, "_")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 80) || "Sans titre";

/** "Nom", "Nom (2)"… unique within a directory (case-insensitive). */
const uniqueIn = (taken: Set<string>, name: string) => {
  let candidate = name;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${name} (${n})`;
  taken.add(candidate.toLowerCase());
  return candidate;
};

const EXTENSIONS: Record<DocumentType, string> = { TEXT: "md", TODO: "md", EXCEL: "csv", DATABASE: "csv" };

const decodeBlock = (encoded: string) => {
  try {
    const value = JSON.parse(decodeURIComponent(encoded));
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** A page readable outside the app: Markdown (images and files as relative links), a checklist, or CSV. */
export const readablePage = (doc: { title: string; type: DocumentType; text: string }, assetsPrefix: string) => {
  if (doc.type === "TODO") {
    const todos = todosOf(doc.text);
    const lines = todos
      .filter((todo) => !todo.parentId)
      .flatMap((todo) => [todo, ...todos.filter((child) => child.parentId === todo.id)])
      .map((todo) => `${todo.parentId ? "  " : ""}- [${todo.completed ? "x" : " "}] ${todo.title || "Sans titre"}${todo.due ? ` (échéance ${todo.due.replace("T", " ")})` : ""}`);
    return `# ${doc.title}\n\n${lines.join("\n")}\n`;
  }
  if (doc.type === "DATABASE") {
    const data = parseDatabase(doc.text);
    return toCsv([data.columns.map((column) => column.name), ...data.rows.map((row) => data.columns.map((column) => (row.cells[column.id] === true ? "oui" : row.cells[column.id] === false ? "" : row.cells[column.id])))]);
  }
  if (doc.type === "EXCEL") {
    let cells: Record<string, { value?: unknown; formula?: unknown }> = {};
    try {
      cells = JSON.parse(doc.text || "{}");
    } catch {
      // An unreadable sheet exports empty.
    }
    const grid: unknown[][] = [];
    for (const [ref, cell] of Object.entries(cells)) {
      const match = /^([A-Z])(\d+)$/.exec(ref);
      if (!match || !cell || typeof cell !== "object") continue;
      const [col, row] = [match[1].charCodeAt(0) - 65, Number(match[2]) - 1];
      (grid[row] ??= [])[col] = typeof cell.formula === "string" && cell.formula ? cell.formula : cell.value;
    }
    const width = Math.max(0, ...grid.map((row) => row?.length ?? 0));
    return grid.length ? toCsv(Array.from(grid, (row) => Array.from({ length: width }, (_, index) => row?.[index] ?? ""))) : "";
  }
  const text = doc.text
    .replace(/^::image\[([^\]\r\n]*)\]::[ \t]*$/gm, (line, encoded: string) => {
      const image = decodeBlock(encoded);
      return image && typeof image.id === "string" ? `![${String(image.alt ?? image.caption ?? "")}](${assetsPrefix}assets/images/${image.id}.webp)` : line;
    })
    .replace(/^::file\[([^\]\r\n]*)\]::[ \t]*$/gm, (line, encoded: string) => {
      const file = decodeBlock(encoded);
      return file && typeof file.id === "string" ? `[📎 ${String(file.name ?? "fichier")}](${assetsPrefix}assets/files/${file.id})` : line;
    });
  return `# ${doc.title}\n\n${text}`;
};

const readOrNull = (path: string) => readFile(path).catch(() => null);

export const buildWorkspaceArchive = async () => {
  const [folders, documents] = await Promise.all([
    prisma.folder.findMany({ select: { id: true, name: true, parentId: true }, orderBy: { id: "asc" } }),
    prisma.document.findMany({
      where: ACTIVE,
      select: {
        id: true, title: true, type: true, text: true, icon: true, cover: true, public: true, parentId: true, folderId: true, position: true, created_at: true,
        images: { select: { id: true, filename: true, mimeType: true, size: true, width: true, height: true } },
        files: { select: { id: true, filename: true, mimeType: true, size: true } },
      },
      orderBy: { id: "asc" },
    }),
  ]);
  const zip: Zippable = {};
  const pageIds = new Set(documents.map((doc) => doc.id));
  const folderIds = new Set(folders.map((folder) => folder.id));

  // Readable tree: folders as directories, a page's sub-pages in a directory named after it.
  const taken = new Map<string, Set<string>>();
  const takenIn = (dir: string) => taken.get(dir) ?? taken.set(dir, new Set()).get(dir)!;
  const folderDirs = new Map<number, string>();
  const folderDir = (id: number, seen = new Set<number>()): string => {
    if (folderDirs.has(id)) return folderDirs.get(id)!;
    const folder = folders.find((item) => item.id === id)!;
    const parent = folder.parentId !== null && folderIds.has(folder.parentId) && !seen.has(folder.parentId) ? folderDir(folder.parentId, seen.add(id)) : "pages";
    const dir = `${parent}/${uniqueIn(takenIn(parent), safeName(folder.name))}`;
    folderDirs.set(id, dir);
    return dir;
  };
  const pageBase = new Map<number, string>();
  const baseOf = (doc: (typeof documents)[number], seen = new Set<number>()): string => {
    if (pageBase.has(doc.id)) return pageBase.get(doc.id)!;
    const parent = doc.parentId !== null && pageIds.has(doc.parentId) && !seen.has(doc.parentId) ? documents.find((item) => item.id === doc.parentId) : undefined;
    const dir = parent ? baseOf(parent, seen.add(doc.id)) : doc.folderId !== null && folderIds.has(doc.folderId) ? folderDir(doc.folderId) : "pages";
    const base = `${dir}/${uniqueIn(takenIn(dir), safeName(doc.title))}`;
    pageBase.set(doc.id, base);
    return base;
  };

  const manifest: Manifest = { format: WORKSPACE_FORMAT, version: 1, exported_at: new Date().toISOString(), folders, documents: [] };
  for (const doc of documents) {
    const base = baseOf(doc);
    const readable = `${base}.${EXTENSIONS[doc.type]}`;
    const prefix = "../".repeat(readable.split("/").length - 1);
    zip[`content/${doc.id}.txt`] = strToU8(doc.text);
    zip[readable] = strToU8(readablePage(doc, prefix));
    const images: ManifestAsset[] = [];
    for (const image of doc.images) {
      const data = await readOrNull(imagePath(doc.id, image.id));
      if (!data) continue;
      const path = `assets/images/${image.id}.webp`;
      zip[path] = [new Uint8Array(data), { level: 0 }];
      images.push({ ...image, path });
    }
    const files: ManifestAsset[] = [];
    for (const file of doc.files) {
      const data = await readOrNull(filePath(doc.id, file.id));
      if (!data) continue;
      const path = `assets/files/${file.id}`;
      zip[path] = new Uint8Array(data);
      files.push({ ...file, path });
    }
    manifest.documents.push({
      id: doc.id, title: doc.title, type: doc.type, icon: doc.icon, cover: doc.cover, public: doc.public,
      // A parent or folder outside the export (in the trash) leaves the page at the root.
      parentId: doc.parentId !== null && pageIds.has(doc.parentId) ? doc.parentId : null,
      folderId: doc.folderId !== null && folderIds.has(doc.folderId) ? doc.folderId : null,
      position: doc.position,
      created_at: doc.created_at.toISOString(),
      content: `content/${doc.id}.txt`,
      readable,
      images,
      files,
    });
  }
  zip["manifest.json"] = strToU8(JSON.stringify(manifest, null, 2));
  zip["LISEZMOI.txt"] = strToU8(
    "Export Tritou Notes.\n\n" +
      "pages/ : vos pages lisibles partout (Markdown, CSV), dans l’arborescence des dossiers et sous-pages.\n" +
      "manifest.json, content/ et assets/ : de quoi réimporter l’espace sans perte (Importer → ce fichier .zip).\n",
  );
  return { data: zipSync(zip, { level: 6 }), pages: documents.length };
};

// ---- Import ----

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const positiveInt = (value: unknown) => Number.isSafeInteger(value) && (value as number) > 0;
const optionalString = (value: unknown, max: number) => (value === null || value === undefined ? null : typeof value === "string" && value.length <= max ? value : undefined);

/** True when a zip looks like a workspace export (has a manifest of the right format). */
export const isWorkspaceArchive = (entries: Record<string, Uint8Array>) => {
  if (!entries["manifest.json"]) return false;
  try {
    return JSON.parse(strFromU8(entries["manifest.json"])).format === WORKSPACE_FORMAT;
  } catch {
    return false;
  }
};

const unzip = (archive: Uint8Array) => {
  let total = 0;
  let count = 0;
  try {
    return unzipSync(archive, {
      filter: (file) => {
        total += file.originalSize;
        count += 1;
        if (total > MAX_UNZIPPED || count > MAX_ENTRIES) throw httpError("Archive trop volumineuse une fois décompressée.", 413);
        return !file.name.endsWith("/");
      },
    });
  } catch (error) {
    if (error instanceof Error && "status" in error) throw error;
    throw httpError("Archive .zip illisible.");
  }
};

/** Parents before children; throws on a cycle or an unknown parent. */
const topological = <T extends { id: number; parentId: number | null }>(items: T[], what: string) => {
  const byId = new Map(items.map((item) => [item.id, item]));
  const order: T[] = [];
  const state = new Map<number, "visiting" | "done">();
  const visit = (item: T) => {
    if (state.get(item.id) === "done") return;
    if (state.get(item.id) === "visiting") throw httpError(`Arborescence ${what} invalide (boucle).`);
    state.set(item.id, "visiting");
    if (item.parentId !== null) {
      const parent = byId.get(item.parentId);
      if (!parent) throw httpError(`Arborescence ${what} invalide (parent ${item.parentId} absent).`);
      visit(parent);
    }
    state.set(item.id, "done");
    order.push(item);
  };
  items.forEach(visit);
  return order;
};

/** The manifest, checked strictly: shapes, sizes, references, paths present in the archive. */
const readManifest = (entries: Record<string, Uint8Array>): Manifest => {
  let raw: unknown;
  try {
    raw = JSON.parse(strFromU8(entries["manifest.json"]));
  } catch {
    throw httpError("manifest.json illisible.");
  }
  if (!isObject(raw) || raw.format !== WORKSPACE_FORMAT) throw httpError("Ce .zip n’est pas un export Tritou Notes.");
  if (raw.version !== 1) throw httpError(`Version d’export non prise en charge : ${String(raw.version)}.`);
  if (!Array.isArray(raw.folders) || !Array.isArray(raw.documents)) throw httpError("manifest.json incomplet.");
  if (raw.folders.length > MAX_FOLDERS || raw.documents.length > MAX_PAGES) throw httpError(`${MAX_PAGES} pages et ${MAX_FOLDERS} dossiers au maximum par import.`);
  if (!raw.documents.length) throw httpError("L’export ne contient aucune page.");

  const folderIds = new Set<number>();
  const folders = raw.folders.map((folder, index) => {
    const name = isObject(folder) ? optionalString(folder.name, 200) : undefined;
    if (!isObject(folder) || !positiveInt(folder.id) || folderIds.has(folder.id as number) || !name || (folder.parentId !== null && folder.parentId !== undefined && !positiveInt(folder.parentId))) throw httpError(`Dossier ${index + 1} invalide.`);
    folderIds.add(folder.id as number);
    return { id: folder.id as number, name, parentId: (folder.parentId ?? null) as number | null };
  });

  const pageIds = new Set<number>();
  const assets = (list: unknown, kind: "image" | "file", at: string): ManifestAsset[] => {
    if (list === undefined) return [];
    if (!Array.isArray(list) || list.length > 500) throw httpError(`${at} : liste de ${kind === "image" ? "images" : "fichiers"} invalide.`);
    return list.map((asset) => {
      const pattern = kind === "image" ? IMAGE_ID_PATTERN : FILE_ID_PATTERN;
      if (!isObject(asset) || typeof asset.id !== "string" || !pattern.test(asset.id) || typeof asset.path !== "string" || !entries[asset.path]) throw httpError(`${at} : ${kind === "image" ? "image" : "fichier"} manquant ou invalide.`);
      const filename = optionalString(asset.filename, 255);
      const mimeType = optionalString(asset.mimeType, 120);
      if (!filename || !mimeType) throw httpError(`${at} : métadonnées de ${kind === "image" ? "l’image" : "fichier"} invalides.`);
      if (entries[asset.path].length > (kind === "image" ? 10 : 25) * 1024 * 1024) throw httpError(`${at} : ${filename} est trop volumineux.`);
      return { id: asset.id, filename, mimeType, size: entries[asset.path].length, path: asset.path };
    });
  };
  const documents = raw.documents.map((doc, index): ManifestDocument => {
    const at = `Page ${index + 1}`;
    if (!isObject(doc) || !positiveInt(doc.id) || pageIds.has(doc.id as number)) throw httpError(`${at} : identifiant invalide.`);
    pageIds.add(doc.id as number);
    const title = optionalString(doc.title, 500);
    if (title === undefined || title === null) throw httpError(`${at} : titre invalide.`);
    if (!TYPES.includes(doc.type as DocumentType)) throw httpError(`${at} : type invalide.`);
    const icon = optionalString(doc.icon, 64);
    const cover = optionalString(doc.cover, 2000);
    if (icon === undefined || cover === undefined) throw httpError(`${at} : icône ou couverture invalide.`);
    if (typeof doc.content !== "string" || !entries[doc.content]) throw httpError(`${at} : contenu manquant.`);
    if (entries[doc.content].length > MAX_CONTENT) throw httpError(`${at} : contenu trop volumineux.`);
    const parentId = doc.parentId ?? null;
    const folderId = doc.folderId ?? null;
    if ((parentId !== null && !positiveInt(parentId)) || (folderId !== null && !positiveInt(folderId))) throw httpError(`${at} : parent ou dossier invalide.`);
    return {
      id: doc.id as number, title, type: doc.type as DocumentType, icon, cover, public: doc.public === true,
      parentId: parentId as number | null,
      folderId: folderId !== null && folderIds.has(folderId as number) ? (folderId as number) : null,
      ...(Number.isSafeInteger(doc.position) && { position: doc.position as number }),
      created_at: typeof doc.created_at === "string" ? doc.created_at : new Date().toISOString(),
      content: doc.content,
      readable: "",
      images: assets(doc.images, "image", at),
      files: assets(doc.files, "file", at),
    };
  });
  // Folders whose parent is missing stay at the root; pages must form a valid tree.
  for (const folder of folders) if (folder.parentId !== null && !folderIds.has(folder.parentId)) folder.parentId = null;
  return { format: WORKSPACE_FORMAT, version: 1, exported_at: String(raw.exported_at ?? ""), folders: topological(folders, "des dossiers"), documents: topological(documents, "des pages") };
};

/** A page's content with the archive's page, image and file ids replaced by the new ones. */
export const rewriteContent = (text: string, pages: Map<number, number>, assets: Map<string, string>) =>
  text
    .replace(/^::page\[(\d+)\]::/gm, (block, id: string) => (pages.has(Number(id)) ? `::page[${pages.get(Number(id))}]::` : block))
    .replace(/\]\(\/document\/(\d+)/g, (link, id: string) => (pages.has(Number(id)) ? `](/document/${pages.get(Number(id))}` : link))
    .replace(/^::(image|file)\[([^\]\r\n]*)\]::/gm, (block, kind: string, encoded: string) => {
      const value = decodeBlock(encoded);
      if (!value || typeof value.id !== "string" || !assets.has(value.id)) return block;
      return `::${kind}[${encodeURIComponent(JSON.stringify({ ...value, id: assets.get(value.id) }))}]::`;
    });

export const importWorkspaceArchive = async (archive: Uint8Array, userId: number) => {
  const entries = unzip(archive);
  if (!isWorkspaceArchive(entries)) throw httpError("Ce .zip n’est pas un export Tritou Notes.");
  const manifest = readManifest(entries);

  // Images re-encoded (and so validated) before the transaction, which stays short.
  const assetIds = new Map<string, string>();
  const images = new Map<string, Awaited<ReturnType<typeof prepareImage>>>();
  for (const doc of manifest.documents) {
    for (const image of doc.images) {
      if (assetIds.has(image.id)) continue;
      images.set(image.id, await prepareImage(Buffer.from(entries[image.path])));
      assetIds.set(image.id, randomUUID());
    }
    for (const file of doc.files) {
      if (!assetIds.has(file.id)) assetIds.set(file.id, randomUUID());
      if (entries[file.path].length > MAX_FILE_SIZE) throw httpError(`${file.filename} dépasse 25 Mo.`, 413);
    }
  }

  const created: number[] = [];
  try {
    return await prisma.$transaction(
      async (tx) => {
        const folderIds = new Map<number, number>();
        for (const folder of manifest.folders) {
          const parentId = folder.parentId === null ? null : folderIds.get(folder.parentId)!;
          const row = await tx.folder.create({ data: { name: folder.name.trim().slice(0, 120) || "Dossier", ...(parentId !== null && { parentId }) }, select: { id: true } });
          folderIds.set(folder.id, row.id);
        }
        const pageIds = new Map<number, number>();
        for (const doc of manifest.documents) {
          const parentId = doc.parentId === null ? null : pageIds.get(doc.parentId)!;
          const folderId = parentId === null && doc.folderId !== null ? folderIds.get(doc.folderId)! : null;
          const row = await tx.document.create({
            data: { title: doc.title, type: doc.type, icon: doc.icon, cover: doc.cover, public: doc.public, parentId, folderId, position: doc.position ?? 0, authorId: userId, lastEditorId: userId },
            select: { id: true },
          });
          pageIds.set(doc.id, row.id);
          created.push(row.id);
        }
        for (const doc of manifest.documents) {
          const id = pageIds.get(doc.id)!;
          for (const image of doc.images) {
            const prepared = images.get(image.id)!;
            const newId = assetIds.get(image.id)!;
            await tx.documentImage.create({ data: { id: newId, documentId: id, filename: image.filename, mimeType: prepared.mimeType, size: prepared.data.length, width: prepared.width, height: prepared.height } });
            await storeImage(id, newId, prepared.data);
          }
          for (const file of doc.files) {
            const newId = assetIds.get(file.id)!;
            const data = Buffer.from(entries[file.path]);
            await tx.documentFile.create({ data: { id: newId, documentId: id, filename: file.filename, mimeType: file.mimeType, size: data.length } });
            await storeFile(id, newId, data);
          }
          const text = rewriteContent(strFromU8(entries[doc.content]), pageIds, assetIds);
          await tx.document.update({ where: { id }, data: { text } });
        }
        return { folders: folderIds.size, documents: pageIds.size, firstId: pageIds.get(manifest.documents[0].id)! };
      },
      { timeout: 300_000, maxWait: 10_000 },
    );
  } catch (error) {
    // The rows are rolled back: remove the files already written.
    await Promise.all(created.map((id) => removeDocumentImages(id).catch(() => undefined)));
    throw error;
  }
};
