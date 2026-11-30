// Карта маршрутов (HashRouter). Экраны живут в src/features/* — их заменяют другие агенты,
// сохраняя default export и путь к файлу.

import type { ReactNode } from "react";
import type { Me } from "../api/types";
import MarketPage from "../features/buyer/MarketPage";
import AppPage from "../features/buyer/AppPage";
import OrdersPage from "../features/buyer/OrdersPage";
import OrderPage from "../features/buyer/OrderPage";
import ProfilePage from "../features/buyer/ProfilePage";
import SellerHomePage from "../features/seller/SellerHomePage";
import SellerAccountsPage from "../features/seller/SellerAccountsPage";
import SellerAccountPage from "../features/seller/SellerAccountPage";
import SellerTwoFaPage from "../features/seller/SellerTwoFaPage";
import SellerOrdersPage from "../features/seller/SellerOrdersPage";
import SellerPayoutsPage from "../features/seller/SellerPayoutsPage";
import AdminHomePage from "../features/admin/AdminHomePage";
import AdminSellersPage from "../features/admin/AdminSellersPage";
import AdminOrdersPage from "../features/admin/AdminOrdersPage";
import AdminAppsPage from "../features/admin/AdminAppsPage";
import AdminUsersPage from "../features/admin/AdminUsersPage";
import AdminAuditPage from "../features/admin/AdminAuditPage";
import AdminPayoutsPage from "../features/admin/AdminPayoutsPage";
import KitPage from "./kit/KitPage";
import { NotFoundScreen, SellerOnlyScreen } from "./Screens";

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
