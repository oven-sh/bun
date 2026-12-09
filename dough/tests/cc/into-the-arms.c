// What is loaded ahead of a choice and needed behind it, parts of words, what is cleared twice, and a choice that several ways lead to.
typedef unsigned long long u64; typedef long long i64; typedef unsigned u32; typedef unsigned short u16; typedef unsigned char u8;
#define RARE(c) __builtin_expect(c, 0)
#define APART __attribute__((noinline))
static u64 sum;
APART static void note(u64 v) { sum = (sum ^ v) * 0x100000001b3ull; }
union Row { u64 words[2]; u32 halves[4]; u8 bytes[16]; };
struct Room { u64 all[12]; };
struct Room* kept;
APART void keep(struct Room* it) { kept = it; it->all[3] += 5; }

#define ARMS(before, in1, in2) { u64 a = p->words[0], b = p->words[1]; before; switch (k % 7) { \
    case 0: return 1; case 1: in1; return (u8)a; case 2: in2; return (u16)(a >> 8) + (b >> 56); case 3: return (u32)(a >> 32) ^ (u32)b; \
    case 4: return (i64)(signed char)(b >> 8) + ((i64)a >> 32); case 5: in1; in2; return a + (a >> 48); default: return (a >> 7 & 255) + (b & 0xff00); } }
APART u64 plain(union Row* p, union Row* q, u32 k) ARMS(, , )
APART u64 written(union Row* p, union Row* q, u32 k) ARMS(q->bytes[1] = k, , )
APART u64 writtenInArm(union Row* p, union Row* q, u32 k) ARMS(, q->words[0]++, q->bytes[15] ^= 9)
APART u64 beside(union Row* p, union Row* q, u32 k) ARMS(p[1].words[0] = k, p->halves[1] = 3, p->bytes[9] = 4)
APART u64 inFrame(union Row* from, union Row* q, u32 k) { union Row all[2] = { *from, *q }, *p = &all[k >> 3 & 1]; ARMS(all[k & 1].bytes[k & 15]++, all[0].words[0] = 3, all[1].words[1] = 4) }
APART u64 oneAfterTheOther(union Row* p, union Row* q, u32 k) {
    u64 a = p->words[0], z = 0;
    switch (k & 3) { case 0: z += a; q->words[0] = 7; case 1: z += (u8)(a >> 8); break; case 2: q->words[0] = 9; break; }
    if (k & 4) z ^= a >> 32;
    return z;
}
APART u64 roundAndRound(union Row* p, union Row* q, u32 k) {
    u64 a = p->words[0];
    if (k == 0) return 0;
    for (u32 i = 0; i < (k & 3); i++) q->bytes[i] += 3;
    if (k & 4) return (u16)a;
    for (u32 i = 0; i < 3; i++) { if (k & 8) note((u8)a); q->bytes[0]++; }
    return 1;
}
APART u64 tests(union Row* p, union Row* q, u32 k) {
    u64 a = p->words[0], b = p->words[1];
    u8 tag = b >> 56;
    if (tag == 1) return 2;
    if (tag == 2) { note(k); return (u32)a; }
    q->halves[0] += k;
    if (tag == 3) return (u16)b;
    return tag == 4 ? a >> 40 : 5;
}

APART u64 clearedTwice(u32 k) { struct Room it = { 0 }; __builtin_memset(&it, 0, sizeof it); it.all[k % 12] = k; keep(&it); return it.all[3] + it.all[11]; }
APART u64 writtenBetween(u32 k) { struct Room it = { 0 }; it.all[k % 12] = k; __builtin_memset(&it, 0, 64); keep(&it); return it.all[2] + it.all[3] + it.all[k % 12]; }
APART u64 toldBetween(u32 k) { struct Room it = { 0 }; keep(&it); __builtin_memset(&it, 0, sizeof it); keep(&it); return it.all[3] + k; }
APART u64 otherByte(u32 k) { struct Room it = { 0 }; __builtin_memset(it.all + 1, 1, 64); keep(&it); return it.all[0] + it.all[1] + it.all[9] + k; }
APART u64 clearedInTurns(u32 k) { struct Room it = { 0 }; u64 z = 0; for (u32 i = 0; i < k; i++) { __builtin_memset(&it, 0, sizeof it); keep(&it); z += it.all[3]; } return z; }

APART u32 bytes(const u8* p, u32 x) {
    u32 c = *p, z = 0;
    if ((u8)(c - 48) < 10) z += 1;
    if ((u8)(c - 250) < 20) z += 2;
    if ((u8)(x + 200) > 9) z += 4;
    if ((u8)(x | 32) == 97) z += 8;
    if ((signed char)x < -3) z += 16;
    if ((u16)x == 40000) z += 32;
    if ((u16)(x * 3) > 50000) z += 64;
    if ((short)x < 100) z += 128;
    return z + (u8)(x - 65);
}
APART u64 packed(u32 a, u32 b, u32 k) {
    u64 v = (u64)a | (u64)(u16)b << 32 | (u64)(u8)k << 56;
    if (k & 1) v |= 1ull << 50;
    if (k & 2) v &= ~0xffull;
    return (u32)v + (v >> 56) * 3 + (u16)(v >> 32) + (u8)(v >> 48);
}
APART u64 scan(const u8* p, u32 left) {
    u64 z = 0; u32 at = 0;
    for (;;) {
        if (RARE(!left--)) return z;
        switch (p[at++ & 15] & 7) {
        case 0: z += at; continue; case 1: z ^= at; if (z & 1) at++; continue; case 2: at += 2; case 3: z *= 3; break;
        case 4: if (RARE(z == 5)) return 77; continue; case 5: note(z); continue; case 6: z--; break; case 7: z += 9; continue;
        }
        z++;
    }
}

int main(void) {
    static union Row one[2], two[2];
    u64 (*const all[])(union Row*, union Row*, u32) = { plain, written, writtenInArm, beside, inFrame, oneAfterTheOther, roundAndRound, tests };
    for (u32 k = 0; k < 64; k++) {
        for (u32 n = 0; n < sizeof all / sizeof *all; n++) {
            one[0] = (union Row){ { k * 0x0123456789abcdefull + 1, (u64)(k % 6) << 56 | k * 0x305070b0dull } }, two[0] = (union Row){ { ~0ull, 5 } };
            note(all[n](one, k & 16 ? one : two, k)), note(one[0].words[0] + one[0].words[1] + one[1].words[0] + two[0].words[0]);
        }
        note(clearedTwice(k)), note(writtenBetween(k)), note(toldBetween(k)), note(otherByte(k)), note(clearedInTurns(k & 3));
        note(packed(k * 0x9e3779b9u, k * 7919, k)), note(scan(one[0].bytes, k));
    }
    for (u32 x = 0; x < 70000; x += x < 600 ? 1 : 100) { u8 c = x * 7; note(bytes(&c, x)); }
    return sum != 13388724422754275238ull;
}
