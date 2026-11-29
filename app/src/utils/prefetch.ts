import { apiFetch } from "../api";

// Data of the page being opened, requested with the app itself (in parallel with the session
// check and the page's code) and handed over once, to the first reader.

const pending = new Map<string, Promise<Response>>();

export const prefetch = (endpoint: string) => {
  if (!pending.has(endpoint)) pending.set(endpoint, apiFetch(endpoint));
};

/** The prefetched response for `endpoint` (used once), or a new request. */
export const fetchOnce = (endpoint: string): Promise<Response> => {
  const response = pending.get(endpoint);
  pending.delete(endpoint);
  return response ?? apiFetch(endpoint);
};
