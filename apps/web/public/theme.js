// Runs before the first paint, so that a dark page never flashes white.
(function () {
  var theme = "system";
  try {
    theme = localStorage.getItem("petakeu-theme") || theme;
  } catch {
    // Storage may be blocked; follow the system then.
  }
  if (theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches)) {
    document.documentElement.classList.add("dark");
  }
})();
