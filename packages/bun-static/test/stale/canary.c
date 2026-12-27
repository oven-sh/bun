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

// Only the loader has frames by now, and those have no canary.
__attribute__((constructor)) static void plant(void) {
  unsigned long canary = strtoul(getenv("CANARY"), 0, 0);
#ifdef __x86_64__
  __asm__ volatile("mov %0, %%fs:0x28" : : "r"(canary));
#else
  extern unsigned long __stack_chk_guard;
  mprotect((void*)((unsigned long)&__stack_chk_guard & -getauxval(AT_PAGESZ)), 1, PROT_READ | PROT_WRITE);
  __stack_chk_guard = canary;
#endif
}
