import { createContext, useContext, useMemo, useState } from "react";
import { HistoryChart, Sparkline } from "./HistoryChart";
import type { DisplayBlock, DisplayTone, SchedulerDisplay, SchedulerSource } from "../types/schedulerDisplay";
import {
  blockText,
  formatDate,
  formatPrice,
  groupItems,
  imageUrl,
  safeUrl,
  seriesOf,
  tagsOf,
  valueAt,
  type DisplayItem,
  type Series,
} from "../utils/schedulerDisplay";

/** History of the trend blocks' fields: field → item key → points. */
const TrendContext = createContext<Map<string, Map<string, Series["points"]>>>(new Map());

// Renders a scheduler's results with its display configuration (see utils/schedulerDisplay).
// Everything scraped is rendered as text; links and images only accept http(s) URLs.

const PAGE_SIZE = 24;

const TONE_PILL: Record<DisplayTone, string> = {
  neutral: "bg-chip text-ink-2",
  indigo: "bg-indigo-tint text-indigo-ink",
  neon: "bg-neon-tint text-neon-ink",
  coral: "bg-coral-tint text-coral-ink",
  danger: "bg-danger-tint text-danger-ink",
};

const TONE_TEXT: Record<DisplayTone, string> = {
  neutral: "text-ink",
  indigo: "text-indigo-ink",
  neon: "text-neon-ink",
  coral: "text-coral-ink",
  danger: "text-danger-ink",
};

const CLAMP: Record<number, string> = { 1: "line-clamp-1", 2: "line-clamp-2", 3: "line-clamp-3", 4: "line-clamp-4", 5: "line-clamp-5", 6: "line-clamp-6" };

const ASPECT: Record<NonNullable<DisplayBlock["aspect"]>, string> = { square: "aspect-square", landscape: "aspect-[4/3]", portrait: "aspect-[3/4]" };

// Container queries: the block is as wide as the page column, not the window.
const COLUMNS: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-1 @sm:grid-cols-2",
  3: "grid-cols-1 @sm:grid-cols-2 @xl:grid-cols-3",
  4: "grid-cols-2 @xl:grid-cols-3 @2xl:grid-cols-4",
};

const hostOf = (url: string) => {
  try {
    const { hostname, pathname } = new URL(url);
    return `${hostname.replace(/^www\./, "")}${pathname === "/" ? "" : pathname}`;
  } catch {
    return url;
  }
};

const linkOf = (block: DisplayBlock, item: DisplayItem) => (block.link ? safeUrl(valueAt(item, block.link), item._url) : null);

const ExternalLink = ({ href, className, children }: { href: string; className?: string; children: React.ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer nofollow" className={className}>
    {children}
  </a>
);

/** A scraped image: lazy, without referrer (hotlink checks), hidden when it fails to load. */
const ScrapedImage = ({ src, className }: { src: string; className: string }) => {
  const [failed, setFailed] = useState(false);
  if (failed) return <div aria-hidden="true" className={`${className} bg-chip`} />;
  return <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className={`${className} bg-chip object-cover`} />;
};

/** One block of one item; `onDark` for text laid over an image (gallery). */
const BlockView = ({ block, item, onDark = false }: { block: DisplayBlock; item: DisplayItem; onDark?: boolean }) => {
  const value = block.field ? valueAt(item, block.field) : undefined;
  const tone = block.tone ?? "neutral";

  switch (block.type) {
    case "image": {
      const src = imageUrl(value, item._url);
      if (!src) return null;
      const image = <ScrapedImage src={src} className={`block w-full rounded-[10px] ${ASPECT[block.aspect ?? "landscape"]}`} />;
      const href = linkOf(block, item);
      return href ? <ExternalLink href={href} className="block transition hover:opacity-90">{image}</ExternalLink> : image;
    }
    case "title": {
      const text = blockText(block, item);
      if (!text) return null;
      const href = linkOf(block, item);
      const className = `text-[15px] font-semibold leading-snug line-clamp-3 ${onDark ? "text-white" : "text-ink"}`;
      return href ? (
        <ExternalLink href={href} className={`${className} hover:underline`}>{text}</ExternalLink>
      ) : (
        <h3 className={className}>{text}</h3>
      );
    }
    case "text": {
      const text = blockText(block, item);
      if (!text) return null;
      return (
        <p className={`text-[13px] leading-relaxed ${block.lines ? CLAMP[block.lines] : ""} ${onDark ? "text-white/85" : "text-ink-2"}`}>
          {block.label && <span className={onDark ? "text-white/60" : "text-muted"}>{block.label} : </span>}
          {text}
        </p>
      );
    }
    case "link": {
      const href = safeUrl(block.template ? blockText(block, item) : value, item._url);
      if (!href) return null;
      return (
        <ExternalLink href={href} className={`inline-flex items-center gap-1 text-[13px] font-semibold hover:underline ${onDark ? "text-white" : "text-indigo-ink"}`}>
          {block.label || "Ouvrir"} <span aria-hidden="true">→</span>
        </ExternalLink>
      );
    }
    case "badge": {
      const text = blockText(block, item);
      if (!text) return null;
      return <span className={`pill max-w-full truncate ${TONE_PILL[tone]}`}>{block.label ? `${block.label} ${text}` : text}</span>;
    }
    case "price": {
      const text = block.template ? blockText(block, item) : formatPrice(value, block.currency);
      if (!text) return null;
      return (
        <p className={`text-[17px] font-semibold tracking-tight tabular-nums ${onDark ? "text-white" : TONE_TEXT[tone]}`}>
          {block.label && <span className={`mr-1 text-xs font-normal ${onDark ? "text-white/60" : "text-muted"}`}>{block.label}</span>}
          {text}
        </p>
      );
    }
    case "date": {
      const text = block.template ? blockText(block, item) : formatDate(value);
      if (!text) return null;
      return (
        <span className={`font-mono text-[11px] ${onDark ? "text-white/70" : "text-muted"}`}>
          {block.label ? `${block.label} ${text}` : text}
        </span>
      );
    }
    case "trend": {
      return <TrendView field={block.field ?? ""} itemKey={item._key ?? ""} label={block.label} />;
    }
    case "tags": {
      const tags = tagsOf(value);
      if (!tags.length) return null;
      return (
        <div className="flex flex-wrap gap-1">
          {tags.map((tag, index) => (
            <span key={index} className={`pill ${onDark ? "bg-white/15 text-white" : TONE_PILL[tone]}`}>{tag}</span>
          ))}
        </div>
      );
    }
    default:
      return null;
  }
};

const TrendView = ({ field, itemKey, label }: { field: string; itemKey: string; label?: string }) => {
  const points = useContext(TrendContext).get(field)?.get(itemKey);
  return points ? <Sparkline points={points} label={label ?? field} /> : null;
};

const Card = ({ blocks, item }: { blocks: DisplayBlock[]; item: DisplayItem }) => (
  <article className="card flex flex-col gap-2 overflow-hidden p-2 pb-3">
    {blocks.map((block, index) =>
      block.type === "image" ? (
        <BlockView key={index} block={block} item={item} />
      ) : (
        <div key={index} className="px-2 empty:hidden">
          <BlockView block={block} item={item} />
        </div>
      ),
    )}
  </article>
);

/** Image tile with the other blocks over a gradient (cards when there is no image). */
const Tile = ({ blocks, item }: { blocks: DisplayBlock[]; item: DisplayItem }) => {
  const imageBlock = blocks.find((block) => block.type === "image");
  const src = imageBlock?.field ? imageUrl(valueAt(item, imageBlock.field), item._url) : null;
  if (!imageBlock || !src) return <Card blocks={blocks.filter((block) => block !== imageBlock)} item={item} />;
  const href = linkOf(imageBlock, item);
  const rest = blocks.filter((block) => block !== imageBlock);
  return (
    <article className={`group relative overflow-hidden rounded-2xl bg-ink ${ASPECT[imageBlock.aspect ?? "square"]}`}>
      <ScrapedImage src={src} className="absolute inset-0 h-full w-full transition duration-300 group-hover:scale-[1.03]" />
      {href && <ExternalLink href={href} className="absolute inset-0"><span className="sr-only">Ouvrir</span></ExternalLink>}
      {rest.length > 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-1 bg-gradient-to-t from-black/85 via-black/55 to-transparent p-3 pt-10 [&_a]:pointer-events-auto">
          {rest.map((block, index) => (
            <BlockView key={index} block={block} item={item} onDark />
          ))}
        </div>
      )}
    </article>
  );
};

const SIDE_TYPES = new Set<DisplayBlock["type"]>(["price", "badge", "date"]);

const Row = ({ blocks, item }: { blocks: DisplayBlock[]; item: DisplayItem }) => {
  const imageBlock = blocks.find((block) => block.type === "image");
  const main = blocks.filter((block) => block !== imageBlock && !SIDE_TYPES.has(block.type));
  const side = blocks.filter((block) => SIDE_TYPES.has(block.type));
  return (
    <li className="flex items-start gap-3 px-3.5 py-3">
      {imageBlock && (
        <div className="w-16 shrink-0 @lg:w-20">
          <BlockView block={{ ...imageBlock, aspect: imageBlock.aspect ?? "square" }} item={item} />
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {main.map((block, index) => (
          <BlockView key={index} block={block} item={item} />
        ))}
      </div>
      {side.length > 0 && (
        <div className="flex shrink-0 flex-col items-end gap-1 text-right">
          {side.map((block, index) => (
            <BlockView key={index} block={block} item={item} />
          ))}
        </div>
      )}
    </li>
  );
};

const Table = ({ blocks, items }: { blocks: DisplayBlock[]; items: DisplayItem[] }) => (
  <div className="overflow-x-auto">
    <table className="w-full min-w-[460px] border-collapse text-left">
      <thead>
        <tr>
          {blocks.map((block, index) => (
            <th key={index} scope="col" className="px-3.5 py-2 text-xs font-medium text-muted">
              {block.label ?? (block.type === "image" ? "" : block.field ?? "")}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {items.map((item, row) => (
          <tr key={row} className="border-t border-line-soft align-middle">
            {blocks.map((block, index) => (
              <td key={index} className={`px-3.5 py-2 ${block.type === "image" ? "w-16" : ""}`}>
                <BlockView
                  block={block.type === "image" ? { ...block, aspect: "square" } : { ...block, label: undefined }}
                  item={item}
                />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

const Items = ({ display, items }: { display: SchedulerDisplay; items: DisplayItem[] }) => {
  const { blocks, layout } = display;
  if (layout === "table") return <Table blocks={blocks} items={items} />;
  if (layout === "list") {
    return (
      <ul className="divide-y divide-line-soft">
        {items.map((item, index) => (
          <Row key={index} blocks={blocks} item={item} />
        ))}
      </ul>
    );
  }
  const columns = COLUMNS[display.columns ?? (layout === "gallery" ? 4 : 3)] ?? COLUMNS[3];
  return (
    <div className={`grid gap-3 p-3.5 ${columns}`}>
      {items.map((item, index) => (layout === "gallery" ? <Tile key={index} blocks={blocks} item={item} /> : <Card key={index} blocks={blocks} item={item} />))}
    </div>
  );
};

/** One group of items, shown by pages of PAGE_SIZE up to the display's limit. */
const Group = ({ display, url, items }: { display: SchedulerDisplay; url: string; items: DisplayItem[] }) => {
  const [shown, setShown] = useState(PAGE_SIZE);
  const max = Math.min(items.length, display.limit ?? Infinity);
  const visible = items.slice(0, Math.min(shown, max));
  return (
    <section>
      {url && (
        <header className="flex items-center justify-between gap-2 border-b border-line-soft bg-paper-soft px-3.5 py-2">
          <ExternalLink href={safeUrl(url, url) ?? "#"} className="truncate font-mono text-[11px] text-ink-2 hover:underline">{hostOf(url)}</ExternalLink>
          <span className="shrink-0 text-[11px] text-muted">{items.length} élément{items.length > 1 ? "s" : ""}</span>
        </header>
      )}
      {visible.length > 0 ? <Items display={display} items={visible} /> : <p className="px-3.5 py-3 text-muted">Aucun élément.</p>}
      {visible.length < max && (
        <div className="flex justify-center pb-3.5">
          <button type="button" onClick={() => setShown((count) => count + PAGE_SIZE)} className="btn-secondary text-xs">
            Afficher plus ({max - visible.length})
          </button>
        </div>
      )}
    </section>
  );
};

interface SchedulerDisplayRendererProps {
  display: SchedulerDisplay;
  sources: SchedulerSource[];
}

export const SchedulerDisplayRenderer = ({ display, sources }: SchedulerDisplayRendererProps) => {
  const trends = useMemo(() => {
    const fields = display.blocks.filter((block) => block.type === "trend" && block.field).map((block) => block.field!);
    return new Map(fields.map((field) => [field, new Map(seriesOf(sources, field).map((series) => [series.key, series.points]))]));
  }, [display, sources]);
  if (display.layout === "chart" && display.chart) {
    return <HistoryChart series={seriesOf(sources, display.chart.field)} label={display.chart.label ?? display.chart.field} />;
  }
  const groups = groupItems(sources, display);
  if (groups.every((group) => group.items.length === 0)) {
    return <p className="px-3.5 py-4 text-muted">Aucun élément à afficher{display.items ? ` (chemin « ${display.items} » vide ?)` : ""}.</p>;
  }
  return (
    <TrendContext.Provider value={trends}>
      <div className="@container">
        {groups.map((group, index) => (
          <Group key={group.url || index} display={display} url={group.url} items={group.items} />
        ))}
      </div>
    </TrendContext.Provider>
  );
};
