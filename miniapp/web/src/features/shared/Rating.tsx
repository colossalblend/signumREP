import { Star } from "lucide-react";
import { formatRating } from "../../lib/format";

/** «★ 4,8» — рейтинг продавца (иконка-контур lucide с заливкой currentColor). */
export function Rating({ value }: { value: number | null | undefined }) {
  return (
    <span className="rating" aria-label={`Рейтинг ${formatRating(value)}`}>
      <Star aria-hidden="true" />
      {formatRating(value)}
    </span>
  );
}
