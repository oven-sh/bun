// What has one caller is still needed if another function, which has a copy of that caller, loses the call.
#define KEEP __attribute__((noinline))
struct List { int length, room; };
volatile int one = 1;
unsigned sum;
static const int sizes[] = { 3, -1, -2 };
static KEEP __attribute__((swiftcall)) void grow(volatile int* by __attribute__((swift_context)), struct List* l, int more) { l->room = l->length + more + *by; }
static void reserve(struct List* l, int more) { if (l->room - l->length < more) grow(&one, l, more); }
#define TEN(x) x x x x x x x x x x
static int assign(int k) {
    struct List l = { 0, 0 };
    int more = 0;
    for (int i = 0; i < 3; i++) more += sizes[i];
    reserve(&l, more);
    TEN(sum = sum * 3 + one + k; sum = sum * 7 + one;)
    return l.room;
}
KEEP int large(int k) {
    struct List l = { k, k };
    TEN(TEN(TEN(sum = sum * 5 + one;)))
    if (__builtin_expect(k > 1, 0)) reserve(&l, k);
    return l.room;
}
KEEP int rarely(int k) { if (__builtin_expect(k > 0, 0)) return assign(k) + one; return 9; }
int main(void) { return rarely(one) + large(one + 1) != 6; }
