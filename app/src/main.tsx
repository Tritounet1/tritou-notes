import { createRoot } from "react-dom/client";
import { watchSystemTheme } from "./utils/theme";
import { App } from "./App";
// Fonts are served with the app (no request to a third-party origin before the first paint).
import "@fontsource-variable/bricolage-grotesque/opsz.css";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./index.css";

watchSystemTheme();
createRoot(document.getElementById("root")!).render(<App />);
