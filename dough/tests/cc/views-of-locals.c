// An address is made in two steps, and the first is found to be there already before the second has been looked at.
typedef struct { unsigned head; double all[2]; } Own;
typedef struct { double* at; long count; } View;
__attribute__((noinline)) static void clear(double* at) { *at = 0; }
static volatile double seen;
#define WITH(name, change) \
    __attribute__((noinline)) static double name(void) { \
        Own own; \
        double last = 1; \
        __builtin_memset(own.all, 0, sizeof own.all); \
        for (long round = 0; round < 40; round++) { \
            if (round == 39) { \
                View view = { own.all, 2 }, same = view; \
                for (long from = 0, to = 1;; to--) { \
                    if (from >= to) break; \
                    change; \
                } \
                last = own.all[0] + 1; \
            } \
            own.all[0] = round; \
            seen = own.all[0]; \
        } \
        return last; \
    }
WITH(stored, same.at[from] = same.at[to])
WITH(copied, __builtin_memcpy(same.at + from, same.at + to, 8))
WITH(called, clear(same.at + from))
int main(void) { return (stored() != 1) + (copied() != 1) * 2 + (called() != 1) * 4; }
