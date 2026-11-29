// Light / dark theme, chosen per device ("system" follows the OS). index.html applies it
// before the first paint; this keeps it in sync afterwards.

export type ThemeChoice = "system" | "light" | "dark";

const KEY = "theme";
const media = () => window.matchMedia("(prefers-color-scheme: dark)");

export const getThemeChoice = (): ThemeChoice => {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === "light" || saved === "dark" ? saved : "system";
  } catch {
    return "system";
  }
};

export const applyTheme = (choice = getThemeChoice()) => {
  const dark = choice === "dark" || (choice === "system" && media().matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0e0e0d" : "#eeece7");
};

export const setThemeChoice = (choice: ThemeChoice) => {
  try {
    if (choice === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    // Storage unavailable: the choice lasts until the page is reloaded.
  }
  applyTheme(choice);
};

/** Follows the system setting while the choice is "system". */
export const watchSystemTheme = () => {
  const listener = () => getThemeChoice() === "system" && applyTheme("system");
  media().addEventListener("change", listener);
  applyTheme();
  return () => media().removeEventListener("change", listener);
};
