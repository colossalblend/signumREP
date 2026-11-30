// Источник истины для формы данных API Signum Market (см. miniapp/CONTRACT.md).
// Сервер (miniapp/server) обязан отдавать ровно эти поля.
// Ревизия 2: оплата по ссылке с возвратом в бота, аккаунты Apple ID продавца,
// выбор iPhone покупателем, скрытие занятого аккаунта.

export type Role = "buyer" | "seller" | "admin";
export type ISODate = string;
/** Валюта площадки задаётся на сервере. Суммы — целые (рубли или звёзды). */
export type Currency = "RUB" | "XTR";

export type Category = "social" | "messenger" | "finance" | "media" | "utilities" | "games";

export interface User {
  id: number;            // Telegram user id
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  language_code?: string;
}

export type SellerStatus = "none" | "pending" | "approved" | "rejected" | "suspended";

/** iPhone покупателя — выбирается перед оплатой, запоминается в профиле. */
export interface BuyerDevice {
  model: string;         // «iPhone 15 Pro»
  ios: string;           // «18.1»
}

export interface Me {
  user: User;
  roles: Role[];         // всегда содержит "buyer"
  banned: boolean;
  seller_status: SellerStatus;
  seller_id?: string;
  currency: Currency;
  device?: BuyerDevice;
  bot_username: string;  // для ссылок t.me/<bot>?start=...
}

export interface SellerPublic {
  id: string;
  display_name: string;
  rating: number;        // 0..5, одна цифра после запятой
  sales: number;
  joined_at: ISODate;
  verified: boolean;
}

/** Продавец в ленте над каталогом. */
export interface SellerSummary extends SellerPublic {
  apps: number;          // сколько приложений сейчас доступно (без занятых аккаунтов)
  min_price: number | null;
}

/** Предложение = приложение на конкретном свободном аккаунте продавца. */
export interface Offer {
  id: string;
  app_id: string;
  seller: SellerPublic;
  price: number;
  storefront: string;    // регион аккаунта: "US", "TR", "RU"...
}

export interface CatalogApp {
  id: string;
  title: string;
  bundle_id: string;
  app_store_id: string;
  developer: string;
  category: Category;
  color: string;         // #RRGGBB
  icon_url?: string;
  hidden?: boolean;      // только в админке
  offers_count: number;  // только свободные аккаунты
  min_price: number | null;
  best_rating: number | null;
  total_sales: number;
}

export interface AppDetail extends CatalogApp {
  description: string;
  min_ios: string;
  offers: Offer[];       // только свободные аккаунты одобренных продавцов
}

export type OrderStatus =
  | "pending_payment"
  | "paid"
  | "delivered"
  | "completed"
  | "disputed"
  | "refunded"
  | "expired";

export interface Order {
  id: string;
  status: OrderStatus;
  app: Pick<CatalogApp, "id" | "title" | "app_store_id" | "bundle_id" | "color" | "icon_url" | "developer">;
  seller: SellerPublic;
  price: number;
  currency: Currency;
  storefront: string;
  device: BuyerDevice;
  created_at: ISODate;
  pay_until?: ISODate;      // для pending_payment: до какого момента действует ссылка
  paid_at?: ISODate;
  access_until?: ISODate;   // до какого момента доступны данные и код
  revealed: boolean;
  twofa_requests_left: number;
  dispute_reason?: string;
}

export interface Credentials {
  order_id: string;
  apple_id: string;
  password: string;
  storefront: string;
  access_until: ISODate;
}

export type TwoFaStatus = "waiting" | "answered" | "expired";

export interface TwoFaRequest {
  id: string;
  order_id: string;
  status: TwoFaStatus;
  created_at: ISODate;
  answered_at?: ISODate;
  expires_at: ISODate;
  code?: string;            // только покупателю, пока status === "answered" и не истёк
  // Для продавца:
  app_title?: string;
  account_masked?: string;
  buyer_label?: string;     // «Покупатель #a1b2» — без Telegram-профиля
}

export interface CreateOrderRequest {
  offer_id: string;
  device: BuyerDevice;
}

export interface CreateOrderResponse {
  order: Order;
  /** "redirect" — открыть payment_url во внешнем браузере (ЮKassa);
   *  "stars_invoice" — открыть payment_url через Telegram.WebApp.openInvoice. */
  payment_kind: "redirect" | "stars_invoice";
  payment_url: string;
}

export interface SellerApplication {
  status: SellerStatus;
  display_name: string;
  about: string;
  contact: string;
  submitted_at: ISODate;
  note?: string;
}

// ───────────── Аккаунты Apple ID продавца (данные получаем через ipatool) ─────────────

export type AppleAccountStatus =
  | "needs_code"     // ждём код 2FA для входа
  | "active"         // вход выполнен, аккаунт свободен
  | "busy"           // идёт заказ — аккаунт скрыт из каталога
  | "login_failed"   // неверный пароль/код или Apple отказал
  | "disabled";      // продавец выключил аккаунт

export interface AppleAccount {
  id: string;
  apple_id_masked: string;   // «ma***@icloud.com»
  name?: string;             // имя владельца из Apple, если пришло
  storefront: string;
  status: AppleAccountStatus;
  busy_until?: ISODate;      // когда занятый аккаунт освободится не позднее
  last_sync_at?: ISODate;
  apps_total: number;        // покупок на аккаунте
  apps_selling: number;      // выставлено на продажу
  sales: number;
  created_at: ISODate;
  error?: string;            // понятная причина для login_failed
}

export interface AccountLoginRequest {
  apple_id: string;
  password: string;
}

export interface AccountLoginResponse {
  account: AppleAccount;
  needs_code: boolean;
}

/** Приложение из покупок аккаунта. */
export interface AccountApp {
  app_store_id: string;
  bundle_id: string;
  title: string;
  developer: string;
  icon_url?: string;
  version?: string;
  catalog_app_id?: string;   // если приложение есть в каталоге площадки
  selling: boolean;
  price: number | null;
  sales: number;
}

export interface AccountAppUpdate {
  selling: boolean;
  price?: number;
}

export interface SellerOrder {
  id: string;
  status: OrderStatus;
  app_title: string;
  app_color: string;
  account_masked: string;
  price: number;
  buyer_label: string;
  created_at: ISODate;
  paid_at?: ISODate;
}

export interface SellerDashboard {
  seller: SellerPublic;
  currency: Currency;
  balance: number;              // доступно к выводу: завершённые продажи минус комиссия, минус выведенное и зарезервированное заявками
  pending_balance: number;      // оплачено, но не завершено
  payout_reserved: number;      // в заявках на вывод (pending/processing)
  withdrawn_total: number;      // уже выплачено
  commission_percent: number;
  sales_today: number;
  sales_7d: number[];           // 7 значений, от старого к новому
  pending_2fa: number;
  accounts_active: number;
  accounts_busy: number;
  apps_selling: number;
}

// ───────────── Админ ─────────────

export interface AdminStats {
  currency: Currency;
  users: number;
  sellers: number;
  sellers_pending: number;
  accounts: number;
  accounts_busy: number;
  orders_total: number;
  orders_today: number;
  disputes_open: number;
  revenue: number;
  revenue_7d: number[];
  payouts_pending: number;      // заявок на вывод ждут обработки (pending + processing)
  payouts_pending_sum: number;
}

export interface AdminSeller {
  id: string;
  user: User;
  status: SellerStatus;
  display_name: string;
  about: string;
  contact: string;
  rating: number;
  sales: number;
  accounts: number;
  submitted_at: ISODate;
  note?: string;
}

export interface AdminOrder {
  id: string;
  status: OrderStatus;
  app_title: string;
  app_color: string;
  seller_name: string;
  account_masked: string;
  buyer: User;
  price: number;
  created_at: ISODate;
  paid_at?: ISODate;
  dispute_reason?: string;
}

export interface AdminUser {
  user: User;
  roles: Role[];
  banned: boolean;
  orders: number;
  spent: number;
  created_at: ISODate;
}

export interface AuditEntry {
  id: number;
  at: ISODate;
  actor_id: number;
  actor_label: string;
  action: string;          // "order.reveal", "seller.approve", ...
  target: string;          // "order:abc", "account:xyz"
  details?: string;        // без секретов
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}

export interface ListResponse<T> {
  items: T[];
}

export interface CatalogResponse {
  items: CatalogApp[];
  sellers: SellerSummary[];
  categories: { id: Category | "all"; label: string; count: number }[];
}

/** Список моделей для выбора iPhone (отдаёт сервер, чтобы не зашивать в клиент). */
export interface DeviceCatalog {
  models: string[];        // от новых к старым
  ios_versions: string[];  // от новых к старым
}

// ───────────── Вывод средств продавца ─────────────

export type PayoutMethod = "card" | "sbp" | "crypto";
export type CryptoNetwork = "USDT_TRC20" | "USDT_TON" | "TON" | "BTC";
export type PayoutStatus = "pending" | "processing" | "paid" | "rejected" | "cancelled";

/** Банк — участник СБП (справочник НСПК). id — 12 цифр, идентификатор участника СБП. */
export interface SbpBank {
  id: string;
  name: string;
  aliases?: string[];   // прежние названия — для поиска
}

/** Сохранённые реквизиты (полные хранятся зашифрованно, наружу — только маска). */
export interface SavedPayoutDestination {
  id: string;
  method: PayoutMethod;
  label: string;        // «Карта •••• 4242», «СБП · Сбербанк · +7 ••• ••-12-34», «USDT TRC-20 · TQ3h…x9F2»
  last_used_at: ISODate;
}

export interface PayoutOptions {
  currency: Currency;
  available: number;            // = SellerDashboard.balance
  min_amount: number;
  max_pending: number;          // сколько заявок может одновременно ждать
  sbp_banks: SbpBank[];
  sbp_banks_updated_at: ISODate;
  crypto_networks: { id: CryptoNetwork; label: string; hint: string }[];
  saved: SavedPayoutDestination[];
}

export interface CreatePayoutRequest {
  method: PayoutMethod;
  amount: number;
  /** Либо сохранённые реквизиты… */
  saved_destination_id?: string;
  /** …либо новые (ровно одно поле под выбранный метод). */
  card?: { number: string; holder?: string };
  sbp?: { phone: string; bank_id: string; recipient: string };
  crypto?: { network: CryptoNetwork; address: string; memo?: string };
  /** Запомнить новые реквизиты (по умолчанию true). */
  save?: boolean;
}

export interface PayoutRequest {
  id: string;
  method: PayoutMethod;
  amount: number;
  currency: Currency;
  status: PayoutStatus;
  destination_label: string;    // маска, как в SavedPayoutDestination.label
  bank_name?: string;           // для СБП
  network?: CryptoNetwork;      // для крипты
  created_at: ISODate;
  processed_at?: ISODate;
  note?: string;                // комментарий админа (причина отказа и т.п.)
  tx_ref?: string;              // номер операции / хеш транзакции после выплаты
}

export interface AdminPayout extends PayoutRequest {
  seller: { id: string; display_name: string };
  user: User;
  seller_available: number;     // сколько ещё доступно у продавца — для контекста
}

/** Полные реквизиты — только админу, по отдельному запросу, с записью в журнал. */
export interface PayoutDetails {
  payout_id: string;
  method: PayoutMethod;
  card_number?: string;
  card_holder?: string;
  sbp_phone?: string;           // +7XXXXXXXXXX
  sbp_bank_id?: string;
  sbp_bank_name?: string;
  sbp_recipient?: string;
  crypto_network?: CryptoNetwork;
  crypto_address?: string;
  crypto_memo?: string;
}
