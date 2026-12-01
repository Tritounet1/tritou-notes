import { AiChat } from "./components/AiChat";

/** Global assistant: conversations not tied to a page; tools still reach every page. */
export const AssistantPage = () => (
  // Phones: between the top bar (55 px) and the bottom tab bar (56 px + safe area).
  <div className="flex h-[calc(100dvh-20px)] min-h-[420px] w-full min-w-0 max-[839px]:h-[calc(100dvh-55px-56px-env(safe-area-inset-bottom))] max-[839px]:min-h-0">
    <AiChat documentId={null} variant="page" />
  </div>
);
