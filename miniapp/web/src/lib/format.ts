// Форматирование чисел, дат и русских склонений.

const nf = new Intl.NumberFormat("ru-RU");

/** 1280 → «1 280» (неразрывный пробел). */
export function formatNumber(n: number): string {
  return nf.format(Math.round(n)).replace(/ | /g, " ");
}


export function plural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n);
  const m10 = a % 10;
  const m100 = a % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/** «5 продаж», «1 продажа». */
export function countLabel(n: number, one: string, few: string, many: string): string {
  return `${formatNumber(n)} ${plural(n, one, few, many)}`;
}

const dateFmt = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short" });
const dateYearFmt = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", year: "numeric" });
const timeFmt = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit" });

/** «12 нояб.» или «12 нояб. 2025 г.» для прошлых лет. */
export function formatDate(iso: string): string {
  const d = new Date(iso);
  return d.getFullYear() === new Date().getFullYear() ? dateFmt.format(d) : dateYearFmt.format(d);
}

export function formatTime(iso: string): string {
  return timeFmt.format(new Date(iso));
}

export function formatDateTime(iso: string): string {
  return `${formatDate(iso)}, ${formatTime(iso)}`;
}

/** «только что», «5 мин назад», «3 ч назад», «вчера», дата. */
export function formatRelative(iso: string, now = Date.now()): string {
  const diff = Math.round((now - new Date(iso).getTime()) / 1000);
  if (diff < 45) return "только что";
  if (diff < 3600) return `${Math.max(1, Math.round(diff / 60))} мин назад`;
  if (diff < 86400) return `${Math.round(diff / 3600)} ч назад`;
  if (diff < 172800) return "вчера";
  return formatDate(iso);
}

/** Остаток времени «4:59» / «1:02:03». Отрицательное → «0:00». */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** «4,8» — рейтинг с одной цифрой после запятой. */
export function formatRating(r: number | null | undefined): string {
  if (r === null || r === undefined) return "—";
  return r.toFixed(1).replace(".", ",");
}

/** Стабильный оттенок 0..359 по строке (как в десктопном Маркете). */
export function stableHue(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

/** Первая «буква» имени для аватаров (учитывает суррогатные пары). */
export function initial(name: string): string {
  const ch = Array.from(name.trim())[0] ?? "?";
  return ch.toUpperCase();
}

/** Сумма текстом для кнопок и подписей: «149 ₽» или «149 Stars». */
export function formatMoney(amount: number, currency: "RUB" | "XTR" = "RUB"): string {
  return currency === "XTR" ? `${formatNumber(amount)} Stars` : `${formatNumber(amount)} ₽`;
}
