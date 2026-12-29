// Moves the executable to memory with no file behind it, where a packer would load it.
#define _GNU_SOURCE
#include <link.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <unistd.h>
static int unpack(struct dl_phdr_info* executable, size_t unused, void* none) {
  for (int n = 0; n < executable->dlpi_phnum; n++) {
    const ElfW(Phdr)* segment = executable->dlpi_phdr + n;
    if (segment->p_type != PT_LOAD) continue;
    size_t start = executable->dlpi_addr + segment->p_vaddr, from = start & -getpagesize(), size = start + segment->p_filesz - from;
    void* copy = memcpy(mmap(0, size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0), (void*)from, size);
    mprotect(copy, size, PROT_READ | (segment->p_flags & PF_W ? PROT_WRITE : 0) | (segment->p_flags & PF_X ? PROT_EXEC : 0));
    if (mremap(copy, size, size, MREMAP_MAYMOVE | MREMAP_FIXED, from) == MAP_FAILED) abort();
  }
  return 1;
}
__attribute__((constructor)) static void start(void) { dl_iterate_phdr(unpack, 0); }
