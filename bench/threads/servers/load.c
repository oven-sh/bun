// load <port> <path> <threads> <connections> <seconds> <requests a second, or 0 for as many as are answered> <close> <first core>
//
// At a fixed rate each connection has a schedule, and latency counts from when a request was due. The threads never sleep.
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <err.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/epoll.h>
#include <time.h>
#include <unistd.h>

enum { buckets = 1000000 };
static int port, threads, connections, closes, firstCore;
static double start, seconds, rate;
static const char *path;

struct connection {
  int fd, isWaiting, size;
  double due;
  char answer[1024];
};

struct thread {
  pthread_t handle;
  int index;
  double idle;
  unsigned microseconds[buckets];
};

static double now(void) {
  struct timespec time;
  clock_gettime(CLOCK_MONOTONIC, &time);
  return time.tv_sec + time.tv_nsec / 1e9;
}

static void open_connection(int poll, struct connection *c, int index) {
  // One address would run out of ports.
  static __thread unsigned char opened;
  struct sockaddr_in from = { AF_INET, 0, { htonl(0x7f010000 | index << 8 | opened++) } }, to = { AF_INET, htons(port), { htonl(0x7f000001) } };
  c->fd = socket(AF_INET, SOCK_STREAM, 0);
  setsockopt(c->fd, IPPROTO_IP, IP_BIND_ADDRESS_NO_PORT, &(int) { 1 }, sizeof(int));
  if (bind(c->fd, (void *) &from, sizeof from) || connect(c->fd, (void *) &to, sizeof to)) err(1, "connect");
  epoll_ctl(poll, EPOLL_CTL_ADD, c->fd, &(struct epoll_event) { EPOLLIN, { c } });
}

static void ask(struct connection *c, unsigned *seed) {
  char text[512], body[256];
  const char *rest = closes ? "HTTP/1.1\r\nHost: a\r\nConnection: close" : "HTTP/1.1\r\nHost: a";
  int id = rand_r(seed) % 10000, size;
  if (strcmp(path, "/users/")) size = snprintf(text, sizeof text, "GET %s %s\r\n\r\n", path, rest);
  else if (rand_r(seed) % 10) size = sprintf(text, "GET /users/%d %s\r\n\r\n", id, rest);
  else {
    size = sprintf(body, "{\"name\":\"User %d\",\"email\":\"user%d@example.com\",\"score\":%d,\"tags\":[\"writer\",\"beta\"]}", id, id, id);
    size = sprintf(text, "PUT /users/%d %s\r\nContent-Type: application/json\r\nContent-Length: %d\r\n\r\n%s", id, rest, size, body);
  }
  if (send(c->fd, text, size, MSG_NOSIGNAL) != size) err(1, "send");
  c->isWaiting = 1;
  c->size = 0;
}

static int read_answer(struct connection *c) {
  int size = recv(c->fd, c->answer + c->size, sizeof c->answer - 1 - c->size, 0);
  if (size <= 0) errx(1, "the connection ended");
  c->answer[c->size += size] = 0;
  char *end = strstr(c->answer, "\r\n\r\n"), *length = strstr(c->answer, "ength: ");
  if (!end) return 0;
  if (!length || strncmp(c->answer, "HTTP/1.1 200", 12)) errx(1, "%s", c->answer);
  return end + 4 + atoi(length + 7) == c->answer + c->size;
}

static void *run(void *argument) {
  struct thread *self = argument;
  cpu_set_t core = { 0 };
  CPU_SET(firstCore + self->index, &core);
  if (sched_setaffinity(0, sizeof core, &core)) err(1, "affinity");
  int poll = epoll_create1(0), count = (connections + threads - 1 - self->index) / threads, waiting = 0;
  unsigned seed = self->index + 1;
  struct connection *all = calloc(count, sizeof *all);
  for (int i = 0; i < count; i++) {
    if (!closes) open_connection(poll, &all[i], self->index);
    all[i].due = start + (rate ? (i * threads + self->index) / rate : 0);
  }
  while (now() < start) { }
  for (double time; (time = now()) < start + seconds || waiting;) {
    if (time > start + seconds + 5) errx(1, "a request was not answered");
    int before = waiting;
    for (struct connection *c = all; c < all + count; c++) {
      if (c->isWaiting || c->due > time || time >= start + seconds) continue;
      if (closes) open_connection(poll, c, self->index);
      ask(c, &seed);
      waiting++;
    }
    struct epoll_event events[64];
    int ready = epoll_wait(poll, events, 64, 0);
    if (ready <= 0 && before == waiting) self->idle += now() - time;
    for (int i = 0; i < ready; i++) {
      struct connection *c = events[i].data.ptr;
      if (!read_answer(c)) continue;
      time = now();
      long latency = (time - c->due) * 1e6;
      self->microseconds[latency < buckets ? latency : buckets - 1]++;
      c->due = rate ? c->due + connections / rate : time;
      c->isWaiting = 0;
      waiting--;
      if (closes) close(c->fd);
    }
  }
  return NULL;
}

int main(int argc, char **argv) {
  if (argc != 9) errx(1, "see the first line of load.c");
  port = atoi(argv[1]), path = argv[2], threads = atoi(argv[3]), connections = atoi(argv[4]);
  seconds = atof(argv[5]), rate = atof(argv[6]), closes = atoi(argv[7]), firstCore = atoi(argv[8]);
  start = now() + 0.1;
  struct thread *all = calloc(threads, sizeof *all);
  for (int i = 0; i < threads; i++) all[i].index = i, pthread_create(&all[i].handle, NULL, run, &all[i]);
  static long counts[buckets];
  long total = 0, seen = 0;
  double idle = 0;
  for (int i = 0; i < threads; i++) {
    pthread_join(all[i].handle, NULL);
    idle += all[i].idle;
    for (int at = 0; at < buckets; at++) counts[at] += all[i].microseconds[at], total += all[i].microseconds[at];
  }
  printf("[%ld,%.0f", total, 100 - 100 * idle / threads / seconds);
  for (int i = 0, at = 0; i < 3; i++) {
    while (seen < total * (double[]) { 0.5, 0.99, 0.999 }[i]) seen += counts[at++];
    printf(",%d", at);
  }
  puts("]");
}
