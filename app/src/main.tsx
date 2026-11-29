import { createRoot } from "react-dom/client";
import { watchSystemTheme } from "./utils/theme";
import { App } from "./App";
// Fonts are served with the app (no request to a third-party origin before the first paint).
import "@fontsource-variable/bricolage-grotesque/opsz.css";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./index.css";

watchSystemTheme();

// Installable app (PWA) and offline start; not in development (Vite serves fresh files).
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((error) => console.warn("Service worker:", error));
  });
}
createRoot(document.getElementById("root")!).render(<App />);
