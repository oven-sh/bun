// clang-format off
// For --with refreezing.
//
// A cold string that has been expanded is mostly read once, as when a program goes through all of its history. So it keeps its parcel for a while,
// and the next collection makes it a rope again. Its characters then die young, and need not be compressed anew.
//
// That may happen amid a job. As in owners.h, whatever has the address of the characters has marked their cell, is a root that has the string, or is a job.
// Whatever gets the string from the heap again has to flatten it again.

class Refreezer {
  // Nothing else may have given it other characters, or have taken its cell.
  static B is_intact(const Thawed& t) {
    P s = R_P(t.string);
    return TAG(s) == STRING_TAG && is_compressed(s) && OWNER(s) == t.flat && DATA(s) == R_P(t.flat) + 16 && LEN(s) == LEN(R_P(t.flat));
  }
  static void keep_if_thawed(Marker& m, Address cell) {
    auto all = thawed.all();
    if (cell < all.front().string || cell > all.back().string) return;
    if (auto t = std::ranges::lower_bound(all, cell, {}, &Thawed::string); t->string == cell) m.set(t->flat);
  }
  static void keep_borrowed(Marker& m) {
    std::ranges::sort(thawed.all(), {}, &Thawed::string);
    for (Address cell : m.pinned) keep_if_thawed(m, cell);
    each_stretch_of_roots(m, [](Marker& m, P at, P end) UNSANITIZED { for (; at < end; at += 4) keep_if_thawed(m, UNTYPED(u32, at)); });
    for (V v : state.pair) keep_if_thawed(m, v);
    Natives::Loop::eachTextOfJobs([&](const void* text) {
      if (Address cell = m.cell_at((Address)text); cell && std::ranges::contains(thawed.all(), cell, &Thawed::flat)) m.set(cell);
    });
  }
  // Once the program has run for far longer than the expansions have taken, what is cold now starts afresh.
  static void forget_thaws(Marker& m) {
    thawed.paid_at = 0;
    for (u64 n = first_own() / PAGE; n < page_top; n++)
      if (Page& page = state.pages[n]; page_state[n] == USED && page.bin == BINS + bin_of(sizeof(Rope)))
        for (Address at = n * PAGE; at < n * PAGE + page.carved; at += page.size)
          if (P s = R_P(at); !m.is_dead(at) && TAG(s) == STRING_TAG && is_rope(s) && ROPE(s)->kind == COMPRESSED && !m.is_unfinished(at)) cold_uses(s).thaws = 0;
  }

public:
  // Once the stack has been searched, and before any cell is read.
  static void before_marking(Marker& m) {
    if (m.reason & MOVING || !can_refreeze()) thawed.length = 0;
    thawed.length -= std::ranges::remove_if(thawed.all(), std::not_fn(is_intact)).size();
    // Foreign code that calls malloc may have the address of any characters.
    if (!thawed.length || is_in_malloc) return;
    keep_borrowed(m);
    // Until the marks are final, it refers to neither its characters nor its parcel.
    for (Thawed& t : thawed.all())
      if (Rope& rope = *ROPE(R_P(t.string)); m.is_dead(t.flat)) rope.head.data_word = 0, rope.left = 0, rope.right = 0;
  }
  [[gnu::noinline]] static void after_marking(Marker& m) {
    for (Thawed t : std::span(thawed.items, std::exchange(thawed.length, 0))) {
      // Even if it is dead, since a stale word may still find it.
      if (Rope& rope = *ROPE(R_P(t.string)); is_rope(&rope)) rope.left = t.left, rope.right = t.right, note_store((P)&rope.left);
      if (m.is_dead(t.string)) continue;
      if (m.is_dead(t.flat)) {
        m.set(t.left), m.set(t.right);
        if (cold_uses(R_P(t.string)).thaws == 1) note_freed_text(bytes_of_text(R_P(t.string)));
        continue;
      }
      // Its slices keep the characters anyway. Once a full collection has not given them copies, the parcel is of no more use.
      B is_sliced = is_rope(R_P(t.string));
      if (is_sliced) view_all_of(R_P(t.string), R_P(t.flat));
      if (!is_sliced || m.is_young()) m.set(t.left), m.set(t.right), thawed.items[thawed.length++] = t;
    }
    if (thawed.cost) thawed.paid_at = std::max(thawed.paid_at, thread_time()) + 400 * std::exchange(thawed.cost, 0) / 1e6;
    if (m.is_young() || is_in_malloc) return;
    if (!thawed.length) free(std::exchange(thawed.items, nullptr)), thawed.capacity = 0;
    if (thawed.paid_at && can_refreeze() && (STRESSING || thread_time() > thawed.paid_at)) forget_thaws(m);
  }
};
OUTLINE void refreeze_strings(Marker& m) { Refreezer::before_marking(m); }
