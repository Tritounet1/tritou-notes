// Lets the sidebar tree refresh when pages are created, renamed, moved or deleted.
export const DOCUMENTS_CHANGED = "tritou:documents-changed";

export const notifyDocumentsChanged = () => window.dispatchEvent(new Event(DOCUMENTS_CHANGED));

// Lets scheduler blocks reload after the assistant changed a scheduler (its display, URLs…).
export const SCHEDULERS_CHANGED = "tritou:schedulers-changed";

export const notifySchedulersChanged = () => window.dispatchEvent(new Event(SCHEDULERS_CHANGED));
