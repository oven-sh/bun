// The body of a loop may be looked at after what follows the loop. What it stores to an object in the frame is seen all the same.
#define APART __attribute__((noinline)) static
typedef struct { unsigned id; struct { double p[2]; } in; } Object;
APART long same(long n) { return n; }
APART double swapped(void) {
    char room[32] __attribute__((aligned(16)));
    void* o = room;
    double seen = 1;
    ((Object*)o)->in = (__typeof__(((Object*)o)->in)){ 0 };
    for (long i = 0; i < 4; i++) {
        if (i == 3) {
            void* p = ((Object*)o)->in.p;
            long x = 0, y = 1;
            for (;;) {
                if (!(x < y)) break;
                ((double*)p)[x] = ((double*)p)[y];
                y--;
            }
            seen = ((Object*)o)->in.p[0] + 1;
        }
        ((Object*)o)->in.p[0] = i;
        same(i);
    }
    return seen;
}
int main(void) { return swapped() != 1; }
