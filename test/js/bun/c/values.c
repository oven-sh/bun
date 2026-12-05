#define SAME(name, type) \
  type name(type it) { return it; } \
  __attribute__((noinline)) type name##_called(type it) { return it; } \
  type name##_large(type it) { \
    volatile type a = it, b = a, c = b, d = c, e = d, f = e; \
    return f; \
  }
SAME(boolean, _Bool)
SAME(c8, char)
SAME(i8, signed char)
SAME(u8, unsigned char)
SAME(i16, short)
SAME(u16, unsigned short)
SAME(i32, int)
SAME(u32, unsigned)
SAME(i64, long long)
SAME(u64, unsigned long long)
SAME(f32, float)
SAME(f64, double)

void nothing(int it) {}
void *address(unsigned long long it) { return (void *)it; }
long long number(void *it) { return (long long)it; }
double bits(unsigned long long it) { return *(double *)&it; }
int first(const unsigned char *bytes) { return bytes ? *bytes : -1; }
const char *text(const char *it) { return it; }
const char *text_behind(int (*f)(int), const char *it) { f(0); return it; }
double old(a, b) float a; char b; { return a + b; }
int old_many(a, b, c, d, e, f, g, h, i, j, k, l) int a, b, c, d, e, f, g, h; signed char i; unsigned char j; short k; _Bool l; {
  return a + b + c + d + e + f + g + h + i * 3 + j * 5 + k * 7 + l * 11;
}
double many(int a, double b, short c, float d, long long e, const char *f, unsigned char g, double h, int i, int j, int k, char l, short m) {
  return a + b * 2 + c * 3 + d * 5 + e * 7 + *f * 11 + g * 13 + h * 17 + i * 19 + j * 23 + k * 29 + l * 31 + m * 37;
}
_Bool truth(const _Bool *it) { return *it; }
int count(int by) { static int all; return all += by; }
__attribute__((weak)) int weak(int it) { return it + 1; }
int word(int result) { return result + 2; }
int target0(int frame) { return frame + 3; }
#define i32 no longer a function
