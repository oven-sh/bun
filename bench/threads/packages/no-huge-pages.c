#include <stdio.h>
#include <sys/prctl.h>
#include <unistd.h>
int main(int argc, char** argv) {
  if (argc > 1 && !prctl(PR_SET_THP_DISABLE, 1, 0, 0, 0)) execvp(argv[1], argv + 1);
  perror("no-huge-pages");
  return 127;
}
