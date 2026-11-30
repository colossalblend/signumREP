// Витрина дизайн-системы (#/kit). Скрытый экран — открывается из «Демо» или по прямой ссылке.

import { useState, type ReactNode } from "react";
import { Bell, Heart, KeyRound, Mail, Plus, Search, Settings2, Share2, Trash2, Wallet, TrendingUp, Clock } from "lucide-react";
import type { OrderStatus } from "../../api/types";
import {
  AnimatedNumber, AppIcon, Chip, EmptyState, Field, Glass, GlassButton, IconButton, ListRow, NumberField, OtpCode, PageHeader, Price,
  SecretField, SegmentedControl, SellerAvatar, Sheet, Skeleton, SkeletonRow, Sparkline, StarGlyph, StatCard, StatusPill, SuccessBurst, TextArea, toast, TonePill,
} from "../../components/ui";
import "./kit.css";

const STATUSES: OrderStatus[] = ["pending_payment", "paid", "delivered", "completed", "disputed", "refunded", "expired"];
const APPS = [
  { title: "ВКонтакте", color: "#0077FF" },
  { title: "Т-Банк", color: "#FFDD2D" },
  { title: "СберБанк", color: "#21A038" },
  { title: "Альфа-Банк", color: "#EF3124" },
  { title: "VK Музыка", color: "#FF3347" },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="kit-section">
      <h2 className="t-eyebrow kit-section__title">{title}</h2>
      {children}
    </section>
  );
}

export default function KitPage() {
  const [seg, setSeg] = useState<"all" | "active" | "done">("all");
  const [chip, setChip] = useState("finance");
  const [sheet, setSheet] = useState(false);
  const [price, setPrice] = useState<number | null>(149);
  const [text, setText] = useState("");
  const [code, setCode] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [burst, setBurst] = useState(0);
  const [num, setNum] = useState(1280);
  const [loading, setLoading] = useState(false);

  const askCode = () => {
    setCode(null);
    setWaiting(true);
    window.setTimeout(() => {
      setWaiting(false);
      setCode(String(Math.floor(Math.random() * 1e6)).padStart(6, "0"));
    }, 1800);
  };

  return (
    <div className="page kit">
      <PageHeader eyebrow="Дизайн-система" title="Сочное стекло" subtitle="Все компоненты Signum Market на одном экране" actions={<IconButton icon={<Settings2 />} label="Настройки" />} />

      <Section title="Стекло">
        <div className="kit-glass-grid">
          <Glass className="kit-tile" intensity="soft">soft</Glass>
          <Glass className="kit-tile">regular</Glass>
          <Glass className="kit-tile" intensity="strong">strong</Glass>
          <Glass className="kit-tile" tint="tangerine" interactive>мандарин</Glass>
          <Glass className="kit-tile" tint="grapefruit" interactive>грейпфрут</Glass>
          <Glass className="kit-tile" tint="lime" interactive>лайм</Glass>
          <Glass className="kit-tile" tint="sun" interactive>солнце</Glass>
          <Glass className="kit-tile" tint="plum" interactive>слива</Glass>
          <Glass className="kit-tile" tint="ink" interactive>чернила</Glass>
        </div>
      </Section>

      <Section title="Кнопки">
        <div className="stack">
          <GlassButton size="lg" block icon={<Wallet />} loading={loading} onClick={() => { setLoading(true); window.setTimeout(() => setLoading(false), 1400); }}>
            Оплатить 149 ₽
          </GlassButton>
          <div className="kit-row">
            <GlassButton variant="glass" icon={<Share2 />}>Стекло</GlassButton>
            <GlassButton variant="ghost">Прозрачная</GlassButton>
          </div>
          <div className="kit-row">
            <GlassButton variant="success">Всё установилось</GlassButton>
            <GlassButton variant="danger" icon={<Trash2 />}>Удалить</GlassButton>
          </div>
          <div className="kit-row">
            <GlassButton size="sm">Маленькая</GlassButton>
            <GlassButton size="sm" variant="glass">Ещё</GlassButton>
            <GlassButton size="sm" disabled>Нельзя</GlassButton>
          </div>
          <div className="kit-row">
            <IconButton icon={<Search />} label="Поиск" />
            <IconButton icon={<Bell />} label="Уведомления" badge={3} />
            <IconButton icon={<Plus />} label="Добавить" variant="primary" />
            <IconButton icon={<Heart />} label="В избранное" variant="ghost" />
            <IconButton icon={<Trash2 />} label="Удалить" variant="danger" />
          </div>
        </div>
      </Section>

      <Section title="Сегменты и чипы">
        <div className="stack">
          <SegmentedControl value={seg} onChange={setSeg} options={[{ value: "all", label: "Все" }, { value: "active", label: "Активные", badge: 2 }, { value: "done", label: "Готово" }]} />
          <div className="h-scroll">
            {[["all", "Все", 12], ["finance", "Финансы", 6], ["social", "Соцсети", 2], ["media", "Медиа", 3], ["utilities", "Утилиты", 2]].map(([id, label, n]) => (
              <Chip key={id} selected={chip === id} count={n as number} onClick={() => setChip(id as string)}>
                {label}
              </Chip>
            ))}
          </div>
        </div>
      </Section>

      <Section title="Цены, иконки, продавцы">
        <Glass className="kit-pad stack">
          <div className="kit-row kit-row--between">
            <Price amount={149} size="xl" />
            <Price amount={1280} currency="XTR" size="xl" />
          </div>
          <div className="kit-row">
            <Price amount={99} prefix="от" />
            <Price amount={349} currency="XTR" size="lg" />
            <Price amount={59} size="sm" />
            <StarGlyph size={22} />
          </div>
          <div className="kit-row">
            {APPS.map((a, i) => (
              <AppIcon key={a.title} app={a} size={[64, 56, 48, 44, 40][i]} />
            ))}
          </div>
          <div className="kit-row">
            {["AppBank", "iStore TR", "FastInstall", "SafeInstall", "US Apps"].map((n, i) => (
              <SellerAvatar key={n} name={n} size={44} verified={i % 2 === 0} />
            ))}
          </div>
        </Glass>
      </Section>

      <Section title="Статусы">
        <div className="kit-wrap">
          {STATUSES.map((s) => (
            <StatusPill key={s} status={s} />
          ))}
          <TonePill tone="success">Одобрен</TonePill>
          <TonePill tone="warning" live>Нужен код</TonePill>
        </div>
      </Section>

      <Section title="Список">
        <Glass className="list-group" radius="xl" refract={false}>
          <ListRow lead={<AppIcon app={APPS[0]} size={48} />} title="ВКонтакте" subtitle="VK · Соцсети" trail={<Price amount={129} prefix="от" />} onClick={() => toast("Открыли приложение")} />
          <ListRow lead={<AppIcon app={APPS[1]} size={48} />} title="Т-Банк" subtitle="Т-Банк · Финансы" trail={<Price amount={179} prefix="от" />} onClick={() => toast("Открыли приложение")} />
          <ListRow lead={<SellerAvatar name="AppBank" size={48} verified />} title="AppBank" subtitle="4,9 · 3 420 продаж" chevron onClick={() => toast("Открыли продавца")} />
        </Glass>
      </Section>

      <Section title="Метрики">
        <div className="stat-grid">
          <StatCard wide label="Баланс" value={num} format="money" icon={<Wallet />} caption="Ещё в пути: 640 ₽" spark={[3, 5, 4, 8, 6, 9, 12]} onClick={() => setNum(num + Math.round(Math.random() * 400))} />
          <StatCard label="Сегодня" value={7} icon={<TrendingUp />} tone="lime" spark={[1, 3, 2, 4, 3, 6, 7]} />
          <StatCard label="Ждут код" value={2} icon={<Clock />} tone="grapefruit" />
        </div>
        <Glass className="kit-pad kit-row kit-row--between" style={{ marginTop: 10 }}>
          <span className="t-display"><AnimatedNumber value={num} /></span>
          <Sparkline data={[4, 6, 5, 9, 7, 11, 10, 14]} tone="sun" width={140} height={48} />
        </Glass>
      </Section>

      <Section title="Код и секреты">
        <Glass className="kit-pad stack">
          <OtpCode code={code} waiting={waiting} expiresAt={code ? new Date(Date.now() + 5 * 60_000).toISOString() : undefined} />
          <GlassButton variant="glass" block onClick={askCode}>Получить код</GlassButton>
          <SecretField label="Apple ID" value="appbank.main@icloud.com" masked={false} icon={<Mail />} />
          <SecretField label="Пароль" value="Juicy-ab1!pass" icon={<KeyRound />} />
        </Glass>
      </Section>

      <Section title="Поля">
        <Glass className="kit-pad stack" style={{ gap: 16 }}>
          <Field label="Apple ID" type="email" placeholder="name@icloud.com" leading={<Mail />} hint="Почта, к которой привязан аккаунт" />
          <Field label="С ошибкой" defaultValue="name@" error="Похоже, в адресе ошибка" />
          <NumberField label="Цена" value={price} onChange={setPrice} min={1} max={100000} step={10} suffix="₽" hint="Сколько заплатит покупатель" />
          <TextArea label="Что пошло не так" placeholder="Например: код не пришёл за 10 минут" maxLength={500} value={text} onChange={(e) => setText(e.target.value)} />
        </Glass>
      </Section>

      <Section title="Загрузка">
        <Glass className="kit-pad">
          <SkeletonRow />
          <SkeletonRow />
          <div className="kit-row" style={{ marginTop: 8 }}>
            <Skeleton w={120} h={36} r="pill" />
            <Skeleton w={36} h={36} r="circle" />
          </div>
        </Glass>
      </Section>

      <Section title="Пустые состояния">
        <div className="kit-glass-grid kit-glass-grid--2">
          {(["orders", "search", "seller", "lock", "key", "soon"] as const).map((a) => (
            <Glass key={a} className="kit-pad" refract={false}>
              <EmptyState compact art={a} title={a === "orders" ? "Заказов нет" : a === "search" ? "Не нашли" : a === "seller" ? "Витрина" : a === "lock" ? "Закрыто" : a === "key" ? "Ключ" : "Скоро"} />
            </Glass>
          ))}
        </div>
      </Section>

      <Section title="Успех, шит, тосты">
        <Glass className="kit-pad stack">
          <SuccessBurst key={burst} title="Оплата прошла" text="Можно устанавливать" withHaptic={burst > 0} />
          <div className="kit-row">
            <GlassButton variant="success" onClick={() => setBurst(burst + 1)}>Ещё раз</GlassButton>
            <GlassButton variant="glass" onClick={() => setSheet(true)}>Открыть шит</GlassButton>
          </div>
          <div className="kit-row">
            <GlassButton size="sm" variant="glass" onClick={() => toast.success("Код скопирован", { description: "Вставьте его в окне входа" })}>Успех</GlassButton>
            <GlassButton size="sm" variant="glass" onClick={() => toast.error("Аккаунт сейчас занят")}>Ошибка</GlassButton>
            <GlassButton size="sm" variant="glass" onClick={() => toast("Заявка отправлена")}>Инфо</GlassButton>
          </div>
        </Glass>
      </Section>

      <Sheet open={sheet} onClose={() => setSheet(false)} title="Выберите продавца" subtitle="Тяните вниз, чтобы закрыть" footer={<GlassButton size="lg" block onClick={() => setSheet(false)}>Готово</GlassButton>}>
        <div className="stack">
          {["AppBank", "iStore TR", "FastInstall"].map((n, i) => (
            <ListRow key={n} lead={<SellerAvatar name={n} size={42} verified={i === 0} />} title={n} subtitle="4,8 · Россия" trail={<Price amount={[149, 129, 199][i]} />} onClick={() => setSheet(false)} />
          ))}
        </div>
      </Sheet>
    </div>
  );
}
