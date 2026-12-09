// Applies the saved day/night choice before first paint (no flash). Without one, CSS follows
// prefers-color-scheme. Kept as a tiny external file because the CSP forbids inline scripts.
(function () {
  try {
    var t = window.localStorage.getItem("based-bank:theme");
    if (t === "day" || t === "night") document.documentElement.dataset.theme = t;
  } catch {
    // Storage blocked: follow the system setting.
  }
})();
