import { Pencil } from "lucide-react";
import { useRef, useState } from "react";
import flags from "../lib/marketFlags.json";
import { profileName, saveProfileName, useAppleProfiles } from "../lib/appleAccounts";

const colors = ["#166459", "#3755a2", "#94441e", "#8e375a", "#604699", "#23627e"];
const countries = new Intl.DisplayNames("ru", { type: "region" });

export function AppleAvatar({ email, large = false }: { email: string; large?: boolean }) {
  const { accounts } = useAppleProfiles();
  const iso2 = accounts.find(profile => profile.email === email)?.iso2;
  const index = flags.indexOf(iso2 || "");
  const name = profileName(email) || email.split("@")[0];
  const words = name.match(/[\p{L}\p{N}]+/gu) || [];
  const first = words[0] || "?";
  const last = words[words.length - 1];
  const initials = [...first][0] + (words.length > 1 && last ? [...last][0] : "");
  let hash = 2166136261;
  for (const char of email.toLowerCase()) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return <span className={`relative grid shrink-0 place-items-center rounded-full font-semibold ${large ? "h-12 w-12 text-base" : "h-8 w-8 text-xs"}`}
    style={{ backgroundColor: colors[(hash >>> 12) % colors.length], color: "white" }}>
    <span aria-hidden>{[...initials.toUpperCase()].slice(0, 2).join("")}</span>
    {index >= 0 && iso2 && <span role="img" title={`Регион магазина: ${countries.of(iso2)}`} aria-label={`Регион магазина: ${countries.of(iso2)}`}
      className="absolute -bottom-0.5 -right-1 h-3 w-4 rounded-sm ring-1 ring-[var(--surface-dialog)]"
      style={{ backgroundImage: "url(/flags/markets.png)", backgroundSize: "192px 180px", backgroundPosition: `${-(index % 12) * 16}px ${-Math.floor(index / 12) * 12}px` }} />}
  </span>;
}

export function AppleName({ email, disabled }: { email: string; disabled: boolean }) {
  useAppleProfiles();
  const name = profileName(email);
  const [draft, setDraft] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const edit = useRef<HTMLButtonElement>(null);
  function close() {
    setDraft(null);
    setFailed(false);
    requestAnimationFrame(() => edit.current?.focus());
  }
  function save(value: string) {
    if (saveProfileName(email, value)) close();
    else setFailed(true);
  }
  if (draft !== null) return <form className="space-y-2 text-xs font-normal text-theme" onSubmit={event => {
    event.preventDefault();
    if (!disabled) save(draft);
  }} onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}>
    <label className="block break-all">Название на этом устройстве · {email}
      <input className="field mt-1 px-2 py-1" autoFocus autoComplete="off" maxLength={48} value={draft} disabled={disabled}
        onChange={event => setDraft(event.target.value)} />
    </label>
    <div className="flex flex-wrap gap-1">
      <button className="btn-primary px-2 py-1 text-xs" disabled={disabled || draft.trim() === name}>Сохранить</button>
      {name && <button className="btn-secondary px-2 py-1 text-xs" type="button" disabled={disabled} onClick={() => save("")}>Очистить</button>}
      <button className="btn-secondary px-2 py-1 text-xs" type="button" onClick={close}>Отмена</button>
    </div>
    {failed && <p role="alert">Не удалось записать название. Проверьте доступ к локальному хранилищу.</p>}
  </form>;
  return <>
    <div className="flex items-center gap-1 text-theme">
      <bdi className="truncate" title={name || email}>{name || email}</bdi>
      <button ref={edit} type="button" title="Изменить название" aria-label={`Изменить название ${email}`} disabled={disabled}
        className="rounded-control shrink-0 p-1 text-muted hover:bg-brand-400/10 hover:text-theme focus-visible:ring-2 focus-visible:ring-brand-400 active:opacity-70 disabled:opacity-50"
        onClick={() => setDraft(name)}><Pencil size={14} /></button>
    </div>
    {name && <div className="truncate text-xs font-normal text-muted" title={email}>{email}</div>}
  </>;
}
