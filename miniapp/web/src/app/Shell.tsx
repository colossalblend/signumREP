// Оболочка: загрузка Me, блокировка, маршруты с анимированными переходами,
// Telegram BackButton, ролевой таб-бар, тосты, демо-инструменты.

import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useLocation, useNavigate, useRoutes } from "react-router-dom";
import { AnimatePresence, m as motion } from "motion/react";
import { ClipboardList, ShieldCheck, Store, Briefcase, UserRound } from "lucide-react";
import { isMockMode, outsideTelegram } from "../api";
import { CurrencyProvider, supportsRefraction, TabBar, Toaster, type TabItem } from "../components/ui";
import { startRoute, useBackButton } from "../lib/telegram";
import { useMe } from "./MeProvider";
import { depthOf, isRootPath, useGoBack } from "./navigation";
import { pageVariants, type NavDirection } from "./Page";
import { guarded, ROUTES } from "./routes";
import { BlockedScreen, ErrorScreen, OpenInTelegramScreen } from "./Screens";
import { hideBootSplash } from "../lib/boot";
import { MockPaymentHost } from "./demo/MockPaymentHost";
import "./shell.css";

// Демо-переключатель тянет за собой мок — грузим его отдельным чанком только в демо-режиме.
const DemoSwitcher = lazy(() => import("./demo/DemoSwitcher").then((m) => ({ default: m.DemoSwitcher })));

function useDirection(pathname: string): NavDirection {
  const prev = useRef(pathname);
  const dir = useRef<NavDirection>("tab");
  if (prev.current !== pathname) {
    const a = depthOf(prev.current);
    const b = depthOf(pathname);
    dir.current = b > a ? "push" : b < a ? "pop" : "tab";
    prev.current = pathname;
  }
  return dir.current;
}

// На время самого перехода между страницами (слайд/масштаб motion.div) временно отключаем
// дорогой SVG-рефракшн у ВСЕХ стеклянных карточек на экране — тот же переключатель, что и у
// LiquidGlassDefs (<html data-lg>). backdrop-filter с url()-фильтром (feDisplacementMap +
// feSpecularLighting) пересчитывается на каждый кадр, когда элемент со стеклом (или его предок)
// движется/масштабируется — именно это даёт заметное подлагивание при тапе по вкладке и смене
// страницы. Обычный blur() на время короткой анимации — на глаз незаметно, а считается в разы
// дешевле. Счётчик — потому что при смене страницы одновременно анимируются ДВА инстанса
// (уходящая и приходящая страницы): рефракшн возвращаем только когда обе анимации завершились.
let activeTransitions = 0;

function beginTransitionLite(): void {
  activeTransitions++;
  if (typeof document !== "undefined") document.documentElement.dataset.lg = "blur";
}

function endTransitionLite(): void {
  activeTransitions = Math.max(0, activeTransitions - 1);
  if (activeTransitions === 0 && typeof document !== "undefined") {
    document.documentElement.dataset.lg = supportsRefraction() ? "refract" : "blur";
  }
}

// Позиция прокрутки каждого экрана — для возврата «Назад».
const scrollMemory = new Map<string, number>();

function Routes() {
  const { me } = useMe();
  const location = useLocation();
  const routes = useMemo(() => ROUTES.map((r) => ({ path: r.path, element: guarded(r, me!) })), [me]);
  const element = useRoutes(routes, location);
  const direction = useDirection(location.pathname);

  // Вглубь и между вкладками — к началу экрана; «Назад» — туда, где человек был (каталог
  // из кэша рисуется сразу, так что место в длинном списке не теряется).
  useLayoutEffect(() => {
    const path = location.pathname;
    window.scrollTo(0, direction === "pop" ? (scrollMemory.get(path) ?? 0) : 0);
    return () => {
      scrollMemory.set(path, window.scrollY);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);

  return (
    <div className="app-pages">
      <AnimatePresence mode="popLayout" initial={false} custom={direction}>
        <motion.div
          key={location.pathname}
          className="app-route"
          custom={direction}
          variants={pageVariants}
          initial="initial"
          animate="enter"
          exit="exit"
          onAnimationStart={beginTransitionLite}
          onAnimationComplete={endTransitionLite}
        >
          {/* Продавец/админ/служебная витрина — lazy (routes.tsx): их чанк ещё не скачан при
              первом переходе на такой маршрут. Покупательские страницы грузятся eager, поэтому
              fallback почти никогда не виден на их маршрутах. */}
          <Suspense fallback={null}>{element}</Suspense>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

export function Shell() {
  const { me, loading, error, reload, isSeller, isAdmin } = useMe();
  const location = useLocation();
  const navigate = useNavigate();
  const goBack = useGoBack();
  const root = isRootPath(location.pathname);

  useBackButton(me && !me.banned && !root ? goBack : null);

  // Холодный старт из бота: start_param = order_<id> → экран заказа (один раз).
  const handledStart = useRef(false);
  useEffect(() => {
    if (!me || handledStart.current) return;
    handledStart.current = true;
    const target = startRoute();
    if (target && location.pathname === "/") navigate(target, { replace: false });
  }, [me, location.pathname, navigate]);

  const tabs = useMemo<TabItem[]>(() => {
    const list: TabItem[] = [
      { to: "/", label: "Маркет", icon: <Store /> },
      { to: "/orders", label: "Заказы", icon: <ClipboardList /> },
    ];
    if (isSeller) list.push({ to: "/seller", label: "Продажи", icon: <Briefcase /> });
    if (isAdmin) list.push({ to: "/admin", label: "Админ", icon: <ShieldCheck /> });
    list.push({ to: "/profile", label: "Профиль", icon: <UserRound /> });
    return list;
  }, [isSeller, isAdmin]);

  const booting = !outsideTelegram && loading && !me;
  useEffect(() => {
    if (!booting) hideBootSplash();
  }, [booting]);

  let body;
  if (outsideTelegram) body = <OpenInTelegramScreen />;
  else if (loading && !me) body = null; // пока грузимся, видна заставка из index.html
  else if (error && !me) body = <ErrorScreen error={error} onRetry={reload} />;
  else if (me?.banned) body = <BlockedScreen />;
  else
    body = (
      <>
        <Routes />
        <AnimatePresence>
          {root && <TabBar key="tabbar" items={tabs} />}
        </AnimatePresence>
      </>
    );

  return (
    <CurrencyProvider currency={me?.currency ?? "RUB"}>
      <div className="app-shell">
        {body}
        <Toaster />
        {isMockMode && me && (
          <Suspense fallback={null}>
            <DemoSwitcher />
          </Suspense>
        )}
        {isMockMode && <MockPaymentHost />}
      </div>
    </CurrencyProvider>
  );
}
