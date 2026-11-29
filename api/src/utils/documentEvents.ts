import { EventEmitter } from "node:events";

// In-process events about pages (this API instance): "revised" after each saved revision.

export interface DocumentRevised {
  id: number;
  text: string;
  last_update: Date;
}

class DocumentEvents extends EventEmitter<{ revised: [DocumentRevised] }> {}

export const documentEvents = new DocumentEvents();
documentEvents.setMaxListeners(0);
