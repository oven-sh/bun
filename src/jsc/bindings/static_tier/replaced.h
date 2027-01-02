// clang-format off
// Members of built-ins that the program has replaced. The system library stands for native code, so it goes on with the originals.
// Its modules from src/js see a replacement as they do in Bun, except of the members that they use by private names such as "$call".
//
// What a read of such a member finds depends on whose code it is in. So no memo has it, and no site or cell is shared by both.

// See "keepOriginal" in runtime/open/replaced.js.
static void dyn_note_replaced(P members, P holder, V name) {
  Key key = key_of(name);
  // The memos of a shared shape are never cleared.
  watch(own_body(holder));
  if (replaced_members = P_R(members); is_atom(key)) clear_bucket(key_hash(key) % BUCKETS);
}
OUTLINE Replaced find_replaced(P start, Key key) {
  Body* members = body_of(R_P(replaced_members));
  i64 n = shape_find(SHAPE(members), key);
  if (n < 0) return {};
  for (P o = start, list = V_P(SLOT(members, n)); o && !(shape_of(o)->flags & EXOTIC); o = R_P(body_of(o)->proto)) {
    for (u32 at = 0; at < LEN(list); at += 3)
      if (ELEMENT(list, at) == P_V(o) && ELEMENT(list, at + 1)) return { o, V_P(ELEMENT(list, at + 1)), (u32)V_i64(ELEMENT(list, at + 2)) };
    if (field_of(o, key) || shape_find(shape_of(o), key) >= 0) break;
  }
  return {};
}
// As "readerOf" in src/parts/lower.ts.
enum ReaderKind { OF_PROGRAM, FOR_NATIVE, OF_BUNS_MODULES };
// As "useByBuiltins" and "isAddedName".
enum { IS_OF_PROTOCOL = 1, IS_UNSEEN_BY_BUILTINS = 2, HAS_PRIVATE_NAME = 4, IS_ADDED_NAME = 8 };
static B wants_original(u32 kind, u32 use) { return kind == FOR_NATIVE || (kind == OF_BUNS_MODULES && use & HAS_PRIVATE_NAME); }
static ReaderKind reader_at(u32 pc) {
  auto borders = library_borders();
  return ReaderKind((std::ranges::lower_bound(borders, pc) - borders.begin()) % 3);
}
// The innermost function that is no built-in, and whether no built-in is above it.
struct Reader { ReaderKind kind; B is_direct, is_builtin; };
OUTLINE Reader find_reader(void) {
  if (is_prebuilding) return {};
  for (u64 depth : { 1, 16 }) {
    u32 place = 0;
    each_call(depth, [&](u32 pc, u64) { place = place ?: is_in_part(pc) ? pc : 0; }, [&](const Evaluation&) { place = place ?: IN_TEXT; });
    if (place) return { place == IN_TEXT ? OF_PROGRAM : reader_at(place), depth == 1, depth > 1 };
  }
  return { OF_PROGRAM, false, true };
}
static B dyn_is_for_library(void) { return find_reader().kind == FOR_NATIVE; }
// "from" has the value for the member of "holder", at that position.
static V read_for_site(P start, Key key, P holder, P from, u32 n, V receiver, Site* site) {
  if (PROPERTIES(shape_of(from))[n].flags & ACCESSOR) return call_getter(SLOT(body_of(from), n), receiver);
  if (site && is_cacheable(start, key)) {
    watch_up_to(start, holder), watch(own_body(from));
    // As for a memo.
    if (Address place = body_of(from)->slots + 8 * n; place < UPPER && !may_be_spelled(body_of(start)))
      answer_site_with(site, { body_of(start)->shape, body_of(start)->proto, 0, (u32)place, key });
  }
  return SLOT(body_of(from), n);
}
// Or a hole, to read it like any other.
OUTLINE V get_replaced(P start, Key key, V receiver, Site* site) {
  auto [holder, original, use] = find_replaced(start, key);
  if (!holder) return HOLE;
  auto [kind, is_direct, is_builtin] = find_reader();
  // With no site, the key is one that a built-in was given.
  B is_internal = site && is_builtin && use & IS_UNSEEN_BY_BUILTINS;
  P from = is_internal || (wants_original(kind, use) && (is_direct || use & IS_OF_PROTOCOL)) ? original : holder;
  i64 n = find_own(from, key);
  return n < 0 ? HOLE : read_for_site(start, key, holder, from, n, receiver, is_direct || is_internal ? site : 0);
}

// Names that the program has added to Object.prototype. Most native code inherits none of those, neither in its options nor in its own records.
// So the files of the library that src/frames.ts lists read and store as if they were not there. No memo has these either.
OUTLINE B is_added_name(Key key) {
  Body* members = body_of(R_P(replaced_members));
  i64 n = shape_find(SHAPE(members), key);
  if (n < 0) return false;
  P list = V_P(SLOT(members, n));
  for (u32 at = 0; at < LEN(list); at += 3) if (V_i64(ELEMENT(list, at + 2)) & IS_ADDED_NAME) return true;
  return false;
}
OUTLINE B ignores_added_names(void) {
  u32 place = 0, flags = 0;
  B is_by_module = false;
  auto visit = [&](u32 pc, u64) {
    if (place || !is_in_part(pc)) return;
    if (reader_at(pc) == OF_BUNS_MODULES) is_by_module = true;
    else place = pc;
  };
  for (u64 depth : { 1, 8 }) if (!place && !is_prebuilding && (depth == 1 || is_by_module)) each_call(depth, visit, [&](const Evaluation&) { place = place ?: IN_TEXT; });
  if (place && place != IN_TEXT && reader_at(place) == FOR_NATIVE) each_frame(place, [&](const Frame& f) { flags = f.flags; });
  // Bun's JavaScript does inherit, unless the top level of a module has called it.
  return flags & IGNORES_ADDED_NAMES && !(is_by_module && flags & OF_SYSTEM);
}
OUTLINE V get_added(P start, Key key, u32 n, V receiver, Site* site) {
  P holder = R_P(REALM->object);
  if (auto [kind, is_direct, is_builtin] = find_reader(); kind != OF_PROGRAM || is_builtin) {
    if (receiver != P_V(holder) && ignores_added_names()) return 0;
    // Files that differ in this share their sites.
    site = 0;
  }
  return read_for_site(start, key, holder, holder, n, receiver, site);
}
OUTLINE void fill_replaced_cell(BuiltinCell* cell, P holder) {
  Replaced replaced = find_replaced(holder, cell->key);
  if (replaced.holder != holder) return;
  P from = wants_original(cell->reader, replaced.use) ? replaced.original : holder;
  if (i64 n = shape_find(shape_of(from), cell->key); n >= 0 && !(PROPERTIES(shape_of(from))[n].flags & ACCESSOR))
    STORED(cell) = +SLOT(body_of(from), n), cell->next = std::exchange(builtin_cells, P_R((P)cell));
}
