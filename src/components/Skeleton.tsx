/**
 * Заглушки-«скелеты» на время загрузки. Повторяют форму будущего содержимого,
 * поэтому страница не прыгает, когда данные приходят.
 */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden className={`skeleton ${className}`} />;
}

/** Сетка карточек приложений — та же раскладка, что у каталога. */
export function CardGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div role="status" aria-label="Загрузка" className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-4">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="panel flex min-h-[264px] flex-col p-5">
          <Skeleton className="h-16 w-16 rounded-2xl" />
          <Skeleton className="mt-5 h-4 w-3/4" />
          <Skeleton className="mt-2 h-3 w-1/2" />
          <div className="mt-auto flex gap-2 pt-6">
            <Skeleton className="h-5 w-14" />
            <Skeleton className="h-5 w-10" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Общая заглушка страницы: заголовок и пара панелей. */
export function PageSkeleton() {
  return (
    <div role="status" aria-label="Загрузка страницы" className="mx-auto max-w-5xl p-7 lg:p-9">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="mt-3 h-4 w-72" />
      <div className="panel mt-6 p-6">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="mt-4 h-3 w-full" />
        <Skeleton className="mt-2 h-3 w-5/6" />
        <Skeleton className="mt-2 h-3 w-2/3" />
      </div>
      <div className="panel mt-5 p-6">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="mt-4 h-10 w-full rounded-xl" />
      </div>
    </div>
  );
}
