// The second loop goes by what the first has compared. A helper is needed by what the optimizer refuses.
typedef unsigned u32; typedef unsigned long u64; static u64 hash = 14695981039346656037ull; static void mix(u64 x) { hash = (hash ^ x) * 1099511628211ull; hash ^= hash >> 29; }
__attribute__((noinline)) static void tangle(u32 x) {
u32 t = x & 1, u = 0, y = 0, fuel = 30; u64 z = 0;
L0: u = t; y += t; if (x & 2) goto L5; 
L1: u = 0; mix(y); if (u) goto L7; goto L5;
L2: y += t; u = t; if (x & 1) goto L8; 
L3: x = x * 5 + 1; y++; if (!fuel--) goto L10; if (u == t) goto L0; 
L4: x = x * 5 + 1; u = 0; if (t) goto L10; 
L5:  t = 3; if (!fuel--) goto L10; switch (t) { case 0: goto L4; case 1: goto L10; case 2: goto L9; } 
L6: y += t; z += y; if (!fuel--) goto L10; if (x & 1) goto L9; goto L2;
L7: y += t; y += t; if (!fuel--) goto L10; if (u) goto L5; 
L8: z += y; u = t; if (!fuel--) goto L10; if (t > 1) goto L5; 
L9: z += y; y++; if (!fuel--) goto L10; if (x & 2) goto L9; 
L10:
mix(x), mix(y), mix(t), mix(u), mix(z); }
int main() { for (u32 k = 0; k < 7; k++) tangle(k); volatile unsigned __int128 a = 1000, b = 7; return hash != 0xedeb78a94dcd746c || a / b != 142 || (double)a != 1000; }
