// clang-format off
// If a part of a huge page is given back, the kernel only unmaps it. It is gone from the RSS, but stays taken until the kernel runs short and splits the page.
// And if the heap comes back for it, it gets other memory on top of that. Advice that one of the remaining pages is "cold" has the kernel split it at once.
//
// That takes a quarter of a millisecond, and is wasted if the rest is about to go too. So it comes later, for a few pages at a time.

// The pages of a huge one that have been given back. Any other is still a part of it, unless the heap had small ones there anyway.
struct Splinters {
  static constexpr u64 SIZE = 4096, COUNT = HUGE_PAGE / SIZE, LEAST = 64 << 10;
  u64 start;
  std::bitset<COUNT> are_gone;
  // All have come back since. It is left alone until more go.
  B is_filled;

  u64 bytes(void) { return is_filled ? 0 : are_gone.count() * SIZE; }
  // The anonymous pages that are this process's alone, or else those that it shares, like the kernel's page of zeros. None if the kernel does not tell.
  NEVER_INLINE std::bitset<COUNT> find_present(int pagemap, B are_own) {
    constexpr u64 IS_OWN = 1ul << 56, IS_FILE = 1ul << 61, IS_PRESENT = 1ul << 63;
    u64 entries[COUNT];
    std::bitset<COUNT> found;
    if (pread(pagemap, entries, sizeof entries, start / SIZE * 8) == sizeof entries)
      for (u64 n = 0; n < COUNT; n++) found[n] = (entries[n] & (IS_OWN | IS_FILE | IS_PRESENT)) == (IS_PRESENT | (are_own ? IS_OWN : 0));
    // They are on the program's stack, where they could pass for references.
    memset(entries, 0, sizeof entries);
    asm volatile("" : : "r"(entries) : "memory");
    return found;
  }
  void split(int pagemap) {
    constexpr int IS_COLD = 20;
    auto are_own = find_present(pagemap, true), remain = are_own & ~are_gone;
    // The kernel may have joined them again, and the advice would also split a whole one.
    if ((is_filled = are_own.all()) || remain.none()) return;
    u64 first = 0, last = COUNT - 1;
    while (!remain[first]) first++;
    while (!remain[last]) last--;
    // One may have been replaced unnoted. The other takes no time if the page is split by then.
    for (u64 n : { first, last }) madvise((P)start + n * SIZE, SIZE, IS_COLD);
    // Since Linux 6.12, that also frees the pages that only have zeros, though they are in use. Under a limit, their room would pass for free until
    // the program writes to them again, which nothing checks. So they are taken back.
    auto are_lost = are_own & find_present(pagemap, false);
    for (u64 n = 0, from = 0; n <= COUNT; n++) {
      if (n < COUNT && are_lost[n]) continue;
      if (from < n) madvise((P)start + from * SIZE, (n - from) * SIZE, POPULATE_WRITE);
      from = n + 1;
    }
  }
};
// Only the first so many are noted at a time.
LARGE_TABLE(Splinters, splinters, 2048);
NO_ROOT u32 splintered;
// Then those with small holes make way.
INLINE B has_many_splinters(void) { return splintered > std::size(splinters) / 2; }
// Or 0, if none is worth it.
NO_ROOT MonotonicTime split_due;
NO_ROOT B splits_for_rest;
// Of the event loop, since the last slice. An idle one only wakes for the next.
NO_ROOT u64 turns_since_split;

// Also for pages that another mapping has replaced. With larger pages, the heap seldom has huge ones. See "delay_of_huge_pages".
OUTLINE void note_splinters(u64 from, u64 to) {
  if (!program.splits || is_prebuilding || getpagesize() != Splinters::SIZE) return;
  // They are in the order of their addresses.
  Splinters* it = std::ranges::lower_bound(splinters, splinters + splintered, from & -HUGE_PAGE, {}, &Splinters::start);
  for (u64 start = from & -HUGE_PAGE; start < to; start += HUGE_PAGE) {
    u64 first = (std::max(from, start) - start) / Splinters::SIZE, end = std::min(to - start, HUGE_PAGE) / Splinters::SIZE;
    if (it == splinters + splintered || it->start != start) {
      if (end - first == Splinters::COUNT || splintered == std::size(splinters)) continue;
      std::copy_backward(it, splinters + splintered, splinters + splintered + 1), splintered++, *it = { start, {}, false };
    }
    it->are_gone |= ~std::bitset<Splinters::COUNT>() >> (Splinters::COUNT - (end - first)) << first, it->is_filled = false;
    if (!split_due && (it->bytes() >= Splinters::LEAST || has_many_splinters())) split_due = MonotonicTime::now() + 100_ms;
    it->are_gone.all() ? std::copy(it + 1, splinters + splintered--, it) : it++;
  }
}
// Of a huge page that a new one has replaced.
INLINE void forget_splinters(u64 start) { note_splinters(start, start + HUGE_PAGE); }
// As MADV_DONTNEED, for where there may be huge pages.
static int release_pages(P at, u64 size) { return madvise(at, size, MADV_DONTNEED) ?: (note_splinters((u64)at, (u64)at + size), 0); }

// See pressure.h.
static B leaves_splits_to_kernel(void);
// A short slice: those first that free the most, and only if that is at least so many bytes.
OUTLINE void split_huge_pages(u64 least) {
  constexpr Seconds SLICE = 400_us;
  SetForScope keeps(errno, +errno);
  if (leaves_splits_to_kernel()) return split_due = {}, (void)(splits_for_rest = false);
  auto start = MonotonicTime::now();
  Seconds took;
  u64 least_kept = has_many_splinters() ? Splinters::LEAST : 0;
  for (u64 bytes = HUGE_PAGE / 2; bytes >= least && took < SLICE; bytes /= 4)
    for (Splinters& it : std::span(splinters, std::exchange(splintered, 0))) {
      if (took < SLICE && it.bytes() >= bytes) {
        if (int pagemap = open("/proc/self/pagemap", O_RDONLY | O_CLOEXEC); pagemap >= 0) it.split(pagemap), close(pagemap);
        if (took = MonotonicTime::now() - start; !it.is_filled) continue;
      }
      if (!least_kept || it.bytes() >= least_kept) splinters[splintered++] = it;
    }
  // It gets 0.1% of the time. A rest has waited long enough to pay for what it leaves, as long as that delays nothing. Much longer slices have been kept from running.
  B is_idle = std::exchange(turns_since_split, 0) <= 2;
  split_due = start + std::max(std::min(took, 5 * SLICE) * (splits_for_rest && is_idle ? 100 : 1000), 50_ms);
  if (took < SLICE && least == Splinters::LEAST) split_due = {}, splits_for_rest = false;
}
// After a collection. A small hole is likely to be filled and joined again.
INLINE void split_if_due(MonotonicTime now) { if (UNLIKELY(split_due) && now >= split_due && !has_finished) splits_for_rest = false, split_huge_pages(4 * Splinters::LEAST); }
// See rest.h.
static f64 until_split(f64 wait);
