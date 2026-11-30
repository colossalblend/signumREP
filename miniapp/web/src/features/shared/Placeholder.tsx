// Заготовка экрана: шапка + пустое состояние. Агенты экранов заменяют целиком.

import type { ReactNode } from "react";
import { EmptyState, PageHeader, type EmptyArt } from "../../components/ui";

export function Placeholder({ eyebrow, title, subtitle, art = "soon", heading, text, children, tabbar = false }: { eyebrow?: string; title: string; subtitle?: ReactNode; art?: EmptyArt; heading: string; text?: ReactNode; children?: ReactNode; tabbar?: boolean }) {
  return (
    <div className={`page ${tabbar ? "has-tabbar" : ""}`}>
      <PageHeader eyebrow={eyebrow} title={title} subtitle={subtitle} />
      {children}
      <EmptyState art={art} title={heading} text={text} compact={!!children} />
    </div>
  );
}
