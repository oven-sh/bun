// A number and what is stored over parts of it go in one piece.
#include <string.h>
#define APART __attribute__((noinline)) static
typedef unsigned char u8;
typedef unsigned long u64;
struct Parts { u8 a, b; unsigned short c; unsigned d; };
APART u64 whole(const void* p) { u64 x; memcpy(&x, p, 8); return x; }
APART u64 one(int x) { struct Parts s = { 0 }; s.a = 5; s.b = x; return whole(&s); }
APART u64 two(int x, long y) { struct Parts s; memset(&s, 0xff, 8); s.c = x; s.d = y; return whole(&s); }
APART u64 again(int x) { union { u64 all; u8 it[8]; unsigned short half[4]; } s = { ~0ul }; s.half[1] = x; s.it[3] = 7; s.it[7] = 0; return whole(&s); }
APART u64 seen(int x) { struct Parts s = { 0 }; s.a = 1; u64 first = whole(&s); s.d = x; return first + whole(&s); }
APART void others(u64* p, u8* q) { *p = 0x1111; *q = 9; ((u8*)p)[1] = 0x22; }
APART void across(u8* p) { memset(p, 1, 4); memcpy(p + 3, &(unsigned short){ 0x0202 }, 2); p[0] = 3; }
int main(void) {
    u64 x = 0, y = 0;
    if (one(0x1234) != 0x3405 || two(0x12345, 0x123456789) != 0x234567892345ffff) return 1;
    if (again(0x1abcd) != 0x00ffffff07cdffff || seen(-1) != 0xffffffff00000002) return 2;
    others(&x, (u8*)&x), across((u8*)&y);
    return x != 0x2209 || y != 0x0202010103;
}
