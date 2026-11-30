// Контекст текущего пользователя: Me из api.me(), перезагрузка, роли.
//
// const { me, reload, isSeller, isAdmin } = useMe();

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type ApiError, type Me } from "../api";

interface MeState {
  me: Me | null;
  loading: boolean;
  error: ApiError | Error | null;
  reload: () => Promise<void>;
  /** Подменить Me локально (например, после PUT /me/device). */
  setMe: (me: Me) => void;
  isSeller: boolean;
  isAdmin: boolean;
}

const MeContext = createContext<MeState | null>(null);

export function MeProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | Error | null>(null);

  const reload = useCallback(async () => {
    setError(null);
    try {
      setMe(await api.me());
    } catch (e) {
      setError(e as Error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const value = useMemo<MeState>(
    () => ({
      me,
      loading,
      error,
      reload,
      setMe,
      isSeller: me?.seller_status === "approved",
      isAdmin: !!me?.roles.includes("admin"),
    }),
    [me, loading, error, reload],
  );
  return <MeContext.Provider value={value}>{children}</MeContext.Provider>;
}

export function useMe(): MeState {
  const ctx = useContext(MeContext);
  if (!ctx) throw new Error("useMe вне MeProvider");
  return ctx;
}

/** Me, когда он точно загружен (внутри оболочки после сплэша). */
export function useMeLoaded(): Me {
  const { me } = useMe();
  if (!me) throw new Error("Me ещё не загружен");
  return me;
}
