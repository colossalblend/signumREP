import { LoaderCircle, Wifi } from "lucide-react";
import { useState } from "react";
import { command, errorMessage } from "../lib/tauri";
import type { WifiStatus } from "../types";

const CONSENT =
  "Включить на iPhone подключение по Wi-Fi?\n\n" +
  "Это та же настройка, что «Показывать этот iPhone при подключении к Wi-Fi» в iTunes/Finder. " +
  "Компьютер, которому iPhone уже доверяет, сможет видеть его в той же сети без кабеля — " +
  "так Signum переподпишет приложения, пока телефон лежит на зарядке.\n\n" +
  "iPhone должен быть подключён кабелем и разблокирован. Выключить можно в iTunes/Finder или сбросив доверие на iPhone " +
  "(«Настройки» → «Основные» → «Перенос или сброс» → «Сбросить геонастройки и конфиденциальность»).";

/** Кнопка «Включить подключение по Wi-Fi» с явным согласием. */
export default function WifiSyncButton({
  udid,
  onDone,
  className = "btn-secondary px-2.5 py-1.5 text-[11px]",
}: {
  udid: string;
  onDone?: (status: WifiStatus | null, message: string) => void;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);

  async function enable() {
    if (busy || !window.confirm(CONSENT)) return;
    setBusy(true);
    try {
      const status = await command<WifiStatus>("enable_device_wifi", { input: { udid } });
      onDone?.(
        status,
        status.wifi
          ? "Подключение по Wi-Fi включено — iPhone уже виден по сети."
          : "Подключение по Wi-Fi включено. По сети iPhone появится, когда кабель отключат, а телефон и компьютер будут в одной сети Wi-Fi.",
      );
    } catch (e) {
      onDone?.(null, errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" className={className} disabled={busy} onClick={() => void enable()}>
      {busy ? <LoaderCircle size={13} className="animate-spin" /> : <Wifi size={13} />}
      Включить подключение по Wi-Fi
    </button>
  );
}
