// clang-format off
// With --record-coverage and --with survey, a run notes which pages of the build's heap it has touched, and which it has written to.
// That build has only a few cells on each page, so the next one can put those together that the runs have needed. See zones.h.
//
// The kernel knows it anyway: a page is mapped once it is touched, and a copy once it is written to. src/parts/survey.ts has the file.

constexpr u32 PAGE_TOUCHED = 1, PAGE_WRITTEN = 2;
// Each is a mapping of its own, and a process may only have 65,530.
constexpr u64 MAX_SURVEYED_PAGES = 40 << 10;
// It has a byte for each page, unless there is no survey.
NO_ROOT u8* uses_of_pages;

constexpr u64 SMALLEST_PAGE = 4096;
// With bits such as PAGE_IS_PRESENT for each SMALLEST_PAGE, as far as the kernel tells.
static void each_mapping_of_page(u64 from, u64 to, auto visit) {
  SetForScope keeps(errno, +errno);
  int fd = open("/proc/self/pagemap", O_RDONLY | O_CLOEXEC);
  u64 entries[128], step = getpagesize();
  for (u64 at = from; at < to && pread(fd, entries, sizeof entries, at / step * 8) == sizeof entries;)
    for (u64 entry : entries)
      for (u64 end = std::min(at + step, to); at < end; at += SMALLEST_PAGE) visit(at, entry);
  close(fd);
}
RARE void note_uses_of_pages(void) {
  if (!uses_of_pages) return;
  each_mapping_of_page(HEAP, HEAP + program.heap_size, [](u64 page, u64 bits) {
    if (bits & PAGE_IS_PRESENT && page % PAGE == 0) __atomic_fetch_or(uses_of_pages + (page - HEAP) / PAGE, bits & PAGE_IS_FILE ? PAGE_TOUCHED : PAGE_TOUCHED | PAGE_WRITTEN, __ATOMIC_RELAXED);
  });
}
// Before anything reads all of that heap, and at the exit.
INLINE void end_survey(void) { if (UNLIKELY(uses_of_pages)) note_uses_of_pages(), uses_of_pages = nullptr; }
// A run may be killed. Returns the milliseconds after which to call it again, if it is too soon now.
RARE f64 update_survey(void) {
  NO_ROOT MonotonicTime due_at;
  auto now = MonotonicTime::now();
  if (now < due_at) return (due_at - now).milliseconds() + 1;
  f64 start = thread_time();
  note_uses_of_pages();
  return due_at = now + Seconds::fromMilliseconds(20 * (thread_time() - start)), INFINITY;
}
RARE void start_survey(void) {
  u32 pages = program.heap_size / PAGE, expected = 0;
  int fd = open((P)(u64)program.coverage, O_RDWR | O_CLOEXEC);
  B fits = pread(fd, &expected, 4, COVERAGE_SIZE) == 4 && expected == pages && pages <= MAX_SURVEYED_PAGES && lseek(fd, 0, SEEK_END) >= (i64)(COVERAGE_SIZE + 4 + pages);
  void* mapped = fits ? mmap(0, 4 + pages, PROT_READ | PROT_WRITE, MAP_SHARED, fd, COVERAGE_SIZE) : MAP_FAILED;
  if (close(fd); mapped == MAP_FAILED) return;
  // A fault also maps the pages around it, but none of another mapping.
  for (u64 step = std::max<u64>(PAGE, getpagesize()), at = HEAP; at < HEAP + program.heap_size; at += 2 * step)
    if (madvise((P)at, step, MADV_DONTDUMP)) return (void)madvise((P)HEAP, program.heap_size, MADV_DODUMP);
  uses_of_pages = (u8*)mapped + 4;
  // The engine has its own way out.
  at_quick_exit(note_uses_of_pages);
}
