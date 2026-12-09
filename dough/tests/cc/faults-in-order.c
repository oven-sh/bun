// A volatile access can fault. What is stored before it is there by then, and what is stored after it is not. Only bun/cc promises that.
#include <setjmp.h>
#include <signal.h>
#include <sys/mman.h>
#define APART __attribute__((noinline))
#define READ (*(volatile int*)(p + 8))
#define WRITE (*(volatile int*)(p + 8) = 1)
static sigjmp_buf back;
static void caught(int signal) { siglongjmp(back, 1); }
APART int twice(long* p) { p[0] = 1; int x = READ; p[0] = 2; return x; }
APART int twiceAroundStore(long* p) { p[0] = 1; WRITE; p[0] = 2; return 0; }
APART int bytes(long* p) { char* b = (char*)p; b[0] = 1; int x = READ; b[1] = 1; return x; }
APART int bytesAroundStore(long* p) { char* b = (char*)p; b[0] = 1; WRITE; b[1] = 1; return 0; }
APART int copied(long* p) { long a = p[4], b = p[5]; p[0] = a; int x = READ; p[1] = b; return x; }
APART int lanes(long* p) { p[0] = p[4] * 1 + p[6]; int x = READ; p[1] = p[5] * 1 + p[7]; return x; }
APART int copiedAroundStore(long* p) { long a = p[4], b = p[5]; p[0] = a; WRITE; p[1] = b; return 0; }
int (*const all[])(long*) = { twice, twiceAroundStore, bytes, bytesAroundStore, copied, lanes, copiedAroundStore };
int main(void) {
#ifdef __BRAIDS__
  long* cells = (long*)mmap(0, 8192, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0) + 504;
  signal(SIGSEGV, caught);
  mprotect(cells + 8, 4096, PROT_NONE);
  for (volatile int i = 0; i < 7; i++) {
    for (int k = 0; k < 8; k++) cells[k] = k == 4 || k == 5;
    if (!sigsetjmp(back, 1)) return all[i](cells), 100;
    if (cells[0] != 1 || cells[1] != 0) return i + 1;
  }
#endif
  return 0;
}
