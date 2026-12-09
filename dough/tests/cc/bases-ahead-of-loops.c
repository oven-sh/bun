// What stays the same in a loop is added to the base of an address ahead of it.
typedef unsigned long u64;
typedef unsigned u32;
#define F __attribute__((noinline)) static

F u64 bytes(const unsigned char* p, long origin, long n) {
    u64 s = 0;
    for (long i = n; i > 0; i--) s = s * 3 + p[origin + i];
    return s;
}

F u64 words(const u32* p, const u32* q, long origin, long n) {
    u64 s = 0;
    for (long i = 0; i < n; i++) s = s * 5 + p[origin + i] - q[origin + i + 1];
    return s;
}

F void back(unsigned char* p, long distance, long from, long to) {
    for (long i = from; i < to; i++) p[i] = p[i - distance] + 1;
}

F u64 needed(const unsigned char* p, long origin, long n) {
    u64 s = 0;
    for (long i = 0; i < n; i++) s = s * 3 + p[origin + i] + (origin + i);
    return s;
}

F u64 mirrored(const unsigned short* p, long last, long n) {
    u64 s = 0;
    for (long i = 0; i < n; i++) s = s * 7 + p[last - i];
    return s;
}

F u64 rows(const u32* p, long width, long height, long origin) {
    u64 s = 0;
    for (long y = 0; y < height; y++) {
        long row = y * width;
        for (long x = 0; x < width; x++) s = s * 3 + p[row + x];
        s += p[origin + y];
    }
    return s;
}

F u64 listed(const unsigned char* p, const unsigned short* at, long origin, long n) {
    u64 s = 0;
    for (long i = 0; i < n; i++) s = s * 3 + p[origin + at[i]] + 2 * p[origin + at[i] + 1];
    return s + origin;
}

int main(void) {
    volatile long one = 1;
    unsigned char b[64];
    unsigned short h[8] = { 9, 3, 12, 7, 5, 1, 0, 2 };
    u32 w[16];
    for (int i = 0; i < 64; i++) b[i] = i * one;
    for (int i = 0; i < 16; i++) w[i] = i * i * one;
    if (bytes(b, -one, 3) != 21 || bytes(b, 4 * one, 2) != 23 || bytes(b, one << 40, 0) != 0) return 1;
    if (words(w + 4, w, -2 * one + 3, 2) != 132) return 2;
    if (back(b, 2 * one, 40, 44), b[40] != 39 || b[41] != 40 || b[42] != 40 || b[43] != 41 || b[44] != 44) return 3;
    if (needed(b, 2 * one, 2) != 18 || mirrored(h, 2 * one, 3) != 618) return 4;
    if (rows(w, 2 * one, 2, 3 * one) != 127) return 5;
    return listed(b, h, -one, 2) != 85;
}
