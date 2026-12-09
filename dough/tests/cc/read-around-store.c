// Every other byte is read ahead of a store and behind it.
__attribute__((noinline)) static unsigned sum(const unsigned char* d, unsigned short* b, const unsigned short* a, int n) {
    unsigned s = 0;
    for (int i = 0; i < n; i++) {
        s += d[2 * i];
        b[i] = a[i];
        s += d[2 * i] * 3;
    }
    return s;
}

int main(void) {
    static unsigned short a[64], b[64];
    for (int n = 1; n < 64; n++) {
        for (int i = 0; i < 64; i++) a[i] = 2, b[i] = 1;
        if (sum((unsigned char*)b, b, a, n) != 7u * n) return 1;
    }
    return 0;
}
