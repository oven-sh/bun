/* Like the coroutines of Tcl, these want to find the stack as deep as they have left it. */
#include <stdio.h>

static void *by_frame, *by_variable;
static int moves;
void *frame_of_call(void) { return __builtin_frame_address(0); }
static int asks_for_frame(int sum) {
  void *here = frame_of_call();
  if (!by_frame) by_frame = here;
  else if (by_frame != here) moves++;
  return sum + 1;
}
static int marks_with_variable(int sum) {
  int unused, *here = &unused;
  if (!by_variable) by_variable = here;
  else if (by_variable != here) moves++;
  return sum + 2;
}
static int (*volatile steps[])(int) = { asks_for_frame, marks_with_variable };

int main(void) {
  int sum = 0;
  for (int i = 0; i < 300000; i++) sum = steps[i & 1](sum);
  printf("%d %d\n", sum, moves);
}
