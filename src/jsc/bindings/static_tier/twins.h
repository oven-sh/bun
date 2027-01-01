// clang-format off
// Where a copy of one of the engine's strings would take much of the memory that is left, both heaps have the same pages. See "Twins" in DESIGN.md.

struct Twins {
  // Each splits two mappings, and a process only gets so many.
  static constexpr u64 MOST = 4096, MOST_MAPPINGS = 1 << 15, STEP = 2 << 20;
  // The characters in the cell are as far into a page as the engine's. Whole pages are shared, from "head" on.
  struct Twin {
    String text;
    P cell, data;
    u64 head, size, earlier_forks;
    P theirs(void) const { return characters_of(text); }
  };
  // By the engine's address, and that by the first page of the cell.
  std::map<P, Twin> all;
  HashMap<u32, P> addresses;
  // Freeing one may run the code of an addon, so that waits for the engine's stack.
  WTF::Vector<String> spent;
  B is_refused = false;
  u64 attempts = 0, mappings = 0;
  // A child may have the same pages.
  static inline std::atomic<u64> forks;

  static P map(P at, u64 size, int sharing) { return (P)mmap(at, size, PROT_READ | PROT_WRITE, sharing | MAP_ANONYMOUS | MAP_NORESERVE | (at ? MAP_FIXED : 0), -1, 0); }
  static B make_blank(P at, u64 size) { return map(at, size, MAP_PRIVATE) == at && (madvise(at, size, MADV_NOHUGEPAGE), true); }
  // An old kernel leaves one where it has failed to replace a mapping.
  static B has_gap(P at, u64 size) { return madvise(at, size, MADV_NORMAL) && errno == ENOMEM; }
  // Each step leaves the engine's characters as they are, since another thread may be reading them.
  static B replace(P at, P pages, u64 moved, u64 size) {
    if (mremap(pages, moved, size, MREMAP_MAYMOVE | MREMAP_FIXED, at) == at) return true;
    if (has_gap(at, size)) make_blank(at, size) ? (void)memcpy(at, pages, size) : die("out of memory");
    return false;
  }
  // Those that a twin has split do not always join again.
  static u64 count_mappings(void) {
    char lines[4096];
    int file = open("/proc/self/maps", O_RDONLY | O_CLOEXEC);
    u64 count = 0;
    for (ssize_t size; (size = read(file, lines, sizeof lines)) > 0;) count += std::count(lines, lines + size, '\n');
    return file < 0 ? MOST_MAPPINGS : (close(file), count);
  }
  // A sandbox may lack some of this.
  Twins() {
    u64 page = getpagesize();
    P trial = map(0, 2 * page, MAP_SHARED);
    is_refused = trial == MAP_FAILED || mremap(trial, 0, page, MREMAP_MAYMOVE | MREMAP_FIXED, trial + page) != trial + page || (*(volatile char*)trial = 1, !((volatile char*)trial)[page]);
    if (trial != MAP_FAILED) munmap(trial, 2 * page);
    pthread_atfork([] { forks++; }, nullptr, nullptr);
  }
  // The last one that has any of these bytes.
  Twin* at(P from, u64 bytes) {
    auto next = all.lower_bound(from + bytes);
    return next != all.begin() && (--next)->first + next->second.text.sizeInBytes() > from ? &next->second : nullptr;
  }
  P add(const String& text) {
    P theirs = characters_of(text);
    u64 bytes = text.sizeInBytes(), page = STRESSING && stress.seed % 4 == 3 ? MAX_SYSTEM_PAGE : getpagesize(), wide = !text.is8Bit(), length = text.length() + (page >> wide);
    if (Twin* twin = at(theirs, bytes)) {
      B is_part = theirs >= twin->theirs() && theirs + bytes <= twin->theirs() + twin->text.sizeInBytes() && text.is8Bit() == twin->text.is8Bit();
      return is_part && PAGE_OF(twin->cell)->used != EVICTABLE ? str_view(twin->cell, twin->data + (theirs - twin->theirs()), text.length()) : 0;
    }
    // Other memory could be that of a file.
    if (is_refused || all.size() >= MOST || length >= TOO_LONG || bytes < 2 * page || (u64)theirs & wide || !mi_is_in_heap_region(theirs) || !keeps_characters(text)) return 0;
    if (++attempts % 2048 == 0) mappings = count_mappings();
    if (mappings >= MOST_MAPPINGS) return 0;
    u64 head = -(u64)theirs % page, size = (bytes - head) & -page;
    P cell = long_string(length, wide), data = DATA(cell) + ((u64)theirs - (u64)DATA(cell)) % page;
    memset(DATA(cell), 0, page), memset(DATA(cell) + bytes, 0, page);
    // In place. Under a limit, room was only made for the cell.
    if (map(data + head, size, MAP_SHARED) == MAP_FAILED) {
      if (has_gap(data + head, size) && !make_blank(data + head, size)) die("out of memory");
      return str_view(cell, (P)memcpy(data, theirs, bytes), text.length());
    }
    note_splinters((u64)data + head, (u64)data + head + size);
    memcpy(data, theirs, head), memcpy(data + head + size, theirs + head + size, bytes - head - size);
    // A step that fails has made a copy.
    for (u64 n = head, count; (count = std::min(STEP, head + size - n)); n += count) memcpy(data + n, theirs + n, count), replace(theirs + n, data + n, 0, count);
    all.emplace(theirs, Twin { text, cell, data, head, size, forks }), addresses.add((u64)cell / PAGE, theirs), Natives::Memory::sharedBytes += size;
    return str_view(cell, data, text.length());
  }
  // The allocator gets back memory like that which it gave.
  void remove(P address) {
    auto [text, cell, data, head, size, earlier_forks] = std::move(all.extract(address).mapped());
    P theirs = address + head, ours = data + head;
    u64 done = is_last_owner(text) && make_blank(theirs, size) ? size : 0;
    // A limit may only leave addresses for a part at a time.
    u64 most = lean.is_on && !done ? std::max(still_allowed().addresses / 2 & -STEP, STEP) : size;
    for (u64 from = done; done == from && from < size; from += most) {
      u64 end = std::min(from + most, size);
      P pages = map(0, end - from, MAP_PRIVATE);
      if (pages == MAP_FAILED) break;
      for (u64 count; (count = std::min(STEP, end - done)) && replace(theirs + done, (P)memcpy(pages, ours + done, count), count, count); done += count, pages += count)
        if (forks == earlier_forks) madvise(ours + done, count, MADV_REMOVE);
      if (done < end) munmap(pages, end - done);
    }
    if (!make_blank(ours, size) && (munmap(ours, size), !make_blank(ours, size))) die("out of memory");
    Natives::Memory::sharedBytes -= done;
    // Without mappings to spare, it never gets them back.
    if (done < size) text.impl()->ref();
    // In malloc, this thread may have a lock of the table of atoms. Another owner may yet make it one and let go of it, on any thread.
    // With assertions, it may have that of the table of views too, which freeing any string takes.
    else if ((is_in_malloc && (CHECK_STRINGVIEW_LIFETIME || !text.impl()->hasOneRef())) || text.impl()->isExternal() || text.impl()->isSubString() || text.impl()->isAtom()) spent.append(WTF::move(text));
  }
};
RARE void free_spent_texts(void) { std::exchange(twins->spent, {}); }
// It does not collect. Null if the string is to be copied.
RARE P twin_of(const String& text) {
  if (waiting_frame = 0; ASAN_ENABLED || FENCING) return 0;
  SetForScope error(errno, errno);
  if (twins && (u64)__builtin_frame_address(0) >= HEAP) free_spent_texts();
  return (twins = twins ?: new Twins)->add(text);
}
// Takes the first page of a cell that is freed.
RARE void end_twin(u64 page) {
  SetForScope error(errno, errno);
  if (P address = twins->addresses.take(page)) twins->remove(address);
}
