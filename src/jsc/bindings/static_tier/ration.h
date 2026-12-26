// clang-format off
// Code needs memory too. But the kernel can read it again, so no limit ends a process for that, and pressure.h takes it for free.
// A server whose garbage has pushed its code out only waits for the disk. It notices that by its own faults, whether or not it can see its limit.
// Then the garbage of both heaps and of malloc gets one ration, and the kernel maps less around each page that is needed.
//
// The ration is halved each time those faults have taken about as long as a collection, and grows with each collection that it brings on.
// So there are few of those for each such wait, whatever its cause is, and none without one.

// A fault maps all that is cached in its window of 64 KB, and the kernel then takes those pages for used. It stops at the ends of the mapping.
struct Windows {
  // A mapping takes about 220 bytes of the kernel's, and a process may have 65530.
  static constexpr u64 MOST_MAPPINGS = 8192;
  struct Window { u32 number; u16 resident; u8 first : 4, last : 4, is_writable : 1, is_cut : 1; };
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
        end = std::min<u64>(to, (from | (SEGMENT - 1)) + 1), all.append({ u32(from / SEGMENT), 0xffff, u8(from % SEGMENT / page), u8((end - 1) % SEGMENT / page), mode[1] == 'w', false });
    }
    fclose(maps);
  }
  // Cuts those to which a page has come back since the last time.
  void cut_busy(void) {
    constexpr u64 IS_FILE = 1ul << 61, IS_PRESENT = 1ul << 63;
    int fd = open("/proc/self/pagemap", O_RDONLY | O_CLOEXEC);
    if (fd < 0) return;
    if (all.isEmpty()) list();
    u64 entries[256], start = ~0ul;
    for (Window& window : all) {
      u64 address = (u64)window.number * SEGMENT, n = address / page;
      if (window.is_cut || mappings >= MOST_MAPPINGS) continue;
      if (u64 wanted = n & -std::size(entries); wanted != start && pread(fd, entries, sizeof entries, 8 * (start = wanted)) != sizeof entries) break;
      u16 resident = 0;
      for (u64 k = window.first; k <= window.last; k++) resident |= !(~entries[n - start + k] & (IS_FILE | IS_PRESENT)) << k;
      if (!(resident & ~std::exchange(window.resident, resident))) continue;
      window.is_cut = true, mappings += SEGMENT / page;
      // Neither advice makes a difference there. All of the code may have the first already: see "map_sparsely".
      for (u64 k = window.first | 1; k <= window.last; k += 2) madvise((P)address + k * page, page, window.is_writable ? MADV_NOHUGEPAGE : MADV_DONTDUMP);
    }
    close(fd);
  }
};

constexpr i64 MOST_RATION = 64 << 20;
// At least so many pages of files have been read in place of others since the last time. The first use of a page adds to those that are resident.
static i64 count_displaced(void) {
  NO_ROOT i64 known_faults, known_pages;
  i64 count = faults(true) - known_faults;
  if (LIKELY(count < 16)) return 0;
  auto [file_bytes, swapped_bytes] = Natives::Memory::pagedBytes();
  i64 pages = file_bytes / getpagesize(), gained = pages - std::exchange(known_pages, pages);
  // A collection would bring back all that is swapped out. And where files have this much room, what is read again is not the code, but a mapped database.
  return known_faults += count, swapped_bytes || !pages || file_bytes > MOST_RATION ? 0 : std::clamp<i64>(count - gained, 0, count);
}
// The least that the process has had since it has last freed all that it could.
NO_ROOT i64 own_after_relief;
// Then it does that again, at the next message or turn.
NO_ROOT B is_over_ration;
OUTLINE void review_ration(void) {
  // A collection of more would be too long a pause.
  constexpr i64 MOST_WORK = 16 << 20;
  NO_ROOT i64 displaced, uncut, cut_at, grown_at;
  NO_ROOT Windows* windows;
  SetForScope error(errno, errno);
  i64 now = Natives::Loop::coarseTime(), count = count_displaced();
  if (!ration && (!count || !Natives::Loop::isHeldByServer())) return;
  if ((uncut += count) >= 64 && now > cut_at + 20) (windows = windows ?: new Windows)->cut_busy(), uncut = 0, cut_at = now;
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
