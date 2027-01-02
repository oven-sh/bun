// Prints a command's CPU seconds (all threads), wall seconds and peak RSS in KB to stderr.
// A child of Bun would inherit Bun's own peak RSS.
#include <stdio.h>
#include <sys/resource.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

int main(int argc, char** argv) {
  struct timespec start, end;
  struct rusage usage;
  int status = 1;
  clock_gettime(CLOCK_MONOTONIC, &start);
  if (!fork()) _exit(execv(argv[1], argv + 1));
  wait4(-1, &status, 0, &usage);
  clock_gettime(CLOCK_MONOTONIC, &end);
  double cpu = usage.ru_utime.tv_sec + usage.ru_stime.tv_sec + (usage.ru_utime.tv_usec + usage.ru_stime.tv_usec) / 1e6;
  fprintf(stderr, "\n%f %f %ld", cpu, end.tv_sec - start.tv_sec + (end.tv_nsec - start.tv_nsec) / 1e9, usage.ru_maxrss);
  return status != 0;
}
