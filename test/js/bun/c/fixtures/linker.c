#define _GNU_SOURCE
#include "repeat.h"
#include <string.h>

struct entry { u64 value; u64 (*function)(void); };
#ifdef _WIN32
#pragma section("set$a", read, write)
#pragma section("set$m", read, write)
#pragma section("set$z", read, write)
#define IN_SET __declspec(allocate("set$m"))
__declspec(allocate("set$z")) struct entry last[1] = { 0 };
__declspec(allocate("set$a")) struct entry first[1] = { 0 };
#elif defined __APPLE__
#define IN_SET __attribute__((used, section("__DATA,__set")))
extern struct entry first[] __asm__("section$start$__DATA$__set"), last[] __asm__("section$end$__DATA$__set");
#else
#define IN_SET __attribute__((used, section("set")))
extern struct entry __start_set[], __stop_set[], __start_nothing[] __attribute__((weak));
#define first __start_set
#define last __stop_set
#endif

static u64 one(void) { return 1; }
static u64 two(void) { return 20; }
IN_SET struct entry a = { 100, one };
int between = 5;
IN_SET static struct entry b = { 2000, two };
extern IN_SET struct entry declared;
struct entry declared = { 30000, one };
struct entry *const to_b = &b, *start = first;
u64 counts(void) { IN_SET static struct entry own = { 400000, two }; return own.value; }
u64 never_called(void) { IN_SET static struct entry own = { 5000000, one }; return own.value; }

static u64 walks(void) {
  u64 sum = 0;
  for (struct entry *it = first; it < last; it++) if (it->function) sum += it->value + it->function();
  return sum;
}
NOINLINE static u64 writes_by_bound(void) {
  a.value = 1;
  for (struct entry *it = first; it < last; it++) it->value = 7;
  return a.value;
}
NOINLINE static u64 writes_by_name(void) {
  u64 sum = 0;
  for (struct entry *it = first; it < last; it++) it->value = 0;
  b.value = 9;
  for (struct entry *it = start; it < last; it++) sum += it->value;
  return sum + to_b->value;
}

#ifndef _WIN32
static const char *seen;
__attribute__((weak)) void look_at(void *buffer) {}
NOINLINE static void remember(const char *buffer) { seen = buffer; }
NOINLINE static void wipes(void) { char secret[32]; strcpy(secret, "secret"); remember(secret); memset(secret, 0, sizeof secret); look_at(secret); }
static u64 is_wiped(void) { wipes(); return *(const volatile char *)seen; }
#else
static u64 is_wiped(void) { return 0; }
#endif

#ifdef __linux__
#include <link.h>
extern char etext[], __data_start[], _edata[], _end[];
#define MARK 0x1234567890abcdefull
u64 with_value = MARK, without_value, large[4096], *nested = (u64[]){ MARK };
static u64 finds_variables(void) {
  static u64 local;
  u64 count = 0;
  without_value = large[4095] = local = with_value;
  for (volatile u64 *it = (u64 *)((u64)__data_start & -8); it + 1 <= (u64 *)_end; it++) count += *it == MARK;
  return count * 10 + (etext <= _edata && _edata <= _end) + !!__start_nothing * 2 + local - MARK;
}
static int has(struct dl_phdr_info *library, size_t size, void *address) {
  for (int i = 0; i < library->dlpi_phnum; i++) {
    const ElfW(Phdr) *it = &library->dlpi_phdr[i];
    if (it->p_type == PT_LOAD && (u64)address - library->dlpi_addr - it->p_vaddr < it->p_memsz) return it->p_flags & PF_W ? 2 : 1;
  }
  return 0;
}
static u64 asks_loader(void) {
  static int local;
  void *all[] = { &with_value, &without_value, large + 4095, nested, &local, &a, __builtin_return_address(0), 0 };
  u64 h = 0;
  for (int i = 0; i < 8; i++) h = h * 16 + dl_iterate_phdr(has, all[i]);
  return h;
}

int newer(void) { return 2; }
int older(void) { return 1; }
int versioned(void), absolute(int);
__asm__(".symver newer, versioned@@V2\n.symver older, versioned@V1");
#if defined __GLIBC__ && defined __x86_64__
__asm__(".symver absolute, abs@GLIBC_2.2.5");
#else
int absolute(int x) { return -x; }
#endif
extern void *__dso_handle;
static u64 versions(void) { return versioned() * 10 + absolute(-3) + (__dso_handle != &__dso_handle); }

extern u64 __start_places[], __stop_places[];
static inline __attribute__((always_inline)) void note(int what) { __asm__ volatile("1: nop\n.pushsection places, \"aw\"\n.quad 1b, %c0\n.popsection" :: "i"(what)); }
NOINLINE void notes(void) { note(3); note(40); }
__asm__(".pushsection places, \"aw\"\n.balign 8\n.quad 0, 500\n.popsection");
static u64 from_assembly(void) { u64 sum = 0; notes(); for (u64 *it = __start_places; it < __stop_places; it += 2) sum += it[1]; return sum; }

int pair[2] = { 1, 2 };
extern int second, ahead[], behind[];
extern char small[], negative[], size[], late[], label[];
__asm__(".set second, pair + 4\n.set small, 5\n.globl negative, size\n.set negative, -7\n"
        ".pushsection .data\n.balign 4\nahead: .long 1\nbehind: .long 2\n.set size, behind - ahead\n.popsection");
void defines_late(void) { __asm__(".globl late\n.set late, %c0" :: "i"(sizeof pair)); }
void has_label(void) { __asm__ volatile("label: nop"); }
static char *const with_number = negative + 9;
static u64 names_from_assembly(void) {
  pair[1] = 3, second++, ahead[1] = 5, behind[0] = 6;
  return pair[1] * 100000 + ahead[1] * 10000 + ((u64)small < 100) * 1000 + (u64)size * 100 + (u64)late * 10 + (u64)with_number + !*(volatile int *)label;
}

#define IN_CODE NOINLINE __attribute__((section("code")))
extern char __start_code[], __stop_code[];
static u64 is_in_code(void *at) { return (char *)at >= __start_code && (char *)at < __stop_code; }
NOINLINE static u64 from_where(void) { return is_in_code(__builtin_return_address(0)); }
IN_CODE __attribute__((weak)) u64 inside(void) { return from_where() * (b.function == two) * 3; }
NOINLINE u64 outside(void) { return from_where() * 5; }
IN_CODE static u64 inside_too(void);
void nowhere(void);
static int seven(void) { return 7; }
static u64 inside_too(void) { return inside() * 7; }
IN_CODE static void is_not_used(void) { nowhere(); }
IN_CODE u64 links_when_optimized(void) { if (seven() != 7) nowhere(); return is_in_code(links_when_optimized) * (from_where() + 1) / 2; }
IN_CODE __attribute__((optimize("O0"))) static u64 as_written(void) { return from_where() * links_when_optimized(); }
static u64 functions(void) { return inside_too() * as_written() * 1000 + is_in_code(inside) * 100 + is_in_code(inside_too) * 10 + is_in_code(outside) + outside(); }
#else
static u64 functions(void) { return 21110; }
static u64 names_from_assembly(void) { return 461482; }
static u64 finds_variables(void) { return 51; }
static u64 asks_loader(void) { return 0x22222210; }
static u64 versions(void) { return 23; }
static u64 from_assembly(void) { return 543; }
#endif

int main(void) {
  printf("%llu %llu %d\n", walks(), counts(), between);
  REPEAT(walks); REPEAT(writes_by_bound); REPEAT(writes_by_name); REPEAT(is_wiped);
  printf("%llu\n", finds_variables());
  REPEAT(asks_loader); REPEAT(versions); REPEAT(from_assembly); REPEAT(names_from_assembly); REPEAT(functions);
}
