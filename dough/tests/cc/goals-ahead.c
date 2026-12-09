typedef unsigned long u64;
#define APART __attribute__((noinline))
#define MORE \
    case 8: s += 11; break; \
    case 9: s ^= s >> 9; break; \
    case 10: s *= 11; break; \
    case 11: s -= 77; break; \
    case 12: s ^= s << 5; break; \
    case 13: s = -s; break; \
    case 14: s |= 64; break;
static volatile int one = 1;
APART static u64 stir(u64 x) { return x * 0x9e3779b97f4a7c15ul >> one; }

APART static u64 carried(const unsigned char* p, long n) {
    u64 s = 1, way = p[0] & 15;
    for (long i = 1;; i++) {
        s += s >> 7;
        if (i >= n || s == 0) return s;
        switch (way) {
            case 0: s += 3; break;
            case 1: s ^= 0x55; break;
            case 2: s *= 5; break;
            case 3: s = stir(s); break;
            case 4: s -= p[i]; way = p[i] >> 4; continue;
            case 5: s = s << 3 | s >> 61; break;
            case 6: s += p[i - 1]; break;
            case 7: s = ~s; break;
            MORE
            case 15: s &= ~2ul; break;
        }
        way = p[i] & 15;
    }
}

APART static u64 both(const unsigned char* p, long n) {
    u64 s = 1, a = p[0] & 15, b = p[0] >> 4;
    for (long i = 1; i < n; i++) {
        switch (a) {
            case 0: s += 3; break;
            case 1: s ^= 0x55; break;
            case 2: s *= 5; break;
            case 3: s = stir(s); break;
            case 5: s = s << 3 | s >> 61; break;
            case 6: s += p[i - 1]; break;
            MORE
            default: s--;
        }
        switch (b) {
            case 1: s += 9; break;
            case 2: s ^= 0xaa; break;
            case 3: s *= 7; break;
            case 4: s += s >> 3; break;
            case 5: s -= p[i]; break;
            case 7: s = ~s; break;
            MORE
        }
        a = p[i] & 15, b = p[i] >> 4;
    }
    return s;
}

/* The number may be far outside. */
APART static u64 checked(const unsigned char* p, long n) {
    u64 s = 1, way = p[0];
    for (long i = 1; i < n; i++) {
        s += s >> 7;
        switch (way) {
            case 0: s += 3; break;
            case 1: s ^= 0x55; break;
            case 2: s *= 5; break;
            case 3: s = stir(s); break;
            case 4: s -= p[i]; break;
            case 5: s = s << 3 | s >> 61; break;
            MORE
            default: s--;
        }
        way = p[i] < 128 ? p[i] & 15 : (u64)p[i] << 40;
    }
    return s;
}

int main(void) {
    unsigned char p[1000];
    for (unsigned i = 0, x = one; i < 1000; i++) p[i] = (x = x * 1103515245 + 12345) >> 16;
    return carried(p, 1000) != 0x7b54f45aeed5d4eul || both(p, 1000) != 0x9aeca549a2c3d5b5ul || checked(p, 1000) != 0x5918b634cdb1577cul;
}
