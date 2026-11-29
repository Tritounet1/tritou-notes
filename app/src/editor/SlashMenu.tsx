import { Extension, type Editor, type Range } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import { ReactRenderer } from "@tiptap/react";
import Suggestion, { type SuggestionKeyDownProps, type SuggestionProps } from "@tiptap/suggestion";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { loadPages, matchPages } from "../components/ai/pageMentions";
import { filterSlashCommands, type SlashActions, type SlashCommand } from "./slashCommands";

// "/" opens a menu of blocks at the caret, filtered by what is typed after it.

interface SlashMenuOptions {
  /** Read at each use, so the page can change its handlers and permissions freely. */
  getContext: () => { actions: SlashActions; can: (permission: "useAiChatBot") => boolean };
}

interface MenuHandle {
  onKeyDown: (props: SuggestionKeyDownProps) => boolean;
}

interface MenuProps {
  items: SlashCommand[];
  command: (item: SlashCommand) => void;
}

const SlashMenuList = forwardRef<MenuHandle, MenuProps>(({ items, command }, ref) => {
  const [selected, setSelected] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  // A new filter starts from the first match (state adjusted while rendering, not in an effect).
  const [shownItems, setShownItems] = useState(items);
  if (shownItems !== items) {
    setShownItems(items);
    setSelected(0);
  }

  useEffect(() => {
    list.current?.querySelector(`[data-index="${selected}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }) => {
      if (!items.length) return false;
      if (event.key === "ArrowDown") {
        setSelected((index) => (index + 1) % items.length);
        return true;
      }
      if (event.key === "ArrowUp") {
        setSelected((index) => (index - 1 + items.length) % items.length);
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        command(items[selected]);
        return true;
      }
      return false;
    },
  }));

  if (!items.length) return null;
  return (
    <div
      ref={list}
      role="listbox"
      aria-label="Commandes"
      className="max-h-80 w-72 overflow-y-auto rounded-[14px] bg-paper p-1.5 leading-[1.3] shadow-[0_18px_50px_-12px_rgba(28,27,25,0.35),0_0_0_1px_var(--color-line-strong)]"
    >
      {items.map((item, index) => {
        const heading = index === 0 || items[index - 1].group !== item.group ? item.group : null;
        return (
          <div key={item.id}>
            {heading && <p className="eyebrow px-2.5 pt-1.5 pb-1">{heading}</p>}
            <button
              type="button"
              role="option"
              data-index={index}
              aria-selected={index === selected}
              onMouseDown={(event) => {
                event.preventDefault();
                command(item);
              }}
              onMouseEnter={() => setSelected(index)}
              className={`flex w-full cursor-pointer items-center gap-3 rounded-[10px] px-2 py-1.5 text-left transition ${index === selected ? "bg-indigo-tint" : "hover:bg-paper-soft"}`}
            >
              <span aria-hidden="true" className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[9px] border border-line bg-chip font-mono text-[13px] font-semibold text-ink-2">
                {item.glyph}
              </span>
              <span className="flex min-w-0 flex-col gap-px">
                <span className="text-sm font-medium text-ink">{item.label}</span>
                <span className="truncate text-xs text-muted">{item.description}</span>
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
});
SlashMenuList.displayName = "SlashMenuList";

/** Places the menu under the caret, or above it near the bottom of the window. */
const place = (element: HTMLElement, rect: DOMRect | null | undefined) => {
  if (!rect) return;
  const height = element.offsetHeight || 320;
  const below = rect.bottom + 6 + height < window.innerHeight;
  element.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 296))}px`;
  element.style.top = `${below ? rect.bottom + 6 : Math.max(8, rect.top - height - 6)}px`;
};

/** The floating list shared by the "/" and "@" menus. */
const menuRenderer = () => {
  let renderer: ReactRenderer<MenuHandle, MenuProps> | null = null;
  // Escape hides the menu until the "/" is typed again.
  let dismissed = false;
  const container = document.createElement("div");
  container.style.position = "fixed";
  container.style.zIndex = "60";
  return {
    onStart: (props: SuggestionProps<SlashCommand>) => {
      dismissed = false;
      renderer = new ReactRenderer(SlashMenuList, { props: { items: props.items, command: props.command }, editor: props.editor });
      container.appendChild(renderer.element);
      document.body.appendChild(container);
      requestAnimationFrame(() => place(container, props.clientRect?.()));
    },
    onUpdate: (props: SuggestionProps<SlashCommand>) => {
      if (dismissed) return;
      renderer?.updateProps({ items: props.items, command: props.command });
      requestAnimationFrame(() => place(container, props.clientRect?.()));
    },
    onKeyDown: (props: SuggestionKeyDownProps) => {
      if (dismissed) return false;
      if (props.event.key === "Escape") {
dismissed = true;
container.remove();
return true;
      }
      return renderer?.ref?.onKeyDown(props) ?? false;
    },
    onExit: () => {
      container.remove();
      renderer?.destroy();
      renderer = null;
    },
  };
};

export const SlashMenu = Extension.create<SlashMenuOptions>({
  name: "slashMenu",

  addOptions() {
    return { getContext: () => ({ actions: { open: () => {} }, can: () => false }) };
  },

  addProseMirrorPlugins() {
    const { getContext } = this.options;
    return [
      Suggestion<SlashCommand>({
        editor: this.editor,
        pluginKey: new PluginKey("slashMenu"),
        char: "/",
        // Not inside code; anywhere else after a space or at the start of a block.
        allow: ({ state, range }) => !state.doc.resolve(range.from).parent.type.spec.code,
        items: ({ query }) => filterSlashCommands(query, getContext().can),
        command: ({ editor, range, props }: { editor: Editor; range: Range; props: SlashCommand }) => props.run(editor, range, getContext().actions),
        render: menuRenderer,
      }),
    ];
  },
});

const TYPE_LABEL: Record<string, string> = { TEXT: "Page", EXCEL: "Tableur", TODO: "To-do" };

/**
 * "@" in a text page: mention another page. The mention is stored as a Markdown link to it
 * ([Titre](/document/12)), readable everywhere; pages that mention a page list as its backlinks.
 */
export const PageMentionMenu = Extension.create({
  name: "pageMentionMenu",

  addProseMirrorPlugins() {
    return [
      Suggestion<SlashCommand>({
        editor: this.editor,
        pluginKey: new PluginKey("pageMentionMenu"),
        char: "@",
        allow: ({ state, range }) => !state.doc.resolve(range.from).parent.type.spec.code,
        items: async ({ query }) =>
          matchPages(await loadPages(), query, []).map((page) => ({
            id: `page-${page.id}`,
            label: page.title || "Sans titre",
            description: TYPE_LABEL[page.type] ?? "Page",
            glyph: "¶",
            group: "Pages",
            keywords: [],
            run: (editor: Editor, range: Range) =>
              editor
                .chain()
                .focus()
                .deleteRange(range)
                .insertContent([
                  { type: "text", text: page.title || "Sans titre", marks: [{ type: "link", attrs: { href: `/document/${page.id}` } }] },
                  { type: "text", text: " " },
                ])
                .run(),
          })),
        command: ({ editor, range, props }: { editor: Editor; range: Range; props: SlashCommand }) => props.run(editor, range, { open: () => {} }),
        render: menuRenderer,
      }),
    ];
  },
});
