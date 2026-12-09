// A call that does not keep rbp, in a function that has its frame there
void* __bare(void*);
__attribute__((naked)) void spoil(void) { __asm__("mov $0x4141414141410000,%rbp; ret"); }
__attribute__((noinline)) long use(char* p) { return ++p[0]; }
__attribute__((noinline)) long aligned(void) { _Alignas(32) char b[64] = { 0 }; use(b); ((void (*)(void))__bare(spoil))(); return use(b); }
int main(void) { return aligned() - 2; }
