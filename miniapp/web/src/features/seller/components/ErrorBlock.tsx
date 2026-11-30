// Ошибка загрузки: иллюстрация, текст сервера и «Повторить».

import { RotateCw } from "lucide-react";
import { EmptyState, GlassButton } from "../../../components/ui";
import { errorMessage } from "../../../api";

export function ErrorBlock({ error, onRetry, compact }: { error: unknown; onRetry: () => void; compact?: boolean }) {
  return (
    <EmptyState
      art="error"
      compact={compact}
      title="Не получилось загрузить"
      text={errorMessage(error)}
      action={
        <GlassButton variant="glass" icon={<RotateCw />} onClick={onRetry}>
          Повторить
        </GlassButton>
      }
    />
  );
}
