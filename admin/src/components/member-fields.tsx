'use client';

import { useState } from 'react';
import { PERMISSIONS, ROLES, type Permission } from '@/lib/permissions';
import { inputClass } from './form';

/** Role picker with the sections it gives. Picking a role fills the boxes; changing a box makes it Custom. */
export function MemberFields({ role: startRole = 'moderator', permissions: start }: { role?: string; permissions?: string[] }) {
  const [role, setRole] = useState(startRole);
  const [picked, setPicked] = useState<Set<string>>(new Set(start ?? ROLES[startRole]?.permissions ?? []));
  return (
    <>
      <label className="block text-sm font-medium text-ink">
        Role
        <select
          name="role"
          value={role}
          onChange={(event) => {
            const next = event.target.value;
            setRole(next);
            if (next !== 'custom') setPicked(new Set(ROLES[next]?.permissions ?? []));
          }}
          className={inputClass}
        >
          {Object.entries(ROLES).map(([key, value]) => (
            <option key={key} value={key}>
              {value.label}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="mt-4">
        <legend className="text-sm font-medium text-ink">Sections they can open</legend>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {PERMISSIONS.map((item) => (
            <label key={item.key} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm text-ink-soft hover:bg-paper">
              <input
                type="checkbox"
                name="permissions"
                value={item.key}
                checked={picked.has(item.key)}
                onChange={(event) => {
                  const next = new Set(picked);
                  if (event.target.checked) next.add(item.key as Permission);
                  else next.delete(item.key);
                  setPicked(next);
                  setRole('custom');
                }}
                className="size-4 accent-[var(--accent)]"
              />
              {item.label}
            </label>
          ))}
        </div>
      </fieldset>
    </>
  );
}
