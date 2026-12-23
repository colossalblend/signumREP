import {
  AlertTriangle, CheckCircle2, Clock, Download, Eye, EyeOff, Globe, History, KeyRound, Library, LoaderCircle, LogOut,
  Plus, RefreshCw, Search, Smartphone, Trash2, UserRound, X,
} from "lucide-react";
import { FormEvent, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import Checkbox from "../components/Checkbox";
import HistoryViewport from "../components/HistoryViewport";
import { useCatalogExport } from "../components/ExistingExport";
import { AppleAvatar, AppleName } from "../components/AppleProfile";
import { readAppleAuth, refreshProfiles, saveProfileName } from "../lib/appleAccounts";
import IpaDownloaderImport from "../components/IpaDownloaderImport";
import LoginProgress, { type LoginKind } from "../components/LoginProgress";
import PageHeader from "../components/PageHeader";
import SelectMenu from "../components/SelectMenu";
import { formatAuthError, isTwoFactorError } from "../lib/auth";
import { useDebouncedValue, useStableCallback } from "../lib/listPerf";
import { cacheBustUrl } from "../lib/media";
import { command, errorMessage, logUi } from "../lib/tauri";
import {
  TOUR_CODE,
  TOUR_EMAIL,
  tourHistoryRows,
  useTourDemo,
  useTourSignal,
} from "../lib/tourStore";
import type {
  AuthStatus,
  ChangeRegionResult,
  GeneratedAddress,
  LoginAppleResult,
  PurchaseHistoryApp,
  PurchaseHistoryResult,
  SessionState,
  StoreRegionCacheEntry,
  StoreRegionOption,
  StoreRegionStatus,
} from "../types";

function accountStateLabel(state: SessionState): string {
  switch (state) {
    case "active":
      return "Готов к восстановлению";
    case "saved": return "Сессия сохранена";
    case "expired": return "Сессия истекла";
    case "needs_2fa": return "Нужен код подтверждения";
    case "damaged": return "Сессия повреждена";
    case "not_saved": return "Сессия не сохранена";
    default:
      return "Нужно подключить";
  }
}

                                                                           
/** «5 мин назад» / «2 ч назад» / «3 декабря, 14:05» — когда список истории был получен от Apple. */
function formatHistoryAge(unixSecs: number, nowMs = Date.now()): string {
  const diff = Math.max(0, Math.floor(nowMs / 1000) - unixSecs);
  if (diff < 60) return "только что";
  if (diff < 3600) return `${Math.floor(diff / 60)} мин назад`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} ч назад`;
  const d = new Date(unixSecs * 1000);
  const sameYear = d.getFullYear() === new Date(nowMs).getFullYear();
  return d.toLocaleString("ru-RU", {
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
    hour: "2-digit",
    minute: "2-digit",
  });
}

function normalizeSearchText(value: string): string {
  return (value || "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase();
}

interface PurchaseHistoryRowProps {
  item: PurchaseHistoryApp;
  icon: string | null | undefined;
  selected: boolean;
  installBusy: boolean;
  exportBusy: boolean;
  checkboxDisabled: boolean;
  actionsDisabled: boolean;
  onToggle: (id: string) => void;
  onInstall: (item: PurchaseHistoryApp) => void;
  onExport: (item: PurchaseHistoryApp) => void;
}

const PurchaseHistoryRow = memo(function PurchaseHistoryRow({
  item, icon, selected, installBusy, exportBusy, checkboxDisabled, actionsDisabled, onToggle, onInstall, onExport,
}: PurchaseHistoryRowProps) {
  return (
    <div
      className={`flex flex-wrap items-center gap-3 rounded-xl border p-3 sm:flex-nowrap ${
        selected
          ? "border-brand-400/35 bg-brand-400/[0.08]"
          : "border-white/[0.06] bg-black/10"
      }`}
    >
      <Checkbox
        checked={selected}
        onChange={() => onToggle(item.adamId)}
        disabled={checkboxDisabled}
        aria-label={`Выбрать ${item.name}`}
      />
      <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-white/5">
        {icon ? (
          <img
            src={icon}
            alt=""
            className="h-full w-full object-cover"
            loading="lazy"
            decoding="async"
            draggable={false}
          />
        ) : (
          <div className="grid h-full w-full place-items-center text-slate-600">
            <Smartphone size={20} />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold text-slate-100">{item.name}</div>
        <div className="mt-0.5 truncate text-[11px] text-slate-500">
          {[
            item.artist,
            item.bundleId
              && !item.bundleId.startsWith("app.store.")
              ? item.bundleId
              : "",
            item.date ? item.date.slice(0, 10) : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </div>
      </div>
      <div className="flex w-full shrink-0 flex-wrap gap-2 sm:w-auto sm:flex-nowrap">
        <button
          type="button"
          className="btn-primary flex-1 px-3 py-2 text-[11px] sm:flex-none"
          disabled={actionsDisabled}
          onClick={() => onInstall(item)}
        >
          {installBusy ? (
            <LoaderCircle size={14} className="animate-spin" />
          ) : (
            <Smartphone size={14} />
          )}
          На iPhone
        </button>
        <button
          type="button"
          className="btn-secondary flex-1 px-3 py-2 text-[11px] sm:flex-none"
          disabled={actionsDisabled}
          onClick={() => onExport(item)}
        >
          {exportBusy ? (
            <LoaderCircle size={14} className="animate-spin" />
          ) : (
            <Download size={14} />
          )}
          Скачать
        </button>
      </div>
    </div>
  );
});

function appMatchesQuery(item: PurchaseHistoryApp, query: string): boolean {
  const q = normalizeSearchText(query).trim();
  if (!q) return true;
  const tokens = q.split(/\s+/).filter(Boolean);
  const hay = normalizeSearchText(
    [item.name, item.artist, item.bundleId, item.adamId].filter(Boolean).join(" "),
  );
  return tokens.every(t => hay.includes(t));
}

type LoginStep = "credentials" | "two_factor" | "history_two_factor";

const LOGIN_CANCELLED = "Вход отменён. Если Apple успеет его завершить, аккаунт появится в списке сам.";

export default function Account() {
  const ipaExport = useCatalogExport();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
                                                                             
  const passwordRef = useRef("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<LoginStep>("credentials");
  const [showPassword, setShowPassword] = useState(false);
  const [showLoginForm, setShowLoginForm] = useState(false);
  const [addRequest, setAddRequest] = useState<string | null>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  // Ожидание входа: этап и секундомер в форме. Номер запроса отсекает ответ,
  // пришедший после «Отменить» или после нового нажатия.
  const [loginWait, setLoginWait] = useState<{ kind: LoginKind; startedAt: number } | null>(null);
  const [loginError, setLoginError] = useState("");
  const loginRequestRef = useRef(0);
                                                                           
  const [authReady, setAuthReady] = useState(false);
  const [authFailed, setAuthFailed] = useState(false);
  const [status, setStatus] = useState<AuthStatus>({ authenticated: false, accounts: [] });
  const [historyPasswordSaved, setHistoryPasswordSaved] = useState(false);
  const [historySessionSaved, setHistorySessionSaved] = useState(false);
  const [history2fa, setHistory2fa] = useState("");
  const [historyNeeds2fa, setHistoryNeeds2fa] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);
  const [historyLoadingAll, setHistoryLoadingAll] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [historyItems, setHistoryItems] = useState<PurchaseHistoryApp[]>([]);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyNextBatchId, setHistoryNextBatchId] = useState<string | null>(null);
  const [historySearch, setHistorySearch] = useState("");
  /** Когда показанный список получен от Apple (unix-секунды) и пришёл ли он из кэша на диске. */
  const [historyFetchedAt, setHistoryFetchedAt] = useState<number | null>(null);
  const [historyFromCache, setHistoryFromCache] = useState(false);
  const [historyMessage, setHistoryMessage] = useState("");
  const [historyError, setHistoryError] = useState("");
  /** Откуда текущий список: полная история reportaproblem или библиотека ipatool без кода. */
  const [historySource, setHistorySource] = useState<"reportproblem" | "library" | null>(null);
  const [historyLibraryLoading, setHistoryLibraryLoading] = useState(false);
  const [historyActionId, setHistoryActionId] = useState<string | null>(null);
  const [selectedHistoryIds, setSelectedHistoryIds] = useState<string[]>([]);
  const [historyBatchBusy, setHistoryBatchBusy] = useState<"install" | "export" | null>(null);
                                                                                           
  const historyRequest = useRef(0);
  const historyPending = useRef(false);
  const queueRequest = useRef(0);
  const queuePending = useRef(false);
  const invalidateHistory = useCallback(() => {
    ++historyRequest.current;
    ++queueRequest.current;
    historyPending.current = false;
    queuePending.current = false;
  }, []);
  const resetHistoryLoading = useCallback(() => {
    setHistoryLoading(false);
    setHistoryLoadingMore(false);
    setHistoryLoadingAll(false);
    setHistoryLibraryLoading(false);
  }, []);
  const [iconStamp] = useState(() => Date.now());
  const [regionOptions, setRegionOptions] = useState<StoreRegionOption[]>([]);
  const [regionCurrent, setRegionCurrent] = useState("");
  const [regionCurrentCode, setRegionCurrentCode] = useState("");
  const [regionCachedAt, setRegionCachedAt] = useState<number | null>(null);
  const [regionTarget, setRegionTarget] = useState("");
  const [regionAddress, setRegionAddress] = useState<GeneratedAddress | null>(null);
  const [regionAddresses, setRegionAddresses] = useState<GeneratedAddress[]>([]);
  const [regionBusy, setRegionBusy] = useState(false);
  const [regionMessage, setRegionMessage] = useState("");
  const [regionError, setRegionError] = useState("");
  const [regionNeeds2fa, setRegionNeeds2fa] = useState(false);
  const [region2fa, setRegion2fa] = useState("");
  const [regionReady, setRegionReady] = useState(false);
  const regionIntent = useRef<"read" | "change">("read");
                                                                                       
  const regionAddressRequest = useRef(0);
  const regionRequest = useRef(0);

  const authRequest = useRef(0);
  const load = useCallback((force = false) => {
    const request = ++authRequest.current;
    setAuthFailed(false);
    return readAppleAuth(force)
      .then(s => {
        if (request !== authRequest.current) return;
        setStatus(s);
        setHistoryPasswordSaved(!!s.historyPasswordSaved);
        setHistorySessionSaved(!!s.historySessionSaved);
      })
      .catch(() => { if (request === authRequest.current) setAuthFailed(true); })
      .finally(() => { if (request === authRequest.current) setAuthReady(true); });
  }, []);
  useEffect(() => {
    void load();
    function refresh(event: Event) {
      invalidateHistory();
      resetHistoryLoading();
      setHistoryActionId(null);
      setHistoryBatchBusy(null);
      ++regionRequest.current;
      setRegionBusy(false);
      if ((event as CustomEvent).detail !== "account-page") setMessage("");
      setAuthReady(false);
      setRegionNeeds2fa(false);
      setRegion2fa("");
      void load();
    }
    window.addEventListener("signum:account-changed", refresh);
    return () => {
      ++authRequest.current;
      ++regionRequest.current;
      window.removeEventListener("signum:account-changed", refresh);
    };
  }, [load, invalidateHistory, resetHistoryLoading]);

  function accountChanged() {
    window.dispatchEvent(new CustomEvent("signum:account-changed", { detail: "account-page" }));
    return readAppleAuth().catch(() => undefined);
  }

  const pickAddress = useCallback(async (country: string) => {
    const requestId = ++regionAddressRequest.current;
    const code = country.trim();
    if (!code) {
      setRegionAddress(null);
      setRegionAddresses([]);
      return;
    }
    try {
      const addresses = await command<GeneratedAddress[]>("list_store_region_addresses", { country: code });
      if (requestId !== regionAddressRequest.current) return;
      setRegionAddresses(addresses);
      setRegionAddress(addresses[0] ?? null);
      setRegionError("");
    } catch (e) {
      if (requestId !== regionAddressRequest.current) return;
      setRegionAddress(null);
      setRegionAddresses([]);
      setRegionError(errorMessage(e));
    }
  }, []);

  async function refreshStoreRegion(twoFactorCode?: string) {
    if (!hasAccountProfile || regionBusy) return;
    regionIntent.current = "read";
    const request = ++regionRequest.current;
    setRegionBusy(true);
    setRegionError("");
    try {
      const result = await command<StoreRegionStatus>("get_store_region", {
        input: {
          email: activeEmail,
          twoFactorCode: twoFactorCode || null,
        },
      });
      if (!result.needs2fa && result.countryCode) void refreshProfiles();
      if (request !== regionRequest.current) return;
      if (result.needs2fa) {
        setRegionNeeds2fa(true);
        setRegion2fa("");
        setRegionMessage(result.message || "Введите 6-значный код с iPhone.");
        return;
      }
      setRegionNeeds2fa(false);
      setRegion2fa("");
      setRegionCurrent(result.countryName || "");
      setRegionCurrentCode(result.countryCode || "");
      setRegionCachedAt(Math.floor(Date.now() / 1000));
      setRegionReady(true);
      setRegionMessage(result.message || "");
      if (result.countryCode && regionOptions.some(o => o.code === result.countryCode)) {
        setRegionTarget(result.countryCode);
        void pickAddress(result.countryCode);
      }
    } catch (e) {
      if (request !== regionRequest.current) return;
      const msg = errorMessage(e);
      const submittedCode = (twoFactorCode || "").replace(/\D/g, "").slice(0, 6);
      const codeRejected = /код не принят|неверн(?:ый|ого).*код|устаревш(?:ий|его).*код|invalid\s*(?:2fa|verification|auth).*code/i.test(msg);
      if (!codeRejected && submittedCode.length >= 6) {
        setRegionNeeds2fa(false);
        setRegion2fa("");
      }
      setRegionError(msg);
    } finally {
      if (request === regionRequest.current) setRegionBusy(false);
    }
  }

  async function changeStoreRegion() {
    if (!hasAccountProfile || regionBusy || !regionTarget) return;
    if (!regionAddress || regionAddress.countryCode.toUpperCase() !== regionTarget.toUpperCase()) {
      setRegionError("Подбираем адрес для выбранной страны. Подождите немного и повторите.");
      return;
    }
    regionIntent.current = "change";
    const request = ++regionRequest.current;
    const digits = region2fa.replace(/\D/g, "").slice(0, 6);
    setRegionBusy(true);
    setRegionError("");
    setRegionMessage("Меняем страну…");
    try {
      const result = await command<ChangeRegionResult>("change_store_region", {
        input: {
          email: activeEmail,
          country: regionTarget,
          address: regionAddress,
          twoFactorCode: digits.length >= 6 ? digits : null,
        },
      });
      if (result.ok && !result.needs2fa) void refreshProfiles();
      if (request !== regionRequest.current) return;
      if (result.needs2fa) {
        setRegionNeeds2fa(true);
        setRegion2fa("");
        setRegionMessage(result.message || "Введите 6-значный код с iPhone.");
        return;
      }
      setRegionNeeds2fa(false);
      setRegion2fa("");
      if (result.ok) {
        setRegionCurrent(result.countryName);
        setRegionCurrentCode(result.countryCode);
        setRegionCachedAt(Math.floor(Date.now() / 1000));
        setRegionReady(true);
        setRegionMessage(result.message || "Страна магазина обновлена.");
      } else {
        setRegionError(result.message || "Не удалось сменить страну.");
        setRegionMessage("");
      }
    } catch (e) {
      if (request !== regionRequest.current) return;
      const msg = errorMessage(e);
      const codeRejected = /код не принят|неверн(?:ый|ого).*код|устаревш(?:ий|его).*код|invalid\s*(?:2fa|verification|auth).*code/i.test(msg);
      if (!codeRejected && digits.length >= 6) {
        setRegionNeeds2fa(false);
        setRegion2fa("");
      }
      setRegionError(msg);
      setRegionMessage("");
    } finally {
      if (request === regionRequest.current) setRegionBusy(false);
    }
  }

  async function resendRegionCode() {
    if (!hasAccountProfile || regionBusy) return;
    const request = ++regionRequest.current;
    setRegionBusy(true);
    setRegionError("");
    setRegionMessage("Отправляем новый код…");
    try {
      if (regionIntent.current === "change") {
        const result = await command<ChangeRegionResult>("change_store_region", {
          input: {
            email: activeEmail,
            country: regionTarget,
            address: regionAddress,
            twoFactorCode: null,
            resendCode: true,
          },
        });
        if (request !== regionRequest.current) return;
        setRegionMessage(result.message || "Новый код отправлен.");
      } else {
        const result = await command<StoreRegionStatus>("get_store_region", {
          input: {
            email: activeEmail,
            twoFactorCode: null,
            resendCode: true,
          },
        });
        if (request !== regionRequest.current) return;
        setRegionMessage(result.message || "Новый код отправлен.");
      }
      setRegionNeeds2fa(true);
      setRegion2fa("");
    } catch (e) {
      if (request !== regionRequest.current) return;
      setRegionError(errorMessage(e));
      setRegionMessage("");
    } finally {
      if (request === regionRequest.current) setRegionBusy(false);
    }
  }

                                                                          
                                                                     
  const activeEmail =
    status.email
    || status.accounts.find(a => a.active)?.email
    || "";
  const hasAccountProfile = !!activeEmail;
  useLayoutEffect(() => {
    if (!authReady || authFailed || !location.state?.focusLogin) return;
    if (addRequest !== location.key) {
      if (historyPending.current) {
        ++historyRequest.current;
        historyPending.current = false;
        resetHistoryLoading();
      }
      resetLogin();
      setEmail("");
      setShowPassword(false);
      setShowLoginForm(false);
      setAddRequest(location.key);
      return;
    }
    const frame = requestAnimationFrame(() => {
      const input = emailInput.current;
      if (!input) return;
      input.closest("section")?.scrollIntoView({ block: "start", behavior: "instant" });
      input.focus({ preventScroll: true });
      navigate("/account", { replace: true, state: null });
    });
    return () => cancelAnimationFrame(frame);
  }, [authReady, authFailed, location.key, location.state, addRequest, navigate, resetHistoryLoading]);
  const hasAddressForRegion = !!regionAddress
    && regionAddress.countryCode.toUpperCase() === regionTarget.toUpperCase();
  const canLoadHistory = status.authenticated || hasAccountProfile;

  useEffect(() => {
                                                                                  
    ++regionAddressRequest.current;
    if (!hasAccountProfile) {
      setRegionCurrent("");
      setRegionCurrentCode("");
      setRegionCachedAt(null);
      setRegionReady(false);
      setRegionMessage("");
      setRegionError("");
      setRegionAddress(null);
      setRegionAddresses([]);
      return;
    }

    let cancelled = false;
    setRegionCurrent("");
    setRegionCurrentCode("");
    setRegionCachedAt(null);
    setRegionReady(false);
    setRegionMessage("");
    setRegionError("");
    setRegionAddress(null);
    setRegionAddresses([]);

    void (async () => {
      const [list, cached] = await Promise.all([
        command<StoreRegionOption[]>("list_store_regions").catch(() => []),
        command<StoreRegionCacheEntry | null>("get_cached_store_region", {
          input: { email: activeEmail },
        }).catch(() => null),
      ]);
      if (cancelled) return;

      setRegionOptions(list);
      const cachedCode = cached?.countryCode || "";
      const selected = list.some(option => option.code === cachedCode)
        ? cachedCode
        : (list[0]?.code || "");
      setRegionTarget(selected);
      if (selected) void pickAddress(selected);

      if (cached?.countryCode) {
        setRegionCurrent(cached.countryName || "");
        setRegionCurrentCode(cached.countryCode);
        setRegionCachedAt(cached.timestamp || null);
        setRegionReady(true);
      }
    })();

    return () => { cancelled = true; };
  }, [activeEmail, hasAccountProfile, pickAddress]);

  const openHistory2faForm = useCallback((opts?: { keepList?: boolean }) => {
                                                             
                                                                                   
    if (!opts?.keepList) {
      setHistoryItems([]);
      setHistoryFetchedAt(null);
      setHistoryFromCache(false);
      setHistorySource(null);
      setHistoryLoaded(false);
    }
    setHistoryError("");
    setHistoryPasswordSaved(true);
    setHistory2fa("");
    setHistoryNeeds2fa(true);
                                                                          
    setHistoryMessage("Введите 6-значный код с iPhone.");
    setMessage("");
    setStep("credentials");
    const request = historyRequest.current;
    requestAnimationFrame(() => {
      if (request !== historyRequest.current) return;
      document.getElementById("history-2fa-form")?.scrollIntoView({
        behavior: document.documentElement.classList.contains("lite") || matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
        block: "center",
      });
    });
  }, []);

  // Плашка «может быть устаревшей» держится, пока список из кэша не обновлён
  // целиком. Догрузка страниц («Загрузить ещё», «Загрузить всё») дописывает
  // хвост к старым строкам — это не обновление, поэтому признак кэша и время
  // первой страницы сохраняются.
  const historyFromCacheRef = useRef(historyFromCache);
  historyFromCacheRef.current = historyFromCache;
  const historyFetchedAtRef = useRef(historyFetchedAt);
  historyFetchedAtRef.current = historyFetchedAt;
  const applyHistoryResult = useCallback((result: PurchaseHistoryResult, opts?: { forceRefresh?: boolean; silent?: boolean; append?: boolean }) => {
    const resultEmail = (result.email || "").trim().toLocaleLowerCase();
    const currentEmail = activeEmail.trim().toLocaleLowerCase();
                                                                                  
                                                                     
    if (resultEmail && currentEmail && resultEmail !== currentEmail) return;
    const apps = result.apps || [];
    const nextId = (result.nextBatchId || "").trim() || null;
    const hasMore = !!result.hasMore && !!nextId;
                                                               
    setHistoryNeeds2fa(false);
    setHistory2fa("");
    setHistoryItems(apps);
    const resultFetchedAt = result.cachedAtUnix ?? Math.floor(Date.now() / 1000);
    const keepStale = !!opts?.append && historyFromCacheRef.current;
    const nextFromCache = keepStale || !!result.fromCache;
    const prevFetchedAt = historyFetchedAtRef.current;
    const nextFetchedAt = keepStale && prevFetchedAt != null
      ? Math.min(prevFetchedAt, resultFetchedAt)
      : resultFetchedAt;
    historyFromCacheRef.current = nextFromCache;
    historyFetchedAtRef.current = nextFetchedAt;
    setHistoryFetchedAt(nextFetchedAt);
    setHistoryFromCache(nextFromCache);
    setHistorySource(result.source ?? "reportproblem");
    setHistoryLoaded(true);
    setHistoryError("");
    setHistoryPasswordSaved(true);
    setHistorySessionSaved(!!result.sessionSaved || historySessionSaved);
    setHistoryHasMore(hasMore);
    setHistoryNextBatchId(hasMore ? nextId : null);
    const backendMsg = (result.message || "").trim();
    if (opts?.silent) {
      // Тихий показ кэша при открытии страницы — сообщения входа не трогаем.
    } else if (backendMsg) {
      setHistoryMessage(backendMsg);
      setMessage(backendMsg);
    } else if (nextFromCache) {
                                                                 
      setHistoryMessage("");
      setMessage("");
    } else if (opts?.forceRefresh) {
      setHistoryMessage("История обновлена.");
      setMessage("История обновлена.");
    } else {
      setHistoryMessage("");
      setMessage("");
    }
  }, [activeEmail, historySessionSaved]);

  const loadPurchaseHistory = useCallback(async (
    with2fa?: string,
    opts?: { loadMore?: boolean; loadAll?: boolean; forceRefresh?: boolean },
  ) => {
    const loadMore = !!opts?.loadMore;
    const forceRefresh = !!opts?.forceRefresh;
    if (historyPending.current || queuePending.current || historyLoading || historyLoadingMore || busy) return;
                                                                                
    if (step === "two_factor") return;
    if (!activeEmail) {
      setHistoryError("Сначала войдите в Apple ID.");
      return;
    }
    if (loadMore && !historyNextBatchId) {
      setHistoryHasMore(false);
      setHistoryError("");
      return;
    }
                                                                                       
                                                                                
    const codeDigits = loadMore
      ? ""
      : (with2fa ?? history2fa).replace(/\D/g, "").slice(0, 6);
    if (historyNeeds2fa && codeDigits.length < 6 && !loadMore) {
      setHistoryError("Введите 6-значный код с iPhone.");
      openHistory2faForm();
      return;
    }
    const request = ++historyRequest.current;
    historyPending.current = true;
    setHistoryLoadingAll(!!opts?.loadAll);
    if (loadMore) {
      setHistoryLoadingMore(true);
    } else {
      setHistoryLoading(true);
    }
    setHistoryError("");
    setHistoryMessage("");
    try {
      const result = await command<PurchaseHistoryResult>("fetch_purchase_history", {
        input: {
          email: activeEmail,
          password: null,
          twoFactorCode: codeDigits.length >= 6 ? codeDigits : null,
          loadMore,
          forceRefresh: loadMore ? false : forceRefresh,
          batchId: loadMore ? historyNextBatchId : null,
          loadAll: !loadMore && opts?.loadAll ? true : null,
        },
      });
      if (request !== historyRequest.current) return;
      if (result.needs2fa) {
                                                                                        
        openHistory2faForm({
          keepList: historyItems.length > 0 || historyLoaded,
        });
        return;
      }
      applyHistoryResult(result, {
        forceRefresh: forceRefresh && !loadMore,
        append: loadMore || !!opts?.loadAll,
      });
      void load(true);
    } catch (e) {
      if (request !== historyRequest.current) return;
      const msg = errorMessage(e);
      if (!loadMore && historyItems.length === 0) {
        setHistoryLoaded(false);
      }
                                                                                   
                                                                                  
      const codeRejected = /код не принят|неверн(?:ый|ого).*код|устаревш(?:ий|его).*код|invalid\s*(?:2fa|verification|auth).*code/i.test(msg);
      const keepForm = codeRejected && !loadMore;
      if (keepForm) {
        setHistory2fa("");
        setHistoryNeeds2fa(true);
        setHistoryError("");
        openHistory2faForm({
          keepList: historyItems.length > 0,
        });
      } else {
        if (!loadMore) {
          setHistoryNeeds2fa(false);
          setHistory2fa("");
        }
        setHistoryError(msg);
        setHistoryMessage("");
        setMessage(msg);
      }
      if (/неверный пароль|пароль не найден|войдите/i.test(msg)) {
        setHistoryPasswordSaved(false);
      }
      if (/сессия/i.test(msg)) {
        setHistorySessionSaved(false);
      }
    } finally {
      if (request === historyRequest.current) {
        historyPending.current = false;
        setHistoryLoadingAll(false);
        setHistoryLoading(false);
        setHistoryLoadingMore(false);
      }
    }
  }, [
    historyLoading,
    historyLoadingMore,
    busy,
    step,
    status.authenticated,
    activeEmail,
    history2fa,
    historyNeeds2fa,
    historyNextBatchId,
    historyLoaded,
    historyItems.length,
    openHistory2faForm,
    applyHistoryResult,
  ]);

  /**
   * «Попробовать без кода»: история через библиотеку ipatool (list-purchases) по
   * уже сохранённой сессии App Store. Код не нужен, но Apple отдаёт так не все
   * покупки — поэтому список помечается плашкой и предлагается повтор с кодом.
   */
  const loadHistoryViaLibrary = useCallback(async () => {
    if (historyPending.current || queuePending.current || historyLibraryLoading || historyLoading || busy || !activeEmail) return;
    const request = ++historyRequest.current;
    historyPending.current = true;
    setHistoryLibraryLoading(true);
    setHistoryError("");
    setHistoryMessage("");
    try {
      const result = await command<PurchaseHistoryResult>("fetch_purchase_history", {
        input: { email: activeEmail, viaLibrary: true },
      });
      if (request === historyRequest.current) applyHistoryResult({ ...result, source: result.source ?? "library" });
    } catch (e) {
      // Форму кода не закрываем: вход с кодом остаётся основным путём.
      if (request === historyRequest.current) setHistoryError(errorMessage(e));
    } finally {
      if (request === historyRequest.current) {
        historyPending.current = false;
        setHistoryLibraryLoading(false);
      }
    }
  }, [historyLibraryLoading, historyLoading, busy, activeEmail, applyHistoryResult]);

  /** Полная история с reportaproblem: при необходимости Apple попросит код. */
  const retryHistoryWithCode = useCallback(() => {
    void loadPurchaseHistory(undefined, { forceRefresh: true });
  }, [loadPurchaseHistory]);

  const loadAllPurchaseHistory = useCallback(async () => {
    if (historyLoadingAll || historyLoading || historyLoadingMore || busy || !historyHasMore) return;
    await loadPurchaseHistory(undefined, { loadAll: true });
  }, [historyLoadingAll, historyLoading, historyLoadingMore, busy, historyHasMore, loadPurchaseHistory]);

  useEffect(() => {
                                                                               
                                                                                    
    if (!hasAccountProfile) {
      setHistoryPasswordSaved(false);
      setHistorySessionSaved(false);
      return;
    }
    setHistoryPasswordSaved(!!status.historyPasswordSaved);
    setHistorySessionSaved(!!status.historySessionSaved);
  }, [hasAccountProfile, status.historyPasswordSaved, status.historySessionSaved]);

                                                                             
                                                                             
                                                              
  useLayoutEffect(() => {
    resetHistoryLoading();
    setHistoryActionId(null);
    setHistoryBatchBusy(null);
    setHistoryItems([]);
    setHistoryFetchedAt(null);
    setHistoryFromCache(false);
    setHistorySource(null);
    setHistoryLoaded(false);
    setHistoryMessage("");
    setHistoryError("");
    setHistoryHasMore(false);
    setHistoryNextBatchId(null);
    setHistorySearch("");
    setHistory2fa("");
    setHistoryNeeds2fa(false);
    setSelectedHistoryIds([]);
    return invalidateHistory;
  }, [activeEmail, invalidateHistory, resetHistoryLoading]);

  // Сохранённая история показывается сразу при открытии страницы и при смене
  // Apple ID — без запроса к Apple (и без замка ipatool, так что и во время
  // входа). Свежий список — только по «Обновить».
  const historyLoadedRef = useRef(historyLoaded);
  historyLoadedRef.current = historyLoaded;
  useEffect(() => {
    if (!activeEmail || !authReady || historyPending.current) return;
    const request = historyRequest.current;
    let cancelled = false;
    void command<PurchaseHistoryResult | null>("get_cached_purchase_history", { email: activeEmail })
      .then(result => {
        if (cancelled || request !== historyRequest.current || !result || !(result.apps || []).length) return;
        // Пока ждали диск, список уже загрузили по кнопке — его не перетираем.
        if (historyLoadedRef.current) return;
        applyHistoryResult({ ...result, fromCache: true }, { silent: true });
      })
      .catch(() => {
        /* нет кэша — история загрузится по кнопке, как раньше */
      });
    return () => {
      cancelled = true;
    };
    // applyHistoryResult меняется вместе с activeEmail; повторно читать диск при каждом его изменении не нужно.
  }, [activeEmail, authReady]);

  // While the walkthrough runs, this page shows demo rows: it can explain the
  // history, the country picker and the login form without a real Apple ID.
  const tourDemo = useTourDemo();
  const tourSignal = useTourSignal();
  const [tourEmail, setTourEmail] = useState("");
  const [tourPassword, setTourPassword] = useState("");
  const [tourCode, setTourCode] = useState("");

  useEffect(() => {
    if (!tourDemo) {
      setTourEmail("");
      setTourPassword("");
      setTourCode("");
      return;
    }
    if (tourSignal.name === "account-credentials") {
      setTourEmail(TOUR_EMAIL);
      setTourPassword("••••••••••");
      setTourCode("");
      return;
    }
    if (tourSignal.name === "account-2fa") {
      setTourEmail(TOUR_EMAIL);
      setTourPassword("••••••••••");
      setTourCode(TOUR_CODE);
      return;
    }
    if (tourSignal.name !== "account-typing") return;
    setTourEmail("");
    setTourPassword("");
    setTourCode("");
    const timers = TOUR_EMAIL.split("").map((_, i) =>
      window.setTimeout(() => setTourEmail(TOUR_EMAIL.slice(0, i + 1)), 50 * (i + 1)),
    );
    const base = 50 * TOUR_EMAIL.length + 220;
    for (let i = 0; i < 10; i++) {
      timers.push(window.setTimeout(() => setTourPassword("•".repeat(i + 1)), base + 50 * (i + 1)));
    }
    return () => timers.forEach(window.clearTimeout);
  }, [tourDemo, tourSignal]);

  const tourTwoFactor = tourDemo && tourSignal.name === "account-2fa";
  const shownHistory = tourDemo ? tourHistoryRows : historyItems;
  const shownHistoryLoaded = tourDemo ? true : historyLoaded;

  // Поиск по 1000+ покупкам: фильтруем после короткой паузы в наборе, а не на каждую букву.
  const historyQuery = useDebouncedValue(historySearch, 160);
  const purchaseRows = useMemo(
    () => (historyQuery.trim() ? shownHistory.filter(item => appMatchesQuery(item, historyQuery)) : shownHistory),
    [shownHistory, historyQuery],
  );
  const selectedHistorySet = useMemo(() => new Set(selectedHistoryIds), [selectedHistoryIds]);
  const visibleHistoryIds = useMemo(
    () => purchaseRows.map(item => item.adamId).filter(Boolean),
    [purchaseRows],
  );
  const allVisibleSelected =
    visibleHistoryIds.length > 0 && visibleHistoryIds.every(id => selectedHistorySet.has(id));
  const selectedCount = selectedHistoryIds.length;

  function historyQueueInput(item: PurchaseHistoryApp) {
    return {
      title: item.name,
      bundle_id: item.bundleId || "",
      app_store_id: item.adamId,
      in_store: false,
      already_owned: true,
      min_ios: null,
      version: null,
    };
  }

  function toggleHistorySelected(id: string) {
    if (!id) return;
    setSelectedHistoryIds(current => (
      current.includes(id) ? current.filter(item => item !== id) : [...current, id]
    ));
  }

  function toggleSelectAllVisible() {
    setSelectedHistoryIds(current => {
      if (allVisibleSelected) {
        const visible = new Set(visibleHistoryIds);
        return current.filter(id => !visible.has(id));
      }
      const next = new Set(current);
      visibleHistoryIds.forEach(id => next.add(id));
      return [...next];
    });
  }

  async function enqueueHistoryItem(item: PurchaseHistoryApp, install: boolean) {
    const input = historyQueueInput(item);
    if (!install) return ipaExport.enqueue(input, item.artwork);
    return !!(await command<string>("enqueue_catalog_install", { input }));
  }

  async function queueFromHistory(item: PurchaseHistoryApp, install: boolean) {
    if (queuePending.current || historyPending.current || busy) return;
    const request = ++queueRequest.current;
    queuePending.current = true;
    setHistoryActionId(`${item.adamId}:${install ? "install" : "export"}`);
    setHistoryError("");
    setHistoryMessage("");
    try {
      const added = await enqueueHistoryItem(item, install);
      if (request !== queueRequest.current) return;
      if (added) {
        setHistoryMessage(`«${item.name}» в очереди ${install ? "установки" : "загрузки"}. Список можно не обновлять.`);
      } else {
        setHistoryMessage(install ? `«${item.name}» уже в очереди установки.` : `«${item.name}»: повторная загрузка не добавлена.`);
      }
    } catch (e) {
      if (request === queueRequest.current) setHistoryError(errorMessage(e));
    } finally {
      if (request === queueRequest.current) {
        queuePending.current = false;
        setHistoryActionId(null);
      }
    }
  }

  // Постоянные ссылки для memo-строк истории: иначе каждая перерисовка страницы
  // пересоздавала бы обработчики и перерисовывала все строки.
  const toggleHistorySelectedStable = useStableCallback(toggleHistorySelected);
  const queueInstallFromHistoryStable = useStableCallback((item: PurchaseHistoryApp) => {
    void queueFromHistory(item, true);
  });
  const queueExportFromHistoryStable = useStableCallback((item: PurchaseHistoryApp) => {
    void queueFromHistory(item, false);
  });

  async function queueSelectedFromHistory(install: boolean) {
    if (queuePending.current || historyPending.current || busy) return;
    const items = historyItems.filter(item => selectedHistorySet.has(item.adamId));
    if (!items.length) return;
    const request = ++queueRequest.current;
    queuePending.current = true;
    setHistoryBatchBusy(install ? "install" : "export");
    setHistoryError("");
    setHistoryMessage("");
    const added = new Set<string>();
    const failed: string[] = [];
    for (const item of items) {
      try {
        if (await enqueueHistoryItem(item, install)) added.add(item.adamId);
      } catch {
        failed.push(item.name);
      }
      if (request !== queueRequest.current) return;
    }
    queuePending.current = false;
    setHistoryBatchBusy(null);
    const skipped = items.length - added.size - failed.length;
    const summary = `Добавлено в очередь ${install ? "установки" : "загрузки"}: ${added.size}.`
      + (skipped ? ` ${install ? "Уже в очереди" : "Пропущено"}: ${skipped}.` : "");
    setSelectedHistoryIds(ids => ids.filter(id => !added.has(id)));
    setHistoryMessage(summary);
    if (failed.length) {
      setHistoryError(
        summary + " " + (failed.length === 1
          ? `Не удалось добавить «${failed[0]}».`
          : `Не удалось добавить ${failed.length} приложений.`),
      );
    }
  }

  function resetLogin() {
    if (loginWait) cancelLogin(false);
    setLoginError("");
    setStep("credentials");
    setCode("");
    setPassword("");
    passwordRef.current = "";
    setMessage("");
    setHistoryNeeds2fa(false);
    setHistory2fa("");
  }

  async function applyLoginResult(result: LoginAppleResult) {
    if (result.needs2fa) {
      setEmail(result.email);
      setStep("two_factor");
      setCode("");
      setHistoryNeeds2fa(false);
      setHistory2fa("");
                                                           
      if (password.trim()) passwordRef.current = password;
      setMessage(result.message || "Введите 6-значный код с iPhone.");
      return;
    }

    // Список аккаунтов обновляем в фоне: форма закрывается сразу после
    // ответа Apple, а не после проверки сессий всех аккаунтов.
    void accountChanged();
    setHistoryPasswordSaved(true);

                                                                                 
                                                                             
    if (result.historyNeeds2fa) {
      setHistoryNeeds2fa(false);
      setHistory2fa("");
    }

                                                    
    setPassword("");
    setCode("");
    setStep("credentials");
    setEmail("");
    setAddRequest(null);
    setHistoryNeeds2fa(false);
    setHistory2fa("");
    setShowLoginForm(false);

    setMessage(result.message || "Apple ID добавлен.");
  }

  async function login(twoFactorCode?: string) {
    logUi(twoFactorCode ? "ввёл код подтверждения" : "нажал «Войти в Apple ID»");
    if (busy) return;
    const pw = (password || passwordRef.current).trim();
    if (password.trim()) passwordRef.current = password.trim();
    const codeDigits = (twoFactorCode || "").replace(/\D/g, "").slice(0, 6);
    const request = ++loginRequestRef.current;
    setBusy(true);
    setMessage("");
    setLoginError("");
    setLoginWait({ kind: codeDigits ? "code" : "credentials", startedAt: Date.now() });
    try {
      const result = await command<LoginAppleResult>("login_apple", {
        input: {
          email,
          password: pw,
                                                                                   
          two_factor_code: codeDigits.length >= 6 ? codeDigits : null,
        },
      });
      if (request !== loginRequestRef.current) {
        // Вход отменили, а Apple всё же ответил: если аккаунт добавился,
        // просто обновляем список, форму не трогаем.
        if (!result.needs2fa) void accountChanged();
        return;
      }
      await applyLoginResult(result);
    } catch (err) {
      if (request !== loginRequestRef.current) return;
      const raw =
        err instanceof Error && err.message
          ? err.message
          : errorMessage(err);
                                                                
      if (!codeDigits && isTwoFactorError(raw)) {
        if (pw) passwordRef.current = pw;
        setStep("two_factor");
        setCode("");
        setMessage("Введите 6-значный код с iPhone.");
        return;
      }
      const shown = formatAuthError(errorMessage(err));
      setLoginError(shown || "Не удалось войти. Попробуйте ещё раз.");
      if (codeDigits) {
        setStep("two_factor");
        if (/не подошёл|не подошел|устарел/.test(shown.toLowerCase())) {
          setCode("");
        }
      }
    } finally {
      if (request === loginRequestRef.current) {
        setBusy(false);
        setLoginWait(null);
      }
    }
  }

  /** Перестать ждать ответ Apple. Бэкенд убивает движок входа и снимает
   *  ожидание замка; опоздавший ответ здесь всё равно игнорируется. */
  function cancelLogin(notify = true) {
    logUi("отменил ожидание входа");
    ++loginRequestRef.current;
    void command("cancel_apple_login").catch(() => undefined);
    setBusy(false);
    setLoginWait(null);
    if (notify) {
      setLoginError(LOGIN_CANCELLED);
    }
  }

  async function submitCredentials(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (password.trim()) passwordRef.current = password.trim();
    await login();
  }

  async function submitTwoFactor(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const digits = code.replace(/\D/g, "").slice(0, 6);
    if (digits.length < 6) {
      setMessage("Введите 6-значный код подтверждения.");
      return;
    }
    await login(digits);
  }

  async function submitHistoryTwoFactor(e: FormEvent) {
    e.preventDefault();
                                                     
    if (busy || historyLoading) return;
    const digits = history2fa.replace(/\D/g, "").slice(0, 6);
    if (digits.length < 6) {
      setMessage("Введите 6-значный код с iPhone.");
      openHistory2faForm({
        keepList: historyItems.length > 0,
      });
      return;
    }
    await loadPurchaseHistory(digits);
  }

  async function requestNewCode() {
    logUi("нажал «Запросить новый код»");
    if (busy) return;
    const pw = (password || passwordRef.current).trim();
    const request = ++loginRequestRef.current;
    setBusy(true);
    setMessage("");
    setLoginError("");
    setLoginWait({ kind: "resend", startedAt: Date.now() });
    setCode("");
    try {
      const result = await command<LoginAppleResult>("login_apple", {
        input: {
          email,
          password: pw,
          two_factor_code: null,
          resend_code: true,
        },
      });
      if (!result.needs2fa) {
        if (request === loginRequestRef.current) await applyLoginResult(result);
        else void accountChanged();
        return;
      }
      if (request !== loginRequestRef.current) return;
      setMessage(
        result.message
          || "Новый код отправлен. Смотрите push на iPhone.",
      );
      setStep("two_factor");
    } catch (err) {
      if (request !== loginRequestRef.current) return;
      const raw = errorMessage(err);
      if (isTwoFactorError(raw)) {
        setMessage("Новый код отправлен. Смотрите push на iPhone.");
        setStep("two_factor");
      } else {
        setLoginError(formatAuthError(raw) || "Не удалось запросить новый код. Подождите минуту и попробуйте снова.");
      }
    } finally {
      if (request === loginRequestRef.current) {
        setBusy(false);
        setLoginWait(null);
      }
    }
  }

                                                                                           
  async function requestHistoryCodeResend() {
    if (busy || historyLoading || historyPending.current || queuePending.current || !activeEmail) return;
    const request = ++historyRequest.current;
    historyPending.current = true;
    setHistoryLoading(true);
    setMessage("Отправляем код повторно…");
    setHistoryMessage("Отправляем код повторно…");
    setHistory2fa("");
    try {
      const result = await command<PurchaseHistoryResult>("fetch_purchase_history", {
        input: {
          email: activeEmail,
          password: email.trim() === activeEmail ? password.trim() || null : null,
          twoFactorCode: null,
          resendCode: true,
        },
      });
      if (request !== historyRequest.current) return;
      if (!result.needs2fa && (result.apps?.length || 0) > 0) {
        applyHistoryResult(result);
        setStep("credentials");
        setMessage(result.message || "История покупок готова.");
        setHistoryMessage(result.message || "История покупок готова.");
        await load(true);
        return;
      }
      openHistory2faForm();
    } catch (e) {
      if (request !== historyRequest.current) return;
      openHistory2faForm();
      setHistoryError(errorMessage(e));
    } finally {
      if (request === historyRequest.current) {
        historyPending.current = false;
        setHistoryLoading(false);
      }
    }
  }

  async function retryCatalogLogin() {
    if (busy || !activeEmail) return;
    setBusy(true);
    setMessage("Пробуем подключить восстановление приложений…");
    try {
      const result = await command<LoginAppleResult>("login_apple", {
        input: { email: activeEmail, password: "", two_factor_code: null },
      });
      await applyLoginResult(result);
    } catch (e) {
      setMessage(formatAuthError(errorMessage(e)) || "Сейчас не получается восстановить приложения из каталога. Попробуйте позже.");
    } finally {
      setBusy(false);
    }
  }

  function startRelogin(targetEmail: string) {
    setAddRequest(null);
    resetLogin();
    setEmail(targetEmail);
    setShowLoginForm(true);
    setMessage("Apple ID уже добавлен. Введите новый пароль, только если вы его изменили.");
    window.requestAnimationFrame(() => {
      document.getElementById("account-login-form")?.scrollIntoView({
        behavior: document.documentElement.classList.contains("lite-simple-scrolling") ? "auto" : "smooth",
        block: "start",
      });
    });
  }

  async function switchAccount(targetEmail: string) {
    setBusy(true);
    setMessage("");
    try {
      await command<void>("switch_apple_account", { input: { email: targetEmail } });
      setMessage(`Активный аккаунт: ${targetEmail}`);
      await accountChanged();
    } catch (e) {
      const raw = formatAuthError(errorMessage(e));
      await accountChanged();
      setMessage(raw);
      if (raw.includes("Войдите") || raw.includes("2FA") || raw.includes("устарела")) {
        startRelogin(targetEmail);
      }
    } finally {
      setBusy(false);
    }
  }

  async function removeAccount(targetEmail: string) {
    logUi("нажал «Выйти из Apple ID»");
    setBusy(true);
    setMessage("");
    try {
      await command<void>("remove_apple_account", { input: { email: targetEmail } });
      const cleared = saveProfileName(targetEmail, "");
      if (step === "two_factor" && email === targetEmail) resetLogin();
      setMessage(cleared ? "Аккаунт удалён" : "Аккаунт удалён, но локальное название не удалось очистить.");
      await accountChanged();
    } catch (e) {
      await accountChanged();
      setMessage(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const hasAccounts = status.accounts.length > 0;
  const otherAccounts = status.accounts.filter(a => a.email !== activeEmail);
  const activeAccount =
    status.accounts.find(a => a.active)
    || status.accounts.find(a => a.email === activeEmail)
    || null;
  const historySubtitle = activeEmail
    ? `Покупки · ${activeEmail}`
    : "Войдите в Apple ID, чтобы открыть историю";
  const sessionOk = status.authenticated;
  const catalogErrorText = (activeAccount?.session_error || status.catalogError || "").trim();
  const catalogUnavailable = !!activeAccount && !sessionOk && (historyPasswordSaved || !!catalogErrorText);
  const canReuseSavedPassword = !!activeEmail && email.trim() === activeEmail && historyPasswordSaved;
  const historyFetching = historyLoading || historyLoadingMore || historyLibraryLoading;
  const historyBlocked = busy || historyFetching || !!historyActionId || !!historyBatchBusy;

  const loginStatus = loginWait ? (
    <LoginProgress kind={loginWait.kind} startedAt={loginWait.startedAt} onCancel={() => cancelLogin()} />
  ) : loginError === LOGIN_CANCELLED ? (
    <p role="status" className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 text-xs leading-5 text-slate-400">
      {loginError}
    </p>
  ) : loginError ? (
    <p role="alert" className="flex items-start gap-2 rounded-xl border border-rose-400/20 bg-rose-500/[0.06] p-3 text-xs leading-5 text-rose-200">
      <AlertTriangle size={15} className="mt-0.5 shrink-0 text-rose-300" />
      <span className="min-w-0 whitespace-pre-wrap">{loginError}</span>
    </p>
  ) : null;

  const loginForm = (
    <>
      {(step === "credentials" || (tourDemo && !tourTwoFactor)) && (
        <form id="account-login-form" data-tour="account-credentials" className="mt-5 space-y-4" onSubmit={submitCredentials}>
          <label className="block">
            <span className="mb-2 block text-xs font-medium text-slate-400">Email</span>
            <input
              className="field"
              ref={emailInput}
              type="email"
              autoComplete="username"
              value={tourDemo ? tourEmail : email}
              readOnly={tourDemo}
              onChange={e => { setEmail(e.target.value); setLoginError(""); }}
              placeholder="name@icloud.com"
              required={!tourDemo}
            />
          </label>
          <label className="block">
            <span className="mb-2 block text-xs font-medium text-slate-400">Пароль</span>
            <div className="relative">
              <input
                className="field pr-12"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={tourDemo ? tourPassword : password}
                readOnly={tourDemo}
                onChange={e => { setPassword(e.target.value); setLoginError(""); }}
                required={!canReuseSavedPassword && !tourDemo}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-2 text-slate-600 hover:text-white"
                aria-label={showPassword ? "Скрыть пароль" : "Показать пароль"}
              >
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </label>
          {canReuseSavedPassword && !password && (
            <p className="text-xs leading-5 text-slate-500">
              Пароль уже сохранён. Оставьте поле пустым, чтобы повторить вход.
            </p>
          )}
          <button type="submit" className="btn-primary w-full" disabled={busy}>
            {busy ? <LoaderCircle className="animate-spin" size={16} /> : <KeyRound size={16} />}
            {busy ? "Подключаем…" : hasAccounts ? "Добавить аккаунт" : "Войти в Apple ID"}
          </button>
          {!tourDemo && loginStatus}
        </form>
      )}

      {(step === "two_factor" || tourTwoFactor) && (
        <form data-tour="account-2fa" className="mt-5 space-y-4" onSubmit={submitTwoFactor}>
          <div className="rounded-xl border border-amber-400/20 bg-amber-400/10 p-4 text-xs leading-5 text-slate-400">
            Код для входа в <span className="text-slate-200">{tourDemo ? TOUR_EMAIL : email}</span>. Проверьте уведомления на доверенных устройствах Apple и SMS на доверенном номере.
          </div>
          <label className="block">
            <span className="mb-2 block text-xs font-medium text-slate-400">Код</span>
            <input
              className="field text-center text-lg tracking-[0.35em]"
              inputMode="numeric"
              autoFocus={!tourDemo}
              readOnly={tourDemo}
              value={tourDemo ? tourCode : code}
              onChange={e => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="000000"
              required={!tourDemo}
            />
          </label>
          <button
            type="button"
            className="btn-secondary w-full py-1.5 text-sm"
            disabled={busy}
            onClick={() => void requestNewCode()}
          >
            Запросить новый код
          </button>
          <div className="flex gap-2">
            <button type="button" className="btn-secondary flex-1" disabled={busy} onClick={resetLogin}>
              <X size={15} />Назад
            </button>
            <button className="btn-primary flex-[1.4]" disabled={busy || code.length < 6}>
              {busy ? <LoaderCircle className="animate-spin" size={16} /> : <KeyRound size={16} />}
              Подтвердить
            </button>
          </div>
          {!tourDemo && loginStatus}
        </form>
      )}
    </>
  );

  if (authFailed) return <div className="mx-auto max-w-3xl p-7 text-theme">
    <p role="alert">Не удалось проверить состояние Apple ID.</p>
    <button type="button" className="btn-secondary mt-4" onClick={() => { setAuthReady(false); void load(true); }}>Повторить</button>
  </div>;

  if (!authReady) {
    return (
      <div className="mx-auto grid max-w-3xl place-items-center p-7 lg:p-9" style={{ minHeight: "60vh" }}>
        <div className="flex flex-col items-center gap-3 text-slate-500">
          <LoaderCircle size={22} className="animate-spin text-brand-400" />
          <span className="text-xs">Загружаем аккаунт…</span>
        </div>
      </div>
    );
  }

  const addAccount = (
    <section className="panel mt-5 border-dashed border-white/[0.08] p-6">
      <div className="flex items-center gap-3">
        <div className="rounded-xl bg-white/[0.04] p-3 text-slate-400">
          <Plus size={20} />
        </div>
        <div>
          <h2 className="text-sm font-bold text-slate-200">Добавить Apple ID</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Ещё один аккаунт для установок и своей истории покупок
          </p>
        </div>
      </div>
      {loginForm}
    </section>
  );

  return (
    <div className="mx-auto max-w-3xl p-7 lg:p-9">
      {ipaExport.dialog}
      <PageHeader
        title="Аккаунт"
        subtitle={hasAccountProfile ? `Выбран ${activeEmail}` : "Apple ID, история покупок и добавление аккаунтов"}
        actions={
          <button type="button" className="btn-secondary text-xs" disabled={busy || regionBusy || historyLoading || step === "two_factor"}
            onClick={() => { setAuthReady(false); void refreshProfiles(); void load(true); }}><RefreshCw size={15} />Обновить статус</button>
        }
      />

      {addRequest && addAccount}
      {message && (
        <p className={`mt-5 whitespace-pre-wrap rounded-xl border p-3 text-xs leading-5 ${
          message.includes("сейчас не получается восстановить")
            || message.includes("каталога недоступно")
            || message.includes("Технически:")
            ? "border-amber-400/20 bg-amber-400/[0.05] text-amber-100"
            : message.includes("добавлен")
            || message.includes("Активный аккаунт")
            || message.includes("удалён")
            || message.includes("очеред")
            || message.includes("обновлена")
            ? "border-emerald-400/15 text-emerald-300"
            : message.includes("код") || message.includes("доверенного")
              ? "border-amber-400/15 text-amber-200"
              : "border-rose-400/15 text-rose-300"
        }`} role="status">
          {message}
        </p>
      )}

      {                                                               }
      {hasAccountProfile || hasAccounts ? (
        <section className="panel mt-6 overflow-hidden p-0">
          {hasAccountProfile && <div className="border-b border-subtle px-6 py-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex min-w-0 flex-1 items-start gap-4">
                <AppleAvatar email={activeEmail} large />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium uppercase tracking-wider text-muted">
                    Выбранный Apple ID
                  </div>
                  <div className="mt-1 text-base font-semibold">
                    <AppleName key={activeEmail} email={activeEmail} disabled={busy} />
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {sessionOk ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-400/20 bg-emerald-400/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                        <CheckCircle2 size={11} />
                        {activeAccount?.session_state === "saved" ? "Сессия сохранена" : "Восстановление доступно"}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-md border border-amber-400/25 bg-amber-400/10 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                        {activeAccount ? accountStateLabel(activeAccount.session_state) : "Восстановление недоступно"}
                      </span>
                    )}
                    {historySessionSaved && (
                      <span className="rounded-md border border-sky-400/15 bg-sky-400/10 px-2 py-0.5 text-[10px] text-sky-300">
                        История без кода
                      </span>
                    )}
                    {historyPasswordSaved && !historySessionSaved && (
                      <span className="rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[10px] text-slate-500">
                        Пароль сохранён
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void removeAccount(activeEmail)}
                className="btn-secondary shrink-0 px-3 py-2 text-[11px] text-rose-300 hover:text-rose-200"
              >
                <LogOut size={14} />
                Выйти
              </button>
            </div>
          </div>}

          {catalogUnavailable && (
            <div className="mx-6 mb-5 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-4" role="status">
              <div className="text-sm font-semibold text-amber-100">Восстановление приложений недоступно</div>
              <p className="mt-1 text-xs leading-5 text-amber-100/80">
                {catalogErrorText
                  || "Apple ID добавлен. Войдите снова, чтобы загружать приложения из каталога."}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className="btn-primary px-3 py-2 text-xs" disabled={busy} onClick={() => void retryCatalogLogin()}>
                  {busy ? <LoaderCircle className="animate-spin" size={15} /> : <RefreshCw size={15} />}
                  Попробовать снова
                </button>
                <button type="button" className="btn-secondary px-3 py-2 text-xs" disabled={busy} onClick={() => startRelogin(activeEmail)}>
                  Войти снова
                </button>
              </div>
            </div>
          )}

          {hasAccountProfile && !catalogUnavailable && !sessionOk && (
            <div className="mx-6 mb-5 flex flex-wrap gap-2">
              <button type="button" className="btn-secondary px-3 py-2 text-xs" disabled={busy} onClick={() => startRelogin(activeEmail)}>
                Войти снова
              </button>
            </div>
          )}

          {otherAccounts.length > 0 && (
            <div className="px-6 py-4">
              <div className="mb-2 text-[11px] font-medium uppercase tracking-wider text-slate-600">
                {hasAccountProfile ? "Другие аккаунты" : "Сохранённые аккаунты"}
              </div>
              <div className="space-y-2">
                {otherAccounts.map(account => (
                  <div
                    key={account.email}
                    className="flex flex-wrap items-center gap-3 rounded-xl border border-subtle px-4 py-3"
                  >
                    <AppleAvatar email={account.email} />
                    <div className="min-w-0 flex-[1_1_15rem] text-sm font-medium">
                      <AppleName email={account.email} disabled={busy} />
                      <div className="mt-0.5 text-xs font-normal text-muted">
                        {accountStateLabel(account.session_state)}
                      </div>
                    </div>
                    <div className="ml-auto flex flex-wrap items-center gap-1.5">
                      {(account.session_state === "saved" || account.session_state === "active") ? (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void switchAccount(account.email)}
                            className="btn-secondary px-2.5 py-1.5 text-[11px]"
                          >
                            Сделать активным
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => startRelogin(account.email)}
                            className="btn-secondary px-2.5 py-1.5 text-[11px]"
                          >
                            Войти снова
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => startRelogin(account.email)}
                          className="btn-secondary px-2.5 py-1.5 text-[11px]"
                        >
                          Войти снова
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void removeAccount(account.email)}
                        className="btn-secondary px-2 py-1.5 text-[11px] text-rose-300/90 hover:text-rose-200"
                        aria-label={`Удалить ${account.email}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      ) : null}

      {!tourDemo && (
        <IpaDownloaderImport
          disabled={busy}
          onBusyChange={setBusy}
          onImported={async importedEmail => {
            setMessage(`Аккаунт ${importedEmail} перенесён из IPA Downloader и стал активным`);
            await accountChanged();
          }}
          onError={text => setMessage(formatAuthError(text))}
        />
      )}

      {!addRequest && (!hasAccountProfile || showLoginForm || tourDemo) && (
        <section className="panel mt-6 p-6">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-brand-500/15 p-3 text-brand-300">
              <UserRound size={20} />
            </div>
            <div>
              <h2 className="font-bold">{hasAccountProfile ? "Войти снова" : "Войти в Apple ID"}</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {hasAccountProfile ? "Используйте сохранённый пароль или введите новый." : "Нужен для восстановления приложений и истории покупок"}
              </p>
            </div>
          </div>
          {loginForm}
        </section>
      )}

      {                                }
      {/* Обучение: как выбрать Apple ID, когда их несколько. Демо-строки,
          настоящие аккаунты не трогаем (клики перехватывает оверлей). */}
      {tourDemo && (
        <section data-tour="account-switch" className="panel mt-5 p-6" aria-hidden>
          <div className="mb-3 text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Несколько Apple ID
          </div>
          <div className="space-y-2">
            {[
              { email: TOUR_EMAIL, active: true },
              { email: "family@icloud.com", active: false },
            ].map(account => (
              <div
                key={account.email}
                className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-black/15 px-3.5 py-3"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <UserRound size={16} className={account.active ? "text-emerald-300" : "text-slate-500"} />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-slate-200">{account.email}</div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      {account.active ? "Активный — установки и история идут с него" : "Сохранён, вход без пароля"}
                    </div>
                  </div>
                </div>
                {account.active ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-400/20 bg-emerald-400/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    <CheckCircle2 size={11} />
                    Активный
                  </span>
                ) : (
                  <span className="btn-secondary shrink-0 px-2.5 py-1.5 text-[11px]">Сделать активным</span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {(hasAccountProfile || tourDemo) && (
        <section data-tour="account-country" className="panel mt-5 overflow-hidden p-0">
          <div className="border-b border-violet-400/10 bg-gradient-to-br from-violet-500/[0.14] via-violet-500/[0.04] to-transparent px-6 py-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-violet-400/15 text-violet-200 ring-1 ring-violet-400/25">
                  <Globe size={21} />
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-violet-300/80">
                    App Store
                  </div>
                  <h2 className="mt-0.5 font-bold text-slate-100">Страна магазина</h2>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Определяет доступные приложения и варианты адреса
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="btn-secondary shrink-0 border-violet-300/15 bg-violet-400/[0.06] px-3 py-2 text-xs text-violet-100 hover:bg-violet-400/[0.12]"
                disabled={regionBusy || busy}
                onClick={() => void refreshStoreRegion()}
              >
                {regionBusy && !regionNeeds2fa ? (
                  <LoaderCircle size={14} className="animate-spin" />
                ) : (
                  <RefreshCw size={14} />
                )}
                {regionReady ? "Проверить" : "Узнать"}
              </button>
            </div>
          </div>

          <div className="space-y-4 px-6 py-5">

          {regionReady && regionCurrent ? (
            <div className="rounded-2xl border border-violet-400/15 bg-violet-400/[0.06] p-4 ring-1 ring-violet-400/[0.05]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-violet-200/65">
                    Текущая страна
                  </div>
                  <div className="mt-1 text-lg font-semibold text-slate-50">{regionCurrent}</div>
                  {regionCachedAt && (
                    <p className="mt-1.5 text-[11px] text-slate-500">
                      Проверено {new Date(regionCachedAt * 1000).toLocaleString("ru-RU")}
                    </p>
                  )}
                </div>
                {regionCurrentCode && (
                  <span className="rounded-lg border border-violet-300/20 bg-violet-400/10 px-2.5 py-1 text-[11px] font-semibold tracking-wider text-violet-100">
                    {regionCurrentCode}
                  </span>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-white/[0.07] bg-black/10 px-4 py-3 text-xs text-slate-500">
              Нажмите «Узнать», чтобы проверить текущую страну магазина.
            </div>
          )}

          {regionMessage && !regionError && (
            <p className="mt-4 rounded-xl border border-emerald-400/15 bg-emerald-400/5 px-4 py-2.5 text-xs text-emerald-300/90">
              {regionMessage}
            </p>
          )}
          {regionError && (
            <p className="mt-4 rounded-xl border border-rose-400/15 bg-rose-400/5 px-4 py-2.5 text-xs text-rose-300">
              {regionError}
            </p>
          )}

          {regionNeeds2fa && (
            <div className="mt-4 rounded-xl border border-amber-400/30 bg-amber-400/10 p-4">
              <div className="text-sm font-semibold text-amber-100">Код с iPhone</div>
              <p className="mt-1 text-[11px] text-amber-100/70">
                Apple просит подтвердить вход
              </p>
              <input
                className="field mt-3 text-center text-lg tracking-[0.35em]"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={region2fa}
                onChange={e => setRegion2fa(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="000000"
                disabled={regionBusy}
              />
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn-primary flex-1 text-xs"
                  disabled={regionBusy || region2fa.length < 6}
                  onClick={() => {
                    if (regionIntent.current === "change") void changeStoreRegion();
                    else void refreshStoreRegion(region2fa);
                  }}
                >
                  {regionBusy ? <LoaderCircle size={14} className="animate-spin" /> : <KeyRound size={14} />}
                  Подтвердить
                </button>
                <button
                  type="button"
                  className="btn-secondary flex-1 text-xs"
                  disabled={regionBusy}
                  onClick={() => void resendRegionCode()}
                >
                  <RefreshCw size={14} />
                  Отправить код ещё раз
                </button>
              </div>
            </div>
          )}

          <div className="rounded-2xl border border-white/[0.07] bg-black/10 p-4">
            <div className="mb-4 flex items-start gap-3">
              <div className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-white/[0.06] text-xs font-semibold text-slate-300">1</div>
              <div>
                <div className="text-sm font-semibold text-slate-200">Выберите новую страну</div>
                <p className="mt-0.5 text-[11px] leading-4 text-slate-500">Мы подберём готовый адрес для выбранного магазина.</p>
              </div>
            </div>

          <label className="block">
            <span className="mb-2 block text-[11px] font-medium uppercase tracking-wider text-slate-500">Страна</span>
            <SelectMenu
              value={regionTarget}
              disabled={regionBusy}
              placeholder="Выберите страну"
              searchPlaceholder="Найти страну…"
              options={regionOptions.map(opt => ({
                value: opt.code,
                label: opt.name,
                hint: opt.code === regionCurrentCode ? "сейчас" : undefined,
              }))}
              onChange={next => {
                setRegionTarget(next);
                void pickAddress(next);
              }}
            />
          </label>

          {regionTarget && !hasAddressForRegion && !regionError && (
            <p className="mt-4 flex items-center gap-2 text-xs text-slate-500">
              <LoaderCircle size={14} className="animate-spin text-brand-400" />
              Подбираем адрес для выбранной страны…
            </p>
          )}

          {regionAddress && (
            <div className="mt-4 rounded-xl border border-white/[0.06] bg-black/15 px-4 py-3 text-xs text-slate-400">
              <div className="mb-1 text-[11px] font-medium uppercase tracking-wider text-slate-600">
                Адрес для этой страны
              </div>
              <div className="text-slate-200">
                {regionAddress.street}
              </div>
              <div>
                {regionAddress.city}
                {regionAddress.state ? `, ${regionAddress.state}` : ""}
                {regionAddress.county ? `, ${regionAddress.county}` : ""}
                {regionAddress.postalCode ? ` · ${regionAddress.postalCode}` : ""}
              </div>
              {regionAddresses.length > 1 && (
                <SelectMenu
                  className="mt-3"
                  disabled={regionBusy}
                  placeholder="Выберите адрес"
                  searchPlaceholder="Найти адрес…"
                  value={String(Math.max(0, regionAddresses.findIndex(address =>
                    address.street === regionAddress.street
                    && address.postalCode === regionAddress.postalCode
                  )))}
                  options={regionAddresses.map((address, index) => ({
                    value: String(index),
                    label: `${address.city}${address.state ? `, ${address.state}` : ""} — ${address.street}`,
                    hint: address.postalCode || undefined,
                  }))}
                  onChange={next => setRegionAddress(regionAddresses[Number(next)] ?? regionAddresses[0])}
                />
              )}
            </div>
          )}

          <button
            type="button"
            className="btn-primary mt-5 w-full shadow-lg shadow-brand-500/10"
            disabled={
              regionBusy
              || busy
              || !regionTarget
              || !hasAddressForRegion
              || (!!regionCurrentCode && regionTarget === regionCurrentCode)
            }
            onClick={() => void changeStoreRegion()}
          >
            {regionBusy || !hasAddressForRegion ? <LoaderCircle size={16} className="animate-spin" /> : <Globe size={16} />}
            {regionBusy ? "Меняем страну…" : !hasAddressForRegion ? "Подбираем адрес…" : "Сменить страну"}
          </button>
          </div>
          </div>
        </section>
      )}

      {                                                        }
      <section data-tour="account-history" className="panel mt-5 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="rounded-xl bg-sky-500/15 p-3 text-sky-300">
              <History size={20} />
            </div>
            <div className="min-w-0">
              <h2 className="font-bold">История покупок</h2>
              <p className="mt-0.5 truncate text-xs text-slate-500">{historySubtitle}</p>
            </div>
          </div>
          {hasAccountProfile && !historyNeeds2fa && (
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className="btn-secondary px-3 py-2.5 text-xs"
                disabled={historyBlocked || !canLoadHistory || !historyHasMore}
                onClick={() => void loadAllPurchaseHistory()}
                title="Загрузить все страницы истории"
              >
                {historyLoadingAll ? <LoaderCircle size={14} className="animate-spin" /> : <Download size={14} />}
                {historyLoadingAll ? "До конца…" : "До конца"}
              </button>
              <button
                type="button"
                className="btn-primary px-4 py-2.5 text-xs"
                disabled={historyBlocked || !canLoadHistory}
                onClick={() => void loadPurchaseHistory(undefined, { forceRefresh: true })}
              >
                {historyLoading && !historyLoadingAll ? <LoaderCircle size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                {historyLoading && !historyLoadingAll ? "Загрузка…" : historyLoaded ? "Обновить" : "Загрузить"}
              </button>
            </div>
          )}
        </div>

        {!hasAccountProfile ? (
          <p className="mt-5 rounded-xl border border-white/[0.06] bg-black/10 px-4 py-3 text-xs text-slate-500">
            Сначала войдите в Apple ID выше — история привязана к активному аккаунту.
          </p>
        ) : (
          <>
            {!historyNeeds2fa && shownHistoryLoaded && shownHistory.length > 0 && (
              <label className="relative mt-5 block">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
                />
                <input
                  className="field w-full py-2.5 pl-9 pr-9 text-xs"
                  type="search"
                  value={historySearch}
                  onChange={e => setHistorySearch(e.target.value)}
                  placeholder="Поиск"
                  disabled={historyLoading}
                />
                {historySearch && (
                  <button
                    type="button"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-white"
                    onClick={() => setHistorySearch("")}
                    aria-label="Очистить"
                  >
                    <X size={14} />
                  </button>
                )}
              </label>
            )}

            {historyFetching && !historyNeeds2fa && (
              <div role="status" className="mt-4 space-y-2 text-xs text-slate-300">
                <span>{historyLoadingAll ? `Загружаем историю до конца. В списке сейчас: ${historyItems.length}.`
                  : historyLoadingMore ? "Загружаем следующую страницу…"
                  : historyLibraryLoading ? "Получаем покупки из библиотеки…"
                  : historyLoaded ? "Обновляем историю покупок…" : "Загружаем историю покупок…"}</span>
                <div className="h-1 overflow-hidden rounded-full bg-white/10" aria-hidden>
                  <div className="signum-progress-indeterminate h-full w-2/5 rounded-full bg-brand-400" />
                </div>
              </div>
            )}
            {historyMessage && !historyError && !historyNeeds2fa && (
              <p className="mt-4 rounded-xl border border-emerald-400/15 bg-emerald-400/5 px-4 py-2.5 text-xs text-emerald-300/90">
                {historyMessage}
              </p>
            )}

            {                                                                  
                                                                     
                                                                            
                                             }
            {historyNeeds2fa && (
              <div
                id="history-2fa-form"
                className="mt-5 rounded-xl border border-amber-400/30 bg-amber-400/10 p-4 ring-1 ring-amber-400/20"
              >
                <div className="text-sm font-semibold text-amber-100">Код для истории</div>
                <p className="mt-1 text-[11px] text-amber-100/70">
                  Для {activeEmail || "текущего Apple ID"} · 6 цифр с iPhone.
                  Полная история берётся с reportaproblem.apple.com. Нет кода под рукой —
                  нажмите «Попробовать без кода».
                </p>
                {(busy || historyLoading) && (
                  <div className="mt-2 flex items-center gap-2 text-xs text-slate-400">
                    <LoaderCircle size={14} className="animate-spin text-brand-400" />
                    …
                  </div>
                )}
                <label className="mt-3 block">
                  <input
                    className="field text-center text-lg tracking-[0.35em]"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    value={history2fa}
                    onChange={e => setHistory2fa(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    onKeyDown={e => {
                      if (e.key !== "Enter") return;
                      e.preventDefault();
                      if (historyLoading || busy) return;
                      const codeDigits = history2fa.replace(/\D/g, "").slice(0, 6);
                      if (codeDigits.length < 6) return;
                      void loadPurchaseHistory(codeDigits);
                    }}
                    placeholder="000000"
                    disabled={historyBlocked}
                  />
                </label>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                  <button
                    type="button"
                    className="btn-primary flex-1 text-xs"
                    disabled={historyBlocked || history2fa.length < 6}
                    onClick={() => void loadPurchaseHistory(history2fa)}
                  >
                    {historyLoading || busy ? (
                      <LoaderCircle size={14} className="animate-spin" />
                    ) : (
                      <KeyRound size={14} />
                    )}
                    Подтвердить
                  </button>
                  <button
                    type="button"
                    className="btn-secondary text-xs"
                    disabled={historyBlocked}
                    onClick={() => void requestHistoryCodeResend()}
                  >
                    <RefreshCw size={14} />
                    Ещё раз
                  </button>
                  <button
                    type="button"
                    className="btn-secondary text-xs"
                    disabled={historyLoading || historyLibraryLoading || busy}
                    onClick={() => void loadHistoryViaLibrary()}
                    title="Через библиотеку ipatool по сохранённому входу в App Store"
                  >
                    {historyLibraryLoading ? <LoaderCircle size={14} className="animate-spin" /> : <Library size={14} />}
                    Попробовать без кода
                  </button>
                  <button
                    type="button"
                    className="btn-secondary text-xs"
                    disabled={historyBlocked}
                    onClick={() => {
                      setHistoryNeeds2fa(false);
                      setHistory2fa("");
                      setHistoryMessage("");
                      setHistoryError("");
                      setMessage("");
                    }}
                  >
                    Позже
                  </button>
                </div>
              </div>
            )}
          </>
        )}


        {!historyLoading && !historyLoadingMore && historyError && (
          <div className="mt-5 rounded-xl border border-rose-400/15 bg-rose-400/5 px-4 py-3">
            <p className="whitespace-pre-line text-xs text-rose-300">{historyError}</p>
            {!historyNeeds2fa && historySource !== "library" && hasAccountProfile && (
              <button
                type="button"
                className="btn-secondary mt-3 px-3 py-2 text-xs"
                disabled={historyLibraryLoading || busy}
                onClick={() => void loadHistoryViaLibrary()}
              >
                {historyLibraryLoading ? <LoaderCircle size={14} className="animate-spin" /> : <Library size={14} />}
                Попробовать без кода
              </button>
            )}
          </div>
        )}

        {historyLibraryLoading && historyNeeds2fa && !historyLoaded && (
          <div className="mt-5 flex items-center gap-2 text-xs text-slate-500">
            <LoaderCircle size={14} className="animate-spin text-brand-400" />
            Спрашиваем историю через библиотеку ipatool…
          </div>
        )}

        {!historyNeeds2fa && historyLoaded && historySource === "library" && historyItems.length > 0 && (
          <div role="status" className="mt-5 flex flex-wrap items-start gap-3 rounded-xl border border-amber-400/25 bg-amber-400/[0.07] p-4">
            <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-300" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-amber-100">Не все приложения могут отображаться в истории покупок</div>
              <p className="mt-1 text-xs leading-5 text-amber-100/70">
                Список получен через библиотеку ipatool без кода подтверждения. Им можно пользоваться —
                ставить и скачивать отсюда, — но полную историю лучше посмотреть с кодом.
              </p>
            </div>
            <button
              type="button"
              className="btn-secondary shrink-0 px-3 py-2 text-xs"
              disabled={historyLoading || busy}
              onClick={retryHistoryWithCode}
            >
              {historyLoading ? <LoaderCircle size={14} className="animate-spin" /> : <KeyRound size={14} />}
              Повторить с кодом
            </button>
          </div>
        )}

        {!historyNeeds2fa && shownHistoryLoaded && shownHistory.length === 0 && !historyError && hasAccountProfile && (
          <div className="mt-5 rounded-xl border border-white/[0.06] bg-black/10 px-4 py-4 text-xs text-slate-500">
            <p>Покупок не найдено для {activeEmail}. Найдите приложение в Каталоге и получите его на этот Apple ID — оно появится здесь.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn-primary px-3 py-2 text-xs" onClick={() => navigate("/")}>
                Открыть Каталог
              </button>
              <button
                type="button"
                className="btn-secondary px-3 py-2 text-xs"
                disabled={historyLoading}
                onClick={() => void loadPurchaseHistory(undefined, { forceRefresh: true })}
              >
                Проверить снова
              </button>
            </div>
          </div>
        )}

        {!historyNeeds2fa && historyLoaded && historyItems.length > 0 && (
          <div className="mt-5 space-y-2">
            {historyFromCache && historyFetchedAt && !tourDemo && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] px-3 py-2 text-xs text-amber-200/90">
                <Clock size={14} className="shrink-0" />
                <span className="min-w-0 flex-1">
                  История от {formatHistoryAge(historyFetchedAt)}. Может быть устаревшей.
                </span>
                <button
                  type="button"
                  className="btn-secondary shrink-0 px-3 py-1.5 text-xs"
                  disabled={historyBlocked || !canLoadHistory}
                  onClick={() => void loadPurchaseHistory(undefined, { forceRefresh: true })}
                >
                  {historyLoading && !historyLoadingAll ? <LoaderCircle size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                  Обновить
                </button>
              </div>
            )}
            <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-slate-600">
              <span>{purchaseRows.length} из {shownHistory.length}</span>
              {activeEmail && <span className="truncate">{activeEmail}</span>}
            </div>
            {purchaseRows.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.06] bg-black/10 px-3 py-2">
                <Checkbox
                  checked={allVisibleSelected}
                  onChange={() => toggleSelectAllVisible()}
                  disabled={historyBlocked}
                  aria-label="Выбрать все"
                />
                <span className="text-xs text-slate-400">
                  {selectedCount ? `Выбрано ${selectedCount}` : "Выберите приложения"}
                </span>
                {selectedCount > 0 && (
                  <>
                    <button
                      type="button"
                      className="btn-primary ml-auto px-3 py-1.5 text-[11px]"
                    disabled={historyBlocked}
                      onClick={() => void queueSelectedFromHistory(true)}
                    >
                      {historyBatchBusy === "install" ? (
                        <LoaderCircle size={14} className="animate-spin" />
                      ) : (
                        <Smartphone size={14} />
                      )}
                      На iPhone
                    </button>
                    <button
                      type="button"
                      className="btn-secondary px-3 py-1.5 text-[11px]"
                    disabled={historyBlocked}
                      onClick={() => void queueSelectedFromHistory(false)}
                    >
                      {historyBatchBusy === "export" ? (
                        <LoaderCircle size={14} className="animate-spin" />
                      ) : (
                        <Download size={14} />
                      )}
                      Скачать
                    </button>
                    <button
                      type="button"
                      className="px-2 py-1 text-[11px] text-slate-500 hover:text-white"
                      disabled={!!historyBatchBusy}
                      onClick={() => setSelectedHistoryIds([])}
                    >
                      Снять
                    </button>
                  </>
                )}
              </div>
            )}
            {purchaseRows.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-black/10 px-4 py-3 text-xs text-slate-500">
                <span>Ничего не найдено</span>
                {historySearch && (
                  <button type="button" className="btn-secondary px-3 py-1.5 text-xs" onClick={() => setHistorySearch("")}>
                    Сбросить поиск
                  </button>
                )}
              </div>
            ) : (
              <HistoryViewport
                key={JSON.stringify([activeEmail, historyQuery, tourDemo])}
                account={tourDemo || historyQuery.trim() ? "" : activeEmail}
                rows={purchaseRows}
                paused={!!historySearch.trim() || historyFetching}
              >
                {item => {
                  const rowKey = item.adamId;
                  return (
                    <PurchaseHistoryRow
                      key={rowKey}
                      item={item}
                      icon={cacheBustUrl(item.artwork, iconStamp)}
                      selected={selectedHistorySet.has(rowKey)}
                      installBusy={historyActionId === `${rowKey}:install`}
                      exportBusy={historyActionId === `${rowKey}:export`}
                      checkboxDisabled={historyBlocked}
                      actionsDisabled={historyBlocked}
                      onToggle={toggleHistorySelectedStable}
                      onInstall={queueInstallFromHistoryStable}
                      onExport={queueExportFromHistoryStable}
                    />
                  );
                }}
              </HistoryViewport>
            )}
            {historyHasMore && (
              <button
                type="button"
                className="btn-secondary mt-3 w-full py-3 text-xs"
                disabled={historyBlocked}
                onClick={() => void loadPurchaseHistory(undefined, { loadMore: true })}
              >
                {historyLoadingMore ? (
                  <LoaderCircle size={14} className="animate-spin" />
                ) : (
                  <Plus size={14} />
                )}
                {historyLoadingMore ? "Загружаем…" : "Загрузить ещё"}
              </button>
            )}
          </div>
        )}
      </section>

      {                                               }
      {hasAccountProfile && !showLoginForm && !addRequest && !tourDemo && addAccount}
    </div>
  );
}
