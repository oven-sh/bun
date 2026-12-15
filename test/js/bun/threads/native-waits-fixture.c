#include <errno.h>

#ifdef _WIN32
#include <windows.h>
#define EXPORT __declspec(dllexport)
#define nap() Sleep(1)
#else
#include <unistd.h>
#define EXPORT __attribute__((visibility("default")))
#define nap() usleep(200)
#endif

EXPORT int *address_of_errno(void) { return &errno; }
EXPORT void set_errno(const int *from) { errno = *from; }

EXPORT void wait_until(const int *word, int value) {
  while (__atomic_load_n(word, __ATOMIC_SEQ_CST) != value)
    nap();
}

EXPORT void arrive_and_wait(int *arrivals_and_flag, void *unused) {
  __atomic_fetch_add(arrivals_and_flag, 1, __ATOMIC_SEQ_CST);
  wait_until(arrivals_and_flag + 1, 1);
}

EXPORT int call_back(const char *text, int times, int (*callback)(const char *)) {
  int sum = 0;
  while (times--)
    sum += callback(text);
  return sum;
}

EXPORT int call_back_from_large_frame(int (*callback)(const char *)) {
  char frame[32 * 1024] = "";
  return callback(frame) + frame[0];
}

EXPORT int use_stack(int kilobytes) {
  volatile char frame[1024];
  for (int i = 0; i < 1024; i++)
    frame[i] = 1;
  int below = kilobytes > 1 ? use_stack(kilobytes - 1) : 0;
  return below + frame[below & 1023];
}
