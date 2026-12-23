import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { PurchaseHistoryApp } from "../types";
import "./historyViewport.css";

type Anchor = { id: string; offset: number };
const gap = 8;
const page = 10;
const overscan = 5;

async function positionKey(account: string) {
  const bytes = new TextEncoder().encode(account.trim().toLowerCase());
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return `signum.history.position.v1:${Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("")}`;
}

function readPosition(key: string): Anchor | null {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? "null");
    if (typeof data?.id === "string" && data.id && Number.isFinite(data.offset) && data.offset >= 0) return data;
  } catch { /* Хранилище недоступно или запись повреждена. */ }
  return null;
}

interface Props {
  account: string;
  rows: PurchaseHistoryApp[];
  paused: boolean;
  children: (item: PurchaseHistoryApp) => ReactNode;
}

export default function HistoryViewport({ account, rows, paused, children }: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const sample = useRef<HTMLDivElement>(null);
  const [stride, setStride] = useState(0);
  const [first, setFirst] = useState(0);
  const [focused, setFocused] = useState<number | null>(null);
  const [key, setKey] = useState("");
  const anchor = useRef<Anchor | null>(null);
  const lastTop = useRef(0);
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const start = Math.max(0, Math.min(rows.length - 1, first - overscan));
  const end = Math.min(rows.length, first + page + overscan + 1);

  useLayoutEffect(() => {
    const node = sample.current;
    if (!node) return;
    if (!stride) setStride(node.getBoundingClientRect().height + gap);
    const observer = new ResizeObserver(([entry]) => setStride(entry.contentRect.height + gap));
    observer.observe(node);
    return () => observer.disconnect();
  }, [start, rows, stride]);

  useLayoutEffect(() => {
    if (!account) return;
    let active = true;
    void positionKey(account).then(value => {
      if (!active) return;
      anchor.current ??= readPosition(value);
      setKey(value);
    }).catch(() => { /* Без Web Crypto позиция остаётся только в памяти. */ });
    return () => { active = false; };
  }, [account]);

  function flush() {
    window.clearTimeout(timer.current);
    if (!key || !dirty.current || !anchor.current) return;
    try {
      localStorage.setItem(key, JSON.stringify(anchor.current));
      dirty.current = false;
    } catch { /* Недоступное хранилище не блокирует прокрутку. */ }
  }

  useLayoutEffect(() => {
    if (dirty.current) flush();
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [key]);

  useLayoutEffect(() => {
    if (!stride) return;
    const node = viewport.current!;
    const saved = anchor.current;
    const index = saved ? rows.findIndex(item => item.adamId === saved.id) : -1;
    // В первой порции может не быть сохранённой строки. Не затираем её при обрезке списка.
    if (saved && index >= 0) node.scrollTop = index * stride + Math.min(saved.offset, stride - 1);
    lastTop.current = node.scrollTop;
    setFirst(Math.floor(node.scrollTop / stride));
  }, [stride, rows, key]);

  const indices: number[] = [];
  if (focused !== null && focused < start) indices.push(focused);
  for (let i = start; i < end; i++) indices.push(i);
  if (focused !== null && focused < rows.length && focused >= end) indices.push(focused);

  return (
    <div ref={viewport} role="region" aria-label="Список покупок" tabIndex={0}
      className="history-viewport rounded-xl focus-visible:outline focus-visible:outline-brand-400"
      style={{ maxHeight: stride ? `min(${stride * page - gap}px, 68dvh)` : "68dvh" }}
      onScroll={event => {
        const top = Math.max(0, event.currentTarget.scrollTop);
        if (!stride || top === lastTop.current) return;
        lastTop.current = top;
        const index = Math.min(rows.length - 1, Math.floor(top / stride));
        setFirst(index);
        if (!account || paused || !rows[index]?.adamId) return;
        anchor.current = { id: rows[index].adamId, offset: top - index * stride };
        dirty.current = true;
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(flush, 150);
      }}>
      <div className="relative" style={{ height: stride ? rows.length * stride - gap : undefined }}>
        {indices.map(i => (
          <div key={rows[i].adamId} ref={i === start ? sample : undefined}
            className="absolute inset-x-0" style={{ top: i * stride }}
            onFocusCapture={() => setFocused(i)} onBlurCapture={() => setFocused(null)}>
            {children(rows[i])}
          </div>
        ))}
      </div>
    </div>
  );
}
