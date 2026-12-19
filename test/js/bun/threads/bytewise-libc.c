// For LD_PRELOAD: a memset(), memcpy() and memmove() that tear words as badly as C allows.
//   cc -O2 -shared -fPIC -fno-builtin bytewise-libc.c -o bytewise-libc.so
#include <stddef.h>
#include <stdint.h>

// Turns between two passes. A longer call hides a torn word from the readers that look at the lock afterwards, and shows it to the others.
#ifndef PAUSE
#define PAUSE 0
#endif

static uintptr_t watchedBegin, watchedEnd;
static int accesses;

// Tells what has been done to the range that was watched until now: 1 for a store, plus 2 for a load.
int watchRange(uintptr_t begin, size_t size) {
  int seen = accesses;
  accesses = 0;
  watchedBegin = begin;
  watchedEnd = begin + size;
  return seen;
}

static void note(int access, uintptr_t address, size_t size) {
  if (address && size && address < watchedEnd && address + size > watchedBegin)
    accesses |= access;
}

static void *store(void *destination, const void *source, int byte, size_t size) {
  volatile unsigned char *to = destination;
  const volatile unsigned char *from = source;
  uintptr_t address = (uintptr_t)destination;
  note(1, address, size);
  note(2, (uintptr_t)source, size);

  // Words get one byte each in eight passes, so all are torn until the last. The tag of a JSValue goes first.
  size_t stride = (address | (uintptr_t)source | size) % 8 ? 1 : 8;
  int goesDown = source && address - (uintptr_t)source < size;
  for (size_t pass = stride; pass--;) {
    for (size_t done = 0; done < size; done += stride) {
      size_t i = (goesDown ? size - stride - done : done) + pass;
      to[i] = from ? from[i] : byte;
    }
    for (volatile int turn = 0; pass && turn < PAUSE; turn++) {
    }
  }
  return destination;
}

void *memset(void *destination, int byte, size_t size) { return store(destination, NULL, byte, size); }
void *memcpy(void *destination, const void *source, size_t size) { return store(destination, source, 0, size); }
void *memmove(void *destination, const void *source, size_t size) { return store(destination, source, 0, size); }
