import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  BadgeCheck, LayoutGrid, Maximize2, Minus, MonitorSmartphone, Settings,
  ShieldAlert, Smartphone, UserRound, X,
} from "lucide-react";
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, matchPath, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { SignumLogo } from "./SignumLogo";
import QuickAccount from "./QuickAccount";
import { applyAppearance } from "../lib/appearance";
import { command, setDetailedErrors } from "../lib/tauri";
import type { AppSettings, AppVersionInfo } from "../types";
import { preloadRoutes } from "../routes";
import { startupReady, startupVisible } from "../lib/startup";
import ClientOutdatedGate from "./ClientOutdatedGate";
import { PageSkeleton } from "./Skeleton";

import DragRegion from "./DragRegion";
import IcloudSetupGate from "./IcloudSetupGate";
import InstallMethodDialog from "./InstallMethodDialog";
import { ActiveJobNotice } from "./JobDelivery";
import InstallServerModal from "./InstallServerModal";
import { hasSeenOnboarding, isTourActive, onTourStartRequest } from "../lib/tourStore";
import TourBoundary from "./tour/TourBoundary";
import TourOverlay from "./tour/TourOverlay";
import Signing2faGate from "./Signing2faGate";
import AutoResignBanner from "./AutoResignBanner";
import UpdateBanners from "./UpdateBanners";
import NotificationCenter from "./NotificationCenter";
import { useOpenedFiles } from "../lib/openedFiles";

const nav = [
  ["/", "Каталог", LayoutGrid, "nav-catalog"],
  ["/ipa-signing", "IPA-файл", BadgeCheck, "nav-ipa"],
  ["/devices", "Устройства", Smartphone, "nav-devices"],
  ["/account", "Аккаунт", UserRound, "nav-account"],
  ["/installs", "Установки", MonitorSmartphone, "nav-installs"],
] as const;

function WindowButton({ children, glyph, onClick, danger = false, label }: {
  children: React.ReactNode; glyph: React.ReactNode; onClick: () => void; danger?: boolean; label: string;
}) {
  return (
    <button
      aria-label={label}
      onClick={onClick}
      data-no-drag
      className={`caption-btn grid h-11 w-12 place-items-center transition ${danger ? "is-close hover:bg-red-500/80" : "hover:bg-black/5 dark:hover:bg-white/[0.07]"}`}
    >
      <span className="design-default-only">{children}</span>
      <span className="design-win11-only" aria-hidden>{glyph}</span>
    </button>
  );
}

/** Глифы кнопок заголовка Windows 11 (Segoe Fluent Icons: ChromeMinimize, ChromeMaximize, ChromeClose) — 10 px, линия 1 px. */
const captionGlyph = {
  minimize: <svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M0 5.5h10" stroke="currentColor" /></svg>,
  maximize: <svg width="10" height="10" viewBox="0 0 10 10" fill="none"><rect x="0.5" y="0.5" width="9" height="9" rx="1.5" stroke="currentColor" /></svg>,
  close: <svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M0.5 0.5l9 9M9.5 0.5l-9 9" stroke="currentColor" strokeLinecap="round" /></svg>,
};

/**
 * Индикатор выбора NavigationView: «пилюля» акцентом у выбранного пункта,
 * переезжает между пунктами. Виден только в дизайне Windows 11 (CSS).
 */
function useNavIndicator(asideRef: React.RefObject<HTMLElement | null>, pathname: string) {
  const indicatorRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const aside = asideRef.current;
    const indicator = indicatorRef.current;
    if (!aside || !indicator) return;
    const place = () => {
      const active = aside.querySelector<HTMLElement>(".nav-item.nav-link-active");
      if (!active) {
        indicator.classList.remove("is-visible");
        return;
      }
      const top = active.offsetTop + (active.offsetHeight - indicator.offsetHeight) / 2;
      indicator.style.transform = `translateY(${Math.round(top)}px)`;
      indicator.classList.add("is-visible");
    };
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(aside);
    return () => observer?.disconnect();
  }, [asideRef, pathname]);
  return indicatorRef;
}

export default function Layout() {
  const appWindow = getCurrentWindow();
  const [appVersion, setAppVersion] = useState("");
  const [integrityError, setIntegrityError] = useState("");
  useEffect(() => {
    let live = true;
    void command<number>("bundled_integrity").catch((error: unknown) => {
      if (live) setIntegrityError(typeof error === "string" && error.length < 240
        ? error : "Не удалось проверить компоненты Signum. Переустановите приложение.");
    });
    return () => { live = false; };
  }, []);
  const [launching, setLaunching] = useState(startupVisible);
  useEffect(() => {
    const show = () => setLaunching(false);
    if (!startupVisible()) show();
    window.addEventListener("signum:opened", show);
    return () => window.removeEventListener("signum:opened", show);
  }, []);
  // Прокручивается <main>, а не window: без сброса новая страница открывалась
  // на прокрутке предыдущей (например, «О приложении» снизу Настроек — в самом низу).
  const { pathname } = useLocation();
  const navPath = matchPath("/library", pathname) ? "/ipa-signing" : pathname;
  useEffect(() => { if (pathname !== "/") startupReady("catalog"); }, [pathname]);
  const mainRef = useRef<HTMLElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const indicatorRef = useNavIndicator(asideRef, pathname);
  useLayoutEffect(() => {
    mainRef.current?.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [pathname]);
  // key пересоздаёт оверлей при повторном запуске из Настроек или Каталога.
  const [tour, setTour] = useState<{ key: number; from: number } | null>(() =>
    hasSeenOnboarding() ? null : { key: 0, from: 0 },
  );
  useEffect(
    () => onTourStartRequest(from => setTour(current => ({ key: (current?.key ?? 0) + 1, from }))),
    [],
  );

  // Ctrl/Cmd+K — поиск с любого экрана: переходим в Каталог и ставим фокус
  // в строку поиска, как только она появится.
  const navigate = useNavigate();
  useOpenedFiles(navigate);
  useEffect(() => {
    let frame = 0;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      if (e.key.toLowerCase() !== "k" && e.code !== "KeyK") return;
      if (isTourActive() || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      navigate("/");
      window.cancelAnimationFrame(frame);
      const startedAt = performance.now();
      const focus = () => {
        const input = document.querySelector<HTMLInputElement>("input[data-global-search]");
        if (input) {
          input.focus();
          input.select();
          return;
        }
        if (performance.now() - startedAt < 2000) frame = window.requestAnimationFrame(focus);
      };
      frame = window.requestAnimationFrame(focus);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.cancelAnimationFrame(frame);
    };
  }, [navigate]);

  useEffect(() => {
    startupReady("mounted");
    command<AppSettings>("get_settings")
      .then(settings => {
        setDetailedErrors(settings.detailed_errors);
        applyAppearance(settings);
      })
      .catch(() => undefined)
      .finally(() => startupReady("settings"));
    command<AppVersionInfo>("get_app_version_info")
      .then(info => setAppVersion(info.version))
      .catch(() => undefined);
    // Остальные страницы подгружаем, когда окно освободится после старта.
    const idle = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    const handle = idle ? idle(preloadRoutes, { timeout: 2500 }) : window.setTimeout(preloadRoutes, 1200);
    return () => {
      const cancelIdle = (globalThis as { cancelIdleCallback?: (h: number) => void }).cancelIdleCallback;
      if (idle && cancelIdle) cancelIdle(handle);
      else window.clearTimeout(handle);
    };
  }, []);

  const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);

  return (
    <div className={`app-shell flex h-full ${isMac ? 'is-mac' : ''}`}>
      {tour && !launching && (
        <TourBoundary key={tour.key} onClose={() => setTour(null)}>
          <TourOverlay startAt={tour.from} onClose={() => setTour(null)} />
        </TourBoundary>
      )}
      <aside ref={asideRef} className="app-sidebar relative z-20 flex w-[236px] shrink-0 flex-col px-4 pb-4">
        <span ref={indicatorRef} className="nav-indicator" aria-hidden />
        <DragRegion className="app-brand flex h-[76px] w-full cursor-grab items-center gap-3 px-2 pt-0 active:cursor-grabbing is-mac:pt-7">
          <SignumLogo className="pointer-events-none h-10 w-10 rounded-xl shadow-glow" />
          <div className="pointer-events-none">
            <div className="font-bold tracking-tight text-theme">Signum</div>
            <div className="text-[10px] font-medium text-muted">{appVersion}</div>
          </div>
        </DragRegion>

        <nav className="app-nav mt-5 space-y-1.5" data-no-drag>
          {nav.map(([to, label, Icon, anchor]) => {
            const active = !!matchPath(to, navPath);
            return (
              <Link
                key={to}
                to={to}
                aria-current={active ? "page" : undefined}
                data-tour={anchor}
                className={`nav-item flex items-center gap-3 rounded-xl px-3.5 py-3 text-sm font-medium transition ${active ? "nav-link-active" : "nav-link hover:bg-black/5 dark:hover:bg-white/[0.04]"}`}
              >
                <Icon size={18} strokeWidth={2} />{label}
              </Link>
            );
          })}
        </nav>

        <div className="mt-auto" data-no-drag>
          {!tour && !launching && <QuickAccount />}
          <NavLink
            to="/settings"
            data-tour="nav-settings"
            className={({ isActive }) =>
              `nav-item flex items-center gap-3 rounded-xl px-3.5 py-3 text-sm font-medium transition ${isActive ? "nav-link-active" : "nav-link hover:bg-black/5 dark:hover:bg-white/[0.04]"}`}
          >
            <Settings size={18} />Настройки
          </NavLink>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="app-header relative z-30 flex h-11 shrink-0 items-stretch">
          {                                                                                            }
          <DragRegion className="h-11 min-h-[44px] min-w-0 flex-1 cursor-grab active:cursor-grabbing" />
          <div className="flex shrink-0 items-center" data-no-drag>
            <NotificationCenter />
            <WindowButton label="Свернуть" glyph={captionGlyph.minimize} onClick={() => void appWindow.minimize()}><Minus size={16} /></WindowButton>
            <WindowButton label="Развернуть" glyph={captionGlyph.maximize} onClick={() => void appWindow.toggleMaximize()}><Maximize2 size={15} strokeWidth={1.75} /></WindowButton>
            <WindowButton label="Закрыть" glyph={captionGlyph.close} danger onClick={() => void appWindow.close()}><X size={17} /></WindowButton>
          </div>
        </header>
        <UpdateBanners />
        {integrityError && <div role="alert" className="sg-note sg-enter mx-5 mt-2">
          <ShieldAlert size={18} aria-hidden />
          <div><strong>Не удалось проверить компоненты Signum</strong><p>{integrityError}</p></div>
        </div>}
        <AutoResignBanner />
        <IcloudSetupGate />
        <main ref={mainRef} className="app-content min-h-0 flex-1 overflow-y-auto">
          <Suspense fallback={<PageSkeleton />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
      <ClientOutdatedGate />
      <Signing2faGate />
      <InstallServerModal />
      <InstallMethodDialog />
      <ActiveJobNotice />
    </div>
  );
}
