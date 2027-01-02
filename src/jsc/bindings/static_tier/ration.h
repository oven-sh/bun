// clang-format off
// Code needs memory too. But the kernel can read it again, so no limit ends a process for that, and pressure.h takes it for free.
// A server whose garbage has pushed its code out only waits for the disk. It notices that by its own faults, whether or not it can see its limit.
// Then the garbage of both heaps and of malloc gets one ration, and the kernel maps less around each page that is needed.
//
// The ration is halved each time those faults have taken about as long as a collection, and grows with each collection that it brings on.
// So there are few of those for each such wait, whatever its cause is, and none without one.

// A fault maps all that is cached in its window of 64 KB, and the kernel then takes those pages for used. It stops at the ends of the mapping.
// But so does reading ahead in code. Where there is room, code that has been evicted takes twice as long to come back once its windows are cut.
struct Windows {
  // A mapping takes about 220 bytes of the kernel's, and a process may have 65530.
  static constexpr u64 MOST_MAPPINGS = 8192;
  struct Window { u32 number; u16 resident; u8 first : 4, last : 4, is_writable : 1, is_busy : 1, is_cut : 1; };
  WTF::Vector<Window> all;
  u64 page = getpagesize(), mappings = 0;

  // Those of the executable. Other files have higher addresses.
  void list(void) {
    FILE* maps = page < SEGMENT ? fopen("/proc/self/maps", "re") : nullptr;
    if (!maps) return;
    char line[128];
    for (B is_whole = true; fgets(line, sizeof line, maps);) {
      if (!std::exchange(is_whole, !!strchr(line, '\n'))) continue;
      char* at;
      u64 from = strtoul(line, &at, 16), to = strtoul(at + 1, &at, 16);
      if (to > 1ul << 32) break;
      // As in " r-xp 00001000 fe:00 1234".
      char *mode = at + 1, *device = strchr(mode + 5, ' ') + 1, *inode = strchr(device, ' ') + 1;
      if (mode[3] != 'p' || *inode == '0') continue;
      for (u64 end; from < to; from = end)
        end = std::min<u64>(to, (from | (SEGMENT - 1)) + 1), all.append({ u32(from / SEGMENT), 0xffff, u8(from % SEGMENT / page), u8((end - 1) % SEGMENT / page), mode[1] == 'w', false, false });
    }
    fclose(maps);
  }
  // Those to which a page has come back since the last time.
  void find_busy(void) {
    constexpr u64 IS_FILE = 1ul << 61, IS_PRESENT = 1ul << 63;
    int fd = open("/proc/self/pagemap", O_RDONLY | O_CLOEXEC);
    if (fd < 0) return;
    if (all.isEmpty()) list();
    u64 entries[256], start = ~0ul;
    for (Window& window : all) {
      u64 n = (u64)window.number * SEGMENT / page;
      if (window.is_busy || mappings >= MOST_MAPPINGS) continue;
      if (u64 wanted = n & -std::size(entries); wanted != start && pread(fd, entries, sizeof entries, 8 * (start = wanted)) != sizeof entries) break;
      u16 resident = 0;
      for (u64 k = window.first; k <= window.last; k++) resident |= !(~entries[n - start + k] & (IS_FILE | IS_PRESENT)) << k;
      window.is_busy = !!(resident & ~std::exchange(window.resident, resident));
    }
    close(fd);
  }
  // For good: a server that has needed this would stall again if they were joined.
  void cut_busy(void) {
    for (Window& window : all) {
      u64 address = (u64)window.number * SEGMENT;
      if (!window.is_busy || window.is_cut || mappings >= MOST_MAPPINGS) continue;
      window.is_cut = true, mappings += SEGMENT / page;
      // Neither advice makes a difference there. All of the code may have the first already: see "map_sparsely".
      for (u64 k = window.first | 1; k <= window.last; k += 2) madvise((P)address + k * page, page, window.is_writable ? MADV_NOHUGEPAGE : MADV_DONTDUMP);
    }
  }
};

constexpr i64 MOST_RATION = 64 << 20;
// When there have last been faults to count, and how many pages of files were resident then.
NO_ROOT i64 paged_at, resident_pages;
// At least so many pages of files have been read in place of others since the last time. The first use of a page adds to those that are resident.
static i64 count_displaced(i64 now) {
  NO_ROOT i64 known_faults;
  i64 count = faults(true) - known_faults;
  if (LIKELY(count < 16)) return 0;
  paged_at = now;
  auto [file_bytes, swapped_bytes] = Natives::Memory::pagedBytes();
  i64 pages = file_bytes / getpagesize(), gained = pages - std::exchange(resident_pages, pages);
  // A collection would bring back all that is swapped out. And where files have this much room, what is read again is not the code, but a mapped database.
  return known_faults += count, swapped_bytes || !pages || file_bytes > MOST_RATION ? 0 : std::clamp<i64>(count - gained, 0, count);
}
// A spell of paging lasts until there have been hardly any faults for so many milliseconds, so waiting for a slow disk does not end it.
constexpr i64 END_OF_SPELL = 500;
NO_ROOT i64 displaced_in_spell;
// One eviction shows no lack of room, however much it takes. Nothing is cut until a spell has cost about as many reads as bringing the code back by page would.
static void review_windows(i64 now, i64 count) {
  NO_ROOT i64 unseen, seen_at;
  NO_ROOT Windows* windows;
  if (!count && now >= paged_at + END_OF_SPELL) displaced_in_spell = unseen = 0;
  if (!count) return;
  // The pages of the first count may have gone long before they were missed.
  if (displaced_in_spell) unseen += count;
  displaced_in_spell += count;
  if (unseen < 64 || now <= seen_at + 20) return;
  (windows = windows ?: new Windows)->find_busy(), unseen = 0, seen_at = now;
  if (windows->mappings || displaced_in_spell > resident_pages / 2) windows->cut_busy();
}
// For an event loop that is about to wait for so many milliseconds. Returns how many it may.
INLINE f64 until_end_of_spell(f64 wait) { return UNLIKELY(displaced_in_spell) ? std::min<f64>(wait, END_OF_SPELL) : wait; }
// The least that the process has had since it has last freed all that it could.
NO_ROOT i64 own_after_relief;
// Then it does that again, at the next message or turn.
NO_ROOT B is_over_ration;
OUTLINE void review_ration(void) {
  // A collection of more would be too long a pause.
  constexpr i64 MOST_WORK = 16 << 20;
  NO_ROOT i64 displaced, grown_at;
  SetForScope error(errno, errno);
  i64 now = Natives::Loop::coarseTime(), count = count_displaced(now);
  if (count && !ration && !Natives::Loop::isHeldByServer()) count = 0;
  if (review_windows(now, count); !ration && !count) return;
  i64 work = work_of_both(), own = Natives::Memory::ownBytes();
  if (work > MOST_WORK) return (void)(ration = displaced = 0);
  if ((displaced += count) >= 64 + (work >> 15)) {
    if (!ration) own_after_relief = 0;
    ration = i64_max(i64_min(ration ?: own, own / 2) / 2, 512 << 10), displaced = 0, grown_at = now;
  }
  // The limit may have been raised, or a neighbor have gone.
  for (; ration && now > grown_at + 1000; grown_at += 1000) if ((ration += ration / 8) > MOST_RATION) ration = 0;
  if (!ration || is_over_ration || own <= (own_after_relief = i64_min(own_after_relief, own)) + ration) return;
  if (getenv("BUN_STATIC_STATS")) dprintf(2, "making room for code\n");
  own_after_relief = own, ration += ration / 8, is_over_ration = true, is_precaution = false, is_engine_pressed = is_connected();
}
// Once for each tick of the clock. Not in malloc.
INLINE void watch_paging(void) {
  NO_ROOT u64 reviewed_at;
  if (!Natives::Memory::hasServed || has_finished || STRESSING) return;
  if (u64 now = Natives::Loop::coarseTime(); UNLIKELY(std::exchange(reviewed_at, now) != now)) review_ration();
}
