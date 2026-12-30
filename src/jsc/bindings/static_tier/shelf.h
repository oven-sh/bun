// clang-format off
// Long strings that nothing reads leave the heap once that is full. See "A full heap" in DESIGN.md.
//
// Between two jobs, the mover shelves a large cell of text: each string with characters in it becomes a rope, to which the rules of cold.h apply.
// Until one of them is flattened, nothing else has an address in that cell. So any allocation may then evict it, without a collection.
//
// "left" is the cell, or the empty string after that, since an append looks at it. "right" is the position on the shelf. "split" is 0 until then, and the rope need not have its hash.

// The ropes of one cell are neighbors. One that has been flattened leaves a 0.
struct Shelved { u64 rope; P characters; };
static struct {
  Shelved* items;
  u64 length, capacity;
  // Bytes of large cells of text: as the last collection has left them, those of them that can be evicted, and all that ever have been.
  i64 text, evictable, evicted;
  // At the last shelving: the text that it has not got, and the most text so far.
  i64 missed, peak;
  MonotonicTime paid_at;
  B has_been_full;
  std::span<Shelved> all(void) { return { items, length }; }
} shelf;
// As "used" of the first page of a large cell.
constexpr i32 EVICTABLE = 1;

INLINE B has_shelf(void) { return HAS_PARTS && program.moves && program.compresses && program.has_ropes && !is_prebuilding; }
OUTLINE Shelved& place_on_shelf(P s) {
  if (ROPE(s)->right >= shelf.length || shelf.items[ROPE(s)->right].rope != P_R(s)) die("a string is not on the shelf");
  return shelf.items[ROPE(s)->right];
}
INLINE R shelved_cell(R rope) { return !rope || ROPE(R_P(rope))->left == P_R(EMPTY) ? R(0) : ROPE(R_P(rope))->left; }
static P shelved_characters(P s) { return place_on_shelf(s).characters; }
// As "str_matches". A search among many long strings would otherwise bring them all back.
OUTLINE B matches_on_shelf(P s, P part, u64 at) {
  for (P each : { s, part }) if (is_rope(each) && !is_shelved(each)) flatten(each);
  P a = (is_rope(s) ? shelved_characters(s) : DATA(s)) + (at << IS_WIDE(s)), b = is_rope(part) ? shelved_characters(part) : DATA(part);
  if (IS_WIDE(s) == IS_WIDE(part)) return !memcmp(a, b, bytes_of_text(part));
  return IS_WIDE(s) ? std::equal((u16*)a, (u16*)a + LEN(part), (u8*)b) : std::equal((u16*)b, (u16*)b + LEN(part), (u8*)a);
}
// Takes a flat string or a view.
static void put_on_shelf(R rope, P s, R cell) {
  if (shelf.length == shelf.capacity) {
    if (!(shelf.items = (Shelved*)realloc(shelf.items, (shelf.capacity += shelf.capacity + 64) * sizeof(Shelved)))) die("out of memory");
    memset(shelf.items + shelf.length, 0, (shelf.capacity - shelf.length) * sizeof(Shelved));
  }
  *ROPE(R_P(rope)) = Rope { { { STRING_TAG }, LEN(s), 0, EXTRA(s) | VIEW }, cell, shelf.length, 0, 0, SHELVED };
  shelf.items[shelf.length++] = { rope, DATA(s) };
}
static void take_from_shelf(P s) {
  P characters = std::exchange(place_on_shelf(s), {}).characters;
  if (R cell = shelved_cell(P_R(s))) PAGE_OF(cell)->used = 0;
  else {
    P flat = string_apart(LEN(s), IS_WIDE(s));
    memcpy(DATA(flat), characters, bytes_of_text(s)), release_storage(characters, bytes_of_text(s));
    characters = DATA(flat), ROPE(s)->left = P_R(flat);
  }
  point_data(s, characters), ROPE(s)->right = ROPE(s)->kind = 0, note_store(s + 16);
}
INLINE B is_heap_crowded(void) { return state.used_pages * PAGE > (HEAP_END - HEAP) / 4; }
// Only the caller has its address, so it need not wait for the end of the job. The earlier one, if any, may be the same.
OUTLINE P shelve_new_string(P s, P earlier) {
  if (earlier && LEN(earlier) == LEN(s) && is_rope(earlier) && is_shelved(earlier) && matches_on_shelf(earlier, s, 0)) return earlier;
  B is_crowded = is_heap_crowded() || (STRESSING && stress.seed % 2) || (INSPECTS(THE_REST) && shelf.length);
  if (!is_crowded || !has_shelf() || PAGE_OF(s)->size || P_R(s) % PAGE || EXTRA(s) & VIEW) return s;
  P rope = new_cell(sizeof(Rope), true);
  return state.cold_key = 0, put_on_shelf(P_R(rope), s, P_R(s)), PAGE_OF(s)->used = EVICTABLE, rope;
}
// Before any move, which would take those cells for strings like any other. Returns whether there were some.
static B unshelve_cells(void) {
  B has_any = false;
  for (Shelved item : shelf.all()) if (shelved_cell(item.rope)) take_from_shelf(R_P(item.rope)), has_any = true;
  return has_any;
}
// After marking.
static void sweep_shelf(Marker& m) {
  for (Shelved& place : std::span(shelf.items, std::exchange(shelf.length, 0)))
    if (Shelved item = std::exchange(place, {}); !item.rope) continue;
    else if (P s = R_P(item.rope); !m.is_dead(item.rope)) m.pin(item.rope), shelf.items[ROPE(s)->right = shelf.length++] = item;
    else if (!shelved_cell(item.rope)) release_storage(item.characters, bytes_of_text(s));
}
// A request that is refused anyway must leave the strings where they are. Any small cell could take their room, and a read cannot throw.
RARE B would_eviction_help(u64 bytes) {
  for (u64 n = std::max(first_own_page, FIRST_PAGE), run = 0; shelf.length && n < page_limit(); n++) {
    B stays = page_state[n] == USED && (state.pages[n].size || state.pages[state.pages[n].head].used != EVICTABLE);
    if ((run = stays ? 0 : run + PAGE) >= bytes) return true;
  }
  return false;
}
// All of them at once, which leaves the longest runs of pages.
RARE void evict_strings(void) {
  if (is_collecting) return;
  int error = errno;
  auto cell_of = [](u64 n) -> R { return n < shelf.length ? shelved_cell(shelf.items[n].rope) : R(0); };
  for (u64 n = 0; n < shelf.length; n++) {
    R cell = cell_of(n);
    if (!cell || PAGE_OF(cell)->used != EVICTABLE) continue;
    P s = R_P(shelf.items[n].rope);
    // Under a limit, the copy needs the addresses of the cells before it. What is left may stay where it is.
    if (lean.is_on) makes_room_beside_heap(bytes_of_text(s));
    // Routines for text read a chunk too many.
    P copy = (P)calloc(bytes_of_text(s) + 64, 1);
    if (!copy) break;
    Sequence piece { {}, LEN(s), P_R(shelf.items[n].characters), IS_WIDE(s) };
    shelf.items[n].characters = (P)memcpy(copy, DATA(&piece), bytes_of_text(s));
    ROPE(s)->left = P_R(EMPTY), ROPE(s)->split = size_to_keep((P)&piece);
    if (cell_of(n + 1) == cell) continue;
    shelf.evicted += size_of_cell(cell), shelf.has_been_full = true, until_collection = i64_min(until_collection, -1);
    if (INSPECTS(THE_REST)) Fast::inspect_eviction(R_P(cell));
    unfence(R_P(cell)), unmark(cell), free_pages(cell / PAGE, PAGE_OF(cell)->count);
    if (dirty_pages > (64 << 20) / PAGE) purge();
  }
  errno = error;
}
// Shelving takes a full collection. It comes when the other text has grown by half the room that is left, if that is a new peak or takes 1% of the time.
static void plan_shelving(i64 room) {
  i64 exposed = shelf.text - shelf.evictable, step = i64_max((room + shelf.evictable) / 2, 4 << 20);
  is_shelving_due = exposed > (shelf.missed = std::min(shelf.missed, exposed)) + step && (shelf.text + shelf.evicted > shelf.peak + step || MonotonicTime::now() > shelf.paid_at);
}
OUTLINE void shelve_strings(void) {
  auto start = MonotonicTime::now();
  // It must not bring about a move, which would undo it.
  B was_overdue = is_move_overdue;
  unshelve_cells(), collect(FULLY | MOVING | SHELVING), is_move_overdue = was_overdue;
  shelf.missed = shelf.text - shelf.evictable, shelf.peak = std::max(shelf.peak, shelf.text + shelf.evicted);
  shelf.paid_at = start + (MonotonicTime::now() - start) * 100, is_shelving_due = false;
}
