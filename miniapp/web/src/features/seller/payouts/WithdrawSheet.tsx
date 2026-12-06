// Вывод денег в одном шите: сумма → способ и реквизиты → проверка → успех.
// Полные реквизиты (номер карты, телефон, адрес) живут только в состоянии этого шита
// и стираются при закрытии и сразу после отправки. В localStorage и в логи не попадают.

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, m as motion } from "motion/react";
import { ArrowLeft, Bitcoin, Check, ChevronRight, ClipboardPaste, CreditCard, Plus, Smartphone, Trash2, TriangleAlert } from "lucide-react";
import { api, errorMessage, newIdempotencyKey } from "../../../api";
import type { CreatePayoutRequest, CryptoNetwork, PayoutMethod, PayoutOptions, PayoutRequest, SavedPayoutDestination, SbpBank } from "../../../api/types";
import { Chip, EmptyState, Field, Glass, GlassButton, SegmentedControl, Sheet, Skeleton, StarGlyph, SuccessBurst, toast } from "../../../components/ui";
import { formatMoney, formatNumber, formatRelative } from "../../../lib/format";
import { springs } from "../../../lib/motion";
import { haptic } from "../../../lib/telegram";
import { BankPicker } from "./BankPicker";
import { BankAvatar, CardBrandMark, MethodIcon, NETWORK_LABEL, guessNetwork } from "./common";
import {
  amountError,
  cardBrand,
  cardError,
  cryptoAddressError,
  digitsOnly,
  formatCardNumber,
  formatPhoneNational,
  holderError,
  isTonNetwork,
  maskCard,
  maskPhone,
  memoError,
  normalizePhone,
  phoneError,
  phoneNational,
  recipientError,
  shortAddress,
} from "./validate";
import "./payouts.css";

type Step = "amount" | "method" | "confirm" | "done";

const STEP_TITLE: Record<Step, string> = { amount: "Вывод денег", method: "Куда перевести", confirm: "Проверьте заявку", done: "Готово" };
const STEP_NUM: Record<Step, number> = { amount: 1, method: 2, confirm: 3, done: 3 };

const METHODS: { value: PayoutMethod; label: string; icon: ReactNode }[] = [
  { value: "card", label: "Карта", icon: <CreditCard /> },
  { value: "sbp", label: "СБП", icon: <Smartphone /> },
  { value: "crypto", label: "Крипта", icon: <Bitcoin /> },
];

const NEW = "new";

interface Draft {
  cardNumber: string; // цифры
  cardHolder: string;
  phone: string; // 10 цифр без +7
  bank: SbpBank | null;
  recipient: string;
  network: CryptoNetwork;
  address: string;
  memo: string;
}

/** Высота содержимого для плавной смены шагов (callback-ref: узел появляется только при открытом шите). */
function useAutoHeight() {
  const [height, setHeight] = useState<number | "auto">("auto");
  const ro = useRef<ResizeObserver | null>(null);
  const node = useRef<HTMLDivElement | null>(null);
  const ref = useCallback((el: HTMLDivElement | null) => {
    node.current = el;
    ro.current?.disconnect();
    ro.current = null;
    if (!el || typeof ResizeObserver === "undefined") {
      setHeight("auto");
      return;
    }
    ro.current = new ResizeObserver(() => setHeight(el.offsetHeight));
    ro.current.observe(el);
  }, []);
  return [ref, height, node] as const;
}

const EMPTY: Draft = { cardNumber: "", cardHolder: "", phone: "", bank: null, recipient: "", network: "USDT_TRC20", address: "", memo: "" };

export interface WithdrawSheetProps {
  open: boolean;
  onClose: () => void;
  /** Заявка создана — обновить баланс и историю. */
  onCreated?: (p: PayoutRequest) => void;
  /** После анимации успеха (например, перейти к истории). */
  onFinished?: () => void;
}

export function WithdrawSheet({ open, onClose, onCreated, onFinished }: WithdrawSheetProps) {
  const [options, setOptions] = useState<PayoutOptions | null>(null);
  const [active, setActive] = useState(0);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [step, setStep] = useState<Step>("amount");
  const [dir, setDir] = useState(1);
  const [amountText, setAmountText] = useState("");
  const [amountTouched, setAmountTouched] = useState(false);
  const [method, setMethod] = useState<PayoutMethod>("card");
  const [choice, setChoice] = useState<Record<PayoutMethod, string>>({ card: NEW, sbp: NEW, crypto: NEW });
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [touched, setTouched] = useState(false);
  const [save, setSave] = useState(true);
  const [busy, setBusy] = useState(false);
  const [bankOpen, setBankOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const key = useRef(newIdempotencyKey());
  const [bodyRef, height, bodyNode] = useAutoHeight();
  // Новый шаг — с начала, а не с прокрутки прошлого.
  useEffect(() => {
    bodyNode.current?.closest(".sheet__body")?.scrollTo({ top: 0 });
  }, [step, bodyNode]);

  const currency = options?.currency ?? "RUB";
  const money = useCallback((n: number) => formatMoney(n, currency), [currency]);

  // Всё стираем при закрытии: реквизиты не должны жить дольше шита.
  const wipe = useCallback(() => {
    setDraft(EMPTY);
    setTouched(false);
    setConfirmDelete(null);
  }, []);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoadError(null);
    try {
      const [opts, list] = await Promise.all([api.seller.payouts.options({ signal }), api.seller.payouts.list({ signal })]);
      setOptions(opts);
      setActive(list.items.filter((p) => p.status === "pending" || p.status === "processing").length);
      const first = (m: PayoutMethod) => opts.saved.find((s) => s.method === m)?.id ?? NEW;
      setChoice({ card: first("card"), sbp: first("sbp"), crypto: first("crypto") });
      if (opts.saved[0]) setMethod(opts.saved[0].method);
    } catch (e) {
      if (!signal?.aborted) setLoadError(e);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      wipe();
      setBankOpen(false);
      return;
    }
    setStep("amount");
    setDir(1);
    setAmountText("");
    setAmountTouched(false);
    setSave(true);
    setOptions(null);
    key.current = newIdempotencyKey();
    const ctrl = new AbortController();
    void load(ctrl.signal);
    return () => ctrl.abort();
  }, [open, load, wipe]);

  const amount = amountText ? Number(amountText) : null;
  const amountErr = options ? amountError(amount, options.min_amount, options.available, money) : null;
  const tooMany = !!options && active >= options.max_pending;
  const notEnough = !!options && options.available < options.min_amount;

  const savedFor = useMemo(() => (options?.saved ?? []).filter((s) => s.method === method), [options, method]);
  const selectedSaved = choice[method] !== NEW ? savedFor.find((s) => s.id === choice[method]) ?? null : null;
  const isNew = !selectedSaved;

  // Ошибки реквизитов: живые — когда ввод «закончен» по длине, остальные — после «Дальше».
  const errors = useMemo(() => {
    const e: Partial<Record<"card" | "holder" | "phone" | "bank" | "recipient" | "address" | "memo", string>> = {};
    if (!isNew) return e;
    if (method === "card") {
      const ce = cardError(draft.cardNumber);
      if (ce) e.card = ce;
      const he = holderError(draft.cardHolder);
      if (he) e.holder = he;
    } else if (method === "sbp") {
      const pe = phoneError(draft.phone);
      if (pe) e.phone = pe;
      if (!draft.bank) e.bank = "Выберите банк";
      const re = recipientError(draft.recipient);
      if (re) e.recipient = re;
    } else {
      const ae = cryptoAddressError(draft.network, draft.address);
      if (ae) e.address = ae;
      if (isTonNetwork(draft.network)) {
        const me = memoError(draft.memo);
        if (me) e.memo = me;
      }
    }
    return e;
  }, [isNew, method, draft]);
  const detailsOk = Object.keys(errors).length === 0;

  const show = (k: keyof typeof errors, live = false) => (touched || live ? errors[k] : undefined);
  const cardLive = draft.cardNumber.length >= 16;
  const phoneLive = draft.phone.length === 10;
  const addressLive = draft.address.trim().length >= (draft.network === "BTC" ? 26 : 34);

  const go = (next: Step, d = 1) => {
    setDir(d);
    setStep(next);
  };

  const toMethod = () => {
    setAmountTouched(true);
    if (amountErr || tooMany) {
      haptic.warning();
      return;
    }
    go("method");
  };

  const toConfirm = () => {
    setTouched(true);
    if (!detailsOk) {
      haptic.warning();
      // Показываем первую ошибку, даже если она ниже края шита.
      window.setTimeout(() => {
        const el = bodyNode.current?.querySelector(".field.has-error");
        el?.scrollIntoView({ block: "center", behavior: "smooth" });
      }, 60);
      return;
    }
    key.current = newIdempotencyKey();
    go("confirm");
  };

  const submit = async () => {
    if (!options || amount === null) return;
    const body: CreatePayoutRequest = { method, amount };
    if (selectedSaved) body.saved_destination_id = selectedSaved.id;
    else if (method === "card") body.card = { number: draft.cardNumber, holder: draft.cardHolder.trim() || undefined };
    else if (method === "sbp") body.sbp = { phone: normalizePhone(draft.phone) ?? "", bank_id: draft.bank?.id ?? "", recipient: draft.recipient.trim() };
    else body.crypto = { network: draft.network, address: draft.address.trim(), memo: isTonNetwork(draft.network) ? draft.memo.trim() || undefined : undefined };
    if (isNew) body.save = save;
    setBusy(true);
    try {
      const res = await api.seller.payouts.create(body, { idempotencyKey: key.current });
      wipe();
      haptic.success();
      go("done");
      onCreated?.(res);
    } catch (e) {
      haptic.error();
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  // Успех звучит и уводит в историю.
  useEffect(() => {
    if (step !== "done") return;
    const t = window.setTimeout(() => {
      onClose();
      onFinished?.();
    }, 1900);
    return () => window.clearTimeout(t);
  }, [step, onClose, onFinished]);

  const removeSaved = async (s: SavedPayoutDestination) => {
    setDeleting(true);
    try {
      await api.seller.payouts.deleteSaved(s.id);
      haptic.success();
      toast.success("Реквизиты удалены", { silent: true });
      setOptions((o) => (o ? { ...o, saved: o.saved.filter((x) => x.id !== s.id) } : o));
      setChoice((c) => (c[s.method] === s.id ? { ...c, [s.method]: NEW } : c));
      setConfirmDelete(null);
    } catch (e) {
      haptic.error();
      toast.error(errorMessage(e));
    } finally {
      setDeleting(false);
    }
  };

  const patch = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));

  const footer = (() => {
    if (!options || step === "done") return undefined;
    if (step === "amount")
      return (
        <GlassButton size="lg" block onClick={toMethod} disabled={tooMany || notEnough} className={amountErr && amountTouched ? "pw-soft-off" : undefined} iconRight={<ChevronRight />}>
          Дальше
        </GlassButton>
      );
    if (step === "method")
      return (
        <div className="sp-sheet-actions">
          <GlassButton variant="glass" size="lg" icon={<ArrowLeft />} aria-label="Назад" onClick={() => go("amount", -1)} />
          <GlassButton size="lg" block onClick={toConfirm} className={!detailsOk ? "pw-soft-off" : undefined} aria-disabled={!detailsOk || undefined} iconRight={<ChevronRight />}>
            Дальше
          </GlassButton>
        </div>
      );
    return (
      <div className="sp-sheet-actions">
        <GlassButton variant="glass" size="lg" icon={<ArrowLeft />} aria-label="Назад" onClick={() => go("method", -1)} disabled={busy} />
        <GlassButton size="lg" block loading={busy} haptic="heavy" onClick={submit} disabled={method === "sbp" && isNew && !draft.bank}>
          Отправить заявку
        </GlassButton>
      </div>
    );
  })();

  const slide = {
    initial: { opacity: 0, x: 28 * dir },
    animate: { opacity: 1, x: 0 },
    exit: { opacity: 0, x: -24 * dir, transition: { duration: 0.14 } },
    transition: springs.gentle,
  };

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        dismissible={!busy && step !== "done" && !bankOpen}
        title={STEP_TITLE[step]}
        subtitle={step !== "done" && options ? `Шаг ${STEP_NUM[step]} из 3` : undefined}
        footer={footer}
      >
        <motion.div animate={{ height }} transition={springs.gentle} style={{ overflow: "hidden" }}>
          <div ref={bodyRef} className="pw-sheet">
            {loadError && !options ? (
              <EmptyState compact art="error" title="Не получилось загрузить" text={errorMessage(loadError)} action={<GlassButton variant="glass" onClick={() => void load()}>Повторить</GlassButton>} />
            ) : !options ? (
              <div className="stack">
                <Skeleton h={120} r="xl" />
                <Skeleton h={44} r="pill" w={120} />
              </div>
            ) : (
              <AnimatePresence mode="wait" initial={false}>
                {step === "amount" && (
                  <motion.div key="amount" {...slide}>
                    <AmountStep
                      text={amountText}
                      onText={(t) => setAmountText(t)}
                      onBlur={() => amountText && setAmountTouched(true)}
                      available={options.available}
                      min={options.min_amount}
                      currency={currency}
                      money={money}
                      error={amountTouched || (amount !== null && amount > options.available) ? amountErr : null}
                      tooMany={tooMany ? options.max_pending : 0}
                      notEnough={notEnough}
                    />
                  </motion.div>
                )}

                {step === "method" && (
                  <motion.div key="method" className="stack pw-method-step" {...slide}>
                    <SegmentedControl
                      label="Способ вывода"
                      options={METHODS.map((m) => ({ value: m.value, label: m.label, icon: m.icon }))}
                      value={method}
                      onChange={(m) => {
                        setMethod(m);
                        setTouched(false);
                        setConfirmDelete(null);
                      }}
                    />

                    {savedFor.length > 0 && (
                      <div className="pw-saved" role="radiogroup" aria-label="Сохранённые реквизиты">
                        {savedFor.map((s) => (
                          <SavedCard
                            key={s.id}
                            saved={s}
                            selected={choice[method] === s.id}
                            onSelect={() => {
                              haptic.select();
                              setChoice((c) => ({ ...c, [method]: s.id }));
                              setConfirmDelete(null);
                            }}
                            confirming={confirmDelete === s.id}
                            deleting={deleting && confirmDelete === s.id}
                            onAskDelete={() => setConfirmDelete(s.id)}
                            onCancelDelete={() => setConfirmDelete(null)}
                            onDelete={() => void removeSaved(s)}
                          />
                        ))}
                        <button
                          type="button"
                          role="radio"
                          aria-checked={isNew}
                          className={`pw-choice pw-choice--new ${isNew ? "is-selected" : ""}`}
                          onClick={() => {
                            haptic.select();
                            setChoice((c) => ({ ...c, [method]: NEW }));
                            setConfirmDelete(null);
                          }}
                        >
                          <span className="pw-choice__icon">
                            <Plus />
                          </span>
                          <span className="pw-choice__body">
                            <span className="pw-choice__title">Новые реквизиты</span>
                          </span>
                          <Radio on={isNew} />
                        </button>
                      </div>
                    )}

                    <AnimatePresence mode="wait" initial={false}>
                      {isNew && (
                        <motion.div key={method} className="stack pw-form" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6, transition: { duration: 0.12 } }} transition={springs.gentle}>
                          {method === "card" && <CardForm draft={draft} patch={patch} cardErr={show("card", cardLive)} holderErr={show("holder", true)} />}
                          {method === "sbp" && (
                            <SbpForm draft={draft} patch={patch} phoneErr={show("phone", phoneLive)} bankErr={show("bank")} recipientErr={show("recipient")} onPickBank={() => setBankOpen(true)} />
                          )}
                          {method === "crypto" && (
                            <CryptoForm draft={draft} patch={patch} networks={options.crypto_networks} addressErr={show("address", addressLive)} memoErr={show("memo", true)} />
                          )}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                )}

                {step === "confirm" && amount !== null && (
                  <motion.div key="confirm" className="stack" {...slide}>
                    <Glass className="pw-summary" radius="xl" refract={false} tint="tangerine">
                      <span className="pw-summary__k">К выводу</span>
                      <span className="pw-summary__amount t-num">
                        {currency === "XTR" && <StarGlyph size={26} />}
                        {formatMoney(amount, currency).replace(/\s?(₽|Stars)$/, "")}
                        {currency === "RUB" && <span className="pw-summary__rub">₽</span>}
                      </span>
                      <div className="pw-summary__rows">
                        <SummaryRow k="Способ" v={method === "card" ? "На карту" : method === "sbp" ? "По СБП" : selectedSaved ? "Крипта" : `Крипта · ${NETWORK_LABEL[draft.network]}`} lead={<MethodIcon method={method} size={32} network={method === "crypto" ? (selectedSaved ? guessNetwork(selectedSaved.label) : draft.network) : undefined} />} />
                        <SummaryRow k="Куда" v={selectedSaved ? selectedSaved.label : destinationPreview(method, draft)} mono={method === "crypto"} />
                        {isNew && method === "sbp" && draft.bank && <SummaryRow k="Банк" v={draft.bank.name} lead={<BankAvatar name={draft.bank.name} size={32} />} />}
                        {isNew && method === "sbp" && <SummaryRow k="Получатель" v={draft.recipient.trim()} />}
                        {isNew && method === "crypto" && isTonNetwork(draft.network) && draft.memo.trim() && <SummaryRow k="Комментарий" v={draft.memo.trim()} />}
                      </div>
                    </Glass>
                    {isNew && (
                      <label className="pw-check">
                        <input type="checkbox" checked={save} onChange={(e) => (haptic.select(), setSave(e.target.checked))} />
                        <span className="pw-check__box" aria-hidden="true">
                          <Check />
                        </span>
                        <span>
                          Запомнить реквизиты
                          <small>В следующий раз не придётся вводить</small>
                        </span>
                      </label>
                    )}
                    <p className="pw-fineprint">Сумма сразу уйдёт из доступного баланса. Если заявку отклонят, деньги вернутся.</p>
                  </motion.div>
                )}

                {step === "done" && (
                  <motion.div key="done" className="pw-done" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    <SuccessBurst withHaptic={false} title="Заявка отправлена" text="Переведём после проверки. Статус — в истории выводов" />
                  </motion.div>
                )}
              </AnimatePresence>
            )}
          </div>
        </motion.div>
      </Sheet>

      {options && (
        <BankPicker
          open={open && bankOpen}
          onClose={() => setBankOpen(false)}
          banks={options.sbp_banks}
          value={draft.bank?.id ?? null}
          onSelect={(b) => patch({ bank: b })}
        />
      )}
    </>
  );
}

function destinationPreview(method: PayoutMethod, d: Draft): string {
  if (method === "card") return `Карта ${maskCard(d.cardNumber)}`;
  if (method === "sbp") return maskPhone("+7" + d.phone);
  return shortAddress(d.address);
}

// ───────────── Шаг 1: сумма ─────────────

function AmountStep({
  text,
  onText,
  onBlur,
  available,
  min,
  currency,
  money,
  error,
  tooMany,
  notEnough,
}: {
  text: string;
  onText: (t: string) => void;
  onBlur: () => void;
  available: number;
  min: number;
  currency: "RUB" | "XTR";
  money: (n: number) => string;
  error: string | null;
  tooMany: number;
  notEnough: boolean;
}) {
  const id = useId();
  const shown = text ? formatNumber(Number(text)) : "";
  if (tooMany) {
    return <EmptyState compact art="orders" title={`Уже ${tooMany} заявки ждут выплаты`} text="Новую можно отправить, когда одну из них обработают." />;
  }
  return (
    <div className="pw-amount">
      <label className="pw-amount__label" htmlFor={id}>
        Сколько вывести
      </label>
      <div className={`pw-amount__field ${error ? "has-error" : ""}`}>
        {currency === "XTR" && <StarGlyph size={34} />}
        <span className="pw-amount__grow" data-value={shown || "0"}>
          <input
            id={id}
            className="pw-amount__input t-num"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="off"
            enterKeyHint="next"
            placeholder="0"
            size={1}
            maxLength={11}
            value={shown}
            disabled={notEnough}
            aria-invalid={!!error || undefined}
            aria-describedby={`${id}-hint`}
            onChange={(e) => {
              let d = digitsOnly(e.target.value).replace(/^0+/, "").slice(0, 8);
              // Стёрли пробел между разрядами — стираем и цифру перед ним.
              if (e.target.value.length < shown.length && d === text) d = d.slice(0, -1);
              onText(d);
            }}
            onBlur={onBlur}
          />
        </span>
        {currency === "RUB" && <span className="pw-amount__cur">₽</span>}
      </div>
      {!notEnough && (
        <div className="pw-amount__quick">
          <Chip selected={!!text && Number(text) === available} onClick={() => onText(String(available))}>
            Всё · {money(available)}
          </Chip>
        </div>
      )}
      <AnimatePresence mode="wait" initial={false}>
        <motion.p key={error ?? (notEnough ? "ne" : "hint")} id={`${id}-hint`} className={`pw-amount__hint ${error ? "is-error" : ""}`} role={error ? "alert" : undefined} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={springs.snappy}>
          {error ?? (notEnough ? `Вывести можно от ${money(min)}. Пока доступно ${money(available)}` : `Доступно ${money(available)} · от ${money(min)}`)}
        </motion.p>
      </AnimatePresence>
    </div>
  );
}

// ───────────── Шаг 2: реквизиты ─────────────

function Radio({ on }: { on: boolean }) {
  return (
    <span className={`pw-radio ${on ? "is-on" : ""}`} aria-hidden="true">
      <AnimatePresence>{on && <motion.span className="pw-radio__dot" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={springs.bouncy} />}</AnimatePresence>
    </span>
  );
}

function SavedCard({
  saved,
  selected,
  onSelect,
  confirming,
  deleting,
  onAskDelete,
  onCancelDelete,
  onDelete,
}: {
  saved: SavedPayoutDestination;
  selected: boolean;
  onSelect: () => void;
  confirming: boolean;
  deleting: boolean;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onDelete: () => void;
}) {
  return (
    <motion.div layout className={`pw-choice-wrap ${selected ? "is-selected" : ""}`} transition={springs.layout}>
      <AnimatePresence mode="wait" initial={false}>
        {confirming ? (
          <motion.div key="confirm" className="pw-choice pw-choice--confirm" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}>
            <span className="pw-choice__body">
              <span className="pw-choice__title">Удалить реквизиты?</span>
              <span className="pw-choice__sub">{saved.label}</span>
            </span>
            <GlassButton variant="ghost" size="sm" onClick={onCancelDelete} disabled={deleting}>
              Нет
            </GlassButton>
            <GlassButton variant="danger" size="sm" loading={deleting} onClick={onDelete}>
              Удалить
            </GlassButton>
          </motion.div>
        ) : (
          <motion.div key="row" className="pw-choice-row" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <button type="button" role="radio" aria-checked={selected} className={`pw-choice ${selected ? "is-selected" : ""}`} onClick={onSelect}>
              <MethodIcon method={saved.method} size={36} network={saved.method === "crypto" ? guessNetwork(saved.label) : undefined} />
              <span className="pw-choice__body">
                <span className="pw-choice__title">{saved.label}</span>
                <span className="pw-choice__sub">Последний раз {formatRelative(saved.last_used_at)}</span>
              </span>
              <span className="pw-choice__gap" aria-hidden="true" />
              <Radio on={selected} />
            </button>
            <button type="button" className="pw-choice__del" aria-label={`Удалить: ${saved.label}`} onClick={onAskDelete}>
              <Trash2 />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function CardForm({ draft, patch, cardErr, holderErr }: { draft: Draft; patch: (p: Partial<Draft>) => void; cardErr?: string; holderErr?: string }) {
  const brand = cardBrand(draft.cardNumber);
  return (
    <>
      <Field
        label="Номер карты"
        inputMode="numeric"
        autoComplete="cc-number"
        name="cc-number"
        placeholder="0000 0000 0000 0000"
        className="pw-mono-field"
        value={formatCardNumber(draft.cardNumber)}
        maxLength={23}
        onChange={(e) => {
          const prev = formatCardNumber(draft.cardNumber);
          let d = digitsOnly(e.target.value).slice(0, 19);
          // Стёрли пробел — стираем и цифру перед ним.
          if (e.target.value.length < prev.length && d === draft.cardNumber) d = d.slice(0, -1);
          patch({ cardNumber: d });
        }}
        trailing={
          <AnimatePresence mode="wait">
            {brand && (
              <motion.span key={brand} initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }} transition={springs.bouncy}>
                <CardBrandMark brand={brand} />
              </motion.span>
            )}
          </AnimatePresence>
        }
        error={cardErr}
      />
      <Field
        label="Имя на карте"
        hint="Необязательно"
        autoComplete="cc-name"
        autoCapitalize="characters"
        placeholder="IVAN PETROV"
        maxLength={60}
        value={draft.cardHolder}
        onChange={(e) => patch({ cardHolder: e.target.value })}
        error={holderErr}
      />
    </>
  );
}

function SbpForm({ draft, patch, phoneErr, bankErr, recipientErr, onPickBank }: { draft: Draft; patch: (p: Partial<Draft>) => void; phoneErr?: string; bankErr?: string; recipientErr?: string; onPickBank: () => void }) {
  const bankId = useId();
  return (
    <>
      <Field
        label="Телефон получателя"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        placeholder="+7 (999) 123-45-67"
        value={formatPhoneNational(draft.phone)}
        onChange={(e) => {
          const v = e.target.value;
          const prev = formatPhoneNational(draft.phone);
          let n = phoneNational(v);
          // Первой набрали 8 или 7 — это код страны, он уже есть в маске.
          if (!draft.phone && /^[78]$/.test(digitsOnly(v))) n = "";
          // Стёрли скобку, пробел или дефис — стираем и цифру перед ними.
          else if (v.length < prev.length && n === draft.phone) n = n.slice(0, -1);
          patch({ phone: n });
        }}
        error={phoneErr}
      />
      <div className={`field ${bankErr ? "has-error" : ""}`}>
        <div className="field__top">
          <span className="field__label" id={bankId}>
            Банк получателя
          </span>
        </div>
        <motion.button type="button" className={`pw-bank-btn ${draft.bank ? "is-set" : ""}`} aria-labelledby={bankId} aria-describedby={bankErr ? `${bankId}-err` : undefined} whileTap={{ scale: 0.98 }} transition={springs.press} onClick={() => (haptic.tap(), onPickBank())}>
          {draft.bank ? <BankAvatar name={draft.bank.name} size={32} /> : <span className="pw-bank-btn__ph" aria-hidden="true" />}
          <span className="pw-bank-btn__name">{draft.bank?.name ?? "Выберите банк"}</span>
          <ChevronRight className="pw-bank-btn__chev" aria-hidden="true" />
        </motion.button>
        <AnimatePresence initial={false}>
          {bankErr && (
            <motion.p id={`${bankId}-err`} className="field__msg field__msg--error" role="alert" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              {bankErr}
            </motion.p>
          )}
        </AnimatePresence>
      </div>
      <Field
        label="Получатель"
        hint="Имя и фамилия, как в банке"
        autoComplete="name"
        autoCapitalize="words"
        placeholder="Иван Петров"
        maxLength={80}
        value={draft.recipient}
        onChange={(e) => patch({ recipient: e.target.value })}
        error={recipientErr}
      />
    </>
  );
}

function CryptoForm({ draft, patch, networks, addressErr, memoErr }: { draft: Draft; patch: (p: Partial<Draft>) => void; networks: PayoutOptions["crypto_networks"]; addressErr?: string; memoErr?: string }) {
  const net = networks.find((n) => n.id === draft.network);
  const paste = async () => {
    try {
      const t = (await navigator.clipboard.readText()).trim();
      if (!t) {
        toast.info("В буфере пусто");
        return;
      }
      haptic.tap();
      patch({ address: t.slice(0, 120) });
    } catch {
      toast.info("Не получилось вставить — вставьте адрес вручную");
    }
  };
  return (
    <>
      <div className="pw-networks" role="radiogroup" aria-label="Сеть">
        {networks.map((n) => (
          <Chip key={n.id} role="radio" aria-checked={draft.network === n.id} selected={draft.network === n.id} onClick={() => patch({ network: n.id })}>
            {NETWORK_LABEL[n.id] ?? n.label}
          </Chip>
        ))}
      </div>
      {net && <p className="pw-net-hint">{net.hint}</p>}
      <Field
        label="Адрес кошелька"
        className="pw-mono-field"
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        placeholder={draft.network === "USDT_TRC20" ? "T…" : draft.network === "BTC" ? "bc1…" : "UQ…"}
        maxLength={120}
        value={draft.address}
        onChange={(e) => patch({ address: e.target.value.replace(/\s+/g, "") })}
        trailing={
          <button type="button" className="pw-paste" onClick={() => void paste()} aria-label="Вставить из буфера">
            <ClipboardPaste />
          </button>
        }
        error={addressErr}
      />
      {isTonNetwork(draft.network) && (
        <Field label="Комментарий к переводу" hint="Нужен, если кошелёк на бирже" autoComplete="off" maxLength={120} value={draft.memo} onChange={(e) => patch({ memo: e.target.value })} error={memoErr} />
      )}
      <div className="pw-warn" role="note">
        <TriangleAlert aria-hidden="true" />
        <span>Проверьте сеть — перевод в другую сеть не вернуть</span>
      </div>
    </>
  );
}

// ───────────── Шаг 3 ─────────────

function SummaryRow({ k, v, lead, mono }: { k: string; v: ReactNode; lead?: ReactNode; mono?: boolean }) {
  return (
    <div className="pw-summary__row">
      {lead}
      <span className="pw-summary__k2">{k}</span>
      <span className={`pw-summary__v ${mono ? "t-mono" : ""}`}>{v}</span>
    </div>
  );
}
