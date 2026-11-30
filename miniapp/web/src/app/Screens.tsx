// Служебные экраны оболочки: загрузка, ошибка, блокировка, «нет доступа», 404.

import { motion } from "motion/react";
import { RotateCcw, UserRound } from "lucide-react";
import { Link } from "react-router-dom";
import { EmptyState, GlassButton, PageHeader } from "../components/ui";
import { errorMessage } from "../api";
import { springs } from "../lib/motion";
import type { SellerStatus } from "../api/types";

export function SplashScreen() {
  return (
    <div className="splash" aria-busy="true" aria-label="Загрузка">
      <motion.svg width="84" height="84" viewBox="0 0 64 64" initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={springs.bouncy}>
        <defs>
          <linearGradient id="splash-g" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#FFC83D" />
            <stop offset=".55" stopColor="#FF6A2B" />
            <stop offset="1" stopColor="#FF3F6C" />
          </linearGradient>
        </defs>
        <circle cx="32" cy="34" r="20" fill="url(#splash-g)" />
        <path d="M32 14c3-6 9-8 14-7-2 6-7 9-14 7z" fill="#C4F03A" />
        <motion.g animate={{ rotate: 360 }} transition={{ duration: 6, repeat: Infinity, ease: "linear" }} style={{ originX: "32px", originY: "34px" }}>
          <path d="M32 21v26M19 34h26M22.8 24.8l18.4 18.4M41.2 24.8 22.8 43.2" stroke="#FFF3E6" strokeOpacity=".55" strokeWidth="2" strokeLinecap="round" />
        </motion.g>
      </motion.svg>
      <span className="splash__name">Signum Market</span>
    </div>
  );
}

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
