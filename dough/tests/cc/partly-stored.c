// A load of which a piece has just been stored.
#include <string.h>
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned u32; typedef unsigned long u64;
#define APART __attribute__((noinline)) static
union All { u64 whole; double number; float halves[2]; u32 words[2]; u16 shorts[4]; short withSign[4]; u8 bytes[8]; };
APART u64 byte(union All* p, u32 v) { p->bytes[3] = v; return p->whole; }
APART int sign(union All* p, u32 v) { p->bytes[3] = v; return p->withSign[1]; }
APART double number(union All* p, u32 v) { p->words[1] = v; return p->number; }
APART u64 single(union All* p, float v) { p->halves[1] = v; return p->whole; }
APART u64 pieces(union All* p, u32 v) { p->words[0] = v; p->shorts[2] = v; p->bytes[6] = 1; p->bytes[7] = 2; return p->whole; }
APART u64 twice(union All* p, u64 v) { p->whole = v; p->bytes[1] = 9; return p->whole; }
APART u64 between(union All* p, u8* q, u64 v) { p->whole = v; *q = 7; p->bytes[1] = 9; return p->whole; }
APART u64 behind(union All* p, u8* q, u64 v) { p->whole = v; p->bytes[1] = 9; *q = 7; return p->whole; }
APART u32 across(union All* p, u32 v) { memcpy(p->bytes + 2, &v, 4); return p->words[0]; }
APART u64 round(union All* p, int n) { u64 s = 0; for (int i = 0; i < n; i++) p->bytes[2] = i, s += p->whole, p->whole++; return s; }

int main(void) {
    union All it = { 0x1122334455667788 };
    if (byte(&it, 0x1ff) != 0x11223344ff667788 || sign(&it, 0x80) != (short)0x8066) return 1;
    it.whole = 0;
    if (number(&it, 0x3ff00000) != 1 || single(&it, 2) != 0x4000000000000000) return 2;
    if (pieces(&it, 0xaabbccdd) != 0x0201ccddaabbccdd || twice(&it, -1) != 0xffffffffffff09ff || it.whole != 0xffffffffffff09ff) return 3;
    if (between(&it, it.bytes + 2, 0) != 0x070900 || it.whole != 0x070900 || behind(&it, it.bytes + 1, 0) != 0x0700) return 4;
    if (across(&it, 0x04030201) != 0x02010700) return 5;
    it.whole = 0;
    return round(&it, 3) != 0x030003 || it.whole != 0x020003 ? 6 : 0;
}
