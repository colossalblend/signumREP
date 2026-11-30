// Сочный фон: большие размытые «фрукты» медленно дрейфуют (только transform — дёшево для GPU),
// сверху — тонкое зерно. Именно его преломляет стекло. Монтируется один раз в main.tsx.
// С prefers-reduced-motion пятна стоят на месте.

import "./juicy-background.css";

const BLOBS = ["tangerine", "grapefruit", "plum", "sun", "lime", "berry"] as const;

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
