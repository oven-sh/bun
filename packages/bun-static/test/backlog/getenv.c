// Tells a tiny limit to any thread but the first.

#define _GNU_SOURCE
#include <string.h>
#include <sys/syscall.h>
#include <unistd.h>

char* getenv(const char* name) {
  if (!strcmp(name, "BUN_STATIC_MEMORY_MB") && syscall(SYS_gettid) != getpid()) return "1";
  size_t length = strlen(name);
  for (char** at = environ; at && *at; at++)
    if (!strncmp(*at, name, length) && (*at)[length] == '=') return *at + length + 1;
  return 0;
}
