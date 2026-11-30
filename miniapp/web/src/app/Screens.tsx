// Служебные экраны оболочки (заставка загрузки — в index.html): ошибка, блокировка, «нет доступа», 404.

import { RotateCcw, UserRound } from "lucide-react";
import { Link } from "react-router-dom";
import { EmptyState, GlassButton, PageHeader } from "../components/ui";
import { errorMessage } from "../api";
import type { SellerStatus } from "../api/types";

export function ErrorScreen({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="page center-screen">
      <EmptyState
        art="error"
        title="Не получилось загрузить Маркет"
        text={errorMessage(error)}
        action={
          <GlassButton icon={<RotateCcw />} onClick={onRetry}>
            Попробовать ещё раз
          </GlassButton>
        }
      />
    </div>
  );
}

export function OpenInTelegramScreen() {
  return (
    <div className="page center-screen">
      <EmptyState art="lock" title="Откройте Маркет в Telegram" text="Маркет работает только внутри бота. Откройте бота и нажмите «Открыть Маркет»." />
    </div>
  );
}

export function BlockedScreen() {
  return (
    <div className="page center-screen">
      <EmptyState art="lock" title="Доступ ограничен" text="Администратор закрыл вам доступ к Маркету. Если это ошибка, напишите в поддержку бота." />
    </div>
  );
}

export function SellerOnlyScreen({ status }: { status: SellerStatus }) {
  const text =
    status === "pending"
      ? "Заявка на проверке. Как только её одобрят, здесь появится кабинет продавца."
      : status === "suspended"
        ? "Продажи приостановлены администратором."
        : status === "rejected"
          ? "Заявку отклонили. Подробности — в профиле."
          : "Чтобы продавать установки, отправьте заявку в профиле.";
  return (
    <div className="page has-tabbar">
      <PageHeader eyebrow="Продавцам" title="Кабинет продавца" />
      <EmptyState
        art="seller"
        title={status === "pending" ? "Заявка на проверке" : "Раздел для продавцов"}
        text={text}
        action={
          <Link to="/profile" replace>
            <GlassButton variant="glass" icon={<UserRound />}>
              В профиль
            </GlassButton>
          </Link>
        }
      />
    </div>
  );
}

export function NotFoundScreen() {
  return (
    <div className="page">
      <PageHeader title="Не нашли" />
      <EmptyState
        art="search"
        title="Такой страницы нет"
        text="Возможно, ссылка устарела."
        action={
          <Link to="/" replace>
            <GlassButton variant="glass">В Маркет</GlassButton>
          </Link>
        }
      />
    </div>
  );
}
