// Каталог (/admin/apps): все приложения, включая скрытые; правка и добавление.

import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, m as motion } from "motion/react";
import { Check, Eye, EyeOff, Plus } from "lucide-react";
import { api, type CatalogApp, type Category, type CreateAppBody, type UpdateAppBody } from "../../api";
import { AppIcon, Chip, EmptyState, Field, Glass, GlassButton, IconButton, PageHeader, Sheet, SkeletonRow, TonePill } from "../../components/ui";
import { useAsync } from "../../lib/useAsync";
import { CATEGORIES, categoryLabel } from "../../lib/labels";
import { formatNumber } from "../../lib/format";
import { springs } from "../../lib/motion";
import { haptic } from "../../lib/telegram";
import { ErrorBlock } from "../seller/components/ErrorBlock";
import { SearchField } from "../seller/components/SearchField";
import { Toggle } from "../seller/components/Toggle";
import { useAction } from "../seller/components/useAction";
import "./components/admin.css";

const PRESETS = ["#FF6A2B", "#FF3F6C", "#C4F03A", "#FFC83D", "#6E2A5A", "#D886C4", "#0077FF", "#21A038", "#EF3124", "#FFDD2D", "#7A5CFF", "#1E1418"];
const HEX_RE = /^#[0-9A-Fa-f]{6}$/;
const BUNDLE_RE = /^[A-Za-z0-9][A-Za-z0-9.-]{1,154}$/;
const STORE_ID_RE = /^\d{5,12}$/;
const ICON_RE = /^https:\/\/[A-Za-z0-9.-]+(:\d+)?\/[^\s"'<>]*$/;

type Editing = { mode: "edit"; app: CatalogApp } | { mode: "create" };

export default function AdminAppsPage() {
  const { data, error, reload, setData } = useAsync((signal) => api.admin.apps({ signal }), []);
  const { busy, run } = useAction();
  const [query, setQuery] = useState("");
  const [onlyHidden, setOnlyHidden] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const close = useCallback(() => setEditing(null), []);

  const items = data?.items ?? [];
  const hiddenCount = items.filter((a) => a.hidden).length;
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((a) => (!onlyHidden || a.hidden) && (!q || a.title.toLowerCase().includes(q) || a.developer.toLowerCase().includes(q) || a.bundle_id.toLowerCase().includes(q)));
  }, [items, query, onlyHidden]);

  const upsert = (app: CatalogApp) =>
    setData((prev) => {
      const list = prev?.items ?? [];
      const has = list.some((x) => x.id === app.id);
      const next = has ? list.map((x) => (x.id === app.id ? app : x)) : [...list, app];
      return { items: next.sort((a, b) => a.title.localeCompare(b.title, "ru")) };
    });

  const toggleHidden = async (app: CatalogApp) => {
    const res = await run(`hide:${app.id}`, () => api.admin.updateApp(app.id, { hidden: !app.hidden }), app.hidden ? `«${app.title}» снова в каталоге` : `«${app.title}» скрыто`);
    if (res) upsert(res);
  };

  return (
    <div className="page">
      <PageHeader
        eyebrow="Администратор"
        title="Каталог"
        subtitle={data ? `${items.length} приложений · ${hiddenCount} скрыто` : " "}
        actions={<IconButton icon={<Plus />} label="Добавить приложение" variant="primary" onClick={() => setEditing({ mode: "create" })} />}
      >
        <div className="stack ap-tools">
          <SearchField value={query} onChange={setQuery} placeholder="Название или разработчик" />
          <div className="h-scroll ap-chips">
            <Chip selected={!onlyHidden} count={items.length} onClick={() => setOnlyHidden(false)}>
              Все
            </Chip>
            <Chip selected={onlyHidden} count={hiddenCount} icon={<EyeOff />} onClick={() => setOnlyHidden(true)}>
              Скрытые
            </Chip>
          </div>
        </div>
      </PageHeader>

      {error && !data ? (
        <ErrorBlock error={error} onRetry={() => void reload()} />
      ) : !data ? (
        <Glass className="list-group" radius="xl" refract={false}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <SkeletonRow key={i} icon={48} />
          ))}
        </Glass>
      ) : shown.length === 0 ? (
        <EmptyState art="search" title="Ничего не нашлось" text={onlyHidden && !query ? "Скрытых приложений нет." : "Попробуйте другое название."} />
      ) : (
        <motion.div layout>
          <Glass className="list-group" radius="xl" refract={false}>
            <AnimatePresence initial={false}>
              {shown.map((a, i) => (
                <motion.div key={a.id} layout className={`ap-app ${a.hidden ? "is-hidden" : ""}`} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0, transition: { ...springs.gentle, delay: Math.min(i, 12) * 0.025 } }} exit={{ opacity: 0, height: 0 }}>
                  <button
                    type="button"
                    className="ap-app__main"
                    onClick={() => {
                      haptic.tap();
                      setEditing({ mode: "edit", app: a });
                    }}
                  >
                    <span className="ap-app__icon">
                      <AppIcon app={a} size={46} shadow={!a.hidden} />
                    </span>
                    <span className="list-row__body">
                      <span className="list-row__title ap-app__title">
                        {a.title}
                        {a.hidden && (
                          <TonePill tone="neutral" size="sm" icon={<EyeOff />}>
                            Скрыто
                          </TonePill>
                        )}
                      </span>
                      <span className="list-row__subtitle">
                        {a.developer} · {categoryLabel(a.category)}
                      </span>
                      <span className="ap-app__meta">
                        {a.offers_count > 0 ? `${a.offers_count} предл.` : "нет предложений"} · {formatNumber(a.total_sales)} продаж
                      </span>
                    </span>
                  </button>
                  <IconButton icon={a.hidden ? <Eye /> : <EyeOff />} label={a.hidden ? `Показать ${a.title}` : `Скрыть ${a.title}`} variant="ghost" size={40} disabled={busy === `hide:${a.id}`} onClick={() => void toggleHidden(a)} />
                </motion.div>
              ))}
            </AnimatePresence>
          </Glass>
        </motion.div>
      )}

      <AppSheet editing={editing} onClose={close} onSaved={(a) => upsert(a)} />
    </div>
  );
}

// ───────────── Шит правки / добавления ─────────────

interface Draft {
  title: string;
  developer: string;
  category: Category;
  color: string;
  icon_url: string;
  hidden: boolean;
  bundle_id: string;
  app_store_id: string;
}

const EMPTY: Draft = { title: "", developer: "", category: "utilities", color: "#FF6A2B", icon_url: "", hidden: false, bundle_id: "", app_store_id: "" };

function validate(d: Draft, create: boolean): Partial<Record<keyof Draft, string>> {
  const e: Partial<Record<keyof Draft, string>> = {};
  if (!d.title.trim() || d.title.trim().length > 64) e.title = "От 1 до 64 символов";
  if (!d.developer.trim() || d.developer.trim().length > 64) e.developer = "От 1 до 64 символов";
  if (!HEX_RE.test(d.color)) e.color = "Цвет в виде #FF6A2B";
  if (d.icon_url.trim() && (!ICON_RE.test(d.icon_url.trim()) || d.icon_url.length > 500)) e.icon_url = "Только ссылка https://…";
  if (create) {
    if (!BUNDLE_RE.test(d.bundle_id.trim())) e.bundle_id = "Латиница, цифры и точки: com.company.app";
    if (!STORE_ID_RE.test(d.app_store_id.trim())) e.app_store_id = "От 5 до 12 цифр";
  }
  return e;
}

function AppSheet({ editing, onClose, onSaved }: { editing: Editing | null; onClose: () => void; onSaved: (a: CatalogApp) => void }) {
  const { busy, run } = useAction();
  const [d, setD] = useState<Draft>(EMPTY);
  const [hex, setHex] = useState("");
  const [touched, setTouched] = useState(false);
  const create = editing?.mode === "create";

  useEffect(() => {
    if (!editing) return;
    setTouched(false);
    if (editing.mode === "edit") {
      const a = editing.app;
      setD({ title: a.title, developer: a.developer, category: a.category, color: a.color.toUpperCase(), icon_url: a.icon_url ?? "", hidden: !!a.hidden, bundle_id: a.bundle_id, app_store_id: a.app_store_id });
      setHex(a.color.toUpperCase());
    } else {
      setD(EMPTY);
      setHex(EMPTY.color);
    }
  }, [editing]);

  const errors = validate(d, create);
  const shownErr = (k: keyof Draft) => (touched || (k === "color" ? hex !== d.color : false) ? errors[k] : undefined);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((p) => ({ ...p, [k]: v }));

  const save = async () => {
    setTouched(true);
    if (Object.keys(errors).length) {
      haptic.error();
      return;
    }
    let res: CatalogApp | undefined;
    if (editing?.mode === "edit") {
      const a = editing.app;
      const patch: UpdateAppBody = {};
      if (d.title.trim() !== a.title) patch.title = d.title.trim();
      if (d.developer.trim() !== a.developer) patch.developer = d.developer.trim();
      if (d.category !== a.category) patch.category = d.category;
      if (d.color.toLowerCase() !== a.color.toLowerCase()) patch.color = d.color;
      if (d.icon_url.trim() !== (a.icon_url ?? "")) patch.icon_url = d.icon_url.trim();
      if (d.hidden !== !!a.hidden) patch.hidden = d.hidden;
      if (!Object.keys(patch).length) {
        onClose();
        return;
      }
      res = await run("save", () => api.admin.updateApp(a.id, patch), "Сохранено");
    } else {
      const body: CreateAppBody = { title: d.title.trim(), developer: d.developer.trim(), category: d.category, color: d.color, bundle_id: d.bundle_id.trim(), app_store_id: d.app_store_id.trim(), ...(d.icon_url.trim() ? { icon_url: d.icon_url.trim() } : {}) };
      res = await run("save", () => api.admin.createApp(body), `«${body.title}» добавлено`);
      if (res && d.hidden) res = (await run("save", () => api.admin.updateApp(res!.id, { hidden: true }))) ?? res;
    }
    if (res) {
      onSaved(res);
      onClose();
    }
  };

  const previewIcon = d.icon_url.trim() && !errors.icon_url ? d.icon_url.trim() : undefined;

  return (
    <Sheet
      open={!!editing}
      onClose={onClose}
      dismissible={busy !== "save"}
      title={create ? "Новое приложение" : "Приложение"}
      footer={
        <GlassButton size="lg" block loading={busy === "save"} icon={<Check />} onClick={save}>
          {create ? "Добавить в каталог" : "Сохранить"}
        </GlassButton>
      }
    >
      <form
        className="stack ap-form"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="ap-preview">
          <AppIcon app={{ title: d.title || "?", color: HEX_RE.test(d.color) ? d.color : "#888888", icon_url: previewIcon }} size={64} />
          <div>
            <div className="ap-preview__title">{d.title || "Название"}</div>
            <div className="ap-preview__sub">
              {d.developer || "Разработчик"} · {categoryLabel(d.category)}
            </div>
          </div>
        </div>
        <Field label="Название" value={d.title} maxLength={64} onChange={(e) => set("title", e.target.value)} error={shownErr("title")} />
        <Field label="Разработчик" value={d.developer} maxLength={64} onChange={(e) => set("developer", e.target.value)} error={shownErr("developer")} />
        {create && (
          <>
            <Field label="Идентификатор" hint="Как в App Store, например com.vk.vkclient" value={d.bundle_id} maxLength={155} autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => set("bundle_id", e.target.value)} error={shownErr("bundle_id")} />
            <Field label="Номер в App Store" hint="Цифры из ссылки apps.apple.com/app/id…" value={d.app_store_id} inputMode="numeric" maxLength={12} onChange={(e) => set("app_store_id", e.target.value.replace(/\D/g, ""))} error={shownErr("app_store_id")} />
          </>
        )}
        <div className="field">
          <span className="field__label ap-label">Категория</span>
          <div className="ap-cats">
            {CATEGORIES.map((c) => (
              <Chip key={c.id} selected={d.category === c.id} onClick={() => set("category", c.id)}>
                {c.label}
              </Chip>
            ))}
          </div>
        </div>
        <div className="field">
          <span className="field__label ap-label">Цвет</span>
          <div className="ap-swatches" role="radiogroup" aria-label="Цвет">
            {PRESETS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={d.color.toUpperCase() === c}
                aria-label={c}
                className={`ap-swatch ${d.color.toUpperCase() === c ? "is-on" : ""}`}
                style={{ background: c }}
                onClick={() => {
                  haptic.select();
                  set("color", c);
                  setHex(c);
                }}
              >
                {d.color.toUpperCase() === c && (
                  <motion.span layoutId="ap-swatch-check" transition={springs.snappy}>
                    <Check />
                  </motion.span>
                )}
              </button>
            ))}
          </div>
          <Field
            label="Свой цвет"
            value={hex}
            maxLength={7}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            leading={<span className="ap-hex-dot" style={{ background: HEX_RE.test(hex) ? hex : "transparent" }} />}
            onChange={(e) => {
              let v = e.target.value.trim().toUpperCase().replace(/[^#0-9A-F]/g, "");
              if (v && !v.startsWith("#")) v = "#" + v;
              v = "#" + v.slice(1).replace(/#/g, "");
              setHex(v === "#" ? "" : v);
              set("color", v);
            }}
            error={HEX_RE.test(hex) ? undefined : hex ? "Шесть знаков: #FF6A2B" : undefined}
          />
        </div>
        <Field label="Иконка" hint="Ссылка на картинку, только https" type="url" inputMode="url" placeholder="https://…" value={d.icon_url} maxLength={500} autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => set("icon_url", e.target.value)} error={d.icon_url ? errors.icon_url : undefined} />
        <div className="ap-switch-row">
          <span>
            <b>Скрыть из каталога</b>
            <small>Покупатели не увидят приложение</small>
          </span>
          <Toggle checked={d.hidden} onChange={(v) => set("hidden", v)} label="Скрыть из каталога" />
        </div>
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}
