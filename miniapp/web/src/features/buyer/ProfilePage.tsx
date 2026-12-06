// Профиль (/profile): карточка пользователя, сохранённый iPhone, «Стать продавцом», помощь.

import { useEffect, useId, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, m as motion } from "motion/react";
import { BadgeCheck, ChevronDown, ChevronRight, Clock3, FileText, LifeBuoy, ShoppingBag, Smartphone, Store } from "lucide-react";
import { api, errorMessage, newIdempotencyKey } from "../../api";
import type { SellerApplication } from "../../api/types";
import { Field, Glass, GlassButton, PageHeader, SellerAvatar, Sheet, Skeleton, TextArea, TonePill, toast } from "../../components/ui";
import { TermsSheet } from "../legal/TermsSheet";
import { SELLER_STATUS } from "../../lib/labels";
import { formatDate } from "../../lib/format";
import { useAsync } from "../../lib/useAsync";
import { haptic, openExternal } from "../../lib/telegram";
import { springs } from "../../lib/motion";
import { useMe } from "../../app/MeProvider";
import { DevicePickerSheet } from "./DevicePicker";
import { PhoneGlyph } from "./components/PhoneGlyph";
import "./buyer.css";

export default function ProfilePage() {
  const { me, reload } = useMe();
  const navigate = useNavigate();
  const { data: application, loading: appLoading, reload: reloadApp } = useAsync((signal) => api.seller.application({ signal }), [me?.seller_status]);
  const [formOpen, setFormOpen] = useState(false);
  const [deviceOpen, setDeviceOpen] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);
  if (!me) return null;
  const name = [me.user.first_name, me.user.last_name].filter(Boolean).join(" ");
  const status = me.seller_status;

  return (
    <div className="page has-tabbar profile">
      <PageHeader eyebrow="Профиль" title={name} subtitle={me.user.username ? `@${me.user.username}` : undefined} lead={<UserPhoto name={name} url={me.user.photo_url} />} />

      <motion.div className="stack" style={{ gap: 12 }} initial="hidden" animate="show" variants={{ hidden: {}, show: { transition: { staggerChildren: 0.06 } } }}>
        {/* iPhone */}
        <Rise>
          <Glass as="button" type="button" className="device-card" radius="xl" refract={false} interactive onClick={() => (haptic.tap(), setDeviceOpen(true))} aria-label="Сменить iPhone">
            <span className="device-card__art">{me.device ? <PhoneGlyph model={me.device.model} size={52} /> : <Smartphone aria-hidden="true" />}</span>
            <span className="device-card__text">
              <span className="t-eyebrow">Мой iPhone</span>
              <span className="device-card__model">{me.device ? me.device.model : "Не выбран"}</span>
              <span className="t-sm t-faint">{me.device ? `iOS ${me.device.ios}` : "Спросим при первой покупке"}</span>
            </span>
            <span className="device-card__action">{me.device ? "Сменить" : "Выбрать"}</span>
          </Glass>
        </Rise>

        {/* Продавец */}
        <Rise>
          {status === "approved" ? (
            <Glass className="seller-promo seller-promo--ok" radius="xl" refract={false} tint="lime">
              <div className="seller-promo__head">
                <span className="seller-promo__icon">
                  <BadgeCheck aria-hidden="true" />
                </span>
                <span>
                  <span className="t-h3">Вы продавец</span>
                  <span className="seller-promo__text">Аккаунты, цены и коды — в разделе «Продажи».</span>
                </span>
              </div>
              <GlassButton block iconRight={<ChevronRight />} onClick={() => navigate("/seller")}>
                Открыть «Продажи»
              </GlassButton>
            </Glass>
          ) : status === "pending" ? (
            <Glass className="seller-promo" radius="xl" refract={false} tint="sun">
              <div className="seller-promo__head">
                <span className="seller-promo__icon seller-promo__icon--sun">
                  <Clock3 aria-hidden="true" />
                </span>
                <span>
                  <span className="row" style={{ gap: 8 }}>
                    <span className="t-h3">Заявка на проверке</span>
                  </span>
                  <span className="seller-promo__text">{application ? `«${application.display_name}», отправлена ${formatDate(application.submitted_at)}. ` : ""}Ответ придёт в бота, обычно в течение дня.</span>
                </span>
              </div>
            </Glass>
          ) : status === "suspended" ? (
            <Glass className="seller-promo" radius="xl" refract={false} tint="grapefruit">
              <div className="seller-promo__head">
                <span className="seller-promo__icon seller-promo__icon--danger">
                  <Store aria-hidden="true" />
                </span>
                <span>
                  <span className="t-h3">Продажи приостановлены</span>
                  <span className="seller-promo__text">{application?.note ? `Причина: ${application.note}. ` : ""}Напишите в поддержку, если это ошибка.</span>
                </span>
              </div>
            </Glass>
          ) : (
            <Glass className="seller-promo" radius="xl" refract={false} tint="plum">
              <div className="seller-promo__head">
                <span className="seller-promo__icon">
                  <Store aria-hidden="true" />
                </span>
                <span>
                  <span className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                    <span className="t-h3">{status === "rejected" ? "Заявку отклонили" : "Продавайте установки"}</span>
                    {status === "rejected" && <TonePill tone={SELLER_STATUS.rejected.tone} size="sm">{SELLER_STATUS.rejected.label}</TonePill>}
                  </span>
                  <span className="seller-promo__text">
                    {status === "rejected"
                      ? application?.note
                        ? `Причина: ${application.note}. Исправьте и отправьте снова.`
                        : "Исправьте заявку и отправьте снова."
                      : "Есть Apple ID с нужными приложениями? Ставьте их покупателям за свою цену."}
                  </span>
                </span>
              </div>
              {appLoading && status === "rejected" ? (
                <Skeleton h={50} r="pill" />
              ) : (
                <GlassButton block onClick={() => setFormOpen(true)}>
                  {status === "rejected" ? "Подать заново" : "Стать продавцом"}
                </GlassButton>
              )}
            </Glass>
          )}
        </Rise>

        {/* Ссылки */}
        <Rise>
          <Glass className="list-group" radius="xl" refract={false}>
            <LinkRow icon={<ShoppingBag />} title="Мои заказы" onClick={() => navigate("/orders")} />
            {status === "approved" && <LinkRow icon={<Store />} title="Продажи" onClick={() => navigate("/seller")} />}
            <LinkRow icon={<FileText />} title="Правила покупки" onClick={() => setTermsOpen(true)} />
          </Glass>
        </Rise>

        {/* Помощь */}
        <Rise>
          <section className="help" aria-labelledby="help-h">
            <h2 id="help-h" className="t-h3 help__title">
              Помощь
            </h2>
            <Glass className="list-group" radius="xl" refract={false}>
              <Faq q="Как проходит покупка">Выбираете приложение и продавца, указываете iPhone и платите. Сразу после оплаты появятся данные для входа в App Store и кнопка установки.</Faq>
              <Faq q="App Store просит код">Нажмите «Получить код» в заказе — продавец пришлёт его сюда за пару минут. Код действует 5 минут.</Faq>
              <Faq q="Это безопасно?">Вы входите только в App Store — не в настройки iPhone и не в iCloud. После установки выйдите из аккаунта, приложение останется.</Faq>
              <Faq q="Что-то пошло не так">Нажмите «Есть проблема» в заказе. Администратор разберётся, а если установить не получилось — вернёт деньги.</Faq>
            </Glass>
            <GlassButton variant="ghost" block icon={<LifeBuoy />} onClick={() => openExternal(`https://t.me/${encodeURIComponent(me.bot_username)}`)}>
              Написать в поддержку
            </GlassButton>
          </section>
        </Rise>
      </motion.div>

      <ApplySheet
        open={formOpen}
        onClose={() => setFormOpen(false)}
        initial={status === "rejected" ? application ?? null : null}
        onDone={async () => {
          setFormOpen(false);
          await Promise.all([reload(), reloadApp()]);
        }}
      />
      <DevicePickerSheet open={deviceOpen} onClose={() => setDeviceOpen(false)} />
      <TermsSheet open={termsOpen} onClose={() => setTermsOpen(false)} />
    </div>
  );
}

function Rise({ children }: { children: ReactNode }) {
  return <motion.div variants={{ hidden: { opacity: 0, y: 16, scale: 0.98 }, show: { opacity: 1, y: 0, scale: 1, transition: springs.gentle } }}>{children}</motion.div>;
}

function UserPhoto({ name, url }: { name: string; url?: string }) {
  const [broken, setBroken] = useState(false);
  if (url && !broken)
    return (
      <span className="user-photo">
        <img src={url} alt="" width={64} height={64} referrerPolicy="no-referrer" decoding="async" onError={() => setBroken(true)} />
      </span>
    );
  return <SellerAvatar name={name} size={64} />;
}

function LinkRow({ icon, title, onClick }: { icon: ReactNode; title: string; onClick: () => void }) {
  return (
    <button type="button" className="list-row" onClick={() => (haptic.tap(), onClick())}>
      <span className="list-row__lead-icon">{icon}</span>
      <span className="list-row__body">
        <span className="list-row__title">{title}</span>
      </span>
      <span className="list-row__trail">
        <ChevronRight aria-hidden="true" />
      </span>
    </button>
  );
}

function Faq({ q, children }: { q: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className={`faq ${open ? "is-open" : ""}`}>
      <button
        type="button"
        className="faq__q"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          haptic.select();
          setOpen((v) => !v);
        }}
      >
        <span>{q}</span>
        <motion.span animate={{ rotate: open ? 180 : 0 }} transition={springs.snappy} className="faq__chev">
          <ChevronDown aria-hidden="true" />
        </motion.span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div id={id} className="faq__a" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={springs.gentle}>
            <p>{children}</p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function ApplySheet({ open, onClose, initial, onDone }: { open: boolean; onClose: () => void; initial: SellerApplication | null; onDone: () => void }) {
  const [form, setForm] = useState({ display_name: "", about: "", contact: "" });
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(newIdempotencyKey);

  useEffect(() => {
    if (!open) return;
    setKey(newIdempotencyKey());
    setTouched(false);
    if (initial) setForm({ display_name: initial.display_name, about: initial.about, contact: initial.contact });
  }, [open, initial]);

  const errors = {
    display_name: form.display_name.trim().length < 2 ? "Хотя бы 2 символа" : undefined,
    about: form.about.trim().length < 10 ? "Пара предложений: что продаёте и как быстро отвечаете" : undefined,
    contact: form.contact.trim().length < 3 ? "Как с вами связаться" : undefined,
  };
  const valid = !errors.display_name && !errors.about && !errors.contact;

  const submit = async () => {
    setTouched(true);
    if (!valid) {
      haptic.warning();
      return;
    }
    setBusy(true);
    try {
      await api.seller.apply({ display_name: form.display_name.trim(), about: form.about.trim(), contact: form.contact.trim() }, { idempotencyKey: key });
      haptic.success();
      toast.success("Заявка отправлена", { description: "Ответ придёт в бота" });
      onDone();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      dismissible={!busy}
      title="Заявка продавца"
      subtitle="Её прочитает администратор"
      footer={
        <GlassButton size="lg" block loading={busy} onClick={submit}>
          Отправить заявку
        </GlassButton>
      }
    >
      <div className="stack" style={{ gap: 16 }}>
        <Field label="Название витрины" placeholder="Например, AppBank" maxLength={40} value={form.display_name} error={touched ? errors.display_name : undefined} onChange={(e) => setForm({ ...form, display_name: e.target.value })} hint="Так вас увидят покупатели" />
        <TextArea label="О себе" placeholder="Какие приложения продаёте, как быстро отвечаете" maxLength={500} showCount rows={4} value={form.about} error={touched ? errors.about : undefined} onChange={(e) => setForm({ ...form, about: e.target.value })} />
        <Field label="Контакт для связи" placeholder="@username" maxLength={64} value={form.contact} error={touched ? errors.contact : undefined} onChange={(e) => setForm({ ...form, contact: e.target.value })} />
      </div>
    </Sheet>
  );
}
