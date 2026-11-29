// Theme before the first paint (no flash): the choice saved on this device, or the system's.
// A separate file, not inline: the Content-Security-Policy only allows scripts from this origin.
(function () {
  var choice = "system";
  try {
    choice = localStorage.getItem("theme") || "system";
  } catch (e) {
    // Storage unavailable: follow the system.
  }
  var dark = choice === "dark" || (choice === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
})();
