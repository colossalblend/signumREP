import type { User } from "../../../api";

export function fullName(u: User): string {
  return [u.first_name, u.last_name].filter(Boolean).join(" ") || `#${u.id}`;
}

export function userHandle(u: User): string {
  return u.username ? `@${u.username}` : `id ${u.id}`;
}
