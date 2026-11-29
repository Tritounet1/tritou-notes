export const API_URL = import.meta.env?.VITE_API_URL || "http://localhost:3000";

export async function apiFetch(
  endpoint: string,
  options: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(options.headers);
  // Only requests with a JSON body declare it: a GET without Content-Type is a "simple"
  // cross-origin request, so the browser sends it without a preflight (OPTIONS) round trip.
  if (typeof options.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  return fetch(`${API_URL}${endpoint}`, {
    ...options,
    headers,
    credentials: "include",
  });
}
