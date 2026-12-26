import { AlertTriangle, CheckCircle2, Clock3, Info } from "lucide-react";
import { iosSupport, validIosVersion } from "../lib/catalogVersions";
import { formatMinIos } from "../lib/format";
import type { AppStoreVersion } from "../types";

type Props = {
  name: string;
  version: AppStoreVersion;
  deviceIos?: string | null;
  label: string;
  checked: boolean;
  checking: boolean;
  disabled?: boolean;
  onChange: () => void;
};

export default function VersionOption({ name, version, deviceIos, label, checked, checking, disabled, onChange }: Props) {
  const { externalVersionId, isLatest, minIos } = version;
  const supported = iosSupport(deviceIos, minIos);
  const minimum = validIosVersion(minIos) ? formatMinIos(minIos) : null;
  return <label className="sg-version" data-selected={checked} data-disabled={disabled}>
    <input type="radio" name={name} checked={checked} disabled={disabled} onChange={onChange} />
    <span className="sg-version-name">
      <strong>{label}</strong>
      {externalVersionId && !label.includes(externalVersionId) && <span>{externalVersionId}</span>}
      {isLatest && <b>Последняя</b>}
    </span>
    <span className="sg-compatibility" data-fit={supported === null ? "unknown" : supported ? "yes" : "no"}>
      {supported === false ? <><AlertTriangle size={14} aria-hidden />Не запустится · {minimum}</>
        : supported ? <><CheckCircle2 size={14} aria-hidden /><span className="sr-only">Версия iOS подходит.</span>{minimum}</>
        : minimum ?? (checking ? <><Clock3 size={14} aria-hidden />Уточняем iOS…</> : <><Info size={14} aria-hidden />Мин. iOS неизвестна</>)}
    </span>
  </label>;
}
