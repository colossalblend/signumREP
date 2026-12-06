// Демо-режим (нет Telegram или VITE_API_MODE=mock): маленькая стеклянная плашка «Демо»
// открывает переключатель роли, валюты и темы — чтобы посмотреть все три кабинета в браузере.

import { useEffect, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { m as motion } from "motion/react";
import { Ban, Hourglass, LayoutGrid, RotateCcw, ShieldCheck, ShoppingBag, Store } from "lucide-react";
import { mockControl, PERSONAS, type Persona } from "../../api/mock";
import { GlassButton, MotionGlass, SegmentedControl, Sheet, toast } from "../../components/ui";
import { getThemeOverride, haptic, setThemeOverride } from "../../lib/telegram";
import { springs } from "../../lib/motion";
import { useMe } from "../MeProvider";

const ICONS: Record<Persona, typeof Store> = {
  buyer: ShoppingBag,
  seller: Store,
  "seller-pending": Hourglass,
  admin: ShieldCheck,
  banned: Ban,
};

const HOME: Record<Persona, string> = { buyer: "/", seller: "/seller", "seller-pending": "/profile", admin: "/admin", banned: "/" };

function usePersona() {
  return useSyncExternalStore(mockControl.subscribe, () => `${mockControl.persona}|${mockControl.currency}`);
}

export function DemoSwitcher() {
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState(getThemeOverride());
  const snapshot = usePersona();
  const [persona, currency] = snapshot.split("|") as [Persona, "RUB" | "XTR"];
  const { reload } = useMe();
  const navigate = useNavigate();

  useEffect(() => {
    document.documentElement.dataset.demo = "1";
    return () => {
      delete document.documentElement.dataset.demo;
    };
  }, []);

  const choose = async (p: Persona) => {
    haptic.select();
    mockControl.setPersona(p);
    await reload();
    setOpen(false);
    navigate(HOME[p], { replace: true });
  };

  const label = PERSONAS.find((p) => p.id === persona)?.label ?? "Демо";

  return (
    <>
      <MotionGlass as="button" type="button" className="demo-pill" intensity="strong" float radius="pill" interactive onClick={() => setOpen(true)} whileTap={{ scale: 0.94 }} transition={springs.press} aria-label={`Демо: ${label}. Сменить роль`}>
        <span className="demo-pill__dot" />
        Демо
      </MotionGlass>
      <Sheet open={open} onClose={() => setOpen(false)} title="Демо-режим" subtitle="Данные ненастоящие и живут до перезагрузки страницы.">
        <section className="demo-section">
          <h3 className="t-eyebrow demo-section__title">Кем зайти</h3>
          <div className="persona-list">
            {PERSONAS.map((p) => {
              const Icon = ICONS[p.id];
              return (
                <motion.button key={p.id} type="button" className={`persona ${persona === p.id ? "is-active" : ""}`} onClick={() => choose(p.id)} whileTap={{ scale: 0.98 }} transition={springs.press} aria-pressed={persona === p.id}>
                  <span className="persona__icon">
                    <Icon />
                  </span>
                  <span className="persona__text">
                    <span className="persona__label">{p.label}</span>
                    <span className="persona__hint">{p.hint}</span>
                  </span>
                </motion.button>
              );
            })}
          </div>
        </section>
        <section className="demo-section">
          <h3 className="t-eyebrow demo-section__title">Оплата</h3>
          <SegmentedControl
            label="Валюта"
            value={currency}
            onChange={async (c) => {
              mockControl.setCurrency(c);
              await reload();
            }}
            options={[
              { value: "RUB", label: "Рубли" },
              { value: "XTR", label: "Telegram Stars" },
            ]}
          />
        </section>
        <section className="demo-section">
          <h3 className="t-eyebrow demo-section__title">Тема</h3>
          <SegmentedControl
            label="Тема"
            value={theme}
            onChange={(t) => {
              setTheme(t);
              setThemeOverride(t);
            }}
            options={[
              { value: "auto", label: "Как в системе" },
              { value: "dark", label: "Тёмная" },
              { value: "light", label: "Светлая" },
            ]}
          />
        </section>
        <section className="demo-section stack">
          <GlassButton
            variant="glass"
            block
            icon={<LayoutGrid />}
            onClick={() => {
              setOpen(false);
              navigate("/kit");
            }}
          >
            Набор компонентов
          </GlassButton>
          <GlassButton
            variant="ghost"
            block
            icon={<RotateCcw />}
            onClick={async () => {
              mockControl.reset();
              await reload();
              setOpen(false);
              toast.success("Демо-данные сброшены");
            }}
          >
            Сбросить данные
          </GlassButton>
        </section>
      </Sheet>
    </>
  );
}
