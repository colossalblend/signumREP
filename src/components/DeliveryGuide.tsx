import { Camera, Check, CloudDownload, Smartphone, Wifi } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";

export function DeliverySteps({ store = false, complete = false, receiving = false }) {
  const steps = store ? [
    [Camera, "Наведите камеру iPhone на код"],
    [Smartphone, "Коснитесь ссылки и сверьте название в App Store"],
    [CloudDownload, "Нажмите «Загрузить» или значок облака и подтвердите установку"],
  ] as const : [
    [Wifi, "Подключите iPhone и компьютер к одной доверенной сети Wi-Fi"],
    [Camera, "Отсканируйте код камерой iPhone и откройте ссылку в Safari"],
    [CloudDownload, complete ? "Передача завершена. Проверьте «Файлы» → «Загрузки»" : "Нажмите «Скачать файл IPA» и оставьте Signum открытым"],
  ] as const;
  return <ol className="mt-4 grid gap-2 text-left text-xs leading-5 text-theme">
    {steps.map(([Icon, text], i) => <li key={i} className="signum-enter flex items-center gap-3" style={{ animationDelay: `${i * 55}ms` }}>
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-brand-500/10 text-brand-400">
        {complete || (receiving && i < 2) ? <Check size={16} /> : <Icon size={16} />}
      </span>
      <span>{i + 1}. {text}</span>
    </li>)}
  </ol>;
}

export function StoreCode({ id, back, close }: { id: string; back: () => void; close: () => void }) {
  const [image, setImage] = useState("");
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    void QRCode.toDataURL(`https://apps.apple.com/app/id${id}`, { width: 400, margin: 4 })
      .then(data => { if (active) setImage(data); }, () => { if (active) setError(true); });
    return () => { active = false; };
  }, [id]);
  return <section className="signum-enter text-center">
    <h2 className="text-lg font-bold">Установка из App Store</h2>
    <p className="mt-1 text-xs text-muted">Без кабеля · Apple ID на iPhone</p>
    {error ? <p role="alert">Не удалось создать QR-код</p> : <div className="mx-auto mt-4 grid h-48 w-48 place-items-center overflow-hidden rounded-xl bg-white">
      {image && <img alt={`Открыть App Store, ID ${id}`} src={image} />}
    </div>}
    <DeliverySteps store />
    <p className="mt-4 rounded-xl bg-brand-500/10 p-3 text-left text-xs leading-5 text-muted">Apple предложит доступную версию для вашего региона. Для конкретной версии или удалённого приложения вернитесь к установке через Signum.</p>
    <div className="mt-4 flex gap-2"><button className="btn-secondary flex-1" onClick={back}>Назад</button><button className="btn-primary flex-1" onClick={close}>Закрыть</button></div>
  </section>;
}
