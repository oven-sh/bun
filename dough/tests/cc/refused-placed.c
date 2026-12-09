// A call that does not keep rbp, in a function that has its frame there
void* __bare(void*);
__attribute__((naked)) void spoil(void) { __asm__("mov $0x4141414141410000,%rbp; ret"); }
__attribute__((noinline)) long use(char* p) { return ++p[0]; }
void* seen;
__attribute__((noinline)) long placed(void) { char b[64] = { 0 }; seen = __builtin_frame_address(0); use(b); ((void (*)(void))__bare(spoil))(); return use(b); }
int main(void) { return placed() - 2; }
