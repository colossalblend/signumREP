// Оформление до первой отрисовки: тема, дизайн («Основной» / «Windows 11»)
// и акцентный цвет из снимка, который сохраняет src/lib/appearance.ts.
// Обычный (не module) скрипт в <head>, чтобы выполниться раньше, чем окно
// покажет первый кадр; настройки из settings.json приходят позже и
// применяются поверх тем же applyAppearance.
(function () {
  try {
    var raw = localStorage.getItem("signum.appearance.v1");
    if (!raw) return;
    var s = JSON.parse(raw);
    var root = document.documentElement;
    var dark = s.theme === "light"
      ? false
      : s.theme === "dark"
        ? true
        : window.matchMedia("(prefers-color-scheme: dark)").matches;
    root.classList.toggle("dark", dark);
    root.classList.toggle("light", !dark);
    root.style.colorScheme = dark ? "dark" : "light";
    root.setAttribute("data-design", s.design === "win11" ? "win11" : "default");
    (s.classes || []).forEach(function (c) {
      if (/^lite(-[a-z-]+)?$/.test(c) || c === "static-logo" || c === "static-panels") root.classList.add(c);
    });
    var vars = s.vars || {};
    for (var name in vars) {
      if (/^--[a-z0-9-]+$/.test(name) && /^[0-9 ]+$/.test(vars[name])) root.style.setProperty(name, vars[name]);
    }
  } catch (e) {
    // Нет снимка или он повреждён — откроемся с темой по умолчанию.
  }
})();
