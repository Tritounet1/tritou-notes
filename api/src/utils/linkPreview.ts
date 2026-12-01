import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import * as cheerio from "cheerio";

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [
  ["::", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64],
  ["2001::", 32], ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) blocked.addSubnet(network, prefix, "ipv6");
blocked.addAddress("::1", "ipv6");

/** The 8 groups of an IPv6 address (with "::" and a dotted IPv4 tail expanded). */
const ipv6Groups = (address: string): number[] | null => {
  let text = address.toLowerCase().split("%")[0];
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted[1].split(".").map(Number);
    text = text.slice(0, -dotted[1].length) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = text.split("::");
  const left = head ? head.split(":") : [];
  const right = tail === undefined ? [] : tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...new Array(8 - left.length - right.length).fill("0"), ...right];
  return groups.length === 8 ? groups.map((group) => parseInt(group, 16)) : null;
};

/**
 * An IPv4 address carried by an IPv6 one: NAT64 (64:ff9b::/96, what DNS64 networks return for
 * IPv4-only sites) or IPv4-mapped (::ffff:0:0/96). Checked as IPv4, so a NAT64 network can
 * reach public sites but 64:ff9b::10.0.0.1 or ::ffff:127.0.0.1 stay blocked.
 */
const embeddedIpv4 = (address: string) => {
  const groups = ipv6Groups(address);
  if (!groups) return null;
  const nat64 = groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((group) => group === 0);
  const mapped = groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
  if (!nat64 && !mapped) return null;
  return [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff].join(".");
};

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 6) {
    const ipv4 = embeddedIpv4(address);
    if (ipv4) return !blocked.check(ipv4, "ipv4");
  }
  return family !== 0 && !blocked.check(address, family === 4 ? "ipv4" : "ipv6");
}

export function parsePublicUrl(input: string): URL {
  const url = new URL(input);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (input.length > 2048 || !["http:", "https:"].includes(url.protocol) || url.username || url.password || (url.port && !["80", "443"].includes(url.port)) || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || (isIP(host) && !isPublicAddress(host))) {
    throw new Error("Seuls les liens HTTP ou HTTPS publics sont acceptés.");
  }
  return url;
}

export async function fetchPublicPage(input: string, signal: AbortSignal, redirects = 0, maxBytes = 512 * 1024): Promise<{ url: string; body: string; contentType: string; data: Buffer; truncated: boolean }> {
  const url = parsePublicUrl(input);
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = await lookup(hostname, { all: true });
  if (!addresses.length || addresses.some(item => !isPublicAddress(item.address))) throw new Error("Adresse non publique.");
  signal.throwIfAborted();
  const resolved = addresses[0];
  return new Promise((resolve, reject) => {
    // Pin the verified DNS result for the connection, including every redirect.
    const transport = url.protocol === "https:" ? https : http;
    const request = transport.get(url, {
      signal,
      lookup: (_hostname, options, callback) => options.all ? callback(null, [resolved]) : callback(null, resolved.address, resolved.family),
      headers: { "User-Agent": "Mozilla/5.0 (compatible; TritouNotes-LinkPreview/1.0)", Accept: "text/html,application/json" },
    }, response => {
      const status = response.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
        response.resume();
        if (redirects >= 3) return reject(new Error("Trop de redirections."));
        try {
          void fetchPublicPage(new URL(response.headers.location, url).href, signal, redirects + 1, maxBytes).then(resolve, reject);
        } catch (error) { reject(error); }
        return;
      }
      if (status < 200 || status >= 300) { response.resume(); reject(new Error("Page indisponible.")); return; }
      const chunks: Buffer[] = [];
      let size = 0;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        const data = Buffer.concat(chunks);
        // `data`: the raw bytes (images); `truncated`: the response was longer than maxBytes.
        resolve({ url: url.href, body: data.toString("utf8"), contentType: response.headers["content-type"] || "", data, truncated: size > maxBytes });
      };
      response.on("data", (chunk: Buffer) => {
        if (done) return;
        // Big pages are read up to maxBytes (512 KB): their <head> (title, Open Graph tags) comes first.
        const room = maxBytes - size;
        chunks.push(chunk.length > room ? chunk.subarray(0, room) : chunk);
        size += chunk.length;
        if (size >= maxBytes) {
          finish();
          response.destroy();
        }
      });
      response.on("error", (error) => !done && reject(error));
      response.on("end", finish);
    });
    request.on("error", reject);
  });
}

function safeImage(value: string | undefined, base: string): string | undefined {
  if (!value) return;
  try { return parsePublicUrl(new URL(value, base).href).href; } catch { return; }
}

export function extractLinkMetadata(html: string, url: string) {
  const $ = cheerio.load(html);
  const meta = (key: string) => $(`meta[property="${key}"], meta[name="${key}"]`).first().attr("content")?.trim();
  return {
    title: (meta("og:title") || meta("twitter:title") || $("title").first().text().trim() || new URL(url).hostname).slice(0, 300),
    description: (meta("og:description") || meta("twitter:description") || meta("description") || "").slice(0, 600),
    image: safeImage(meta("og:image") || meta("twitter:image"), url),
    siteName: (meta("og:site_name") || new URL(url).hostname).slice(0, 100),
  };
}

/**
 * A YouTube channel's avatar (small), read from its page: the image URL sits deep in the HTML,
 * so up to 1.5 MB is read. Undefined when it cannot be found.
 */
export async function youtubeChannelAvatar(channelUrl: string, signal: AbortSignal) {
  try {
    const url = parsePublicUrl(channelUrl);
    if (!["www.youtube.com", "youtube.com", "m.youtube.com"].includes(url.hostname)) return undefined;
    const page = await fetchPublicPage(url.href, signal, 0, 1536 * 1024);
    const match = /https:\/\/yt3\.(?:googleusercontent|ggpht)\.com\/[\w/-]+(?:=s\d+[\w-]*)?/.exec(page.body);
    return match ? match[0].replace(/=s\d+[\w-]*$/, "") + "=s88-c-k-c0x00ffffff-no-rj" : undefined;
  } catch {
    return undefined;
  }
}

export async function getLinkPreview(input: string) {
  const url = parsePublicUrl(input);
  const signal = AbortSignal.timeout(8000);
  if (["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"].includes(url.hostname)) {
    const oembed = new URL("https://www.youtube.com/oembed");
    oembed.searchParams.set("url", url.href);
    oembed.searchParams.set("format", "json");
    const response = await fetchPublicPage(oembed.href, signal);
    const data = JSON.parse(response.body);
    const author = String(data.author_name || "").slice(0, 200);
    return {
      title: String(data.title || "Vidéo YouTube").slice(0, 300),
      description: author,
      image: safeImage(data.thumbnail_url, url.href),
      siteName: "YouTube",
      ...(author && { author }),
      ...(typeof data.author_url === "string" && { authorImage: await youtubeChannelAvatar(data.author_url, signal) }),
    };
  }
  const response = await fetchPublicPage(url.href, signal);
  if (!response.contentType.includes("text/html")) throw new Error("Cette page ne fournit pas d’aperçu HTML.");
  return extractLinkMetadata(response.body, response.url);
}
