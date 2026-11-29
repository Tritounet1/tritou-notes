import { AiChat } from "./components/AiChat";

/** Global assistant: conversations not tied to a page; tools still reach every page. */
export const AssistantPage = () => (
  // Full height under the mobile top bar too (shown below 840 px).
  <div className="flex h-[calc(100dvh-20px)] min-h-[420px] w-full min-w-0 max-[839px]:h-[calc(100dvh-72px)]">
    <AiChat documentId={null} variant="page" />
  </div>
);
