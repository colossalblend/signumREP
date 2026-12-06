import signumIcon from "../../assets/signum-icon.png";

/**
 * Иконка Signum в цвет приложения.
 *
 * С фирменным цветом показываем исходную картинку как есть. С выбранным
 * акцентом поверх неё ложится слой той же формы (картинка служит маской:
 * полосы «S» в ней прозрачные), залитый градиентом из оттенков акцента, а
 * сама картинка прячется. Всё решают CSS-переменные `--logo-*`, которые
 * ставит applyAppearance, поэтому иконка меняется сразу при смене цвета и
 * уже окрашена с первого кадра (переменные есть в снимке оформления).
 */
export function SignumLogo({ className = "", alt = "Signum" }: { className?: string; alt?: string }) {
  const mask = `url(${signumIcon})`;
  return (
    <span className={`signum-logo relative inline-block shrink-0 ${className}`} role={alt ? "img" : undefined} aria-label={alt || undefined} aria-hidden={alt ? undefined : true}>
      <img src={signumIcon} alt="" draggable={false} className="signum-logo__img pointer-events-none h-full w-full object-cover" />
      <span
        aria-hidden
        className="signum-logo__tint pointer-events-none absolute inset-0"
        style={{
          WebkitMaskImage: mask,
          maskImage: mask,
          WebkitMaskSize: "cover",
          maskSize: "cover",
          WebkitMaskRepeat: "no-repeat",
          maskRepeat: "no-repeat",
        }}
      />
    </span>
  );
}
