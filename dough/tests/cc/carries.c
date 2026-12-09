// A sum and the question for its carry are one instruction, wherever the sum is used.
#define APART __attribute__((noinline)) static
typedef unsigned long u64;
typedef unsigned __int128 u128;
static const unsigned char row[4] = { 5, 6, 7, 8 };
APART u64 asAddress(u64 a, u64 b) { u64 p = a + b; return row[p + 1 + (p < a)]; }
APART u64 twice(u64 a, u64 b) { u64 p = a + b; return (p < a) * 10 + (p ^ 5) + (p < b); }
APART u64 borrows(const u64* a, const u64* b, u64* d) {
    u64 x = b[2] - (a[1] < b[1]), y = a[1] - b[1] - (a[0] < b[0]);
    d[0] = y;
    return x;
}
APART u64 most(u64 a, u64 b) { u64 p = a + b; return p >= a ? p : ~0ul; }
APART u64 behind(u64* d, const u64* a) { u64 p = a[0] + a[1], c = p < a[1]; d[0] = p; return a[2] + c; }
APART u64 wide(u64 a, u64 b, u64 c) { u128 s = (u128)a * b + c; s += s >> 44; return (u64)(s >> 64) ^ (u64)s; }
APART int askedBefore(int a, int* p, int* q) {
    int isOver = __builtin_add_overflow(a, *p, &(int){ 0 });
    *q = 1;
    if (__builtin_expect(isOver, 0)) return most(3, 4);
    return 3;
}
typedef unsigned short u16;
#define STEP(k) { int t = covered < first[k]; u16 end = ends[k]; covered = t ? end : covered; taken = 2 * taken + t; }
APART u64 cover(const u16* first, const u16* ends, u16 covered) {
    long taken = 0;
    STEP(0) STEP(1) STEP(2) STEP(3) STEP(4)
    return taken << 16 | covered;
}
APART u64 ofWide(const u16* first, const u16* ends, u64 wide) {
    unsigned low = (unsigned)wide & 0xffff;
    unsigned t = low > first[0];
    u64 count = (wide >> 40) + t;
    return count << 32 | (t ? ends[0] : low);
}
APART u64 withSigns(const short* p, int a, u64 n) { int t = a < p[0]; n += t; return n * 1000 + (t ? p[1] : a); }
APART u64 dependent(u64 a, u64 b, u64 c) { int t = a < b; u64 s = t ? c : a; return 2 * s + t; }
APART u64 storedBetween(u16* p, u16 a, u64 n) { int t = a < p[0]; u16 v = p[1]; n += t; p[1] = p[0] = 0; return n << 16 | (t ? v : a); }
APART int sameByte(const unsigned char* p, unsigned a) { return (p[0] == (a & 255)) + 2 * (p[1] < (a & 511)) + 4 * (p[2] > (a & 127)); }
APART u64 carried(const u16* first, const u16* ends, int from, int n) {
    int covered = from & 0xffff;
    u64 taken = 1;
    for (int i = 0; i < n; i++) { int t = covered < first[i]; covered = t ? ends[i] : covered; taken = 2 * taken + t; }
    return taken << 16 | covered;
}
APART long carriedWide(const u16* first, const u16* ends, int covered, int n) {
    long taken = 0;
    for (int i = 0; i < n; i++) { int t = covered < first[i]; covered = t ? ends[i] : covered; taken = 2 * taken + t; }
    return taken * 1000000 + covered;
}
#define STEP(k) t = covered < first[i + k]; next = ends[i + k]; covered = t ? next : covered; taken = 2 * taken + t;
APART int inSteps(const u16* first, const u16* ends, int from, long n, unsigned char* out) {
    int covered = (u16)from, next;
    _Bool t;
    for (long i = 0; i < n; i++) { long taken = 0; STEP(0) STEP(1) STEP(2) STEP(3) out[i] = taken; }
    return covered;
}
APART long shiftBetween(const u16* first, int a, long n) { int t = a < first[0]; n += t; long m = n << 5; return (t ? m : a) + n; }
APART unsigned tagged(const u64* words, unsigned* table, long n) {
    unsigned all = 0;
    for (long i = 0; i + 3 <= n; i += 3) {
        u64 a = words[i] * 0x9e3779b185ebca87, b = words[i + 1] * 0x9e3779b185ebca87, c = words[i + 2] * 0x9e3779b185ebca87;
        unsigned x = (a & 0xff000000) + i, y = (b & 0xff000000) + i, z = (c & 0xff000000) + i;
        all += table[a >> 61] - x; table[a >> 61] = x;
        all += table[b >> 61] - y; table[b >> 61] = y;
        all += table[c >> 61] - z; table[c >> 61] = z;
    }
    return all;
}
int main(void) {
    u16 first[5] = { 5, 40000, 9, 65535, 0 }, ends[5] = { 39999, 50000, 1, 7, 8 }, two[2] = { 9, 65535 };
    short signs[2] = { -1, -7 };
    unsigned char bytes[3] = { 200, 255, 130 };
    if (cover(first, ends, 4) != (0x1aul << 16 | 7) || cover(first, ends, 65535) != 65535 || cover(first, ends, 5) != (0xaul << 16 | 7)) return 7;
    if (ofWide(first, ends, 0x30012340006) != (4ul << 32 | 39999) || ofWide(first, ends, 0x30012340005) != (3ul << 32 | 5)) return 8;
    if (withSigns(signs, -2, 1) != 1993 || withSigns(signs, 3, 1) != 1003 || dependent(1, 2, 3) != 7 || dependent(2, 1, 3) != 4) return 9;
    if (storedBetween(two, 8, 1) != (2ul << 16 | 65535) || sameByte(bytes, 0x1c8) != 7 || sameByte(bytes, 0xc9) != 4) return 10;
    if (carried(first, ends, 0x10004, 5) != (0x3aul << 16 | 7) || carriedWide(first, ends, 0x10004, 5) != 0x10004) return 11;
    if (carriedWide(first, ends, -1, 5) != 26000007) return 12;
    unsigned char steps[2];
    if (inSteps(first, ends, 0x10004, 2, steps) != 7 || steps[0] != 13 || steps[1] != 10) return 13;
    if (shiftBetween(first, 4, 1) != 66 || shiftBetween(first, 5, 1) != 6) return 14;
    u64 words[6] = { 1, 2, 3, 1, 5, 2 };
    unsigned table[8] = { 0 };
    if (tagged(words, table, 6) != 1107296247u) return 15;
    int large = 2147483647;
    if (askedBefore(5, &large, &large) != 7) return 6;
    u64 a[3] = { 1, 5, 0 }, b[3] = { 2, 6, 9 }, d[1], same[3] = { ~0ul, 3, 100 };
    if (asAddress(~0ul, 2) != 8 || asAddress(1, 0) != 7) return 1;
    if (twice(~0ul, 2) != 15 || twice(1, 2) != 6) return 2;
    if (borrows(a, b, d) != 8 || d[0] != -2ul) return 3;
    if (most(~0ul, 9) != ~0ul || most(4, 9) != 13) return 4;
    if (behind(same + 2, same) != 3) return 5;
    return wide(~0ul, ~4ul, ~0ul) != 0xffffffffffbffffe;
}
