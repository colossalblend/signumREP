// ЗАГОТОВКА: запросы кодов от покупателей (/seller/2fa).

import { api } from "../../api";
import { Glass, ListRow, TonePill } from "../../components/ui";
import { formatRelative } from "../../lib/format";
import { useAsync, useInterval } from "../../lib/useAsync";
import { Placeholder } from "../shared/Placeholder";

export default function SellerTwoFaPage() {
  const { data, reload } = useAsync((signal) => api.seller.twoFa({ signal }), []);
  useInterval(() => void reload(true), 5000);
  const items = data?.items ?? [];
  return (
    <Placeholder eyebrow="Продажи" title="Коды" subtitle="Покупатель вводит ваш Apple ID и ждёт код с вашего устройства" art="key" heading={items.length ? "Ответ кодом появится здесь" : "Запросов нет"} text="Когда покупатель попросит код, придёт уведомление в бот.">
      {items.length > 0 && (
        <Glass className="list-group" radius="xl" refract={false}>
          {items.map((r) => (
            <ListRow key={r.id} title={r.app_title ?? "Заказ"} subtitle={`${r.buyer_label} · ${r.account_masked} · ${formatRelative(r.created_at)}`} trail={<TonePill tone="warning" live size="sm">Ждёт</TonePill>} />
          ))}
        </Glass>
      )}
    </Placeholder>
  );
}
