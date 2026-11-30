// Статус аккаунта Apple ID по-русски: «Свободен», «Занят до 14:20», «Нужен код»…

import { KeyRound, Lock, PauseCircle, TriangleAlert } from "lucide-react";
import type { AppleAccount } from "../../../api";
import { TonePill } from "../../../components/ui";
import { formatTime } from "../../../lib/format";
import type { Tone } from "../../../lib/labels";

export function accountStatusInfo(a: Pick<AppleAccount, "status" | "busy_until">): { label: string; tone: Tone; live?: boolean } {
  switch (a.status) {
    case "active":
      return { label: "Свободен", tone: "success" };
    case "busy":
      return { label: a.busy_until ? `Занят до ${formatTime(a.busy_until)}` : "Занят", tone: "accent", live: true };
    case "needs_code":
      return { label: "Нужен код", tone: "warning", live: true };
    case "login_failed":
      return { label: "Ошибка входа", tone: "danger" };
    case "disabled":
      return { label: "Выключен", tone: "neutral" };
  }
}

const ICONS = { busy: <Lock />, needs_code: <KeyRound />, login_failed: <TriangleAlert />, disabled: <PauseCircle /> } as const;

export function AccountStatusPill({ account, size = "sm" }: { account: Pick<AppleAccount, "status" | "busy_until">; size?: "sm" | "md" }) {
  const s = accountStatusInfo(account);
  const icon = account.status === "active" ? undefined : ICONS[account.status];
  return (
    <TonePill tone={s.tone} live={s.live && !icon} size={size} icon={icon}>
      {s.label}
    </TonePill>
  );
}
