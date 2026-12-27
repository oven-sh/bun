// What a coroutine saves has a key for each register, and so a type of its own. In a dynamic frame, keys that are never saved at once share a slot.

import type { Key } from "../snapshot";

const owners = new WeakMap<Key[], Map<Key, Key>>();

/** Takes the keys of a frame, and the suspensions that save each of those that may share. The keys of the first suspension own their slots. */
export function shareSlots(keys: Key[], suspensions: Map<Key, Set<number>>) {
  const [slots, shared] = [new Map<Key, Set<number>>(), new Map<Key, Key>()];
  for (const [key, own] of suspensions) {
    const [owner = key, others = own] = slots.entries().find(([, others]) => others.isDisjointFrom(own)) ?? [];
    slots.set(owner, others.union(own));
    shared.set(key, owner);
  }
  owners.set(keys, shared);
}
export const ownersAmong = (keys: Key[]) =>
  owners.has(keys) ? keys.filter(key => ownerOfSlot(keys, key) === key) : keys;
export const ownerOfSlot = (keys: Key[], key: Key) => owners.get(keys)?.get(key) ?? key;
