// Вход в Apple ID продавца: добавить аккаунт, сменить пароль или ввести код.
// Пароль живёт в состоянии только пока продавец его набирает и стирается сразу
// при отправке (и при закрытии шита). В логи и тосты не попадает.

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, m as motion } from "motion/react";
import { ArrowRight, Eye, EyeOff, Mail, ShieldCheck } from "lucide-react";
import { api, errorMessage, type AppleAccount } from "../../../api";
import { Field, GlassButton, Sheet, SuccessBurst } from "../../../components/ui";
import { haptic } from "../../../lib/telegram";
import { springs } from "../../../lib/motion";
import { OtpInput } from "./OtpInput";
import "./seller.css";

export type LoginMode = "add" | "password" | "code";
type Step = "form" | "wait" | "code" | "done";

const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

const WAIT_LINES = [
  "Входим в аккаунт",
  "Apple проверяет вход",
  "Это может занять пару минут",
  "Получаем список покупок",
  "Ещё немного — не закрывайте окно",
];

export interface AccountLoginSheetProps {
  open: boolean;
  mode: LoginMode;
  account?: AppleAccount;
  onClose: () => void;
  /** Аккаунт изменился (добавлен, ждёт код, вошёл). */
  onAccount?: (a: AppleAccount) => void;
  /** «Выбрать приложения» после успешного входа. */
  onFinish?: (a: AppleAccount) => void;
}

export function AccountLoginSheet({ open, mode, account, onClose, onAccount, onFinish }: AccountLoginSheetProps) {
  const [step, setStep] = useState<Step>("form");
  const [appleId, setAppleId] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const [codeError, setCodeError] = useState(false);
  const [waitFor, setWaitFor] = useState<"login" | "code">("login");
  const [acc, setAcc] = useState<AppleAccount | undefined>(account);
  const ctrl = useRef<AbortController | null>(null);

  // Сброс при открытии; пароль — стираем и при закрытии.
  useEffect(() => {
    if (open) {
      setStep(mode === "code" ? "code" : "form");
      setAppleId("");
      setCode("");
      setError(undefined);
      setCodeError(false);
      setAcc(account);
      setShowPw(false);
    }
    setPassword("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode]);

  useEffect(() => () => ctrl.current?.abort(), []);

  const close = useCallback(() => {
    if (step === "wait") return;
    setPassword("");
    onClose();
  }, [step, onClose]);

  const idOk = mode !== "add" || EMAIL_RE.test(appleId.trim());
  const pwOk = password.length >= 1 && password.length <= 128;

  const submitLogin = async () => {
    if (!idOk) {
      setError("Apple ID — это почта, например name@icloud.com");
      return;
    }
    if (!pwOk) {
      setError("Введите пароль");
      return;
    }
    const secret = password;
    setPassword(""); // не держим пароль дольше отправки
    setShowPw(false);
    setError(undefined);
    setWaitFor("login");
    setStep("wait");
    ctrl.current?.abort();
    ctrl.current = new AbortController();
    try {
      const res =
        mode === "add"
          ? await api.seller.addAccount({ apple_id: appleId.trim(), password: secret }, { signal: ctrl.current.signal })
          : await api.seller.changePassword(account!.id, secret, { signal: ctrl.current.signal });
      setAcc(res.account);
      onAccount?.(res.account);
      if (res.needs_code) {
        haptic.soft();
        setCode("");
        setStep("code");
      } else {
        setStep("done");
      }
    } catch (e) {
      haptic.error();
      setError(errorMessage(e));
      setStep("form");
    }
  };

  const submitCode = async (value = code) => {
    const target = acc ?? account;
    if (!target) return;
    if (!/^\d{6}$/.test(value)) {
      setCodeError(true);
      return;
    }
    setCodeError(false);
    setError(undefined);
    setWaitFor("code");
    setStep("wait");
    ctrl.current?.abort();
    ctrl.current = new AbortController();
    try {
      const a = await api.seller.submitCode(target.id, value, { signal: ctrl.current.signal });
      setAcc(a);
      onAccount?.(a);
      setStep("done");
    } catch (e) {
      haptic.error();
      setError(errorMessage(e));
      setCode("");
      setCodeError(true);
      setStep("code");
    }
  };

  const title =
    step === "done" ? undefined : step === "code" || waitFor === "code" ? "Код подтверждения" : mode === "add" ? "Новый аккаунт" : mode === "password" ? "Новый пароль" : "Вход в аккаунт";
  const subtitle =
    step === "form"
      ? mode === "add"
        ? "Apple ID, с которого вы продаёте приложения"
        : `Для ${account?.apple_id_masked ?? "аккаунта"}`
      : step === "code"
        ? `Apple прислала код на устройства ${acc?.apple_id_masked ?? account?.apple_id_masked ?? ""}`.trim()
        : undefined;

  const footer =
    step === "form" ? (
      <GlassButton size="lg" block iconRight={<ArrowRight />} disabled={!password || (mode === "add" && !appleId)} onClick={submitLogin}>
        Войти
      </GlassButton>
    ) : step === "code" ? (
      <GlassButton size="lg" block disabled={code.length !== 6} onClick={() => submitCode()}>
        Подтвердить
      </GlassButton>
    ) : step === "done" ? (
      <GlassButton
        size="lg"
        block
        iconRight={<ArrowRight />}
        onClick={() => {
          const a = acc ?? account;
          onClose();
          if (a) onFinish?.(a);
        }}
      >
        Выбрать приложения
      </GlassButton>
    ) : undefined;

  return (
    <Sheet open={open} onClose={close} dismissible={step !== "wait"} title={title} subtitle={subtitle} footer={footer}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={step} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={springs.gentle}>
          {step === "form" && (
            <form
              className="stack sp-login"
              autoComplete="off"
              onSubmit={(e) => {
                e.preventDefault();
                void submitLogin();
              }}
            >
              {mode === "add" && (
                <Field
                  label="Apple ID"
                  type="email"
                  inputMode="email"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="name@icloud.com"
                  maxLength={128}
                  leading={<Mail />}
                  value={appleId}
                  onChange={(e) => setAppleId(e.target.value)}
                  error={appleId && !idOk ? "Похоже, в почте опечатка" : undefined}
                />
              )}
              <Field
                label={mode === "add" ? "Пароль" : "Новый пароль"}
                type={showPw ? "text" : "password"}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                maxLength={128}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                trailing={
                  <button type="button" className="sp-eye" aria-label={showPw ? "Скрыть пароль" : "Показать пароль"} onClick={() => setShowPw((v) => !v)}>
                    {showPw ? <EyeOff /> : <Eye />}
                  </button>
                }
              />
              <AnimatePresence>
                {error && (
                  <motion.p className="sp-login__error" role="alert" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                    {error}
                  </motion.p>
                )}
              </AnimatePresence>
              <div className="sp-note">
                <ShieldCheck />
                <span>Пароль хранится в зашифрованном виде. Покупатель увидит его только после оплаты, на 24 часа.</span>
              </div>
              <button type="submit" hidden />
            </form>
          )}
          {step === "wait" && <WaitState kind={waitFor} />}
          {step === "code" && (
            <div className="stack sp-login sp-login--code">
              <OtpInput value={code} onChange={(v) => { setCode(v); setCodeError(false); }} onComplete={(v) => void submitCode(v)} autoFocus error={codeError} />
              <AnimatePresence>
                {error && (
                  <motion.p className="sp-login__error sp-login__error--center" role="alert" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                    {error}
                  </motion.p>
                )}
              </AnimatePresence>
              <p className="sp-login__hint">Код придёт на iPhone или Mac, где выполнен вход в этот Apple ID.</p>
            </div>
          )}
          {step === "done" && (
            <div className="sp-done">
              <SuccessBurst title="Аккаунт подключён" text={acc ? `${acc.apple_id_masked} · ${acc.apps_total} покупок` : undefined} />
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </Sheet>
  );
}

/** Спокойное ожидание: кольцо-прогресс, медленно ползущая полоса и сменяющиеся фразы. */
function WaitState({ kind }: { kind: "login" | "code" }) {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    const id = window.setInterval(() => setSec(Math.floor((Date.now() - t0) / 1000)), 500);
    return () => window.clearInterval(id);
  }, []);
  const lines = kind === "code" ? ["Проверяем код", "Получаем список покупок", "Это может занять пару минут", "Ещё немного — не закрывайте окно"] : WAIT_LINES;
  const line = lines[Math.min(lines.length - 1, Math.floor(sec / 6))];
  // Асимптотический прогресс: ~60% за минуту, ~90% к трём минутам.
  const progress = 1 - Math.exp(-sec / 70);
  const mm = Math.floor(sec / 60);
  const ss = String(sec % 60).padStart(2, "0");
  return (
    <div className="sp-wait" role="status" aria-live="polite">
      <div className="sp-wait__orb" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <AnimatePresence mode="wait">
        <motion.p key={line} className="sp-wait__line" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={springs.gentle}>
          {line}
        </motion.p>
      </AnimatePresence>
      <div className="sp-wait__bar">
        <motion.span animate={{ scaleX: Math.max(0.04, progress) }} transition={{ duration: 0.6, ease: "easeOut" }} />
      </div>
      <p className="sp-wait__time t-num">
        {mm}:{ss} · обычно до 3 минут
      </p>
    </div>
  );
}
