// Gives the process the canary of the variable CANARY, and a heap that starts at its lowest address.
#define _GNU_SOURCE
#include <dlfcn.h>
#include <stdlib.h>
#include <sys/auxv.h>
#include <sys/mman.h>
#include <sys/syscall.h>

long syscall(long number, long a, long b, long c, long d, long e, long f) {
  // The dice of "choose_layout" stay 0.
  if (number == SYS_getrandom && b == 48) return b;
  return ((typeof(&syscall))dlsym(RTLD_NEXT, "syscall"))(number, a, b, c, d, e, f);
}

static unsigned long wanted_canary(void) { return strtoul(getenv("CANARY"), 0, 0); }

// Which frames have a canary is up to the compiler, and perhaps none of those that a collection searches.
// So when the program prints, one takes the place of the address that it would return to in the end.
long write(int fd, const void* bytes, size_t count) {
  struct Frame { struct Frame* caller; unsigned long return_address; }* frame = __builtin_frame_address(0);
  // The program's stack has 32-bit addresses, and its first frame links to the thread's stack.
  if (fd == 1 && !((size_t)frame >> 32)) {
    while (!((size_t)frame->caller->caller >> 32)) frame = frame->caller;
    frame->return_address = wanted_canary();
  }
  return syscall(SYS_write, fd, (long)bytes, count, 0, 0, 0);
}

// Only the loader has frames by now, and those have no canary.
__attribute__((constructor)) static void plant(void) {
  unsigned long canary = wanted_canary();
#ifdef __x86_64__
  __asm__ volatile("mov %0, %%fs:0x28" : : "r"(canary));
#else
  extern unsigned long __stack_chk_guard;
  mprotect((void*)((unsigned long)&__stack_chk_guard & -getauxval(AT_PAGESZ)), 1, PROT_READ | PROT_WRITE);
  __stack_chk_guard = canary;
#endif
}
