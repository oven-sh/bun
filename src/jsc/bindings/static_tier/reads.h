// clang-format off
// What a start from the disk reads of the parts that all programs have: Bun, the prelude and the system library.
// A program uses a tenth of those, a little here and there, and the kernel would read and keep 128 KB for each such place.
// So what most programs need is read at once, and the rest in small pieces. Later starts do nothing: a fault only maps what is cached.

// The link of a release fills this in, so it must not be all zeros. See scripts/build/trim/clusters.ts.
extern "C" {
[[gnu::used]] volatile struct Clusters { struct Range { u32 from, to; } common[2], occasional[2]; } Bun__StaticTier__clusters = { { { 1, 1 } }, {} };
}
constexpr u64 PIECE_OF_BUN = 32 << 10;

static struct { B is_on; u64 bun; } sparing;

// Each start reads the page at this offset. An earlier fault alone says little, since the count goes on from the program before an exec.
static B is_on_disk(const char* path, u64 offset) {
  if (!faults(true)) return false;
  int fd = open(path, O_RDONLY | O_CLOEXEC);
  auto* byte = (volatile char*)(lseek(fd, 0, SEEK_END) > (i64)offset ? mmap(0, 1, PROT_READ, MAP_PRIVATE, fd, offset) : MAP_FAILED);
  if (close(fd); byte == MAP_FAILED) return false;
  u64 before = (madvise((P)byte, 1, MADV_RANDOM), faults(true));
  return *byte, munmap((P)byte, 1), faults(true) > before;
}
// From Linux 6.17 on, a fault reads no code past its mapping. Older kernels could read single pages, but that takes too long.
// The code of a file is in no core dump anyway.
static void read_in_pieces(u64 from, u64 to, u64 size) { cut(from, to, std::max<u64>(size, getpagesize()), 0, MADV_DONTDUMP); }
// Embedded files come behind the variables.
static void advise_constants_of_bun(int advice) {
  dl_iterate_phdr([](dl_phdr_info* bun, size_t, void* advice) {
    sparing.bun = bun->dlpi_addr;
    for (auto& segment : std::span(bun->dlpi_phdr, bun->dlpi_phnum)) {
      u64 from = bun->dlpi_addr + segment.p_vaddr;
      if (segment.p_type != PT_LOAD || segment.p_flags & PF_X) continue;
      if (segment.p_flags & PF_W) break;
      advise_pages(from, from + segment.p_filesz, *(int*)advice);
    }
    return 1;
  }, &advice);
}
INLINE B has_clusters(void) { return !!Bun__StaticTier__clusters.occasional[0].to; }
// Before Bun has started up.
static void read_bun_sparingly(void) {
  if (std::exchange(sparing.is_on, true) || !has_clusters()) return;
  advise_constants_of_bun(MADV_RANDOM);
  for (auto& [from, to] : Bun__StaticTier__clusters.common) read_ahead(sparing.bun + from, sparing.bun + to);
  for (auto& [from, to] : Bun__StaticTier__clusters.occasional) read_in_pieces(sparing.bun + from, sparing.bun + to, PIECE_OF_BUN);
}
// The engine needs much more of it.
static void read_bun_as_usual(void) {
  if (!sparing.is_on || !has_clusters()) return;
  if (!program.reads) advise_constants_of_bun(MADV_NORMAL);
  for (auto& [from, to] : Bun__StaticTier__clusters.occasional) advise_pages(sparing.bun + from, sparing.bun + to, MADV_DODUMP);
}
// The list is from src/parts/reads.ts, and follows the header.
// Any other "how" is the size of a piece.
struct ColdRead { u32 from, to; enum : u32 { AT_ONCE, BY_PAGE } how; };
static void read_image_sparingly(std::span<const ColdRead> reads) {
  advise_pages((u64)notes, (u64)notes + program.notes_size, MADV_RANDOM);
  for (auto [from, to, how] : reads)
    if (how == ColdRead::AT_ONCE) read_ahead(from, to);
    else if (how == ColdRead::BY_PAGE) advise_pages(from, to, MADV_RANDOM);
    else read_in_pieces(from, to, how);
}
