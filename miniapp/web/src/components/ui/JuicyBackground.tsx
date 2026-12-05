// Сочный фон: четыре мягких градиентных пятна медленно дрейфуют только в полном
// профиле. На Android/слабых устройствах CSS оставляет два статичных пятна, чтобы
// стекло и прокрутка не конкурировали с полноэкранной анимацией за GPU.

import "./juicy-background.css";

const BLOBS = ["tangerine", "grapefruit", "plum", "sun"] as const;

export function JuicyBackground() {
  return (
    <div className="juicy-bg" aria-hidden="true">
      <div className="juicy-bg__base" />
      {BLOBS.map((name) => (
        <div key={name} className={`juicy-blob juicy-blob--${name}`} />
      ))}
      <div className="juicy-bg__vignette" />
      <div className="juicy-bg__grain" />
    </div>
  );
}
