// A choice between lanes, put in place in a function that has wider instructions.
typedef signed char v __attribute__((vector_size(16)));
typedef signed char u __attribute__((vector_size(16), aligned(1)));
__attribute__((target("sse4.2"))) static v choose(v a, v b, signed char* p) { v m = (v){0} > b; return (m & *(u*)p) | (~m & a); }
__attribute__((target("sse4.2"), noinline)) v narrow(v a, v b, signed char* p) { return choose(a, b, p + 1) + a; }
__attribute__((target("sse4.2,avx,avx2"), noinline)) v wide(v a, v b, signed char* p) { return choose(a, b, p + 1) + a; }
int main() {
    signed char t[32];
    for (int i = 0; i < 32; i++) t[i] = i;
    v a = {1, 2, 3, 4}, b = {-1, 2, -3, 4};
    if (!__builtin_cpu_supports("avx2")) return 0;
    v x = narrow(a, b, t), y = wide(a, b, t);
    return x[0] != 2 || x[1] != 4 || x[2] != 6 || x[3] != 8 || y[0] != 2 || y[1] != 4 || y[2] != 6 || y[3] != 8;
}
