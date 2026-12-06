// Сочный фон: мягкие градиентные пятна. Фон неподвижен во всех профилях — любое его
// движение заставляет пересчитывать размытие под каждым стеклом на каждом кадре.
// lite (Android/слабые устройства) — два пятна, low — только базовый градиент.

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
