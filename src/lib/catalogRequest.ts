import { invoke } from "@tauri-apps/api/core";

export function catalogRequest<T>(name: string, input: object, signal: AbortSignal) {
  return catalogCommand<T>(name, { input }, signal);
}

export async function catalogCommand<T>(
  name: string, args: Record<string, unknown>, signal?: AbortSignal, onStarted?: () => void,
): Promise<T> {
  signal?.throwIfAborted();
  const requestId = await invoke<string>("begin_catalog_request");
  const cancel = () => {
    void invoke("cancel_catalog_request", { requestId }).catch(error => console.warn("cancel_catalog_request", error));
  };
  if (signal?.aborted) {
    cancel();
    signal.throwIfAborted();
  }
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    const pending = invoke<T>(name, { ...args, requestId });
    onStarted?.();
    const result = await pending;
    signal?.throwIfAborted();
    return result;
  } catch (error) {
    if (!signal?.aborted) cancel(); // IPC argument errors can leave a reservation unclaimed.
    signal?.throwIfAborted();
    throw error;
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}
