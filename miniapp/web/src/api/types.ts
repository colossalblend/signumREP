// Источник истины для формы данных API Signum Market (см. miniapp/CONTRACT.md).
// Сервер (miniapp/server) обязан отдавать ровно эти поля.

export type Role = "buyer" | "seller" | "admin";
export type ISODate = string;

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

export interface Me {
  user: User;
  roles: Role[];         // всегда содержит "buyer"
  banned: boolean;
  seller_status: SellerStatus;
  seller_id?: string;
}

export interface SellerPublic {
  id: string;
  display_name: string;
  rating: number;        // 0..5, одна цифра после запятой
  sales: number;
  joined_at: ISODate;
  verified: boolean;
}

export interface Offer {
  id: string;
  app_id: string;
  seller: SellerPublic;
  price_stars: number;
  storefront: string;    // "US", "TR", "RU"...
  slots_left: number;    // сколько ещё продаж доступно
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
  offers_count: number;
  min_price_stars: number | null;
  best_rating: number | null;
  total_sales: number;
}

export interface AppDetail extends CatalogApp {
  description: string;
  min_ios: string;
  offers: Offer[];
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
  price_stars: number;
  storefront: string;
  created_at: ISODate;
  paid_at?: ISODate;
  access_until?: ISODate;   // до какого момента доступны данные и 2FA
  revealed: boolean;        // покупатель уже раскрывал данные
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
  code?: string;            // только покупателю и только пока status === "answered" и не истёк
  // Для продавца:
  app_title?: string;
  buyer_label?: string;     // «Покупатель #a1b2» — без раскрытия Telegram-профиля
}

export interface SellerApplication {
  status: SellerStatus;
  display_name: string;
  about: string;
  contact: string;
  submitted_at: ISODate;
  note?: string;
}

export interface SellerOffer {
  id: string;
  app: Pick<CatalogApp, "id" | "title" | "color" | "icon_url" | "developer">;
  price_stars: number;
  storefront: string;
  apple_id_masked: string;
  slots: number;
  slots_left: number;
  active: boolean;
  sales: number;
  created_at: ISODate;
}

export interface SellerOrder {
  id: string;
  status: OrderStatus;
  app_title: string;
  app_color: string;
  price_stars: number;
  buyer_label: string;
  created_at: ISODate;
  paid_at?: ISODate;
}

export interface SellerDashboard {
  seller: SellerPublic;
  balance_stars: number;        // завершённые продажи минус комиссия
  pending_stars: number;        // оплачено, но не завершено
  commission_percent: number;
  sales_today: number;
  sales_7d: number[];           // 7 значений, от старого к новому
  pending_2fa: number;
  active_offers: number;
}

export interface AdminStats {
  users: number;
  sellers: number;
  sellers_pending: number;
  orders_total: number;
  orders_today: number;
  disputes_open: number;
  revenue_stars: number;
  revenue_7d: number[];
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
  offers: number;
  submitted_at: ISODate;
  note?: string;
}

export interface AdminOrder {
  id: string;
  status: OrderStatus;
  app_title: string;
  app_color: string;
  seller_name: string;
  buyer: User;
  price_stars: number;
  created_at: ISODate;
  paid_at?: ISODate;
  dispute_reason?: string;
}

export interface AdminUser {
  user: User;
  roles: Role[];
  banned: boolean;
  orders: number;
  spent_stars: number;
  created_at: ISODate;
}

export interface AuditEntry {
  id: number;
  at: ISODate;
  actor_id: number;
  actor_label: string;
  action: string;          // "order.reveal", "seller.approve", ...
  target: string;          // "order:abc", "seller:xyz"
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
  categories: { id: Category | "all"; label: string; count: number }[];
}

export interface CreateOrderResponse {
  order: Order;
  invoice_link: string;
}
