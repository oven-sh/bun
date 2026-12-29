// clang-format off
// For --with unmapping. Much of what a process has mapped of its executable has only served its start, or some other work that is long over.
// So it unmaps all of that now and then, and faults bring back what it still needs. The pages stay in the kernel's cache:
// this frees no memory, but they no longer count as the process's.

constexpr u64 PAGE_IS_FILE = 1ul << 61, PAGE_IS_SWAPPED = 1ul << 62, PAGE_IS_PRESENT = 1ul << 63;
// An emulator shows that of its host, which has other addresses or other pages, and a sandbox may show zeros. What has been written would then be lost.
static B tells_the_truth(int pagemap) {
  u64 page = getpagesize();
  auto says = [&](volatile u8* at, u64 bits) {
    u64 entry;
    return pread(pagemap, &entry, 8, (u64)at / page * 8) == 8 && (entry & (PAGE_IS_FILE | PAGE_IS_SWAPPED | PAGE_IS_PRESENT)) == bits;
  };
  auto *fresh = (volatile u8*)mmap(0, page, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0), *written = (volatile u8*)(u64)parts.progress, *read = (volatile u8*)notes;
  if (fresh == MAP_FAILED) return false;
  B was_absent = says(fresh, 0);
  *fresh = *read;
  *written = *written;
  B is_right = was_absent && says(fresh, PAGE_IS_PRESENT) && says(written, PAGE_IS_PRESENT) && says(read, PAGE_IS_PRESENT | PAGE_IS_FILE);
  return munmap((P)fresh, page), is_right;
}
// Only those that are a file's, as the patched code of sites.h is too. One that has been written to is a copy. No other thread may write there.
static void unmap_unchanged(int pagemap, u64 from, u64 to) {
  u64 page = getpagesize(), n = (from + page - 1) / page, first = n, entries[512];
  auto unmap = [&] { advise_pages(first * page, n * page, MADV_DONTNEED), first = n + 1; };
  while (n < to / page) {
    std::span some(entries, std::min<u64>(std::size(entries), to / page - n));
    if (pread(pagemap, entries, some.size_bytes(), 8 * n) != (i64)some.size_bytes()) break;
    for (u64 entry : some) {
      if (entry & (PAGE_IS_PRESENT | PAGE_IS_SWAPPED) && !(entry & PAGE_IS_FILE)) unmap();
      n++;
    }
  }
  unmap();
}
RARE void unmap_executable(void) {
  SetForScope keeps(errno, +errno);
  int pagemap = open("/proc/self/pagemap", O_RDONLY | O_CLOEXEC);
  if (pagemap < 0) return;
  if (!tells_the_truth(pagemap)) return (void)close(pagemap);
  // The data of the prelude comes before that. Like the heap of the build, it has buffers, which another thread may be filling.
  unmap_unchanged(pagemap, parts.progress, IMAGE + program.data_size);
  unmap_unchanged(pagemap, CODE, CODE + program.code_size);
  unmap_unchanged(pagemap, (u64)notes, (u64)notes + program.notes_size);
  dl_iterate_phdr([](dl_phdr_info* bun, size_t, void* pagemap) {
    for (auto& segment : std::span(bun->dlpi_phdr, bun->dlpi_phnum))
      if (u64 from = bun->dlpi_addr + segment.p_vaddr; segment.p_type == SEGMENT_OF_IMAGE) break;
      else if (segment.p_type == PT_LOAD && !(segment.p_flags & PF_W)) unmap_unchanged(*(int*)pagemap, from, from + segment.p_filesz);
    return 1;
  }, &pagemap);
  close(pagemap);
}
// Once the start is over, and each time that the work so far has tripled. The faults take a few milliseconds. Returns how long the loop may wait.
static f64 until_unmapping(f64 now) {
  NO_ROOT f64 due_time, due_work;
  if (!due_time) due_time = now + 1000;
  if (now < due_time) return due_work ? 1 << 30 : due_time - now;
  due_time = now + 200;
  if (f64 work = thread_time(); work >= due_work) unmap_executable(), due_work = 3 * work + 100;
  return 1 << 30;
}
