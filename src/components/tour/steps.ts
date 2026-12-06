import type { NavigateFunction } from "react-router-dom";

type Ctx = {
  navigate: NavigateFunction;
  signal: (name: string) => void;
};

type AnimCtx = Ctx & {
  wait: (ms: number) => Promise<void>;
  ghostTo: (anchor: string) => Promise<void>;
};

export type TourStep = {
  /** `data-tour` value of the element to light up. */
  anchor: string;
  eyebrow: string;
  title: string;
  text: string;
  pad?: number;
  radius?: number;
  prefer?: "right" | "left" | "below" | "above";
  /** Puts the app into this step's end state. Always runs, both directions. */
  state: (ctx: Ctx) => void;
  /** Forward-only transition. Interrupted if the user presses «Далее». */
  anim?: (ctx: AnimCtx) => Promise<void>;
};

const catalog = ({ navigate, signal }: Ctx, sheet: boolean) => {
  navigate("/");
  signal(sheet ? "offer-open" : "offer-close");
};

export const STEPS: TourStep[] = [
  {
    anchor: "catalog-demo-card",
    eyebrow: "Каталог",
    title: "Начните с Каталога",
    text: "Здесь собраны популярные приложения. «Тест приложение» — демо для обучения, после него оно исчезнет.",
    pad: 10,
    prefer: "right",
    state: ctx => catalog(ctx, false),
  },
  {
    anchor: "install-sheet",
    eyebrow: "Карточка",
    title: "Откройте приложение",
    text: "Нажмите на карточку — Signum узнает у Apple доступные версии и откроет окно установки.",
    pad: 10,
    prefer: "left",
    state: ctx => catalog(ctx, true),
    async anim(ctx) {
      catalog(ctx, false);
      await ctx.wait(120);
      await ctx.ghostTo("catalog-demo-card");
      ctx.signal("offer-loading");
      await ctx.wait(750);
      ctx.signal("offer-open");
      await ctx.wait(260);
    },
  },
  {
    anchor: "sheet-versions",
    eyebrow: "Выбор версии",
    title: "Любая версия из покупок",
    text: "Здесь сборки, привязанные к вашему Apple ID. Справа — минимальная iOS; «Не запустится» значит, что ваш iPhone эту версию не потянет.",
    prefer: "left",
    state: ctx => catalog(ctx, true),
  },
  {
    anchor: "sheet-install",
    eyebrow: "Установка",
    title: "«Установить на iPhone»",
    text: "Скачает выбранную версию и поставит её на подключённый iPhone — одной кнопкой.",
    pad: 7,
    radius: 14,
    prefer: "left",
    state: ctx => catalog(ctx, true),
  },
  {
    anchor: "sheet-export",
    eyebrow: "Файл",
    title: "«Скачать файл»",
    text: "Сохранит IPA на компьютер без установки — чтобы поставить позже или на другой iPhone.",
    pad: 7,
    radius: 14,
    prefer: "left",
    state: ctx => catalog(ctx, true),
  },
  {
    anchor: "sheet-other",
    eyebrow: "Ещё версии",
    title: "«Выбрать другую версию»",
    text: "Полный список сборок из покупок с пометками совместимости с вашей iOS.",
    pad: 7,
    radius: 14,
    prefer: "left",
    state: ctx => catalog(ctx, true),
  },
  {
    anchor: "install-job",
    eyebrow: "Установки",
    title: "Следите за прогрессом",
    text: "Загрузка и установка идут по очереди. Если что-то пойдёт не так, ошибка будет здесь.",
    prefer: "below",
    state: ({ navigate, signal }) => {
      signal("offer-close");
      navigate("/installs");
      signal("job-done");
    },
    async anim(ctx) {
      await ctx.ghostTo("sheet-install");
      ctx.signal("offer-close");
      ctx.navigate("/installs");
      ctx.signal("job-run");
      await ctx.wait(2400);
    },
  },
  {
    anchor: "find-input",
    eyebrow: "Поиск",
    title: "Введите название",
    text: "Сначала покажем совпадения из каталога, затем сами поищем в App Store.",
    prefer: "below",
    state: ({ navigate, signal }) => {
      navigate("/");
      signal("find-results");
    },
    async anim(ctx) {
      await ctx.ghostTo("find-input");
      ctx.navigate("/");
      ctx.signal("find-typing");
      await ctx.wait(1500);
      ctx.signal("find-results");
      await ctx.wait(260);
    },
  },
  {
    anchor: "find-hit",
    eyebrow: "Результат",
    title: "Откройте найденное",
    text: "Найденное открывается в том же окне установки — с выбором версии.",
    prefer: "below",
    state: ({ navigate, signal }) => {
      navigate("/");
      signal("find-results");
    },
  },
  {
    anchor: "account-credentials",
    eyebrow: "Аккаунт",
    title: "Войдите в Apple ID",
    text: "Нужны email и пароль от Apple ID. Пароль хранится в защищённом хранилище системы.",
    prefer: "right",
    state: ({ navigate, signal }) => {
      navigate("/account");
      signal("account-credentials");
    },
    async anim(ctx) {
      await ctx.ghostTo("find-hit");
      ctx.navigate("/account");
      ctx.signal("account-typing");
      await ctx.wait(1600);
      ctx.signal("account-credentials");
    },
  },
  {
    anchor: "account-2fa",
    eyebrow: "Подтверждение",
    title: "Код из шести цифр",
    text: "Apple пришлёт код на доверенный iPhone или по SMS. Введите его — и аккаунт подключён.",
    prefer: "right",
    state: ({ navigate, signal }) => {
      navigate("/account");
      signal("account-2fa");
    },
  },
  {
    anchor: "account-country",
    eyebrow: "Страна",
    title: "Магазин Apple ID",
    text: "От страны зависит, какие приложения доступны. Её можно сменить прямо здесь.",
    prefer: "right",
    state: ({ navigate, signal }) => {
      navigate("/account");
      signal("account-2fa");
    },
  },
  {
    anchor: "account-history",
    eyebrow: "История покупок",
    title: "Не помните название?",
    text: "Все приложения, когда-либо скачанные на этот Apple ID. Отметьте нужные и ставьте пачкой.",
    prefer: "right",
    state: ({ navigate, signal }) => {
      navigate("/account");
      signal("account-2fa");
    },
  },
  {
    anchor: "ipa-file",
    eyebrow: "IPA-файл",
    title: "Свой IPA-файл",
    text: "Выберите IPA — Signum сам определит тип. Файл из App Store ставится сразу, остальным нужна подпись.",
    prefer: "right",
    state: ({ navigate }) => navigate("/ipa-signing"),
    async anim(ctx) {
      await ctx.ghostTo("nav-ipa");
      ctx.navigate("/ipa-signing");
      await ctx.wait(260);
    },
  },
  {
    anchor: "ipa-cert",
    eyebrow: "Подпись",
    title: "Бесплатно или своим сертификатом",
    text: "Бесплатная подпись Apple ID действует 7 дней. Сертификат разработчика — до года.",
    prefer: "right",
    state: ({ navigate }) => navigate("/ipa-signing"),
  },
  {
    anchor: "nav-devices",
    eyebrow: "Устройства",
    title: "Подключите iPhone",
    text: "Подключите телефон кабелем и нажмите «Доверять». Здесь видно, какой iPhone выбран для установки.",
    pad: 4,
    radius: 14,
    prefer: "right",
    state: ({ navigate }) => navigate("/ipa-signing"),
  },
];
