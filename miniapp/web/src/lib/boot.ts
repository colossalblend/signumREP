// Заставка загрузки живёт в index.html (видна до скриптов). Убираем её плавно,
// когда оболочка готова показать контент (или ошибку).

let hidden = false;

export function hideBootSplash(): void {
  if (hidden) return;
  const el = document.getElementById("boot");
  if (!el) return;
  hidden = true;
  // Кадр на отрисовку контента под заставкой — без мигания пустого фона.
  requestAnimationFrame(() => {
    el.classList.add("is-gone");
    window.setTimeout(() => el.remove(), 400);
  });
}
