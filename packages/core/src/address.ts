import type { Address } from './types.ts';

export function normalizeAddress(address: string): string {
  return address.trim().toLowerCase();
}

export function addr(address: string, name = ''): Address {
  return { name: name.trim(), address: normalizeAddress(address) };
}

/** True when `a` is one of the user's own addresses (aliases included). */
export function isSelf(a: Address | string, selfAddresses: ReadonlySet<string>): boolean {
  return selfAddresses.has(normalizeAddress(typeof a === 'string' ? a : a.address));
}

/** Short display name: the first word of the name, else the local part of the address. */
export function shortName(a: Address): string {
  const first = a.name.split(/\s+/)[0];
  if (first) return first;
  return a.address.split('@')[0] ?? a.address;
}

export function displayName(a: Address): string {
  return a.name || a.address;
}

export function initials(a: Address): string {
  const words = (a.name || a.address.split('@')[0] || '').split(/[\s._-]+/).filter(Boolean);
  const letters = words.length >= 2 ? [words[0]![0], words[words.length - 1]![0]] : [(words[0] ?? '?').slice(0, 2)];
  return letters.join('').toUpperCase();
}

/** Stable small integer from a string, used to pick an avatar colour. */
export function hashIndex(value: string, modulo: number): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % modulo;
}

/** Removes duplicates by address, keeping the first occurrence. */
export function uniqueAddresses(list: Address[]): Address[] {
  const seen = new Set<string>();
  return list.filter((a) => (seen.has(a.address) ? false : (seen.add(a.address), true)));
}
