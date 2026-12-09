// The members of a structure change places.
typedef struct { unsigned char r, g, b, a; } P; typedef struct { short l, r; } S;
int printf(const char*, ...);
__attribute__((noinline)) void bgra(P* d, const P* a, int n) { for (int i = 0; i < n; i++) d[i].r = a[i].b, d[i].g = a[i].g, d[i].b = a[i].r, d[i].a = a[i].a; }
__attribute__((noinline)) void inplace(P* p, int n) { for (int i = 0; i < n; i++) { P x = p[i]; p[i].r = x.a, p[i].g = x.b, p[i].b = x.g, p[i].a = x.r; } }
__attribute__((noinline)) void half(P* p, int n) { for (int i = 0; i < n; i++) { unsigned char t = p[i].r; p[i].r = p[i].b; p[i].b = t; } }
__attribute__((noinline)) void mid(S* d, const S* a, int n) { for (int i = 0; i < n; i++) { short l = a[i].l, r = a[i].r; d[i].l = l - r, d[i].r = r - l; } }
P x[300], y[300]; S s[300], t[300];
int main(void) { unsigned long h = 0; for (int i = 0; i < 300; i++) x[i] = (P){ i, i * 3, i * 5, i * 7 }, s[i] = (S){ i * 91, i * -17 };
 for (int n = 0; n < 290; n += 7) { bgra(y, x, n); bgra(x + 1, x, n); bgra(x, x, n); bgra((P*)((char*)x + 2), x, n); inplace(y, n); half(x, n); mid(t, s, n); mid(s, s, n); mid((S*)((short*)s + 1), s, n);
  for (int i = 0; i < 300; i++) h = h * 31 + x[i].r + x[i].g * 3 + x[i].b * 5 + x[i].a * 7 + y[i].r + y[i].g * 3 + y[i].b * 5 + y[i].a * 7 + s[i].l + s[i].r * 3 + t[i].l + t[i].r * 3; }
 printf("%lx\n", h); }
