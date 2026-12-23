// clang-format off
// Where a copy of one of the engine's strings would take much of the memory that is left, both heaps have the same pages. See "Twins" in DESIGN.md.

struct Twins {
  // Each splits two mappings, and a process only gets so many.
  static constexpr u64 MOST = 4096, STEP = 2 << 20;
  // The characters in the cell are as far into a page as the engine's. Whole pages are shared, from "head" on.
  struct Twin {
    String text;
    P cell, data;
    u64 head, size;
    P theirs(void) const { return characters_of(text); }
  };
  // By the engine's address, and that by the first page of the cell.
  std::map<P, Twin> all;
  HashMap<u32, P> addresses;
  // Freeing one may run the code of an addon, so that waits for the engine's stack.
  WTF::Vector<String> spent;
  B is_refused = false;

  static P map(P at, u64 size, int sharing) { return (P)mmap(at, size, PROT_READ | PROT_WRITE, sharing | MAP_ANONYMOUS | MAP_NORESERVE | (at ? MAP_FIXED : 0), -1, 0); }
  static void make_blank(P at, u64 size) {
    if (map(at, size, MAP_PRIVATE) != at) die("out of memory");
    madvise(at, size, MADV_NOHUGEPAGE);
  }
  // Each step leaves the engine's characters as they are, since another thread may be reading them.
  static void replace(P at, P pages, u64 moved, u64 size) { if (mremap(pages, moved, size, MREMAP_MAYMOVE | MREMAP_FIXED, at) != at) die("out of memory"); }
  // A sandbox may lack some of this.
  Twins() {
    u64 page = getpagesize();
    P trial = map(0, 2 * page, MAP_SHARED);
    is_refused = trial == MAP_FAILED || mremap(trial, 0, page, MREMAP_MAYMOVE | MREMAP_FIXED, trial + page) != trial + page || (*(volatile char*)trial = 1, !((volatile char*)trial)[page]);
    if (trial != MAP_FAILED) munmap(trial, 2 * page);
  }
  // The last one that has any of these bytes.
  Twin* at(P from, u64 bytes) {
    auto next = all.lower_bound(from + bytes);
    return next != all.begin() && (--next)->first + next->second.text.sizeInBytes() > from ? &next->second : nullptr;
  }
  P add(const String& text) {
    P theirs = characters_of(text);
    u64 bytes = text.sizeInBytes(), page = getpagesize(), wide = !text.is8Bit(), length = text.length() + (page >> wide);
    if (Twin* twin = at(theirs, bytes)) {
      B is_part = theirs >= twin->theirs() && theirs + bytes <= twin->theirs() + twin->text.sizeInBytes() && text.is8Bit() == twin->text.is8Bit();
      return is_part && PAGE_OF(twin->cell)->used != EVICTABLE ? str_view(twin->cell, twin->data + (theirs - twin->theirs()), text.length()) : 0;
    }
    // Other memory could be that of a file.
    if (is_refused || all.size() >= MOST || length >= MAX_LENGTH || (u64)theirs & wide || !mi_is_in_heap_region(theirs)) return 0;
    u64 head = -(u64)theirs % page, size = (bytes - head) & -page;
    P pages = map(0, size, MAP_SHARED);
    if (pages == MAP_FAILED) return 0;
    P cell = long_string(length, wide), data = DATA(cell) + ((u64)theirs - (u64)DATA(cell)) % page;
    memset(DATA(cell), 0, page), memset(DATA(cell) + bytes, 0, page), replace(data + head, pages, size, size);
    memcpy(data, theirs, head), memcpy(data + head + size, theirs + head + size, bytes - head - size);
    for (u64 n = head, count; (count = std::min(STEP, head + size - n)); n += count) memcpy(data + n, theirs + n, count), replace(theirs + n, data + n, 0, count);
    all.emplace(theirs, Twin { text, cell, data, head, size }), addresses.add((u64)cell / PAGE, theirs), Natives::Memory::sharedBytes += size;
    return str_view(cell, data, text.length());
  }
  // The allocator gets back memory like that which it gave.
  void remove(P address) {
    auto [text, cell, data, head, size] = std::move(all.extract(address).mapped());
    P theirs = address + head, ours = data + head;
    if (is_last_owner(text)) make_blank(theirs, size);
    else {
      P pages = map(0, size, MAP_PRIVATE);
      if (pages == MAP_FAILED) die("out of memory");
      for (u64 n = 0, count; (count = std::min(STEP, size - n)); n += count) memcpy(pages + n, ours + n, count), replace(theirs + n, pages + n, count, count), madvise(ours + n, count, MADV_REMOVE);
    }
    make_blank(ours, size), Natives::Memory::sharedBytes -= size;
    if (text.impl()->isExternal() || text.impl()->isSubString()) spent.append(WTF::move(text));
  }
};
RARE void free_spent_texts(void) { std::exchange(twins->spent, {}); }
// It does not collect. Null if the string is to be copied.
RARE P twin_of(const String& text) {
  if (ASAN_ENABLED || FENCING || program.inspects) return 0;
  SetForScope error(errno, errno);
  if (twins && (u64)__builtin_frame_address(0) >= HEAP) free_spent_texts();
  return (twins = twins ?: new Twins)->add(text);
}
// Takes the first page of a cell that is freed.
RARE void end_twin(u64 page) {
  SetForScope error(errno, errno);
  if (P address = twins->addresses.take(page)) twins->remove(address);
}
