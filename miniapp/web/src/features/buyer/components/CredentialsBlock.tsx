// «Данные для входа»: логин и пароль Apple ID продавца.
// Раскрытие — один POST /orders/{id}/reveal за жизнь экрана; данные живут только в памяти
// (никакого localStorage), стираются при уходе с экрана и после минуты в фоне.

import { AnimatePresence, m as motion } from "motion/react";
import { Eye, KeyRound, Lock, Mail } from "lucide-react";
import type { Credentials } from "../../../api/types";
import { Glass, GlassButton, SecretField } from "../../../components/ui";
import { storefrontLabel } from "../../../lib/labels";
import { springs } from "../../../lib/motion";

export interface CredentialsBlockProps {
  creds: Credentials | null;
  loading: boolean;
  onReveal: () => void;
}

export function CredentialsBlock({ creds, loading, onReveal }: CredentialsBlockProps) {
  return (
    <Glass className="block creds" radius="xl" refract={false}>
      <div className="block__head">
        <span className="block__icon block__icon--accent">
          <KeyRound aria-hidden="true" />
        </span>
        <span className="block__titles">
          <h2 className="t-h3">Данные для входа</h2>
          <span className="t-xs t-faint">{creds ? `Аккаунт: ${storefrontLabel(creds.storefront)}` : "Для входа в App Store, не в настройки iPhone"}</span>
        </span>
      </div>
      <AnimatePresence mode="wait" initial={false}>
        {creds ? (
          <motion.div key="open" className="stack" style={{ gap: 10 }} initial={{ opacity: 0, y: 10, filter: "blur(6px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} exit={{ opacity: 0 }} transition={springs.gentle}>
            <SecretField label="Логин" value={creds.apple_id} masked={false} icon={<Mail />} copiedText="Логин скопирован" />
            <SecretField label="Пароль" value={creds.password} icon={<KeyRound />} copiedText="Пароль скопирован" />
            <p className="creds__note">
              <Lock aria-hidden="true" />
              Не меняйте пароль и не включайте iCloud на этом аккаунте.
            </p>
          </motion.div>
        ) : (
          <motion.div key="closed" className="creds__locked" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }}>
            <div className="creds__ghost" aria-hidden="true">
              <span className="creds__ghost-row">
                <Mail />
                <span className="creds__ghost-bar" style={{ width: "62%" }} />
              </span>
              <span className="creds__ghost-row">
                <KeyRound />
                <span className="creds__ghost-dots">••••••••••</span>
              </span>
            </div>
            <GlassButton variant="glass" block loading={loading} icon={<Eye />} onClick={onReveal}>
              Показать логин и пароль
            </GlassButton>
          </motion.div>
        )}
      </AnimatePresence>
    </Glass>
  );
}
