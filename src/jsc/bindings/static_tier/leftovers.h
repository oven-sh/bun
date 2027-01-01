// clang-format off
// An object of the build passes for alive until a complete collection, and so does all that it has been given.

// With BUN_STATIC_LEFTOVERS, each rest and the exit have such a collection, and add a line to that file with what it has gained and cost.
RARE void weigh_leftovers(const char* occasion) {
  const char* path = program.heap_size && !is_prebuilding ? getenv(names.leftovers) : nullptr;
  int fd = path ? open(path, O_WRONLY | O_APPEND | O_CREAT | O_CLOEXEC, 0600) : -1;
  if (fd < 0) return;
  auto live = [] { return collect_all(), (marked_bytes + marked_bulk) >> 10; };
  auto mapped = [] {
    char line[128] {}, *at = line;
    if (int file = open("/proc/self/statm", O_RDONLY | O_CLOEXEC); file >= 0) std::ignore = read(file, line, sizeof line - 3), close(file);
    for (int skipped = 0; skipped < 2; skipped++) at += strcspn(at, " ") + 1;
    return atol(at) * getpagesize() >> 10;
  };
  complete_at = INT64_MAX;
  auto earlier = collections;
  i64 before = live(), appraised = appraise_leftovers(), of_files = mapped();
  // None can run on the engine's stack.
  if (collections == earlier) return (void)close(fd);
  f64 start = thread_time();
  complete_at = 0, collect_all();
  f64 time = thread_time() - start;
  // A complete collection keeps the idle variables of frames.
  i64 after = live();
  dprintf(fd, "%d %s: %ld KB alive, %ld KB freed, %ld KB of files mapped, %.1f ms, build of %u KB, appraised at %ld KB\n", getpid(), occasion, before, before - after, mapped() - of_files, time, program.heap_size >> 10, appraised >> 10);
  close(fd);
}
