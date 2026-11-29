// Page covers: preset patterns / gradients (classes cover-<id> in index.css) or an https image.

export const COVERS: { id: string; label: string }[] = [
  { id: "dots", label: "Points" },
  { id: "stripes", label: "Rayures" },
  { id: "grid", label: "Grille" },
  { id: "ink", label: "Encre" },
  { id: "ink-neon", label: "Néon" },
  { id: "sunset", label: "Coucher de soleil" },
  { id: "ocean", label: "Océan" },
  { id: "forest", label: "Forêt" },
  { id: "dusk", label: "Crépuscule" },
  { id: "sand", label: "Sable" },
];

/** CSS class (preset) or inline style (image) of a cover value. */
export const coverStyle = (cover: string | null | undefined, fallbackClass: string) =>
  !cover
    ? { className: fallbackClass, style: undefined }
    : cover.startsWith("https://")
      ? { className: "bg-chip bg-cover bg-center", style: { backgroundImage: `url("${cover.replace(/"/g, "%22")}")` } }
      : { className: `cover-${cover}`, style: undefined };

