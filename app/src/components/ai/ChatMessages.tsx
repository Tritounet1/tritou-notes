import { useState, type ReactNode } from "react";
import { ChatMarkdown } from "./ChatMarkdown";

// The bubbles of a conversation: user messages, assistant replies (with the actions taken by
// the tools) and the reply being streamed.

export interface ChatAction {
  summary: string;
  ok: boolean;
}

export interface DisplayMessage {
  id: number;
  role: "user" | "assistant";
  text: string;
  attachments: string[];
  actions: ChatAction[];
}

const Icon = ({ children, className = "h-4 w-4" }: { children: ReactNode; className?: string }) => (
  <svg aria-hidden="true" className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
);

const Avatar = () => (
  <span aria-hidden="true" className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] bg-ink text-neon">
    <Icon className="h-[15px] w-[15px]"><path d="M12 3l1.8 4.7 4.7 1.8-4.7 1.8L12 16l-1.8-4.7-4.7-1.8 4.7-1.8z" /></Icon>
  </span>
);

/** Up to 3 actions are listed; more are folded behind a summary (failures stay visible). */
const ActionList = ({ actions, live = false }: { actions: ChatAction[]; live?: boolean }) => {
  const [open, setOpen] = useState(false);
  if (!actions.length) return null;
  const failed = actions.filter((action) => !action.ok).length;
  const folded = !live && actions.length > 3 && !open;
  const shown = folded ? actions.filter((action) => !action.ok) : actions;
  return (
    <div className="flex flex-col gap-1">
      {actions.length > 3 && !live && (
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="flex w-fit cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-0.5 -ml-1.5 text-[12px] text-muted transition hover:bg-chip hover:text-ink"
        >
          <Icon className={`h-3 w-3 transition ${open ? "rotate-90" : ""}`}><path d="m9 6 6 6-6 6" /></Icon>
          {actions.length} actions{failed ? ` · ${failed} en échec` : ""}
        </button>
      )}
      {shown.length > 0 && (
        <ul className="flex flex-col gap-1">
          {shown.map((action, index) => (
            <li key={index} className={`flex items-start gap-1.5 text-[12px] leading-snug ${action.ok ? "text-muted" : "text-danger-ink"}`}>
              <Icon className="mt-px h-3.5 w-3.5 shrink-0">{action.ok ? <path d="m5 12 5 5 9-10" /> : <path d="M6 6l12 12M18 6 6 18" />}</Icon>
              {action.summary}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

const CopyButton = ({ text }: { text: string }) => {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          // Clipboard unavailable (HTTP): nothing to do.
        }
      }}
      aria-label="Copier la réponse"
      title="Copier"
      className="flex h-7 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[12px] text-muted transition hover:bg-chip hover:text-ink"
    >
      <Icon className="h-3.5 w-3.5">{copied ? <path d="m5 12 5 5 9-10" /> : <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a1 1 0 0 1 1-1h10" /></>}</Icon>
      {copied ? "Copié" : "Copier"}
    </button>
  );
};

export const UserMessage = ({ message }: { message: DisplayMessage }) => (
  <div className="flex max-w-[85%] flex-col items-end gap-1 self-end">
    {message.text && <div className="whitespace-pre-wrap break-words rounded-[18px_18px_4px_18px] bg-ink px-4 py-2.5 text-white">{message.text}</div>}
    {message.attachments.length > 0 && (
      <div className="flex flex-wrap justify-end gap-1">
        {message.attachments.map((name) => (
          name.startsWith("@") ? (
            <span key={name} className="flex items-center gap-1 rounded-md bg-indigo-tint px-2 py-0.5 text-[12px] font-medium text-indigo-ink">
              <Icon className="h-3 w-3"><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5" /></Icon>
              {name.slice(1)}
            </span>
          ) : (
            <span key={name} className="flex items-center gap-1 rounded-md bg-chip px-2 py-0.5 font-mono text-[11px] text-ink-2">
              <Icon className="h-3 w-3"><path d="m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7" /></Icon>
              {name}
            </span>
          )
        ))}
      </div>
    )}
  </div>
);

export const AssistantMessage = ({ message }: { message: DisplayMessage }) => (
  <div className="group flex gap-3">
    <Avatar />
    <div className="flex min-w-0 flex-1 flex-col gap-2 text-ink-2">
      <ActionList actions={message.actions} />
      {message.text && (
        <div className="break-words">
          <ChatMarkdown text={message.text} />
        </div>
      )}
      {message.text && (
        <div className="-ml-1.5 -mt-1 flex opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
          <CopyButton text={message.text} />
        </div>
      )}
    </div>
  </div>
);

export const LiveReplyView = ({ text, actions, status }: { text: string; actions: ChatAction[]; status: string | null }) => (
  <div className="flex gap-3" aria-live="polite">
    <Avatar />
    <div className="flex min-w-0 flex-1 flex-col gap-2 text-ink-2">
      <ActionList actions={actions} live />
      {text && (
        <div className="break-words">
          <ChatMarkdown text={text} />
        </div>
      )}
      {status && (
        <span className="flex items-center gap-2 text-[13px] text-muted">
          <span aria-hidden="true" className="flex gap-[3px]">
            <span className="h-[5px] w-[5px] animate-pulse rounded-full bg-indigo" />
            <span className="h-[5px] w-[5px] animate-pulse rounded-full bg-indigo-light [animation-delay:150ms]" />
            <span className="h-[5px] w-[5px] animate-pulse rounded-full bg-indigo-soft [animation-delay:300ms]" />
          </span>
          {status}
        </span>
      )}
    </div>
  </div>
);
