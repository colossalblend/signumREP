// ЗАГОТОВКА: выбор iPhone покупателя (модель + iOS). Агент экранов заменит на красивый пикер.
// Контракт компонента: value / onChange, minIos — подсветить, если версия ниже нужной.

import type { CSSProperties } from "react";
import { api } from "../../api";
import type { BuyerDevice } from "../../api/types";
import { Skeleton } from "../../components/ui";
import { useAsync } from "../../lib/useAsync";
import "../features.css";

export interface DevicePickerProps {
  value: BuyerDevice | null;
  onChange: (device: BuyerDevice) => void;
  /** Минимальная iOS приложения (AppDetail.min_ios). */
  minIos?: string;
}

function lower(a: string, b: string): boolean {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0);
  return false;
}

export default function DevicePicker({ value, onChange, minIos }: DevicePickerProps) {
  const { data } = useAsync((signal) => api.devices({ signal }), []);
  if (!data) return <Skeleton h={112} r="md" />;
  const model = value?.model ?? "";
  const ios = value?.ios ?? "";
  const tooOld = !!(minIos && ios && lower(ios, minIos));
  return (
    <div className="stack" style={{ "--gap": "10px" } as CSSProperties}>
      <label className="field">
        <span className="field__label" style={{ padding: "0 4px" }}>Модель iPhone</span>
        <select className="native-select" value={model} onChange={(e) => onChange({ model: e.target.value, ios: ios || data.ios_versions[0] })}>
          <option value="" disabled>
            Выберите модель
          </option>
          {data.models.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </label>
      <label className="field">
        <span className="field__label" style={{ padding: "0 4px" }}>Версия iOS</span>
        <select className="native-select" value={ios} onChange={(e) => onChange({ model: model || data.models[0], ios: e.target.value })}>
          <option value="" disabled>
            Выберите версию
          </option>
          {data.ios_versions.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
      {tooOld && <p className="field__msg field__msg--error">Нужна iOS {minIos} или новее</p>}
    </div>
  );
}
