// ЗАГОТОВКА: аккаунты Apple ID продавца (/seller/accounts) + шит «Добавить аккаунт» (вход → код).

import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import { api, errorMessage } from "../../api";
import type { AppleAccount } from "../../api/types";
import { EmptyState, Field, Glass, GlassButton, IconButton, ListRow, PageHeader, SellerAvatar, Sheet, SkeletonRow, TonePill, toast } from "../../components/ui";
import { ACCOUNT_STATUS, storefrontLabel } from "../../lib/labels";
import { useAsync } from "../../lib/useAsync";
import "../features.css";

export default function SellerAccountsPage() {
  const navigate = useNavigate();
  const { data, loading, reload } = useAsync((signal) => api.seller.accounts({ signal }), []);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<{ account: AppleAccount } | null>(null);
  const [form, setForm] = useState({ apple_id: "", password: "", code: "" });
  const [busy, setBusy] = useState(false);

  const close = () => {
    setOpen(false);
    setStep(null);
    setForm({ apple_id: "", password: "", code: "" });
  };

  const submit = async () => {
    setBusy(true);
    try {
      if (!step) {
        const res = await api.seller.addAccount({ apple_id: form.apple_id, password: form.password });
        if (res.needs_code) setStep({ account: res.account });
        else close();
      } else {
        await api.seller.submitCode(step.account.id, form.code);
        toast.success("Аккаунт подключён", { description: "Покупки загружены — отметьте, что продавать" });
        close();
      }
      await reload(true);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <PageHeader eyebrow="Продажи" title="Аккаунты" subtitle="Приложения занятого аккаунта скрыты, пока идёт заказ" actions={<IconButton icon={<Plus />} label="Добавить аккаунт" variant="primary" onClick={() => setOpen(true)} />} />
      {loading && !data ? (
        <Glass className="list-group card-pad" refract={false}><SkeletonRow icon={44} /><SkeletonRow icon={44} /></Glass>
      ) : data?.items.length ? (
        <Glass className="list-group" radius="xl" refract={false}>
          {data.items.map((a) => (
            <ListRow
              key={a.id}
              lead={<SellerAvatar name={a.apple_id_masked} size={44} />}
              title={a.apple_id_masked}
              subtitle={`${storefrontLabel(a.storefront)} · в продаже ${a.apps_selling} из ${a.apps_total}`}
              trail={<TonePill tone={ACCOUNT_STATUS[a.status].tone} live={ACCOUNT_STATUS[a.status].live} size="sm">{ACCOUNT_STATUS[a.status].label}</TonePill>}
              chevron
              onClick={() => navigate(`/seller/accounts/${a.id}`)}
            />
          ))}
        </Glass>
      ) : (
        <EmptyState art="key" title="Аккаунтов пока нет" text="Добавьте Apple ID, с которого будете продавать установки." action={<GlassButton icon={<Plus />} onClick={() => setOpen(true)}>Добавить аккаунт</GlassButton>} />
      )}

      <Sheet
        open={open}
        onClose={close}
        dismissible={!busy}
        title={step ? "Код подтверждения" : "Новый аккаунт"}
        subtitle={step ? `Apple отправила код на устройства ${step.account.apple_id_masked}` : "Войдите в Apple ID, с которого продаёте"}
        footer={<GlassButton size="lg" block loading={busy} onClick={submit}>{step ? "Подтвердить" : "Войти"}</GlassButton>}
      >
        <div className="stack" style={{ gap: 16 }}>
          {busy && <p className="t-sm t-muted">Связываемся с Apple. Иногда это занимает до трёх минут — не закрывайте окно.</p>}
          {step ? (
            <Field label="Код из 6 цифр" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.replace(/\D/g, "") })} hint="В демо подходит 123456" />
          ) : (
            <>
              <Field label="Apple ID" type="email" autoComplete="off" placeholder="name@icloud.com" value={form.apple_id} onChange={(e) => setForm({ ...form, apple_id: e.target.value })} />
              <Field label="Пароль" type="password" autoComplete="off" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} hint="Пароль хранится зашифрованным и никому не показывается" />
            </>
          )}
        </div>
      </Sheet>
    </div>
  );
}
