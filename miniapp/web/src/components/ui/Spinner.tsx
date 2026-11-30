// Круговой индикатор загрузки (SVG-дуга, вращается CSS-анимацией).

export function Spinner({ size = 18, className = "" }: { size?: number; className?: string }) {
  return (
    <svg className={`ui-spinner ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeOpacity="0.22" strokeWidth="2.5" />
      <path d="M21.5 12a9.5 9.5 0 0 0-9.5-9.5" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}
