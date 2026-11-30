// ЗАГОТОВКА профиля (/profile): пользователь, iPhone, заявка «Стать продавцом».

import { useState } from "react";
import { Smartphone, Store } from "lucide-react";
import { api, errorMessage } from "../../api";
import { EmptyState, Field, Glass, GlassButton, ListRow, PageHeader, SellerAvatar, Sheet, TextArea, TonePill, toast } from "../../components/ui";
import { SELLER_STATUS } from "../../lib/labels";
import { useAsync } from "../../lib/useAsync";
import { useMe } from "../../app/MeProvider";
import "../features.css";

export default function ProfilePage() {
  const { me, reload } = useMe();
  const { data: application, reload: reloadApp } = useAsync((signal) => api.seller.application({ signal }), [me?.seller_status]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ display_name: "", about: "", contact: "" });
  const [busy, setBusy] = useState(false);
  if (!me) return null;
  const name = [me.user.first_name, me.user.last_name].filter(Boolean).join(" ");
  const status = SELLER_STATUS[me.seller_status];

  const submit = async () => {
    setBusy(true);
    try {
      await api.seller.apply(form);
      toast.success("Заявка отправлена", { description: "Ответ придёт в бот" });
      setOpen(false);
      await Promise.all([reload(), reloadApp()]);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page has-tabbar">
      <PageHeader eyebrow="Профиль" title={name} subtitle={me.user.username ? `@${me.user.username}` : undefined} lead={<SellerAvatar name={name} size={64} />} />
      <Glass className="list-group" radius="xl" refract={false}>
        <ListRow lead={<span className="list-row__lead-icon"><Smartphone /></span>} title="Мой iPhone" subtitle={me.device ? `${me.device.model}, iOS ${me.device.ios}` : "Выберете при первой покупке"} />
        <ListRow lead={<span className="list-row__lead-icon"><Store /></span>} title="Продажи" trail={<TonePill tone={status.tone}>{status.label}</TonePill>} />
      </Glass>

      <section className="section">
        {me.seller_status === "none" || me.seller_status === "rejected" ? (
          <EmptyState
            compact
            art="seller"
            title="Продавайте установки"
            text="Есть Apple ID с нужными приложениями? Подайте заявку — администратор проверит её за день."
            action={<GlassButton onClick={() => setOpen(true)}>Стать продавцом</GlassButton>}
          />
        ) : me.seller_status === "pending" ? (
          <EmptyState compact art="soon" title="Заявка на проверке" text={application ? `«${application.display_name}». Ответ придёт в бот.` : "Ответ придёт в бот."} />
        ) : null}
      </section>

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title="Заявка продавца"
        subtitle="Коротко о себе — это увидит администратор"
        footer={<GlassButton size="lg" block loading={busy} onClick={submit}>Отправить заявку</GlassButton>}
      >
        <div className="stack" style={{ gap: 16 }}>
          <Field label="Название витрины" placeholder="Например, AppBank" maxLength={40} value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
          <TextArea label="О себе" placeholder="Какие приложения продаёте, как быстро отвечаете" maxLength={500} value={form.about} onChange={(e) => setForm({ ...form, about: e.target.value })} />
          <Field label="Контакт" placeholder="@username" maxLength={64} value={form.contact} onChange={(e) => setForm({ ...form, contact: e.target.value })} />
        </div>
      </Sheet>
    </div>
  );
}
