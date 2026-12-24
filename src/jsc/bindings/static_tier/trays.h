// clang-format off
// In a closed program whose heap fills much of its memory, records with the same keys share those. See "Trays" in DESIGN.md.

constexpr u32 MAX_TRAY = 128;
// From some keys, or none, to those and one more. Anyone may have chosen them, so a step has to be earned.
struct TrayStep { R from, to; u16 hash, uses; };
constexpr u32 TRAY_STEPS = 2048, TRAY_WAYS = 4;
// This is storage of the heap, so it keeps its tables of keys.
static TrayStep* tray_steps;
NO_ROOT B makes_trays;

// Takes keys that lack this one. Null if they are not to be shared.
static Table* keys_after(Table* from, Key key) {
  u32 count = from ? from->length : 0, hash = (entry_hash(key) + P_R((P)from)) * 0x9e3779b1;
  if (UNLIKELY(!tray_steps)) tray_steps = (TrayStep*)memset(alloc(TRAY_STEPS * sizeof(TrayStep)), 0, TRAY_STEPS * sizeof(TrayStep));
  TrayStep *ways = tray_steps + (hash >> 16) % (TRAY_STEPS / TRAY_WAYS) * TRAY_WAYS, *step = ways;
  while (step->from != P_R((P)from) || step->hash != (u16)hash)
    if (++step == ways + TRAY_WAYS) {
      step = std::ranges::min_element(ways, step, {}, &TrayStep::uses);
      if (step->uses > 1) return step->uses--, nullptr;
      return *step = { P_R((P)from), 0, (u16)hash, 1 }, note_store(step), nullptr;
    }
  step->uses += step->uses < 64;
  if (Table* to = (Table*)R_P(step->to)) return same_key(to->entries[count].key, key) ? to : nullptr;
  if (step->uses < (STRESSING ? 2 : 8) || count == MAX_TRAY || key == GIVEN_PROTOTYPE || (key_on_heap(key) && LEN(R_P(key)) > 256)) return nullptr;
  Table* to = (Table*)alloc(sizeof(Table) + (count + 1) * sizeof(Entry));
  *to = Table { count + 1, count + 1, 0, (from ? from->seen : 0) | key_bit(key) };
  if (from) memcpy(to->entries, from->entries, count * sizeof(Entry));
  to->entries[count] = Entry { key, HOLE }, note_stores(to, sizeof(Table) + (count + 1) * sizeof(Entry));
  return step->to = P_R((P)to), note_store(&step->to), to;
}
INLINE u64 size_of_tray(u64 count) { return sizeof(Tray) + 8 * count; }
// A store reads all of what would be the header of a table.
INLINE Tray* new_tray(u64 count) { return (Tray*)alloc(std::max<u64>(size_of_tray(count), sizeof(Table))); }
INLINE void set_in_tray(Tray* tray, u64 n, V value) { tray->values[n] = value, note_card((P)tray + size_of_tray(n)); }
INLINE void set_tray(TableRef* ref, Tray* tray, Table* keys) { tray->length = 0, tray->keys = P_R((P)keys), note_card((P)tray + 4), note_store(ref), ref->table = P_R((P)tray); }
// Makes it a table like any other, with room for one more.
OUTLINE void end_tray(TableRef* ref) {
  Table *tray = TABLE(ref), *keys = keys_of(tray), *t = (Table*)alloc(sizeof(Table) + (keys->length + 1) * sizeof(Entry));
  *t = Table { 0, keys->length + 1, 0, keys->seen };
  each_in_table(tray, [&](Key key, V value) { t->entries[t->length++] = Entry { key, value }; });
  dealloc((P)tray), note_store(ref), ref->table = P_R((P)t);
}
// For the names of a match.
OUTLINE B make_tray(TableRef* ref) {
  Table *t = TABLE(ref), *keys = nullptr;
  EACH_ENTRY(e, t) if (e->key & 1 || !(keys = keys_after(keys, e->key))) return false;
  if (!keys || keys->length != t->length) return false;
  Tray* tray = new_tray(t->length);
  for (u32 n = 0; n < t->length; n++) set_in_tray(tray, n, t->entries[n].value);
  return table_dealloc(t), set_tray(ref, tray, keys), true;
}
// The object has a tray, or no table yet.
OUTLINE u32 tray_set(TableRef* ref, Key key, u32 hint, V value) {
  Tray* tray = (Tray*)TABLE(ref);
  // As in "table_new".
  if (!tray && UNLIKELY(until_collection < 0)) collect(AMID_OBJECT);
  Table* keys = tray ? (Table*)R_P(tray->keys) : nullptr;
  u64 count = tray ? keys->length : 0;
  if (Entry* e = table_find(keys, key)) return set_in_tray(tray, state.table_hints[hint] = e - keys->entries, value), 0;
  if (!(keys = keys_after(keys, key))) return tray ? end_tray(ref) : void(), table_set_any(ref, key, hint, value);
  if (!tray || FENCING || PAGE_OF(tray)->size < size_of_tray(count + 1)) {
    Tray* old = std::exchange(tray, new_tray(count + 1));
    if (old) copy_bytes((P)tray, (P)old, size_of_tray(count)), dealloc((P)old);
  }
  return set_in_tray(tray, state.table_hints[hint] = count, value), set_tray(ref, tray, keys), 0;
}
OUTLINE void tray_delete(TableRef* ref, Key key) {
  Tray* tray = (Tray*)TABLE(ref);
  Table *keys = (Table*)R_P(tray->keys), *rest = nullptr;
  Entry* gone = table_find(keys, key);
  if (!gone) return;
  EACH_ENTRY(e, keys) if (e != gone && !(rest = keys_after(rest, e->key))) break;
  if (!rest) return end_tray(ref), table_delete(ref, key);
  for (u64 n = gone - keys->entries; n < rest->length; n++) set_in_tray(tray, n, tray->values[n + 1]);
  tray->values[rest->length] = 0, set_tray(ref, tray, rest);
}
OUTLINE u32 set_first_entry(P o, Key key, V value) { return (DESCRIPTION(o)->is_record ? tray_set : table_set_any)(table_ref(o), key, 0, value); }
INLINE u32 set_entry(P o, TableRef* ref, Key key, V value) { return !ref->table && UNLIKELY(makes_trays) ? set_first_entry(o, key, value) : table_set(ref, key, 0, value); }
