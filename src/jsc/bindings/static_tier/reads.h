// clang-format off
// What a start from the disk reads of the parts that all programs have: Bun, the prelude and the system library.
// A program uses a tenth of those, a little here and there, and the kernel would read and keep 128 KB for each such place.
// So what most programs need is read at once, and the rest in small pieces. Later starts do nothing: a fault only maps what is cached.

// The link of a release fills this in, so it must not be all zeros. See scripts/build/trim/clusters.ts.
extern "C" {
[[gnu::used]] volatile struct Clusters { struct Range { u32 from, to; } common[2], occasional[2]; } Bun__StaticTier__clusters = { { { 1, 1 } }, {} };
}
constexpr u64 PIECE_OF_CODE = 32 << 10;
// Of one range. Each piece is a mapping.
constexpr u64 MAX_PIECES_TO_READ = 1024;
// What the kernel reads on either side of a page, at least.
constexpr u64 READ_AROUND = 64 << 10;
// In microseconds. On a slower disk, small pieces would take too long.
constexpr u64 MAX_READ_TIME = 1000;
// Besides those that the size of the code accounts for.
constexpr u64 MAX_SMALL_READS = 128;
constexpr Seconds MAX_START = 10_s;

static struct {
  // The last tells whether the constants of Bun are read by page.
  B is_cold, is_on, has_constants;
  u64 bun, max_faults;
  std::span<const Elf64_Phdr> segments;
  MonotonicTime end;
} sparing;

// In microseconds, or 0 if that page is cached.
static u64 time_to_read(const char* path, u64 offset) {
  int fd = open(path, O_RDONLY | O_CLOEXEC);
  auto* byte = (volatile char*)(lseek(fd, 0, SEEK_END) > (i64)offset ? mmap(0, 1, PROT_READ, MAP_PRIVATE, fd, offset & -(u64)getpagesize()) : MAP_FAILED);
  if (close(fd); byte == MAP_FAILED) return 0;
  u64 before = (madvise((P)byte, 1, MADV_RANDOM), faults(true));
  auto start = MonotonicTime::now();
  u64 time = (*byte, (MonotonicTime::now() - start).microseconds() + 1);
  return munmap((P)byte, 1), faults(true) > before ? time : 0;
}
// From Linux 6.17 on, a fault reads no code past its mapping. Older kernels could read single pages, but that takes too long.
// The code of a file is in no core dump anyway.
static void read_in_pieces(u64 from, u64 to) {
  if (to - from <= MAX_PIECES_TO_READ * PIECE_OF_CODE) cut(from, to, PIECE_OF_CODE, 0, MADV_DONTDUMP);
}
// It leaves out some pages. What goes through a large table soon meets one of them, and from there on only faults at those.
static void read_by_page(u64 from, u64 to) {
  if (to - from > MAX_PIECES_TO_READ * READ_AROUND) return;
  for (from &= -(u64)getpagesize(); from < to; from += READ_AROUND) advise_pages(from, std::min<u64>(to, from + READ_AROUND - getpagesize()), MADV_RANDOM);
}
// Embedded files come behind the variables.
static void advise_constants_of_bun(int advice) {
  for (auto& segment : sparing.segments) {
    u64 from = sparing.bun + segment.p_vaddr;
    if (segment.p_type != PT_LOAD || segment.p_flags & PF_X) continue;
    if (segment.p_flags & PF_W) break;
    advise_pages(from, from + segment.p_filesz, advice);
  }
}
// Before Bun has started up. "offset" is that of the image. With a plan, pages.h decides about the constants.
static void begin_sparing(const char* path, u64 offset, B has_plan, B has_small_reads) {
  // Each start reads the header. An earlier fault alone says little, since the count goes on from the program before an exec.
  u64 time = faults(true) ? time_to_read(path, offset + HEADER_OFFSET) : 0;
  if (!(sparing.is_cold = !!time)) return;
  const char* given = getenv("BUN_STATIC_MAX_READ_TIME");
  u64 limit = given ? strtoul(given, nullptr, 10) : MAX_READ_TIME;
  // One read may have been held up.
  if (has_small_reads && time > limit) time = time_to_read(path, offset + SEGMENT - 1) ?: time;
  sparing.is_on = has_small_reads && time <= limit;
  sparing.max_faults = faults(true) + MAX_SMALL_READS, sparing.end = MonotonicTime::now() + MAX_START;
  // Only a release has clusters.
  if (!Bun__StaticTier__clusters.occasional[0].to) return;
  dl_iterate_phdr([](dl_phdr_info* bun, size_t, void*) { return sparing.bun = bun->dlpi_addr, sparing.segments = { bun->dlpi_phdr, bun->dlpi_phnum }, 1; }, nullptr);
  for (auto& [from, to] : Bun__StaticTier__clusters.common) read_ahead(sparing.bun + from, sparing.bun + to);
  if (!sparing.is_on) return;
  for (auto& [from, to] : Bun__StaticTier__clusters.occasional) read_in_pieces(sparing.bun + from, sparing.bun + to);
  // This saves the least for each read. No table of Bun's is large enough to be worth the mappings of "read_by_page".
  if ((sparing.has_constants = !has_plan && 2 * time <= limit)) advise_constants_of_bun(MADV_RANDOM);
}
// The list is from src/parts/reads.ts, and follows the header.
struct ColdRead { u32 from, to; enum : u32 { AT_ONCE, BY_PAGE, IN_PIECES } how; };
static void read_image_sparingly(std::span<const ColdRead> reads) {
  sparing.max_faults += program.code_size / READ_AROUND;
  if (sparing.is_on && !program.reads) read_by_page((u64)notes, (u64)notes + program.notes_size);
  for (auto [from, to, how] : reads)
    if (how == ColdRead::AT_ONCE) read_ahead(from, to);
    else if (sparing.is_on) how == ColdRead::BY_PAGE ? read_by_page(from, to) : read_in_pieces(from, to);
}
// It ends when the start is over or has waited too often. The kernel does not count the uses of a page with MADV_RANDOM, and would evict it again and again.
RARE void end_sparing(B is_forced = false) {
  if (!sparing.is_on || (!is_forced && MonotonicTime::now() < sparing.end && faults(true) < sparing.max_faults)) return;
  sparing.is_on = false;
  for (auto& [from, to] : Bun__StaticTier__clusters.occasional) advise_pages(sparing.bun + from, sparing.bun + to, MADV_DODUMP);
  advise_pages(CODE, CODE + program.code_size, MADV_DODUMP);
  if (sparing.has_constants) advise_constants_of_bun(MADV_NORMAL);
  if (program.reads) return;
  advise_pages(IMAGE, IMAGE + program.data_size, MADV_NORMAL);
  advise_pages((u64)notes, (u64)notes + program.notes_size, MADV_NORMAL);
}
// At each turn of the loop, and each collection.
INLINE void check_sparing(void) {
  if (UNLIKELY(sparing.is_on)) end_sparing();
}
