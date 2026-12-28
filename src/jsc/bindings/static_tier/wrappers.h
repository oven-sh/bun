// clang-format off
// The engine's objects for those of the program, by id. The table does not keep them: see "forget_unmarked".

struct Wrapper {
  // Null from when the engine has collected it until the program has heard of that.
  JSObject* object;
  i32 id;
  u32 next;
  union { u32 weight, word_of_bytes; };
  // It is new until it has been looked up. Only joint.h sets "is_tied", for a moment. For "was_heir", see Heirs.
  u32 round : 28, is_new : 1, is_tied : 1, was_heir : 1;
  // For a buffer whose wrapper is yet to be made. The object is then its borrower, and it has the bytes in place of a weight. See borrowers.h.
  u32 is_put_off : 1;
  static constexpr u32 ROUNDS = 1 << 28;
};

// An entry moves when another is added or removed.
struct Wrappers {
  WTF::Vector<Wrapper> all;
  // Of chains whose links count from 1.
  WTF::Vector<u32> heads { 0 };
  // The ids of those that may be young, and how many of them a collection has looked at.
  WTF::Vector<i32> young;
  u64 tried = 0;

  u64 size(void) { return all.size(); }
  // Ids that follow each other mostly share a line of the cache.
  u32& head_of(u32 id) { return heads[(id + (id / 16 * 0x9e3779b97f4a7c15 >> 32)) & (heads.size() - 1)]; }
  Wrapper* find(i32 id) {
    for (u32 at = head_of(id); at--; at = all[at].next) if (all[at].id == id) return &all[at];
    return nullptr;
  }
  u32& link_to(Wrapper& entry) {
    u32* link = &head_of(entry.id);
    while (&all[*link - 1] != &entry) link = &all[*link - 1].next;
    return *link;
  }
  [[gnu::noinline]] void rehash(void) {
    heads.clear(), heads.fill(0, std::bit_ceil(size() + 1));
    for (u32 n = 0; Wrapper& entry : all) entry.next = std::exchange(head_of(entry.id), ++n);
  }
  Wrapper& ensure(i32 id) {
    if (Wrapper* known = find(id)) return *known;
    if (UNLIKELY(size() >= heads.size())) rehash();
    all.append({ nullptr, id, head_of(id), { 0 }, 0, false, false, false, false });
    return head_of(id) = size(), all.last();
  }
  void remove(Wrapper& entry) {
    link_to(entry) = entry.next;
    if (&entry != &all.last()) link_to(all.last()) = &entry - all.begin() + 1, entry = all.last();
    all.removeLast();
    if (UNLIKELY(heads.size() > 8 * size() + (1 << 15))) all.shrinkCapacity(2 * size()), rehash();
  }
  // Those whose object a collection of the engine may take. One that has survived a collection is old.
  void each_at_stake(B is_full, auto visit) {
    if (!is_full) for (i32 id : young.subspan(tried)) if (Wrapper* entry = find(id); entry && entry->object) visit(*entry);
    for (u64 n = 0; is_full && n < size(); n++)
      if (__builtin_prefetch(all[std::min(n + 8, size() - 1)].object); all[n].object) visit(all[n]);
  }
  // As a collection of the engine ends.
  void forget_unmarked(JSC::Heap& heap, B is_full) {
    each_at_stake(is_full, [&](Wrapper& entry) { if (!heap.isMarked(entry.object)) entry.object = nullptr; });
    tried = young.size();
  }
};
