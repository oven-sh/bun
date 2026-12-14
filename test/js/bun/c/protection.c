#include <stdio.h>
#include <string.h>

int data = 1, zeros[1 << 16];
const int constant = 2;
int *const address = &data;

#ifdef _WIN32
#include <windows.h>
static void show(const char *name, const void *at) {
  MEMORY_BASIC_INFORMATION page;
  VirtualQuery(at, &page, sizeof page);
  DWORD it = page.Protect;
  int is_writable = it & (PAGE_READWRITE | PAGE_WRITECOPY | PAGE_EXECUTE_READWRITE | PAGE_EXECUTE_WRITECOPY);
  printf("%s r%c%c %s\n", name, is_writable ? 'w' : '-', it & 0xf0 ? 'x' : '-',
         page.AllocationBase == GetModuleHandleW(0) ? "executable" : "elsewhere");
}
#elif defined __APPLE__
#include <dlfcn.h>
#include <mach-o/dyld.h>
#include <mach/mach.h>
static void show(const char *name, const void *at) {
  vm_address_t start = (vm_address_t)at;
  vm_size_t size;
  vm_region_basic_info_data_64_t page;
  mach_msg_type_number_t count = VM_REGION_BASIC_INFO_COUNT_64;
  mach_port_t object;
  Dl_info image;
  vm_region_64(mach_task_self(), &start, &size, VM_REGION_BASIC_INFO_64, (vm_region_info_t)&page, &count, &object);
  printf("%s r%c%c %s\n", name, page.protection & VM_PROT_WRITE ? 'w' : '-', page.protection & VM_PROT_EXECUTE ? 'x' : '-',
         dladdr(at, &image) && image.dli_fbase == _dyld_get_image_header(0) ? "executable" : "elsewhere");
}
#else
#include <sys/stat.h>
static void show(const char *name, const void *at) {
  struct stat executable;
  unsigned long start, end, inode;
  char protection[5], line[4200];
  stat("/proc/self/exe", &executable);
  FILE *maps = fopen("/proc/self/maps", "r");
  while (fgets(line, sizeof line, maps)) {
    sscanf(line, "%lx-%lx %4s %*x %*x:%*x %lu", &start, &end, protection, &inode);
    if ((unsigned long)at - start < end - start)
      printf("%s %.3s %s\n", name, protection, inode == executable.st_ino ? "executable" : "elsewhere");
  }
  fclose(maps);
}
#endif

void show_all(void) {
  show("code", show_all);
  show("literal", "literal");
  show("constant", &constant);
  show("address", &address);
  show("data", &data);
  zeros[65535] = 1;
  fflush(stdout);
}

int main(void) {
  show_all();
  fprintf(stderr, "%p\n", show_all);
}
