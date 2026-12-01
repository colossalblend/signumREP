// Карта маршрутов (HashRouter). Экраны живут в src/features/* — их заменяют другие агенты,
// сохраняя default export и путь к файлу.
//
// Продавец/админ/служебная витрина лениво подгружаются (lazy + Suspense в Shell.tsx):
// подавляющее большинство покупателей никогда их не открывает, а их код не должен входить
// вinitial JS бандл. Покупательские экраны (Маркет/Приложение/Заказы/Профиль) остаются eager —
// они нужны почти всем на первом экране, лишний Suspense-фолбэк там не оправдан.

import { lazy, type ReactNode } from "react";
import type { Me } from "../api/types";
import MarketPage from "../features/buyer/MarketPage";
import AppPage from "../features/buyer/AppPage";
import OrdersPage from "../features/buyer/OrdersPage";
import OrderPage from "../features/buyer/OrderPage";
import ProfilePage from "../features/buyer/ProfilePage";
import { NotFoundScreen, SellerOnlyScreen } from "./Screens";

const SellerHomePage = lazy(() => import("../features/seller/SellerHomePage"));
const SellerAccountsPage = lazy(() => import("../features/seller/SellerAccountsPage"));
const SellerAccountPage = lazy(() => import("../features/seller/SellerAccountPage"));
const SellerTwoFaPage = lazy(() => import("../features/seller/SellerTwoFaPage"));
const SellerOrdersPage = lazy(() => import("../features/seller/SellerOrdersPage"));
const SellerPayoutsPage = lazy(() => import("../features/seller/SellerPayoutsPage"));
const AdminHomePage = lazy(() => import("../features/admin/AdminHomePage"));
const AdminSellersPage = lazy(() => import("../features/admin/AdminSellersPage"));
const AdminOrdersPage = lazy(() => import("../features/admin/AdminOrdersPage"));
const AdminAppsPage = lazy(() => import("../features/admin/AdminAppsPage"));
const AdminUsersPage = lazy(() => import("../features/admin/AdminUsersPage"));
const AdminAuditPage = lazy(() => import("../features/admin/AdminAuditPage"));
const AdminPayoutsPage = lazy(() => import("../features/admin/AdminPayoutsPage"));
// Служебная витрина компонентов (dev/демо) — тоже лениво, чтобы не весила на первом экране.
const KitPage = lazy(() => import("./kit/KitPage"));

export type Guard = "seller" | "admin";

export interface RouteDef {
  path: string;
  element: ReactNode;
  guard?: Guard;
}

export const ROUTES: RouteDef[] = [
  // Покупатель
  { path: "/", element: <MarketPage /> },
  { path: "/app/:appId", element: <AppPage /> },
  { path: "/orders", element: <OrdersPage /> },
  { path: "/orders/:orderId", element: <OrderPage /> },
  { path: "/profile", element: <ProfilePage /> },
  // Продавец
  { path: "/seller", element: <SellerHomePage />, guard: "seller" },
  { path: "/seller/accounts", element: <SellerAccountsPage />, guard: "seller" },
  { path: "/seller/accounts/:accountId", element: <SellerAccountPage />, guard: "seller" },
  { path: "/seller/2fa", element: <SellerTwoFaPage />, guard: "seller" },
  { path: "/seller/orders", element: <SellerOrdersPage />, guard: "seller" },
  { path: "/seller/payouts", element: <SellerPayoutsPage />, guard: "seller" },
  // Админ
  { path: "/admin", element: <AdminHomePage />, guard: "admin" },
  { path: "/admin/sellers", element: <AdminSellersPage />, guard: "admin" },
  { path: "/admin/orders", element: <AdminOrdersPage />, guard: "admin" },
  { path: "/admin/apps", element: <AdminAppsPage />, guard: "admin" },
  { path: "/admin/users", element: <AdminUsersPage />, guard: "admin" },
  { path: "/admin/audit", element: <AdminAuditPage />, guard: "admin" },
  { path: "/admin/payouts", element: <AdminPayoutsPage />, guard: "admin" },
  // Служебное: витрина компонентов (скрытая, открывается из «Демо» или по #/kit)
  { path: "/kit", element: <KitPage /> },
  { path: "*", element: <NotFoundScreen /> },
];

/** Применить гард: продавцу — только одобренному, админке — только админу (иначе 404). */
export function guarded(route: RouteDef, me: Me): ReactNode {
  if (route.guard === "seller" && me.seller_status !== "approved") return <SellerOnlyScreen status={me.seller_status} />;
  if (route.guard === "admin" && !me.roles.includes("admin")) return <NotFoundScreen />;
  return route.element;
}
