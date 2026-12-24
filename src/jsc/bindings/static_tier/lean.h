// clang-format off
// Where addresses or untouched memory count against a limit, a process is lean: it reserves nothing, and maps what it comes to need.
// See "Under a limit" in DESIGN.md. Some of this runs before libc's initializers.

static struct {
  B is_on, is_reserved, counts_commits;
  // Whether anything is a row of stacks. See "provide_on_touch".
  B has_rows;
  // A page that keeps the heap of libc away from the fixed addresses.
  u64 stopper;
  // What "map_at" has mapped, and how much of that as stacks.
  u64 bytes, stack_bytes;
} lean;
constexpr u64 UNLIMITED = 1ul << 60;

static B read_start_of(const char* path, std::span<char> text) {
  int fd = open(path, O_RDONLY | O_CLOEXEC);
  if (fd < 0) return false;
  i64 length = syscall(SYS_read, fd, text.data(), text.size() - 1);
  return close(fd), text[std::max<i64>(length, 0)] = 0, length > 0;
}
static u64 limit_on(int resource) {
  u64 limits[2];
  return syscall(SYS_prlimit64, 0, resource, nullptr, limits) ? UNLIMITED : std::min(limits[0], UNLIMITED);
}
static B has_limit(void) {
  char policy[2];
  lean.counts_commits = read_start_of(names.overcommit, policy) && *policy == '2';
  return lean.counts_commits || limit_on(RLIMIT_AS) < UNLIMITED || limit_on(RLIMIT_DATA) < UNLIMITED;
}

struct Allowed {
  u64 addresses, writable;
  u64 least(void) const { return std::min(addresses, writable); }
};
// How many more bytes the system would map. To try it out would leave none for other threads.
RARE Allowed still_allowed(void) {
  // Those of the rest of the process. They are guesses without /proc, and stay as they were while there is no free descriptor.
  static i64 other_addresses = 256 << 20, other_data = 32 << 20, commits = UNLIMITED;
  SetForScope keeps(errno, +errno);
  char text[2048];
  if (u64 all, data; read_start_of("/proc/self/statm", text) && sscanf(text, "%lu %*u %*u %*u %*u %lu", &all, &data) == 2)
    other_addresses = all * getpagesize() - lean.bytes, other_data = data * getpagesize() - lean.bytes;
  if (const char* at = lean.counts_commits && read_start_of("/proc/meminfo", text) ? strstr(text, "CommitLimit:") : nullptr)
    // The kernel keeps back about as much for the administrator and for other processes.
    if (u64 most, used; sscanf(at, "%*s %lu kB %*s %lu", &most, &used) == 2) commits = 1024 * (most - used) + lean.bytes - (8 << 20) - std::min<u64>((other_addresses + lean.bytes) / 32, 128 << 20);
  auto beside_own = [](i64 room) -> u64 { return std::max<i64>(room - lean.bytes, 0); };
  // The file has stacks among the data, but the limit has not. Both halves of a twin count again when it ends.
  return { beside_own(limit_on(RLIMIT_AS) - other_addresses), beside_own(std::min<i64>(limit_on(RLIMIT_DATA) - other_data + lean.stack_bytes - 2 * Natives::Memory::sharedBytes, commits)) };
}

static void remove_stopper(void) { if (lean.stopper) munmap((P)std::exchange(lean.stopper, 0), getpagesize()); }
// It replaces nothing. A kernel before Linux 4.17 takes the address for a hint.
static B map_at(u64 from, u64 size, int rights = PROT_READ | PROT_WRITE, int flags = 0) {
  constexpr int FIXED_NOREPLACE = 0x100000;
  u64 stopper = lean.stopper - from < size ? lean.stopper : 0;
  if (stopper) remove_stopper();
  void* room = size ? mmap((P)from, size, rights, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE | FIXED_NOREPLACE | flags, -1, 0) : (P)from;
  if (room != (P)from) {
    int error = room == MAP_FAILED ? errno : (munmap(room, size), EEXIST);
    if (stopper && map_at(stopper, getpagesize(), PROT_NONE)) lean.stopper = stopper;
    return errno = error, false;
  }
  return lean.bytes += size, lean.stack_bytes += flags & MAP_GROWSDOWN ? size : 0, true;
}
// Makes fixed addresses usable that have not been so far. Little of them is ever touched, so they get no huge pages.
static B provide(u64 from, u64 size, int rights = PROT_READ | PROT_WRITE, int flags = 0) {
  if (!lean.is_on) return !mprotect((P)from, size, rights);
  return map_at(from, size, rights, flags) && (madvise((P)from, size, MADV_NOHUGEPAGE), true);
}
// The kernel reads it, and changes nothing else. That extends a stack, or fails where a load would crash.
static B can_read(u64 address) { return !syscall(SYS_rt_sigprocmask, -1, address, nullptr, 8) || errno != EFAULT; }
// Whether the kernel extends any stack by a megabyte, and keeps other mappings out of that. An emulator may do neither.
RARE B extends_stacks(void) {
  static std::optional<B> answer;
  // Older kernels, which do not know this advice, only extend a stack near its pointer.
  constexpr int DEACTIVATE = 20;
  if (answer || limit_on(RLIMIT_STACK) < 2 * MB || madvise(0, 0, DEACTIVATE)) return answer == true;
  // Nothing else is ever here.
  u64 page = getpagesize(), from = STACK_BOTTOM - 4 * MB, top = from + MB;
  if (lean.stopper - (from - page) < MB + page) from -= 2 * MB, top -= 2 * MB;
  if (answer = false; !map_at(from - page, page, PROT_NONE) || !map_at(top - page, page, PROT_READ | PROT_WRITE, MAP_GROWSDOWN)) return false;
  void* other = mmap((P)from, page, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
  answer = !munmap(other, page) && other != (P)from && !can_read(from - page) && can_read(from);
  return *answer && (munmap((P)from - page, MB + page), true);
}
// For what any code may touch without asking, but hardly does. It is mapped as a stack, which the limit on data does not count.
// If other limits are tight, all but the last "eager" bytes are a row of stacks of one page, each of which the kernel extends up to the one before.
RARE B provide_on_touch(u64 from, u64 size, u64 eager) {
  auto stack = [](u64 from, u64 size) { return provide(from, size, PROT_READ | PROT_WRITE, MAP_GROWSDOWN); };
  if (!provide(from - SEGMENT, SEGMENT, PROT_NONE)) return false;
  Allowed left = still_allowed();
  u64 page = getpagesize(), end = from + size;
  if (size < (lean.counts_commits ? left.least() : left.addresses) / 16 || !extends_stacks()) return stack(from, size);
  // Each piece is mapped once as a whole. That takes the stopper out of it, and fails if anything else is in the way.
  for (u64 at = from, piece; at < end; munmap((P)at, piece), lean.bytes -= piece, at += piece)
    if (!map_at(at, piece = std::min<u64>(end - at, 16 * MB), PROT_NONE)) return false;
  for (lean.has_rows = true; from + MB < end - eager; from += MB)
    if (!stack(from + MB - page, page)) return false;
  // As a part of the stack in front of it, this would count against the size of that.
  return (from + page == end || stack(from + page, end - from - page)) && provide(from, page);
}
// Extends a row ahead of time, while a refusal can still be handled.
RARE B extend_row(u64 from, u64 to) {
  for (u64 at = from; lean.has_rows && at < to; at = (at + MB) & -MB) if (!can_read(at)) return false;
  return true;
}
// For what grows, and is usable up to "end".
static B provide_up_to(u64& end, u64 wanted) {
  wanted = (wanted + MAX_SYSTEM_PAGE - 1) & -MAX_SYSTEM_PAGE;
  return wanted <= end || (provide(end, wanted - end) && (end = wanted));
}

INLINE u64 first_room_for_shapes(const Program& header) { return ((u64)header.shapes_size + header.built_shapes_size + 2 * SEGMENT - 1) & -SEGMENT; }
static B reserve_addresses(void) {
  constexpr u64 size = LOWER_END + MAX_SYSTEM_PAGE - LARGE_TABLES;
  return lean.is_reserved = lean.is_reserved || map_at(LARGE_TABLES, size, PROT_NONE);
}
RARE void become_lean(void) {
  lean.is_on = Natives::Memory::isLimited = true;
  u64 page = getpagesize(), stopper = std::max<u64>((syscall(SYS_brk, 0) + page - 1) & -page, LARGE_TABLES);
  if (stopper < LOWER_END && map_at(stopper, page, PROT_NONE)) lean.stopper = stopper;
#ifdef M_ARENA_MAX
  // Or glibc reserves 64 MB for each thread.
  if (limit_on(RLIMIT_AS) < 32 * GB) mallopt(M_ARENA_MAX, 1);
#endif
  constexpr int ARENA_RESERVE = 23;
  // What the allocator takes ahead of time is lost to the heap.
  if (u64 step = still_allowed().least() / 64; step < GB) mi_option_set(ARENA_RESERVE, step < 16 * MB ? 0 : std::bit_floor(step) / KB);
}
static void claim_addresses(void) {
  SetForScope keeps(errno, +errno);
  if (!lean.is_on && !lean.is_reserved && (has_limit() || !reserve_addresses())) become_lean();
}
