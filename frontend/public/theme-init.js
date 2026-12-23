/* global document, window */
/* Pre-hydration theme resolver (03_UI_Spec.md §2).
   Runs blocking in the document head, before first paint, so `system`
   resolves to light/dark with no flash. The cookie is not HttpOnly by
   design: it is a non-sensitive UI preference. */
(function () {
  try {
    var match = document.cookie.match(
      /(?:^|;\s*)sms_theme=(light|dark|system)/,
    );
    var preference = match ? match[1] : "system";
    var theme = preference;
    if (preference === "system") {
      var prefersDark =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches;
      theme = prefersDark ? "dark" : "light";
    }
    document.documentElement.setAttribute("data-theme", theme);
  } catch {
    /* keep the server-rendered data-theme attribute */
  }
})();
