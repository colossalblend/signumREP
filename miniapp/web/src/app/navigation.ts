// Навигация оболочки: корневые разделы, «Назад» с учётом холодного старта по ссылке.

import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router-dom";

/** Корни вкладок: на них нет кнопки «Назад» и виден таб-бар. */
export const ROOT_PATHS = ["/", "/orders", "/profile", "/seller", "/admin"];

export function isRootPath(pathname: string): boolean {
  return ROOT_PATHS.includes(pathname);
}

/** Куда вернуться, если истории нет (открыли сразу #/orders/123 из бота). */
export function parentPath(pathname: string): string {
  if (pathname.startsWith("/app/")) return "/";
  if (pathname === "/kit") return "/profile";
  const parts = pathname.split("/").filter(Boolean);
  parts.pop();
  return "/" + parts.join("/");
}

/** Глубина пути — для направления анимации перехода. */
export function depthOf(pathname: string): number {
  if (pathname === "/") return 0;
  if (pathname.startsWith("/app/")) return 1;
  return pathname.split("/").filter(Boolean).length - 1;
}

export function useGoBack(): () => void {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback(() => {
    // key "default" — первая запись истории: назад некуда, идём к родителю.
    if (location.key === "default" || window.history.length <= 1) navigate(parentPath(location.pathname), { replace: true });
    else navigate(-1);
  }, [navigate, location.key, location.pathname]);
}
