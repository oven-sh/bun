// clang-format off
// An executable that has been rehearsed ends in lists of the pages that its start touches, in that order. See src/rehearse.ts.
// A thread reads them from the disk and maps them before the program gets there. All of that is advice, so a wrong list changes no result.

// In pages of 4 KB. What is read is a part of the file, and the rest are addresses.
struct Touch {
  u32 first;
  u16 count;
  // With --whole-runs, a list of reads ends in those for the time after the start.
  enum : u16 { READ, MAP, WRITE, READ_LATER } how;
};
// The first is Bun's own start. The program then has the second or the third.
enum Stage { LOADING, AT_TERMINAL, ELSEWHERE, WITH_ENGINE, STAGES };
static struct {
  // Where all of the executable is mapped.
  u64 file, offset_of_code;
  std::pair<u64, u64> huge_code;
  // For each stage, what to do if the file is not cached, and what to do anyway.
  std::span<const Touch> reads[STAGES], maps[STAGES];
  B is_watched;
  // The watcher takes milliseconds for a look, and the order matters most at first. So the program then pauses as its heap grows, this many times.
  u32 pauses;
  // Addresses: up to where the program has needed its heap, and up to where "fill_heap" has got.
  std::atomic<u64> needed_to, filled_to, end_of_common_cells;
} ahead;

static void touch_pages(Touch touch) {
  u64 at = touch.first * 4096ull, size = touch.count * 4096, code = CODE + at - ahead.offset_of_code;
  if (touch.how != Touch::READ && touch.how != Touch::READ_LATER) advise_pages(at, at + size, touch.how == Touch::MAP ? POPULATE_READ : POPULATE_WRITE);
  // Only a fault reads a huge page as one.
  else if (code >= ahead.huge_code.first && code < ahead.huge_code.second) advise_pages(code, code + size, POPULATE_READ);
  else advise_pages(ahead.file + at, ahead.file + at + size, MADV_WILLNEED);
}
// The kernel takes a microsecond or two for each new page of the heap. This stays a little ahead of the top while that keeps rising.
static void fill_heap(void) {
  constexpr u64 step = 128 << 10;
  for (u32 turns = 0, last = 0; turns < std::min(last + 30, 300u); turns++) {
    u64 top = ahead.needed_to, at = std::max<u64>(top, ahead.filled_to);
    if (!top || at >= top + 4 * step) usleep(1000);
    else advise_pages(at, at + step, POPULATE_WRITE), ahead.filled_to = at + step, last = turns;
  }
}
// Without a rehearsal, the program waits for this. If the end of those cells is not known yet, "start_parts" is still to read them.
static void plan_for_disk(void) { paging.is_cold = true, plan_segments(), plan_reads(), read_soon(HEAP, ahead.end_of_common_cells); }
static void run_ahead(Stage stage, B maps) {
  auto reads = ahead.reads[stage];
  auto later = std::ranges::find(reads, Touch::READ_LATER, &Touch::how);
  // If a part of the file is cached, the lack of the rest only shows on the way.
  B has_read = false;
  auto read_if_cold = [&, usual = faults(true) + 8] {
    if (!has_read && (has_read = paging.began_cold || faults(true) > usual)) std::for_each(reads.begin(), later, touch_pages);
  };
  read_if_cold();
  // Without a processor of its own, the thread only takes samples.
  for (u64 n = 0, size = ahead.maps[stage].size(); n < size; n += maps ? 1 : size / 24 + 1)
    if (touch_pages(ahead.maps[stage][n]); !maps || n % 16 == 0) read_if_cold();
  if (has_read && later != reads.end()) paging.knows_whole_runs = true, std::for_each(later, reads.end(), touch_pages);
  if (stage == WITH_ENGINE) return;
  if (has_read && !paging.folio) plan_for_disk();
  if (maps) fill_heap();
}
// Returns whether there is a thread.
static B work_ahead(Stage stage) {
  // This is how the watcher learns of it.
  if (ahead.is_watched) usleep(20000), mprotect((P)ahead.file + 2 * stage * SEGMENT, SEGMENT, PROT_NONE), usleep(10000);
  if (ahead.reads[stage].empty()) return false;
  cpu_set_t others {};
  sched_getaffinity(0, sizeof others, &others), CPU_CLR(std::clamp(sched_getcpu(), 0, CPU_SETSIZE - 1), &others);
  B maps = !!CPU_COUNT(&others);
  pthread_attr_t attributes;
  pthread_t thread;
  sigset_t all, old;
  pthread_attr_init(&attributes), pthread_attr_setdetachstate(&attributes, PTHREAD_CREATE_DETACHED), pthread_attr_setstacksize(&attributes, 512 << 10);
  sigfillset(&all), sigdelset(&all, SIGSYS), pthread_sigmask(SIG_SETMASK, &all, &old);
#ifdef __GLIBC__
  // The scheduler often has a new thread wait for this processor. A seccomp filter might kill for the attempt.
  if (maps && !prctl(PR_GET_SECCOMP)) pthread_attr_setaffinity_np(&attributes, sizeof others, &others);
#endif
  int error = pthread_create(&thread, &attributes, [](void* both) -> void* { return run_ahead((Stage)((u64)both / 2), (u64)both % 2), nullptr; }, (void*)(u64)(2 * stage + maps));
  return pthread_sigmask(SIG_SETMASK, &old, nullptr), pthread_attr_destroy(&attributes), !error;
}
// After "plan_reads". "offset" is that of the image.
static void start_ahead(u64 offset, B is_short_run) {
  ahead.offset_of_code = offset + SEGMENT + program.data_size, ahead.huge_code = paging.huge_code;
  // These are gone again before the watcher looks.
  for (u64 at = (u64)notes + program.notes_size, end = at + program.prebuilt_size; paging.began_cold && at < end; at += SEGMENT) advise_pages(at, std::min(at + SEGMENT, end), MADV_WILLNEED);
  if (!is_short_run && !work_ahead(isatty(0) && isatty(1) ? AT_TERMINAL : ELSEWHERE) && paging.began_cold && !ahead.is_watched) plan_for_disk();
}
// There may be no thread yet: Bun is about to grow the table of descriptors, which would then take many milliseconds.
// At "offset" are the lengths of the lists, and then those. It is 1 past the end of a file that is being watched.
static void load_rehearsal(const char* path, u64 offset) {
  int fd = open(path, O_RDONLY | O_CLOEXEC);
  i64 size = lseek(fd, 0, SEEK_END), room = size - offset - 2 * STAGES * sizeof(u32);
  P file = (P)mmap(0, room < 0 ? 2 * STAGES * SEGMENT : size, PROT_READ, MAP_PRIVATE, fd, 0);
  if (close(fd); file == MAP_FAILED) return;
  ahead.file = (u64)file, ahead.is_watched = offset % 2, ahead.pauses = 128 * ahead.is_watched;
  if (room < 0) return;
  // As a mapping of their own, they bring in no folio.
  advise_pages((u64)file + offset, (u64)file + size, MADV_RANDOM), advise_pages((u64)file + offset, (u64)file + size, MADV_WILLNEED);
  const u32* length = (u32*)(file + offset);
  std::span rest((const Touch*)(length + 2 * STAGES), room / sizeof(Touch));
  for (u32 stage = 0; stage < STAGES; stage++)
    for (auto* list : { ahead.reads + stage, ahead.maps + stage }) *list = rest.first(std::min<u64>(*length++, rest.size())), rest = rest.subspan(list->size());
  if (paging.began_cold) std::ranges::for_each(ahead.reads[LOADING], touch_pages);
}
