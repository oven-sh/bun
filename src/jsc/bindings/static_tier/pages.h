// clang-format off
// A large program with a profile decides itself what is read of its executable. For a few bytes, the kernel would read 128 KB or more,
// keep those, and map 64 KB of them. So it reads single pages, except for what the profile says that a run is going to need.
// Linux 6.18 always reads ahead in code, whatever the advice.

constexpr u64 HUGE_PAGE = 2 << 20;
// Older headers lack these kinds of advice, and older kernels refuse them.
constexpr int POPULATE_READ = 22, POPULATE_WRITE = 23, COLLAPSE = 25;
// Where a page has 16 or 64 KB, a huge one really has 32 or 512 MB. Advice for memory in use stays right, since only whole ones follow it.
// But the open end of the heap gets them later by so much, which may be never.
static u64 delay_of_huge_pages(void) { return 8 * ((u64)getpagesize() / 8 * getpagesize() - HUGE_PAGE); }

static void advise_pages(u64 from, u64 to, int advice) {
  if (from < to) from &= -(u64)getpagesize(), madvise((P)from, to - from, advice);
}

static u64 faults(B are_major) {
  rusage usage {};
  return getrusage(RUSAGE_SELF, &usage), usage.ru_majflt + (are_major ? 0 : usage.ru_minflt);
}
static struct { std::atomic<bool> is_cold, knows_whole_runs; B began_cold; u64 folio; std::pair<u64, u64> huge_code; int watcher = -1; MonotonicTime review_at; } paging;

// A fault also maps what is cached around its page: 64 KB, and from Linux 6.18 on all of its folio, which is 2 MB in a file that was written in large pieces.
// Those pages take no more memory for that, but count as the process's. This tries how many they are.
static u64 size_of_folios(const char* path, u64 offset) {
  int fd = open(path, O_RDONLY | O_CLOEXEC);
  auto* bytes = (volatile char*)(lseek(fd, 0, SEEK_END) > (i64)(offset | (HUGE_PAGE - 1)) ? mmap(0, HUGE_PAGE, PROT_READ, MAP_PRIVATE, fd, offset & -HUGE_PAGE) : MAP_FAILED);
  if (close(fd); bytes == MAP_FAILED) return 0;
  madvise((P)bytes, HUGE_PAGE, MADV_RANDOM), bytes[0];
  u64 size = 2 * SEGMENT;
  for (u64 before = faults(false); size < HUGE_PAGE && (bytes[size], faults(false) == before);) size *= 2;
  return munmap((P)bytes, HUGE_PAGE), size > 2 * SEGMENT ? size : 0;
}
// For --map-by-page. The kernel maps nothing around a page where a userfaultfd watches for writes.
// This one protects no page and has no reader, so it never holds up a fault. It takes Linux 6.7, and a seccomp filter might kill for the attempt.
static int open_watcher(void) {
  constexpr int USER_MODE_ONLY = 1, WP_ASYNC = 1 << 15;
  int fd = prctl(PR_GET_SECCOMP) ? -1 : syscall(SYS_userfaultfd, O_CLOEXEC | O_NONBLOCK | USER_MODE_ONLY);
  uffdio_api api { UFFD_API, WP_ASYNC, 0 };
  if (fd < 0) return -1;
  // Out of the way of the standard streams, which may be closed.
  int kept = ioctl(fd, UFFDIO_API, &api) ? -1 : fcntl(fd, F_DUPFD_CLOEXEC, 63);
  return close(fd), kept;
}
// Into mappings of that size, by an advice that makes no difference to a file.
static void cut(u64 from, u64 to, u64 size, u64 shift) {
  for (u64 at = (from & -size) + shift; at < to; at += 2 * size) advise_pages(std::max(at, from), std::min(at + size, to), MADV_NOHUGEPAGE);
}
// A folio is only mapped whole if it fits in a mapping, and the kernel reads no code past the end of one.
static void map_sparsely(u64 from, u64 to, u64 code_per_read = 0) {
  u64 page = getpagesize();
  if (from &= -page, to = (to + page - 1) & -page; from >= to) return;
  uffdio_register range { { from, to - from }, UFFDIO_REGISTER_MODE_WP, 0 };
  B is_watched = paging.watcher >= 0 && !ioctl(paging.watcher, UFFDIO_REGISTER, &range);
  if (paging.is_cold && code_per_read) cut(from, to, std::max(code_per_read, page), 0);
  // With a rehearsal, that is still to come. It would cut nothing if all of it had the advice.
  else if (paging.began_cold && code_per_read) return;
  else if (is_watched) advise_pages(from, to, MADV_NOHUGEPAGE);
  else if (paging.folio) cut(from, to, paging.folio, std::max<u64>(SEGMENT / 2, page));
}
// See src/segments.ts.
constexpr u32 SEGMENT_OF_IMAGE = 0x6fb00003;
static void plan_segments(B reads_by_page = true) {
  dl_iterate_phdr([](dl_phdr_info* bun, size_t, void* reads_by_page) {
    for (u64 end = ~0ul; auto& segment : std::span(bun->dlpi_phdr, bun->dlpi_phnum)) {
      u64 from = bun->dlpi_addr + segment.p_vaddr, to = from + segment.p_filesz;
      if (segment.p_type == SEGMENT_OF_IMAGE) end = segment.p_vaddr;
      if (segment.p_type != PT_LOAD || segment.p_vaddr >= end) continue;
      if (segment.p_flags == PF_R && reads_by_page) advise_pages(from, to, MADV_RANDOM);
      if (to - from > 2 * SEGMENT) map_sparsely(from, to, segment.p_flags & PF_X ? SEGMENT : 0);
    }
    return 1;
  }, (void*)(u64)reads_by_page);
}
// Before Bun has started up. "offset" is that of the image. What is done for a file that is not cached takes long, so ahead.h may do it later.
static void plan_reads_of_bun(const char* path, u64 offset, B maps_by_page, B is_put_off) {
  // Some folios may have been evicted, and what takes their place is single pages.
  for (u64 quarters = 4; quarters && !paging.folio; quarters--) paging.folio = size_of_folios(path, offset / 4 * quarters);
  paging.began_cold = !paging.folio && faults(true), paging.is_cold = paging.began_cold && !is_put_off;
  if (maps_by_page) paging.watcher = open_watcher();
  plan_segments();
}
// Nothing waits for it. One call is only sure to read 128 KB.
// The profile only tells which data the code of its runs names. Much of that is never touched, which a rehearsal of whole runs knows.
static void read_soon(u64 from, u64 to) {
  for (; paging.is_cold && !paging.knows_whole_runs && from < to; from += 64 << 10) advise_pages(from, std::min(to, from + (64 << 10)), MADV_WILLNEED);
}
// Huge pages of code are much cheaper to map, if the file system has them. Without MADV_RANDOM, the kernel reads one more than it needs.
// Returns what those cover.
static std::pair<u64, u64> read_at_once(u64 from, u64 to) {
  u64 first = (from + HUGE_PAGE * 3 / 4) & -HUGE_PAGE, last = (to + HUGE_PAGE / 4) & -HUGE_PAGE;
  if (first >= last || madvise((P)first, last - first, MADV_HUGEPAGE)) return read_soon(from, to), std::pair(0, 0);
  advise_pages(first, last, MADV_RANDOM), read_soon(from, first), read_soon(last, to);
  return paging.huge_code = { first, last };
}
// Before anything has touched the image. The list is from src/parts/link.ts.
static void plan_reads(void) {
  u64 kept = (u64)notes + program.notes_size;
  advise_pages(IMAGE, IMAGE + program.data_size, MADV_RANDOM);
  advise_pages(HEAP, HEAP + program.heap_size, MADV_RANDOM);
  advise_pages(SHAPES, end_of_mapped_shapes(), MADV_RANDOM), read_soon(SHAPES, end_of_mapped_shapes());
  advise_pages((u64)notes, kept + program.prebuilt_size, MADV_RANDOM);
  struct Read { u32 from, to; enum { SOON, AT_ONCE, BY_PAGE } how; };
  u64 code = CODE;
  for (const Read* read = (Read*)(u64)program.reads; read->from; read++)
    if (read->how == Read::BY_PAGE) advise_pages(read->from, read->to, MADV_RANDOM);
    else if (read->how == Read::SOON) read_soon(read->from, read->to);
    else if (auto [first, end] = read_at_once(read->from, read->to); first < end) map_sparsely(std::exchange(code, end), first, SEGMENT / 2);
  map_sparsely(code, CODE + program.code_size, SEGMENT / 2);
  map_sparsely(IMAGE, IMAGE + program.data_size);
  map_sparsely(HEAP, HEAP + program.heap_size), map_sparsely(SHAPES, end_of_mapped_shapes());
  map_sparsely((u64)notes, kept + program.prebuilt_size);
  read_soon(kept, kept + program.prebuilt_size);
}

// When it reclaims, the kernel does not count uses through a mapping that is read by page. So the hottest pages go each time that the cache turns over.
// If that keeps happening, the reads are left to the kernel. It shows in pages that only this touches.
RARE void review_reads(MonotonicTime now) {
  static u64 known_faults;
  static B has_touched;
  static MonotonicTime lost_at;
  SetForScope keeps(errno, +errno);
  if (!std::exchange(paging.review_at, now + 250_ms)) return (void)(known_faults = faults(true));
  if (faults(true) < known_faults + 32) return;
  using Ranges = WTF::Vector<std::pair<u64, u64>, 16>;
  Ranges ranges { { (u64)notes, program.notes_size } };
  dl_iterate_phdr([](dl_phdr_info* bun, size_t, void* ranges) {
    for (auto& segment : std::span(bun->dlpi_phdr, bun->dlpi_phnum))
      if (segment.p_type == SEGMENT_OF_IMAGE) break;
      else if (segment.p_type == PT_LOAD && segment.p_flags == PF_R) ((Ranges*)ranges)->append({ bun->dlpi_addr + segment.p_vaddr, segment.p_filesz });
    return 1;
  }, &ranges);
  rusage before {}, after {};
  getrusage(RUSAGE_THREAD, &before);
  for (auto [start, size] : ranges) if (start == (u64)notes || size > 2 * HUGE_PAGE) can_read((start + size / 2) & -8);
  getrusage(RUSAGE_THREAD, &after), known_faults = faults(true);
  if (!std::exchange(has_touched, true) || after.ru_majflt == before.ru_majflt) return;
  if (auto last = std::exchange(lost_at, now); !last || now > last + 60_s) return;
  ranges.appendList({ std::pair<u64, u64>(IMAGE, program.data_size), std::pair<u64, u64>(CODE, program.code_size), std::pair<u64, u64>(HEAP, program.heap_size) });
  for (auto [start, size] : ranges) advise_pages(start, start + size, MADV_NORMAL);
  advise_pages(SHAPES, end_of_mapped_shapes(), MADV_NORMAL);
  paging.review_at = MonotonicTime::infinity();
}
INLINE void review_reads_if_due(void) {
  if (program.reads) if (auto now = MonotonicTime::now(); UNLIKELY(now > paging.review_at)) review_reads(now);
}

// The kernel would align the mapping with the file. This way a folio of 2 MB lies across two page tables, and is never mapped whole.
static void* map_askew(int fd, u64 offset, u64 size) {
  P room = (P)(size < HUGE_PAGE ? MAP_FAILED : mmap(0, size + HUGE_PAGE, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0));
  if (room == MAP_FAILED) return mmap(0, size, PROT_READ, MAP_PRIVATE, fd, offset);
  return mmap(room + (offset + SEGMENT - (u64)room) % HUGE_PAGE, size, PROT_READ, MAP_PRIVATE | MAP_FIXED, fd, offset);
}
// Of what the system has loaded, or 0.
static u64 offset_in_file(const void* address) {
  u64 found = (u64)address;
  dl_iterate_phdr([](dl_phdr_info* executable, size_t, void* found) {
    u64 at = std::exchange(*(u64*)found, 0) - executable->dlpi_addr;
    for (auto& segment : std::span(executable->dlpi_phdr, executable->dlpi_phnum))
      if (segment.p_type == PT_LOAD && at - segment.p_vaddr < segment.p_filesz) *(u64*)found = segment.p_offset + at - segment.p_vaddr;
    return 1;
  }, &found);
  return found;
}
// For --map-by-page in a program that leaves its reads to the kernel.
static void map_all_sparsely(void) {
  plan_segments(false);
  map_sparsely(IMAGE, IMAGE + program.data_size);
  map_sparsely(CODE, CODE + program.code_size);
  map_sparsely(HEAP, HEAP + program.heap_size), map_sparsely(SHAPES, end_of_mapped_shapes());
  map_sparsely((u64)notes, (u64)notes + program.notes_size + program.prebuilt_size);
}
