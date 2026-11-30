export type LinkMode = "url" | "embed" | "preview";
export interface WebLink {
  id: string;
  url: string;
  mode: LinkMode;
  title?: string;
  description?: string;
  image?: string;
  siteName?: string;
  /** Author of the page (YouTube: the channel) and their picture. */
  author?: string;
  authorImage?: string;
}

export function isWebUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return value.length <= 2048 && !/[\s<>]/.test(value) && /^https?:$/.test(url.protocol) && !url.username && !url.password;
  } catch { return false; }
}

export function serializeWebLink(data: WebLink): string {
  return `::link[${encodeURIComponent(JSON.stringify(data))}]::`;
}

export function parseWebLink(source: string): WebLink | null {
  try {
    const data = JSON.parse(decodeURIComponent(source.slice(7, -3)));
    if (!data || typeof data.id !== "string" || typeof data.url !== "string" || !isWebUrl(data.url) || !["url", "embed", "preview"].includes(data.mode)) return null;
    const link: WebLink = { id: data.id, url: data.url, mode: data.mode };
    for (const key of ["title", "description", "image", "siteName", "author", "authorImage"] as const) {
      if (typeof data[key] === "string" && (!["image", "authorImage"].includes(key) || isWebUrl(data[key]))) link[key] = data[key];
    }
    return link;
  } catch { return null; }
}

export function youtubeVideo(url: string): { id: string; embed: string; image: string; images: string[] } | null {
  if (!isWebUrl(url)) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  let id: string | null = null;
  if (host === "youtu.be") id = parsed.pathname.split("/")[1];
  if (["youtube.com", "www.youtube.com", "m.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"].includes(host)) {
    if (parsed.pathname === "/watch") id = parsed.searchParams.get("v");
    else if (/^\/(shorts|embed|live)\//.test(parsed.pathname)) id = parsed.pathname.split("/")[2];
  }
  if (!id || !/^[\w-]{11}$/.test(id)) return null;
  const embed = new URL(`https://www.youtube-nocookie.com/embed/${id}`);
  const time = parsed.searchParams.get("t") ?? parsed.searchParams.get("start");
  if (time) {
    const match = time.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
    const seconds = /^\d+$/.test(time) ? Number(time) : match ? Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0) : 0;
    if (seconds > 0) embed.searchParams.set("start", String(seconds));
  }
  // Thumbnails, best first: maxres (1280×720, missing on some videos), sd (640×480), hq.
  const images = ["maxresdefault", "sddefault", "hqdefault"].map((name) => `https://i.ytimg.com/vi/${id}/${name}.jpg`);
  return { id, embed: embed.href, image: images[2], images };
}
