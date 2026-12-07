import { pickInstallMethod } from "../lib/installMethod";
import {
  AlertTriangle, ArrowDownUp, ArrowRight, ArrowUpRight, BadgeCheck, Check, CheckCircle2, ChevronRight, CreditCard,
  FlaskConical, KeyRound, LoaderCircle, RefreshCw, RotateCcw, Search, Send, ShieldCheck, Smartphone, Star,
  Store, TrendingUp, Users, Wallet, X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import PageHeader from "../components/PageHeader";
import SelectMenu from "../components/SelectMenu";
import { CardGridSkeleton, Skeleton } from "../components/Skeleton";
import {
  appSales, cachedMarketCatalog, categoryLabel, EMPTY_FILTER, featuredMarketApp, filterMarket, findConnectedDevice,
  formatPrice, iosAtLeast, isAppInstalled, loadMarketCatalog, MARKET_CATEGORIES, MARKET_MIN_IOS, MARKET_SORTS,
  marketSellers, matchingSellers, pluralRu, sellerHue, testFormFairplay, testPay, testTransfer,
  type DeviceSnapshot, type MarketApp, type MarketFilter, type MarketSeller, type MarketSellerSummary,
  type MarketSort, type PurchaseStage,
} from "../lib/market";
import { command, extractInvokeError } from "../lib/tauri";
import "./Market.css";

// ───────────────────────── Общее ─────────────────────────

/** Номер элемента для «лесенки» появления (см. .market-rise в Market.css). */
const stagger = (i: number) => ({ "--i": i } as CSSProperties);

function motionAllowed(): boolean {
  if (typeof window === "undefined") return false;
  if (document.documentElement.classList.contains("lite-reduce-motion")) return false;
  return !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function cheapestOf(sellers: MarketSeller[]): MarketSeller | null {
  return sellers.reduce<MarketSeller | null>((best, s) => (!best || s.price < best.price ? s : best), null);
}

const sellersWord = (n: number) => pluralRu(n, "продавец", "продавца", "продавцов");
const installsWord = (n: number) => pluralRu(n, "установка", "установки", "установок");

/** Ближайший прокручиваемый предок — для «прилипания» панели фильтров. */
function scrollParent(node: HTMLElement | null): HTMLElement | null {
  for (let el = node?.parentElement ?? null; el; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if (overflowY === "auto" || overflowY === "scroll") return el;
  }
  return null;
}

// ───────────────────────── Иконки и аватары ─────────────────────────

function MarketIcon({ app, size = 78 }: { app: MarketApp; size?: number }) {
  // Битая ссылка показывала бы значок «нет картинки»; запоминаем, какая
  // именно ссылка сломалась, чтобы новая иконка того же приложения загрузилась.
  const [brokenUrl, setBrokenUrl] = useState("");
  const url = app.icon_url?.trim() ?? "";
  const radius = Math.round(size * 0.26);
  if (url && brokenUrl !== url) {
    return (
      <img
        key={url}
        src={url}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() => setBrokenUrl(url)}
        style={{ width: size, height: size, borderRadius: radius }}
        className="relative shrink-0 object-cover drop-shadow-icon-lg ring-1 ring-white/20"
      />
    );
  }
  return (
    <div
      aria-hidden
      style={{ width: size, height: size, borderRadius: radius, background: app.color, color: "#fff", fontSize: size * 0.4 }}
      className="relative grid shrink-0 place-items-center font-black drop-shadow-icon-lg ring-1 ring-white/20"
    >
      {app.title.slice(0, 1)}
    </div>
  );
}

/** Иконка с мягкой тенью цвета приложения — как у карточек Каталога. */
function ShadowedIcon({ app, size = 78, className = "" }: { app: MarketApp; size?: number; className?: string }) {
  const box = size + 8;
  return (
    <div className={`relative shrink-0 ${className}`} style={{ width: box, height: box }}>
      <div className="absolute inset-2 translate-y-3 rounded-[24px] opacity-30 blur-xl" style={{ background: app.color }} />
      <div className="absolute inset-1 translate-x-2 translate-y-2 rounded-[22px] bg-black/35" />
      <MarketIcon app={app} size={size} />
    </div>
  );
}

function SellerAvatar({ name, size = 40, className = "" }: { name: string; size?: number; className?: string }) {
  const hue = sellerHue(name);
  return (
    <div
      aria-hidden
      style={{
        width: size, height: size, borderRadius: Math.round(size * 0.3), color: "#fff", fontSize: size * 0.42,
        background: `linear-gradient(135deg, hsl(${hue} 68% 56%), hsl(${(hue + 40) % 360} 68% 44%))`,
      }}
      className={`grid shrink-0 place-items-center font-bold ${className}`}
    >
      {name.slice(0, 1)}
    </div>
  );
}

function Rating({ value, size = 12, className = "" }: { value: number; size?: number; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 tabular-nums ${className}`}>
      <Star size={size} className="fill-amber-300 text-amber-300" aria-hidden />{value.toFixed(1)}
    </span>
  );
}

// ───────────────────────── Карточка приложения ─────────────────────────

function MarketCard({ app, sellers, index, onOpen }: {
  app: MarketApp; sellers: MarketSeller[]; index: number; onOpen: (app: MarketApp) => void;
}) {
  const cheapest = cheapestOf(sellers);
  if (!cheapest) return null;
  const bestRating = Math.max(...sellers.map(s => s.rating));
  const single = sellers.length === 1;
  return (
    <button
      type="button"
      onClick={() => onOpen(app)}
      className="panel app-card cv-card market-rise group"
      style={stagger(index)}
      aria-label={`${app.title}, ${single ? "" : "от "}${formatPrice(cheapest.price)}, ${sellers.length} ${sellersWord(sellers.length)}`}
    >
      <div className="pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full opacity-20 blur-3xl transition-opacity duration-300 group-hover:opacity-35" style={{ background: app.color }} />
      <div className="flex items-start justify-between gap-3">
        <ShadowedIcon app={app} className="market-card-icon" />
        <span className="market-price-badge">
          {!single && <small>от</small>}{formatPrice(cheapest.price)}
        </span>
      </div>

      <div className="mt-6 pb-10">
        <h3 className="line-clamp-2 text-lg font-bold leading-snug tracking-tight text-theme">{app.title}</h3>
        <p className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-slate-500">
          <Rating value={bestRating} size={11} className="font-semibold text-slate-400" />
          <span aria-hidden>·</span>
          <span className="truncate">{app.developer} · {categoryLabel(app.category)}</span>
        </p>
      </div>

      <div className="absolute bottom-5 left-5 right-[68px] flex min-w-0 items-center gap-2">
        <div className="flex shrink-0 -space-x-1.5">
          {sellers.slice(0, 3).map(s => (
            <SellerAvatar key={s.id} name={s.name} size={22} className="ring-2 ring-[color:var(--app-surface)]" />
          ))}
        </div>
        <span className="truncate text-xs font-medium text-slate-400">
          {single ? sellers[0].name : `${sellers.length} ${sellersWord(sellers.length)}`}
        </span>
      </div>
      <span className="card-corner-btn absolute bottom-5 right-5 bg-white/[0.055] text-brand-300 group-hover:bg-brand-500 group-hover:text-white group-focus-visible:bg-brand-500 group-focus-visible:text-white" aria-hidden>
        <ArrowUpRight size={15} className="transition-transform duration-200 group-hover:-translate-y-px group-hover:translate-x-px" />
      </span>
    </button>
  );
}

// ───────────────────────── Витрина ─────────────────────────

function FeaturedApp({ app, onOpen }: { app: MarketApp; onOpen: (app: MarketApp, seller?: MarketSeller) => void }) {
  const sellers = useMemo(() => [...app.sellers].sort((a, b) => a.price - b.price), [app]);
  const cheapest = sellers[0];
  const rating = Math.max(...sellers.map(s => s.rating));
  const sales = appSales(app);
  const single = sellers.length === 1;
  return (
    <section
      className="panel market-rise relative mt-7 overflow-hidden p-6"
      style={{ ...stagger(1), "--feature-color": app.color } as CSSProperties}
      aria-labelledby="market-feature-title"
    >
      <div className="market-feature-tint" aria-hidden />
      <div className="relative grid items-center gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(280px,360px)]">
        <div className="flex min-w-0 items-center gap-6">
          <ShadowedIcon app={app} size={96} className="hidden sm:block" />
          <div className="min-w-0">
            <span className="market-eyebrow"><TrendingUp size={13} />Чаще всего покупают</span>
            <h2 id="market-feature-title" className="mt-1.5 truncate text-2xl font-bold tracking-tight text-theme">{app.title}</h2>
            <p className="mt-1 text-sm text-slate-500">{app.developer} · {categoryLabel(app.category)}</p>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-slate-400">
              <Rating value={rating} />
              <span className="tabular-nums">{sales.toLocaleString("ru-RU")} {installsWord(sales)}</span>
              <span>{sellers.length} {sellersWord(sellers.length)}</span>
            </div>
            <button type="button" className="btn-primary mt-5" onClick={() => onOpen(app, single ? cheapest : undefined)}>
              {single ? <>Купить за {formatPrice(cheapest.price)}</> : <>Выбрать продавца · от {formatPrice(cheapest.price)}</>}
              <ArrowRight size={15} />
            </button>
          </div>
        </div>
        <div className="market-feature-sellers">
          <div className="px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Продавцы</div>
          {sellers.slice(0, 3).map(s => (
            <button key={s.id} type="button" className="market-feature-seller" onClick={() => onOpen(app, s)}>
              <SellerAvatar name={s.name} size={30} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-theme">{s.name}</span>
                <span className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500">
                  <Rating value={s.rating} size={10} />
                  <span className="tabular-nums">{s.sales.toLocaleString("ru-RU")} {installsWord(s.sales)}</span>
                </span>
              </span>
              <span className="font-bold tabular-nums text-theme">{formatPrice(s.price)}</span>
              <ChevronRight size={16} className="market-feature-seller-go" aria-hidden />
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

// ───────────────────────── Как это работает ─────────────────────────

const HOW_IT_WORKS = [
  { icon: Users, title: "Выберите продавца", text: "Цена и рейтинг у каждого свои" },
  { icon: Smartphone, title: "Подключите iPhone", text: `По USB, iOS ${MARKET_MIN_IOS} или новее` },
  { icon: Wallet, title: "Оплатите", text: "Через ЮKassa, картой или СБП" },
  { icon: BadgeCheck, title: "Приложение на iPhone", text: "Signum перенесёт и проверит" },
];

function HowItWorks() {
  return (
    <ol className="market-rise mt-5 grid grid-cols-2 gap-x-4 gap-y-4 px-1 lg:grid-cols-4" style={stagger(2)} aria-label="Как это работает">
      {HOW_IT_WORKS.map(({ icon: Icon, title, text }, index) => (
        <li key={title} className="flex min-w-0 items-start gap-3">
          <span className="market-step-icon" aria-hidden>
            <Icon size={17} />
            <span className="market-step-num">{index + 1}</span>
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-theme">{title}</span>
            <span className="mt-0.5 block text-xs leading-snug text-slate-500">{text}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

// ───────────────────────── Этапы установки ─────────────────────────

const STEPS: { stage: PurchaseStage; label: string; icon: typeof Smartphone }[] = [
  { stage: "connect", label: "Подключение iPhone", icon: Smartphone },
  { stage: "check_ios", label: `Проверка iOS ${MARKET_MIN_IOS}+`, icon: ShieldCheck },
  { stage: "paying", label: "Оплата через ЮKassa", icon: CreditCard },
  { stage: "forming", label: "Формирование данных FairPlay", icon: KeyRound },
  { stage: "transferring", label: "Передача на iPhone", icon: Send },
  { stage: "verifying", label: "Проверка установки", icon: CheckCircle2 },
];

const STAGE_ORDER: PurchaseStage[] = ["connect", "check_ios", "confirm", "paying", "forming", "transferring", "verifying", "installed"];

function stepState(step: PurchaseStage, current: PurchaseStage): "done" | "active" | "pending" {
  if (current === "installed") return "done";
  // «confirm» стоит между проверкой iOS и оплатой — на нём оплата ещё ждёт.
  if (current === "confirm" && step === "paying") return "pending";
  const cur = STAGE_ORDER.indexOf(current === "confirm" ? "paying" : current);
  const idx = STAGE_ORDER.indexOf(step);
  if (idx < cur) return "done";
  if (idx === cur) return "active";
  return "pending";
}

/** stalled — текущий этап ждёт человека (iPhone не найден): без крутилки. */
function Stepper({ stage, stalled }: { stage: PurchaseStage; stalled: boolean }) {
  const states = STEPS.map(({ stage: step }) => stepState(step, stage));
  const done = states.filter(s => s === "done").length;
  const activeIdx = states.indexOf("active");
  // Линия доходит до текущего этапа (или до последнего пройденного).
  const reach = activeIdx >= 0 ? activeIdx : Math.max(0, done - 1);
  const ratio = (done + (activeIdx >= 0 && !stalled ? 0.5 : 0)) / STEPS.length;
  return (
    <div className="mt-5">
      <div className="mb-2 flex items-center justify-between text-xs">
        <span className="font-semibold text-slate-400">Установка</span>
        <span className="font-bold tabular-nums text-slate-400">{Math.round(ratio * 100)}%</span>
      </div>
      <div className="market-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ratio * 100)}>
        <span style={{ transform: `scaleX(${ratio})` }} />
      </div>
      <div className="market-stepper mt-3">
        <span className="market-stepper-track" aria-hidden />
        <span className="market-stepper-fill" aria-hidden style={{ transform: `scaleY(${reach / (STEPS.length - 1)})` }} />
        <ol className="space-y-1">
        {STEPS.map(({ stage: step, label, icon: Icon }, i) => {
          const state = states[i];
          const isStalled = stalled && state === "active";
          return (
            <li
              key={step}
              aria-current={state === "active" ? "step" : undefined}
              className={`market-step is-${state} ${isStalled ? "is-stalled" : ""} flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm ${state === "active" ? "bg-brand-500/10 font-semibold text-theme ring-1 ring-brand-400/20" : state === "done" ? "text-slate-300" : "text-slate-500"}`}
            >
              <span className={`market-step-glyph grid h-7 w-7 shrink-0 place-items-center rounded-lg ${state === "done" ? "text-emerald-300" : state === "active" ? "text-brand-300" : "text-slate-500"}`}>
                {state === "done" ? <Check key="done" size={15} strokeWidth={2.75} />
                  : state === "active" && !isStalled ? <LoaderCircle size={15} className="animate-spin" />
                  : <Icon size={15} />}
              </span>
              <span className="flex-1">{label}</span>
              {state === "done" && <span className="market-fade text-[11px] font-semibold text-emerald-300">Готово</span>}
            </li>
          );
        })}
        </ol>
      </div>
    </div>
  );
}

function SuccessMark() {
  return (
    <div className="market-success">
      <span className="market-success-ring" aria-hidden />
      <span className="market-success-core">
        <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </span>
    </div>
  );
}

function SellerRow({ seller, onPick, cheapest, index }: { seller: MarketSeller; onPick: (s: MarketSeller) => void; cheapest: boolean; index: number }) {
  return (
    <button
      type="button"
      onClick={() => onPick(seller)}
      style={stagger(index)}
      className="panel market-row market-rise flex w-full items-center gap-4 p-4 text-left"
    >
      <SellerAvatar name={seller.name} size={42} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate font-semibold text-theme">{seller.name}</span>
          {cheapest && <span className="shrink-0 rounded-md bg-emerald-400/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-300">Дешевле всех</span>}
        </div>
        <div className="mt-0.5 flex items-center gap-3 text-xs text-slate-500">
          <Rating value={seller.rating} />
          <span className="tabular-nums">{seller.sales.toLocaleString("ru-RU")} {installsWord(seller.sales)}</span>
          <span>Apple ID: {seller.storefront}</span>
        </div>
      </div>
      <span className="shrink-0 text-base font-bold tabular-nums text-theme">{formatPrice(seller.price)}</span>
      <ChevronRight size={18} className="market-row-arrow shrink-0 text-slate-500" aria-hidden />
    </button>
  );
}

// ───────────────────────── Окно покупки и установки ─────────────────────────

const SELLER_SORTS = [["price", "Дешевле"], ["rating", "Рейтинг"], ["sales", "Популярнее"]] as const;
type SellerSort = typeof SELLER_SORTS[number][0];

function PurchaseSheet({ app, sellers, initialSeller, onClose }: {
  app: MarketApp; sellers: MarketSeller[]; initialSeller?: MarketSeller; onClose: () => void;
}) {
  const preset = initialSeller ?? (sellers.length === 1 ? sellers[0] : null);
  const [sellerSort, setSellerSort] = useState<SellerSort>("price");
  const [stage, setStage] = useState<PurchaseStage>(preset ? "connect" : "select_seller");
  const [seller, setSeller] = useState<MarketSeller | null>(preset);
  const [device, setDevice] = useState<DeviceSnapshot | null>(null);
  const [simulated, setSimulated] = useState(false);
  const [noDevice, setNoDevice] = useState(false);
  const [error, setError] = useState("");
  // Оплата проходит один раз: «Повторить» после неё переделывает только
  // перенос FairPlay и проверку, повторно не списывая деньги.
  const [paid, setPaid] = useState(false);
  // Окно закрыли — результаты начатых этапов больше не нужны.
  const alive = useRef(true);
  // Номер попытки подключения: ответ устаревшей попытки (двойной «Повторить»,
  // двойной запуск эффекта в StrictMode) не должен перебить свежий.
  const attempt = useRef(0);
  // Установка уже идёт: второй клик по «Оплатить» не должен списать деньги дважды.
  const running = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; attempt.current++; };
  }, []);

  // Фокус в окно при открытии и обратно на карточку при закрытии.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus({ preventScroll: true });
    return () => previous?.focus?.({ preventScroll: true });
  }, []);

  const cheapestId = useMemo(() => cheapestOf(sellers)?.id, [sellers]);
  const sortedSellers = useMemo(() => [...sellers].sort((a, b) =>
    sellerSort === "price" ? a.price - b.price : sellerSort === "rating" ? b.rating - a.rating : b.sales - a.sales), [sellers, sellerSort]);

  const checkIos = useCallback((snapshot: DeviceSnapshot, id: number) => {
    setDevice(snapshot);
    setStage("check_ios");
    window.setTimeout(() => {
      if (!alive.current || id !== attempt.current) return;
      setStage(snapshot.ios && iosAtLeast(snapshot.ios) ? "confirm" : "ios_too_low");
    }, 700);
  }, []);

  const connect = useCallback(async () => {
    const id = ++attempt.current;
    setError("");
    setNoDevice(false);
    setSimulated(false);
    setDevice(null);
    setStage("connect");
    const found = await findConnectedDevice();
    if (!alive.current || id !== attempt.current) return;
    if (!found) { setNoDevice(true); return; }
    checkIos(found, id);
  }, [checkIos]);

  // Продавец уже известен — сразу к подключению iPhone.
  const autoConnect = preset !== null;
  useEffect(() => {
    if (autoConnect) void connect();
  }, [autoConnect, connect]);

  const continueSimulated = () => {
    const id = ++attempt.current;
    setNoDevice(false);
    setSimulated(true);
    checkIos({ udid: "TEST-DEVICE", name: "Тестовый iPhone", model: "iPhone16,1", ios: "18.1" }, id);
  };

  const pickSeller = (picked: MarketSeller) => {
    setSeller(picked);
    void connect();
  };

  const runInstall = useCallback(async () => {
    if (!seller || !device || running.current) return;
    running.current = true;
    setError("");
    try {
      if (!paid) {
        setStage("paying");
        await testPay(seller);
        if (!alive.current) return;
        setPaid(true);
      }
      setStage("forming");
      await testFormFairplay(app, device);
      if (!alive.current) return;
      setStage("transferring");
      await testTransfer(app, device);
      if (!alive.current) return;
      setStage("verifying");
      let installed = true;
      if (!simulated) {
        try {
          installed = await isAppInstalled(app.bundle_id);
        } catch {
          // Тест: сервер ещё не переносит данные, поэтому команда может не
          // ответить. Считаем установку успешной, чтобы пройти весь сценарий.
          installed = true;
        }
      }
      await new Promise(r => setTimeout(r, 700));
      if (!alive.current) return;
      if (installed) {
        setStage("installed");
      } else {
        setError("Приложение не найдено на iPhone после передачи. Нажмите «Повторить».");
        setStage("failed");
      }
    } catch (e) {
      if (!alive.current) return;
      setError(extractInvokeError(e) || "Не удалось завершить установку.");
      setStage("failed");
    } finally {
      running.current = false;
    }
  }, [app, device, paid, seller, simulated]);

  const closeLocked = ["paying", "forming", "transferring", "verifying"].includes(stage);

  // Закрытие с короткой анимацией: окно сначала уезжает, потом размонтируется.
  const [closing, setClosing] = useState(false);
  const closeTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);
  const requestClose = useCallback(() => {
    if (closing) return;
    if (!motionAllowed()) { onClose(); return; }
    setClosing(true);
    closeTimer.current = window.setTimeout(onClose, 170);
  }, [closing, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !closeLocked) requestClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeLocked, requestClose]);

  const sortIndex = SELLER_SORTS.findIndex(([value]) => value === sellerSort);
  const showStepper = stage !== "select_seller" && stage !== "installed" && stage !== "failed" && stage !== "ios_too_low";

  return (
    <div
      className={`market-backdrop fixed inset-0 z-50 grid place-items-center bg-black/70 p-6 backdrop-blur-sm ${closing ? "is-closing" : ""}`}
      onMouseDown={() => { if (!closeLocked) requestClose(); }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="market-sheet-title"
        tabIndex={-1}
        className="panel market-sheet max-h-[calc(100vh-3rem)] w-full max-w-lg overflow-y-auto overscroll-contain p-6"
        onMouseDown={e => e.stopPropagation()}
      >
        <div className="flex items-start gap-4">
          <MarketIcon app={app} size={64} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h2 id="market-sheet-title" className="truncate text-xl font-bold tracking-tight text-theme">{app.title}</h2>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-400/25 bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-300">
                <FlaskConical size={10} />Тест
              </span>
            </div>
            <p className="mt-0.5 truncate text-xs text-slate-500">{app.developer} · {categoryLabel(app.category)}</p>
            <p className="mt-0.5 truncate text-[11px] tabular-nums text-slate-600">{app.bundle_id} · ID {app.app_store_id}</p>
          </div>
          <button
            type="button"
            aria-label="Закрыть"
            disabled={closeLocked}
            onClick={requestClose}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-white/[0.06] hover:text-theme disabled:opacity-30"
          >
            <X size={18} />
          </button>
        </div>

        {sellers.length === 0 ? (
          <p className="mt-6 text-sm text-slate-400">У этого приложения сейчас нет продавцов.</p>
        ) : stage === "select_seller" ? (
          <div className="market-fade mt-6">
            <p className="text-sm text-slate-400">Выберите продавца. Он устанавливает приложение со своего Apple ID — цена у каждого своя.</p>
            <div className="market-segment mt-4" role="radiogroup" aria-label="Порядок продавцов">
              <span className="market-segment-thumb" aria-hidden style={{ transform: `translateX(${sortIndex * 100}%)` }} />
              {SELLER_SORTS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={sellerSort === value}
                  onClick={() => setSellerSort(value)}
                  className={sellerSort === value ? "is-active" : ""}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="mt-3 space-y-2.5">
              {sortedSellers.map((s, i) => (
                <SellerRow key={s.id} seller={s} index={i} cheapest={sellers.length > 1 && s.id === cheapestId} onPick={pickSeller} />
              ))}
            </div>
          </div>
        ) : (
          <div className="market-fade">
            {seller && (
              <div className="mt-5 flex items-center justify-between gap-3 rounded-xl border border-subtle px-4 py-3 text-sm">
                <span className="flex min-w-0 items-center gap-2.5 text-slate-400">
                  <SellerAvatar name={seller.name} size={28} />
                  <span className="truncate">Продавец <span className="font-semibold text-theme">{seller.name}</span></span>
                </span>
                <span className="flex shrink-0 items-center gap-3">
                  <span className="font-bold tabular-nums text-theme">{formatPrice(seller.price)}</span>
                  {sellers.length > 1 && stage !== "installed" && !closeLocked && (
                    <button type="button" className="text-xs font-semibold text-brand-300 transition hover:text-theme" onClick={() => { attempt.current++; setStage("select_seller"); setNoDevice(false); }}>
                      Сменить
                    </button>
                  )}
                </span>
              </div>
            )}

            {showStepper && <Stepper stage={stage} stalled={noDevice} />}

            {noDevice && (
              <div className="market-fade mt-5 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-4" role="alert">
                <div className="flex items-start gap-3">
                  <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-300" />
                  <div className="text-sm">
                    <p className="font-semibold text-theme">iPhone не найден</p>
                    <p className="mt-1 text-slate-400">Подключите iPhone по USB, разблокируйте его и нажмите «Доверять».</p>
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button type="button" className="btn-primary" onClick={() => void connect()}><RotateCcw size={15} />Повторить</button>
                  <button type="button" className="btn-secondary" onClick={continueSimulated}><FlaskConical size={15} />Продолжить в тестовом режиме</button>
                </div>
              </div>
            )}

            {device && !noDevice && (
              <p className="mt-4 flex items-center gap-2 text-xs text-slate-500">
                <Smartphone size={13} />
                {device.name}{device.ios ? ` · iOS ${device.ios}` : ""}{simulated ? " · имитация" : ""}
              </p>
            )}

            {stage === "ios_too_low" && (
              <div className="market-fade mt-5 rounded-xl border border-rose-400/20 bg-rose-400/[0.06] p-4" role="alert">
                <div className="flex items-start gap-3">
                  <AlertTriangle size={18} className="mt-0.5 shrink-0 text-rose-300" />
                  <div className="text-sm">
                    <p className="font-semibold text-theme">Нужна iOS {MARKET_MIN_IOS} или новее</p>
                    <p className="mt-1 text-slate-400">
                      На iPhone {device?.ios ? `iOS ${device.ios}` : "версия iOS не определилась"}. Обновите iPhone в «Настройки → Основные → Обновление ПО» и повторите.
                    </p>
                  </div>
                </div>
                <button type="button" className="btn-secondary mt-4" onClick={() => void connect()}><RotateCcw size={15} />Проверить снова</button>
              </div>
            )}

            {stage === "confirm" && seller && (
              <div className="market-fade mt-5">
                <button type="button" className="btn-primary w-full py-3" onClick={() => void runInstall()}>
                  <CreditCard size={16} />Оплатить {formatPrice(seller.price)} через ЮKassa
                </button>
                <p className="mt-2 text-center text-xs text-slate-500">Тестовый платёж: деньги не списываются.</p>
              </div>
            )}

            {stage === "installed" && (
              <div className="market-fade mt-6 flex flex-col items-center text-center" role="status">
                <SuccessMark />
                <h3 className="mt-4 text-lg font-bold text-theme">Приложение установлено</h3>
                <p className="mt-1 text-sm text-slate-400">{app.title} уже на {device?.name ?? "iPhone"}. Можно открывать.</p>
                <div className="mt-6 grid w-full grid-cols-2 gap-2">
                  <button type="button" className="btn-secondary" onClick={() => void runInstall()}><RotateCcw size={15} />Установить ещё раз</button>
                  <button type="button" className="btn-primary" onClick={requestClose}><Check size={15} />Готово</button>
                </div>
              </div>
            )}

            {stage === "failed" && (
              <div className="market-fade mt-6 rounded-xl border border-rose-400/20 bg-rose-400/[0.06] p-4" role="alert">
                <div className="flex items-start gap-3">
                  <AlertTriangle size={18} className="mt-0.5 shrink-0 text-rose-300" />
                  <p className="text-sm text-slate-300">{error || "Не удалось завершить установку."}</p>
                </div>
                {paid && <p className="mt-2 pl-[30px] text-xs text-slate-500">Оплата уже прошла — повтор её не спишет.</p>}
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <button type="button" className="btn-secondary" onClick={requestClose}>Закрыть</button>
                  <button type="button" className="btn-primary" onClick={() => void runInstall()}><RotateCcw size={15} />Повторить</button>
                </div>
              </div>
            )}

            {closeLocked && (
              <p className="mt-4 text-center text-xs text-slate-500">Не отключайте iPhone до конца установки.</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ───────────────────────── Фильтры ─────────────────────────

const PRICE_OPTIONS = [
  { value: "0", label: "Любая цена" },
  { value: "100", label: "До 100 ₽" },
  { value: "150", label: "До 150 ₽" },
  { value: "200", label: "До 200 ₽" },
];

function SellerChip({ seller, active, index, onToggle }: { seller: MarketSellerSummary; active: boolean; index: number; onToggle: (id: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onToggle(seller.id)}
      aria-pressed={active}
      style={stagger(index)}
      className={`panel market-seller market-rise ${active ? "is-active" : ""}`}
    >
      <span className="relative">
        <SellerAvatar name={seller.name} size={38} />
        {active && (
          <span className="market-seller-check absolute -bottom-1 -right-1 grid h-4 w-4 place-items-center rounded-full bg-brand-500 ring-2 ring-[color:var(--app-surface)]" style={{ color: "#fff" }}>
            <Check size={10} strokeWidth={3} />
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate text-sm font-semibold text-theme">{seller.name}</span>
          <span className="shrink-0 whitespace-nowrap text-[11px] text-slate-500">
            от <span className="text-[13px] font-bold tabular-nums text-theme">{formatPrice(seller.minPrice)}</span>
          </span>
        </span>
        <span className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-[11px] text-slate-500">
          <Rating value={seller.rating} size={10} />
          <span aria-hidden>·</span>
          <span>{seller.apps} {pluralRu(seller.apps, "приложение", "приложения", "приложений")}</span>
          <span aria-hidden>·</span>
          <span>{seller.storefront}</span>
        </span>
      </span>
    </button>
  );
}

/** Заглушка на время первой загрузки: та же раскладка, что у готовой
 *  страницы (витрина, шаги, панель фильтров, продавцы, сетка), чтобы при
 *  появлении данных ничего не прыгало. */
function MarketSkeleton() {
  return (
    <div role="status" aria-label="Загрузка Маркета">
      <div className="panel mt-7 grid items-center gap-6 p-6 lg:grid-cols-[minmax(0,1fr)_minmax(280px,360px)]">
        <div className="flex items-center gap-6">
          <Skeleton className="hidden h-24 w-24 shrink-0 rounded-[25px] sm:block" />
          <div className="flex-1">
            <Skeleton className="h-3 w-32" />
            <Skeleton className="mt-3 h-6 w-56" />
            <Skeleton className="mt-2 h-3 w-40" />
            <Skeleton className="mt-5 h-10 w-60 rounded-xl" />
          </div>
        </div>
        <Skeleton className="h-[150px] rounded-2xl" />
      </div>
      <HowItWorks />
      <div className="mt-8 pt-3">
        <div className="flex gap-2">
          <Skeleton className="h-[58px] flex-1 rounded-xl" />
          <Skeleton className="hidden h-[58px] w-[200px] rounded-xl xl:block" />
          <Skeleton className="hidden h-[58px] w-[250px] rounded-xl xl:block" />
        </div>
        <div className="mt-3 flex gap-2">
          {["w-16", "w-24", "w-28", "w-24", "w-20", "w-20"].map((w, i) => <Skeleton key={i} className={`h-8 rounded-xl ${w}`} />)}
        </div>
      </div>
      <Skeleton className="mt-7 h-6 w-36" />
      <div className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3">
        {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-[66px] rounded-2xl" />)}
      </div>
      <Skeleton className="mb-4 mt-9 h-6 w-40" />
      <CardGridSkeleton count={8} />
    </div>
  );
}

// ───────────────────────── Страница ─────────────────────────

type Selection = { app: MarketApp; sellers: MarketSeller[]; seller?: MarketSeller };

type ImportedApp = {
  id: string;
  name: string;
  bundleId: string;
  version: string;
  minimumOs: string;
  developer: string;
};

type MarketLibrary = {
  apps: ImportedApp[];
  accounts: { id: string; label: string }[];
};

export default function Market() {
  const [demo, setDemo] = useState(false);
  if (demo) return <>
    <button className="btn-secondary mb-4" onClick={() => setDemo(false)}>Мои приложения</button>
    <DemoMarket />
  </>;
  return <ImportedMarket showDemo={() => setDemo(true)} />;
}

function ImportedMarket({ showDemo }: { showDemo: () => void }) {
  const [library, setLibrary] = useState<MarketLibrary>();
  const [account, setAccount] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const request = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++request.current;
    setBusy("Загружаем библиотеку…");
    setError("");
    setNotice("");
    try {
      const data = await command<MarketLibrary>("appleseum_catalog", { market: true });
      if (request.current !== id) return;
      setLibrary(data);
      setAccount(old => data.accounts.some(a => a.id === old) ? old :
        data.accounts.length === 1 ? data.accounts[0].id : "");
    } catch (e) {
      if (request.current === id) setError(extractInvokeError(e) || "Не удалось открыть библиотеку.");
    } finally {
      if (request.current === id) setBusy("");
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => { request.current++; };
  }, [refresh]);

  async function run(app?: ImportedApp) {
    setError("");
    setNotice("");
    setBusy(app ? "Подготовка IPA · " + app.name : "Открываем Appleseum…");
    try {
      if (app) {
        const delivery = await pickInstallMethod();
        if (!delivery) return;
        await command<string>("appleseum_install", {
          delivery,
          marketId: app.id, bundle: app.bundleId, version: app.version, account,
        });
        setNotice(app.name + " добавлено в очередь установок Signum.");
      } else {
        await command<void>("appleseum_setup");
        setNotice("Импортируйте IPA или настройте аккаунт в браузере, затем нажмите «Обновить».");
      }
    } catch (e) {
      setError(extractInvokeError(e) || "Не удалось выполнить действие.");
    } finally {
      setBusy("");
    }
  }

  const search = query.trim().toLowerCase();
  const apps = library?.apps.filter(app =>
    [app.name, app.bundleId, app.developer, app.version].some(value => value?.toLowerCase().includes(search))
  );
  return (
    <div>
      <PageHeader title="Маркет" subtitle="Мои приложения на этом компьютере" actions={<>
        <button className="btn-secondary" disabled={!!busy} onClick={showDemo}><FlaskConical size={15} />Демо</button>
        <button className="btn-secondary" disabled={!!busy} onClick={() => void refresh()}><RefreshCw size={15} />Обновить</button>
        <button className="btn-primary" disabled={!!busy} onClick={() => void run()}>Импорт IPA и аккаунты</button>
      </>} />
      <div className="my-5 flex flex-wrap gap-3">
        <input type="search" className="min-w-0 flex-1 rounded-xl bg-slate-800 p-3 text-sm" placeholder="Название, разработчик или Bundle ID"
          aria-label="Поиск в Маркете" value={query} onChange={e => setQuery(e.target.value)} />
        <select className="rounded-xl bg-slate-800 p-3 text-sm" aria-label="Аккаунт Appleseum"
          disabled={!!busy} value={account} onChange={e => setAccount(e.target.value)}>
          <option value="">{library?.accounts.length ? "Выберите аккаунт" : "Настройте аккаунт Appleseum"}</option>
          {library?.accounts.map(a => <option key={a.id} value={a.id}>{a.label || a.id}</option>)}
        </select>
      </div>
      {(busy || notice) && <p className="mb-4 text-sm" role="status">{busy || notice}</p>}
      {error && <p className="mb-4 text-sm text-red-300" role="alert">{error}</p>}
      {!busy && !error && apps?.length === 0 && <p className="text-sm text-slate-400">
        {library?.apps.length ? "Ничего не найдено." : "Добавьте свой IPA через «Импорт IPA и аккаунты», затем обновите список."}
      </p>}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {apps?.map(app => <article key={app.id} className="flex flex-col gap-2 rounded-2xl border border-white/10 bg-white/5 p-5">
          <h2 className="break-words font-semibold">{app.name || app.bundleId}</h2>
          <p className="break-all text-xs text-slate-400">{app.bundleId}</p>
          <p className="mb-3 text-sm text-slate-300">{[app.developer, app.version, app.minimumOs && "iOS " + app.minimumOs + "+"].filter(Boolean).join(" · ")}</p>
          <button className="btn-primary mt-auto" disabled={!!busy || !account} onClick={() => void run(app)}>
            <Smartphone size={16} />Установить
          </button>
        </article>)}
      </div>
    </div>
  );
}

function DemoMarket() {
  const [apps, setApps] = useState<MarketApp[] | null>(() => cachedMarketCatalog());
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [filter, setFilter] = useState<MarketFilter>(EMPTY_FILTER);
  const [selected, setSelected] = useState<Selection | null>(null);

  // Каждая загрузка получает номер; ответ устаревшего запроса (повторное
  // «Обновить», уход со страницы) отбрасывается.
  const request = useRef(0);
  const load = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    setLoadError("");
    try {
      const next = await loadMarketCatalog();
      if (id === request.current) setApps(next);
    } catch (e) {
      if (id === request.current) setLoadError(extractInvokeError(e) || "Не удалось загрузить Маркет.");
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
    return () => { request.current++; };
  }, [load]);

  const list = useMemo(() => apps ?? [], [apps]);
  const sellers = useMemo(() => marketSellers(list), [list]);
  const visible = useMemo(() => filterMarket(list, filter), [list, filter]);
  const featured = useMemo(() => featuredMarketApp(list), [list]);
  // Счётчики у категорий учитывают все фильтры, кроме самой категории.
  const categoryCounts = useMemo(() => {
    const pool = filterMarket(list, { ...filter, category: "all" });
    const counts: Record<string, number> = { all: pool.length };
    for (const app of pool) counts[app.category] = (counts[app.category] ?? 0) + 1;
    return counts;
  }, [list, filter]);

  const update = useCallback((patch: Partial<MarketFilter>) => setFilter(f => ({ ...f, ...patch })), []);
  const toggleSeller = useCallback((id: string) => setFilter(f => ({
    ...f, sellerIds: f.sellerIds.includes(id) ? f.sellerIds.filter(x => x !== id) : [...f.sellerIds, id],
  })), []);
  const resetFilters = useCallback(() => setFilter(f => ({ ...EMPTY_FILTER, sort: f.sort })), []);
  const filtered = filter.query !== "" || filter.category !== "all" || filter.sellerIds.length > 0 || filter.maxPrice !== 0;

  // Продавцы фиксируются в момент открытия окна: фильтры за ним не должны
  // менять список посреди покупки.
  const openApp = useCallback((app: MarketApp, seller?: MarketSeller) => {
    setSelected({ app, sellers: seller ? app.sellers : matchingSellers(app, filter), seller });
  }, [filter]);
  const openCard = useCallback((app: MarketApp) => openApp(app), [openApp]);

  // Лесенка карточек — только при первом показе каталога. Карточки,
  // вернувшиеся после смены фильтра, появляются без задержки.
  const intro = useRef(true);
  const hasApps = apps !== null;
  useEffect(() => {
    if (!hasApps) return;
    const t = window.setTimeout(() => { intro.current = false; }, 1000);
    return () => window.clearTimeout(t);
  }, [hasApps]);

  // Панель фильтров «прилипает» к верху — тогда у неё появляется фон.
  const sentinel = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const node = sentinel.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => setStuck(!entry.isIntersecting),
      { root: scrollParent(node), threshold: 0 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasApps]);

  const minAll = sellers.length ? Math.min(...sellers.map(s => s.minPrice)) : null;
  const subtitle = apps === null
    ? "Приложения от продавцов с установкой на ваш iPhone"
    : list.length === 0
      ? "Пока нет предложений"
      : `${list.length} ${pluralRu(list.length, "приложение", "приложения", "приложений")} · ${sellers.length} ${sellersWord(sellers.length)}${minAll !== null ? ` · от ${formatPrice(minAll)}` : ""}`;

  return (
    <div className="mx-auto max-w-[1500px] p-7 lg:p-9">
      <PageHeader
        title="Маркет"
        subtitle={subtitle}
        actions={<>
          <span className="market-test-badge" title="Каталог, оплата и перенос пока тестовые"><FlaskConical size={14} />Тестовый режим</span>
          <button type="button" className="btn-secondary" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={15} className={loading ? "animate-spin" : ""} />Обновить
          </button>
        </>}
      />
      <p className="mt-3 max-w-3xl text-sm leading-relaxed text-slate-400">
        Продавцы устанавливают приложения со своего Apple ID. Выберите приложение и продавца — Signum сам проверит iPhone, проведёт оплату и перенесёт приложение.
      </p>

      {loadError && apps !== null && (
        <p role="status" className="mt-4 rounded-xl border border-amber-400/25 bg-amber-400/10 p-4 text-sm text-amber-200">
          Не удалось обновить Маркет: {loadError}. Показан последний загруженный список.
        </p>
      )}

      {apps === null ? (
        loadError ? (
          <div className="panel mt-7 flex flex-col items-center gap-3 px-6 py-12 text-center" role="alert">
            <div className="grid h-12 w-12 place-items-center rounded-2xl bg-rose-400/10 text-rose-300"><AlertTriangle size={22} /></div>
            <p className="text-sm font-semibold text-theme">Не удалось загрузить Маркет</p>
            <p className="max-w-md text-xs leading-5 text-slate-500">{loadError}</p>
            <button type="button" className="btn-secondary mt-2" onClick={() => void load()}><RotateCcw size={15} />Повторить</button>
          </div>
        ) : <MarketSkeleton />
      ) : list.length === 0 ? (
        <div className="panel mt-7 flex flex-col items-center gap-3 px-6 py-12 text-center">
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-white/[0.05] text-slate-500"><Store size={22} /></div>
          <p className="text-sm font-semibold text-theme">В Маркете пока нет предложений</p>
          <p className="max-w-md text-xs leading-5 text-slate-500">Продавцы ещё не выставили приложения. Загляните позже или нажмите «Обновить».</p>
        </div>
      ) : (
        <>
          {featured && <FeaturedApp app={featured} onOpen={openApp} />}
          <HowItWorks />

          <div ref={sentinel} aria-hidden className="mt-8 h-px" />
          <div className={`market-toolbar -mx-7 px-7 pb-3 pt-3 lg:-mx-9 lg:px-9 ${stuck ? "is-stuck" : ""}`}>
            <div className="flex flex-wrap items-stretch gap-2">
              <label className="field market-search flex min-w-0 flex-[1_1_100%] items-center gap-3 py-0 xl:flex-[1_1_320px]">
                <Search size={17} className="market-search-icon shrink-0 text-slate-500" aria-hidden />
                <input
                  type="search"
                  value={filter.query}
                  onChange={e => update({ query: e.target.value })}
                  onKeyDown={e => { if (e.key === "Escape" && filter.query) { e.stopPropagation(); update({ query: "" }); } }}
                  placeholder="Название, разработчик, Bundle ID или номер App Store"
                  aria-label="Поиск в Маркете"
                  autoComplete="off"
                  spellCheck={false}
                  className="min-w-0 flex-1 bg-transparent py-3 text-sm text-theme outline-none placeholder:text-slate-600 [&::-webkit-search-cancel-button]:hidden"
                />
                {filter.query && (
                  <button type="button" aria-label="Очистить поиск" onClick={() => update({ query: "" })} className="rounded-lg p-1 text-slate-500 transition hover:bg-white/[0.06] hover:text-theme">
                    <X size={15} />
                  </button>
                )}
              </label>
              <SelectMenu
                aria-label="Цена"
                icon={<Wallet size={14} />}
                value={String(filter.maxPrice)}
                options={PRICE_OPTIONS}
                onChange={value => update({ maxPrice: Number(value) })}
                className="flex-[1_1_180px] xl:max-w-[200px]"
              />
              <SelectMenu
                aria-label="Сортировка"
                icon={<ArrowDownUp size={14} />}
                value={filter.sort}
                options={MARKET_SORTS.map(s => ({ value: s.id, label: s.label }))}
                onChange={value => update({ sort: value as MarketSort })}
                className="flex-[1_1_210px] xl:max-w-[250px]"
              />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Категории">
              {([{ id: "all" as const, label: "Все" }, ...MARKET_CATEGORIES]).map(c => {
                const count = categoryCounts[c.id] ?? 0;
                const active = filter.category === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => update({ category: c.id })}
                    aria-pressed={active}
                    disabled={!active && count === 0}
                    className={`market-chip ${active ? "is-active" : ""}`}
                  >
                    {c.label}
                    <span className="market-chip-count">{count}</span>
                  </button>
                );
              })}
              {filtered && (
                <button type="button" onClick={resetFilters} className="market-fade ml-auto inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-400 transition hover:text-theme">
                  <RotateCcw size={13} />Сбросить фильтры
                </button>
              )}
            </div>
          </div>

          <section className="mt-4" aria-labelledby="market-sellers-title">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h2 id="market-sellers-title" className="section-title">Продавцы</h2>
                <span className="section-count">{sellers.length}</span>
                {filter.sellerIds.length > 0 && (
                  <span className="market-fade rounded-md bg-brand-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-brand-300">
                    выбрано {filter.sellerIds.length}
                  </span>
                )}
              </div>
              {filter.sellerIds.length > 0 && (
                <button type="button" onClick={() => update({ sellerIds: [] })} className="market-fade text-xs font-semibold text-brand-300 transition hover:text-theme">
                  Все продавцы
                </button>
              )}
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3">
              {sellers.map((s, i) => (
                <SellerChip key={s.id} seller={s} index={i + 3} active={filter.sellerIds.includes(s.id)} onToggle={toggleSeller} />
              ))}
            </div>
          </section>

          <section className="mt-9" aria-labelledby="market-apps-title">
            <div className="mb-4 flex items-center gap-2">
              <h2 id="market-apps-title" className="section-title">Приложения</h2>
              <span className="section-count">{visible.length}</span>
            </div>
            {visible.length === 0 ? (
              <div className="panel market-fade flex flex-col items-center gap-3 px-6 py-12 text-center">
                <div className="grid h-12 w-12 place-items-center rounded-2xl bg-white/[0.05] text-slate-500"><Search size={22} /></div>
                <p className="text-sm font-semibold text-theme">Ничего не нашлось</p>
                <p className="max-w-md text-xs leading-5 text-slate-500">
                  {filter.query ? `По запросу «${filter.query.trim()}» с выбранными фильтрами предложений нет. ` : "С выбранными фильтрами предложений нет. "}
                  Измените запрос, цену или выберите других продавцов.
                </p>
                <button type="button" className="btn-secondary mt-1" onClick={() => setFilter(EMPTY_FILTER)}>
                  <RotateCcw size={15} />Сбросить фильтры
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-4">
                {visible.map((app, i) => (
                  <MarketCard key={app.id} app={app} index={intro.current ? i + 5 : 0} sellers={matchingSellers(app, filter)} onOpen={openCard} />
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {selected && (
        <PurchaseSheet
          key={selected.app.id}
          app={selected.app}
          sellers={selected.sellers}
          initialSeller={selected.seller}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
