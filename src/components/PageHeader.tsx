export default function PageHeader({ title, subtitle, actions }: { title: string; subtitle: string; actions?: React.ReactNode }) {
  return (
    <header className="page-header flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="min-w-0 flex-auto">
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="mt-1 max-w-prose text-sm leading-5 text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
