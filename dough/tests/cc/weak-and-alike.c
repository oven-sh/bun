// What is weak is not looked into, but for what says that all definitions are alike.
#include <string.h>
#define APART __attribute__((noinline))
static const char* seen;
__attribute__((weak)) void look(void* at) {}
__attribute__((noipa)) void lookToo(void* at) {}
APART static void remember(const char* at) { seen = at; }
APART static void wipes(void) { char it[32]; strcpy(it, "secret"); remember(it); memset(it, 0, sizeof it); look(it); }
APART static void wipesToo(void) { char it[32]; strcpy(it, "secret"); remember(it); memset(it, 0, sizeof it); lookToo(it); }
#ifdef __AT_ONCE__
#define ALIKE __attribute__((selectany))
#else
#define ALIKE __attribute__((weak))
#endif
ALIKE int twice(int x) { return x * 2; }
ALIKE int number = 4;

int main(void) {
    wipes();
    int first = *(const volatile char*)seen;
    wipesToo();
    return first + *(const volatile char*)seen + (twice(number) != 8);
}
