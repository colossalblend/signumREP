// Выбор iPhone покупателя: модель (список от новых к старым) → версия iOS (колесо).
// Если iPhone уже сохранён — сначала короткое подтверждение «Это ваш iPhone?».
// Сохраняется в профиле через PUT /me/device. Версия ниже min_ios — понятный отказ.
//
// <DevicePicker initial={me.device} minIos={app.min_ios} onConfirm={(d) => …} />  — содержимое шита
// <DevicePickerSheet open onClose />                                             — отдельный шит (профиль)
//
// Картинки: в карточке «Это ваш iPhone?» — официальное фото Apple (PhoneProductImage,
// с мгновенным откатом на SVG, если фото нет или не загрузилось). В списке моделей и
// в строке «Модель» — лёгкий PhoneGlyph: 40 внешних картинок в списке тормозили бы шит.

import { useEffect, useState } from "react";
import { AnimatePresence, m as motion } from "motion/react";
import { Check, ChevronRight, RefreshCw, Smartphone } from "lucide-react";
import { api, errorMessage } from "../../api";
import type { BuyerDevice } from "../../api/types";
import { EmptyState, Glass, GlassButton, Sheet, Skeleton, toast } from "../../components/ui";
import { useAsync } from "../../lib/useAsync";
import { haptic } from "../../lib/telegram";
import { springs } from "../../lib/motion";
import { useMe } from "../../app/MeProvider";
import { IosWheel } from "./components/IosWheel";
import { PhoneGlyph } from "./components/PhoneGlyph";
import { PhoneProductImage } from "./components/PhoneProductImage";
import { closestKnownIosVersion, iosTooOld, iosVersionFromUserAgent } from "./lib";
import "./buyer.css";

type Stage = "summary" | "model" | "ios";

export interface DevicePickerProps {
  /** Сохранённый iPhone (me.device) — подставляется сразу. */
  initial?: BuyerDevice | null;
  /** Минимальная iOS приложения (AppDetail.min_ios). */
  minIos?: string;
  /** Подпись главной кнопки. */
  confirmLabel?: string;
  /** Выбор подтверждён и сохранён в профиле. */
  onConfirm: (device: BuyerDevice) => void;
  /** Сразу к списку моделей, без экрана «Это ваш iPhone?». */
  skipSummary?: boolean;
}

/** Сохранить iPhone в профиле, если он изменился. */
export function useSaveDevice() {
  const { me, setMe } = useMe();
  return async (device: BuyerDevice) => {
    if (me?.device && me.device.model === device.model && me.device.ios === device.ios) return;
    setMe(await api.updateDevice(device));
  };
}

const slide = {
  initial: (dir: number) => ({ opacity: 0, x: dir * 36 }),
  animate: { opacity: 1, x: 0, transition: springs.gentle },
  exit: (dir: number) => ({ opacity: 0, x: dir * -28, transition: { duration: 0.14 } }),
};

export default function DevicePicker({ initial, minIos, confirmLabel = "Продолжить", onConfirm, skipSummary = false }: DevicePickerProps) {
  const { data, error, reload } = useAsync((signal) => api.devices({ signal }), []);
  const save = useSaveDevice();
  const [stage, setStage] = useState<Stage>(initial && !skipSummary ? "summary" : "model");
  const [dir, setDir] = useState(1);
  const [model, setModel] = useState(initial?.model ?? "");
  const [ios, setIos] = useState(initial?.ios ?? "");
  const [busy, setBusy] = useState(false);
  // Запоминаем, какое именно значение подставили автоматически — чтобы показать
  // «подставили по браузеру» только пока покупатель его не тронул (не подменять
  // смысл подсказки после того, как он сам покрутил колесо на то же значение случайно).
  const [autoDetectedIos, setAutoDetectedIos] = useState<string | null>(null);

  // Сохранённая версия могла пропасть из справочника — тогда берём самую новую.
  useEffect(() => {
    if (data && (!ios || !data.ios_versions.includes(ios))) setIos(data.ios_versions[0] ?? "");
  }, [data, ios]);

  // Автоопределение версии iOS по User-Agent — только когда у покупателя ещё нет
  // сохранённого iPhone (initial), и только при самом первом открытии справочника
  // (ios пока пуст). Дальше покупатель крутит колесо сам — своей выбор не перезатираем.
  // ВАЖНО: модель устройства по User-Agent не определяется (Apple не публикует её), это
  // только подсказка версии — модель всё равно выбирает сам покупатель на шаге "model".
  useEffect(() => {
    if (initial || ios || !data || typeof navigator === "undefined") return;
    const detected = iosVersionFromUserAgent(navigator.userAgent);
    if (!detected) return;
    const matched = closestKnownIosVersion(detected, data.ios_versions);
    if (matched) {
      setIos(matched);
      setAutoDetectedIos(matched);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- запускаем один раз на справочник
  }, [data]);

  const go = (next: Stage, d = 1) => {
    setDir(d);
    setStage(next);
  };

  const tooOld = iosTooOld(ios, minIos);

  const confirm = async (device: BuyerDevice) => {
    if (iosTooOld(device.ios, minIos)) {
      haptic.warning();
      go("ios");
      return;
    }
    setBusy(true);
    try {
      await save(device);
      onConfirm(device);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (error && !data)
    return <EmptyState compact art="error" title="Не загрузили список iPhone" text="Проверьте интернет." action={<GlassButton variant="glass" icon={<RefreshCw />} onClick={() => reload()}>Повторить</GlassButton>} />;
  if (!data)
    return (
      <div className="stack" aria-busy="true">
        <Skeleton h={18} w="50%" />
        {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} h={52} r="md" />)}
      </div>
    );

  return (
    <div className="picker">
      <AnimatePresence mode="wait" initial={false} custom={dir}>
        {stage === "summary" && initial && (
          <motion.div key="summary" className="picker__stage" custom={dir} variants={slide} initial="initial" animate="animate" exit="exit">
            <Glass className="picker-summary" radius="xl" refract={false}>
              {/* Только opacity + y: это композитные свойства, без перерисовки фото на каждом кадре. */}
              <motion.span className="picker-summary__art" initial={{ y: 6, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={springs.gentle}>
                <PhoneProductImage model={initial.model} size={88} />
              </motion.span>
              <span className="picker-summary__text">
                <span className="t-eyebrow">Ваш iPhone</span>
                <span className="picker-summary__model">{initial.model}</span>
                <span className="t-sm t-muted">iOS {initial.ios}</span>
              </span>
            </Glass>
            {iosTooOld(initial.ios, minIos) && <TooOld minIos={minIos!} />}
            <div className="stack" style={{ gap: 10 }}>
              <GlassButton size="lg" block loading={busy} disabled={iosTooOld(initial.ios, minIos)} onClick={() => confirm(initial)}>
                Да, это мой iPhone
              </GlassButton>
              <GlassButton variant="ghost" block onClick={() => go("model")}>
                Выбрать другой
              </GlassButton>
            </div>
          </motion.div>
        )}

        {stage === "model" && (
          <motion.div key="model" className="picker__stage" custom={dir} variants={slide} initial="initial" animate="animate" exit="exit">
            <p className="picker__prompt">Выберите модель</p>
            <Glass className="list-group picker-models" radius="xl" refract={false} role="listbox" aria-label="Модель iPhone">
              {data.models.map((m, i) => (
                <motion.button
                  key={m}
                  type="button"
                  role="option"
                  aria-selected={m === model}
                  className={`picker-model ${m === model ? "is-selected" : ""}`}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ ...springs.gentle, delay: Math.min(i, 10) * 0.025 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => {
                    haptic.select();
                    setModel(m);
                    window.setTimeout(() => go("ios"), 160);
                  }}
                >
                  <PhoneGlyph model={m} size={34} />
                  <span className="picker-model__name">{m}</span>
                  {m === model ? (
                    <motion.span className="picker-model__check" initial={{ scale: 0 }} animate={{ scale: 1 }} transition={springs.bouncy}>
                      <Check />
                    </motion.span>
                  ) : (
                    <ChevronRight className="picker-model__chev" aria-hidden="true" />
                  )}
                </motion.button>
              ))}
            </Glass>
          </motion.div>
        )}

        {stage === "ios" && (
          <motion.div key="ios" className="picker__stage" custom={dir} variants={slide} initial="initial" animate="animate" exit="exit">
            <motion.button type="button" className="picker-chosen glass glass--soft" onClick={() => go("model", -1)} whileTap={{ scale: 0.98 }} transition={springs.press}>
              <PhoneGlyph model={model} size={34} />
              <span className="picker-chosen__text">
                <span className="t-xs t-faint">Модель</span>
                <span className="picker-chosen__name">{model}</span>
              </span>
              <span className="picker-chosen__edit">Изменить</span>
            </motion.button>

            <div>
              <p className="picker__prompt">Какая версия iOS?</p>
              <IosWheel
                values={data.ios_versions}
                value={ios}
                onChange={(v) => {
                  setIos(v);
                  if (v !== autoDetectedIos) setAutoDetectedIos(null);
                }}
                isDimmed={(v) => iosTooOld(v, minIos)}
                label="Версия iOS"
              />
              <p className="picker__hint">
                {autoDetectedIos === ios
                  ? "Подставили по вашему браузеру — проверьте и поправьте, если не совпадает"
                  : "Версию видно в «Настройки → Основные → Об этом устройстве»"}
              </p>
            </div>

            <AnimatePresence initial={false}>{tooOld && <TooOld key="old" minIos={minIos!} />}</AnimatePresence>

            <GlassButton size="lg" block loading={busy} disabled={!model || !ios || tooOld} onClick={() => confirm({ model, ios })}>
              {confirmLabel}
            </GlassButton>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function TooOld({ minIos }: { minIos: string }) {
  return (
    <motion.div className="too-old" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={springs.gentle} role="alert">
      <div className="too-old__inner">
        <span className="too-old__icon">
          <Smartphone aria-hidden="true" />
        </span>
        <span>
          <strong>Нужна iOS {minIos} или новее</strong>
          <span className="too-old__text">На этой версии приложение не запустится. Обновите iPhone в «Настройки → Основные → Обновление ПО» и возвращайтесь.</span>
        </span>
      </div>
    </motion.div>
  );
}

/** Отдельный шит выбора iPhone (профиль). */
export function DevicePickerSheet({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone?: (d: BuyerDevice) => void }) {
  const { me } = useMe();
  return (
    <Sheet open={open} onClose={onClose} title="Ваш iPhone" subtitle="Запомним для следующих покупок">
      {open && (
        <DevicePicker
          initial={me?.device}
          skipSummary
          confirmLabel="Сохранить"
          onConfirm={(d) => {
            toast.success("iPhone сохранён", { description: `${d.model}, iOS ${d.ios}` });
            onDone?.(d);
            onClose();
          }}
          key={me?.device ? `${me.device.model}-${me.device.ios}` : "none"}
        />
      )}
    </Sheet>
  );
}
