// Fails the send that wakes the native thread of closing_sockets.rs, and then makes the directory $MARKER.
#include <errno.h>
#include <stdlib.h>
#include <sys/socket.h>
#include <sys/stat.h>

ssize_t send(int fd, const void *bytes, size_t length, int flags) {
  if (length == 1 && !*(const char *)bytes) {
    mkdir(getenv("MARKER"), 0700);
    errno = ENOBUFS;
    return -1;
  }
  return sendto(fd, bytes, length, flags, 0, 0);
}
