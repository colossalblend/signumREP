// Строка списка внутри стеклянной группы. Сам по себе — кнопка/ссылка/div.
//
// <Glass className="list-group"><ListRow lead={<AppIcon app={a} size={44} />} title="ВКонтакте" subtitle="VK" trail={<Stars amount={85} />} onClick={…} chevron /></Glass>

import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { haptic } from "../../lib/telegram";
import "./cards.css";

export interface ListRowProps {
  lead?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  trail?: ReactNode;
  chevron?: boolean;
  onClick?: () => void;
  className?: string;
}

export function ListRow({ lead, title, subtitle, trail, chevron, onClick, className = "" }: ListRowProps) {
  const content = (
    <>
      {lead}
      <span className="list-row__body">
        <span className="list-row__title">{title}</span>
        {subtitle && <span className="list-row__subtitle">{subtitle}</span>}
      </span>
      {(trail || chevron) && (
        <span className="list-row__trail">
          {trail}
          {chevron && <ChevronRight aria-hidden="true" />}
        </span>
      )}
    </>
  );
  if (onClick) {
    return (
      <button
        type="button"
        className={`list-row ${className}`}
        onClick={() => {
          haptic.tap();
          onClick();
        }}
      >
        {content}
      </button>
    );
  }
  return <div className={`list-row ${className}`}>{content}</div>;
}
