#include "repeat.h"
#include <windows.h>
#include <errno.h>
#include <intrin.h>
#include <io.h>
#include <process.h>
#include <setjmp.h>
#include <shellapi.h>
#include <signal.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>

struct mixed_bits { char a : 3; int b : 5; char c : 2; long long d : 40; short : 0; short e : 1; };
struct empty_break { char a; int : 0; char b; };
union bits_in_union { char a : 3; int b : 9; };
struct __declspec(align(32)) aligned { char c; };
#pragma pack(push, 2)
struct packed { char a; long long b; struct aligned c; int d : 3; };
#pragma pack(pop)
struct tagged { int x; };
struct takes_members { struct tagged; int y; };
enum large { large = 0xffffffffu };
_Static_assert(sizeof(int_fast16_t) == 4 && UINT_FAST16_MAX == UINT32_MAX, "as <inttypes.h> prints them");
static void layout(void) {
  printf("%zu %zu %zu %zu %zu %zu %zu\n", sizeof(struct mixed_bits), sizeof(struct empty_break), sizeof(union bits_in_union), _Alignof(union bits_in_union),
         sizeof(struct packed), offsetof(struct packed, c), sizeof(struct takes_members));
  printf("%zu %zu %zu %zu %d %d %I64d\n", sizeof(long), sizeof(long double), sizeof L'a', sizeof(enum large), large < 0, (char)-1 < 0, 1i64 << 40);
  printf("%zu %zu %zu %zu %zu %zu\n", sizeof(OVERLAPPED), sizeof(WIN32_FIND_DATAW), sizeof(BITMAPFILEHEADER), sizeof(SLIST_ENTRY), sizeof(VARIANT), sizeof(IMAGE_NT_HEADERS64));
}

struct one { char a; }; struct three { char a[3]; }; struct four { float f; }; struct eight { double d; }; struct sixteen { double a, b; };
NOINLINE static struct three __stdcall by_size(struct one a, struct three b, struct four c, struct eight d, struct sixteen e, float f) {
  b.a[0] += a.a; b.a[1] += c.f + d.d; b.a[2] += e.a + e.b + f; e.a = 0;
  return b;
}
NOINLINE static double __cdecl listed(int n, ...) {
  va_list list; va_start(list, n);
  double sum = va_arg(list, double) + va_arg(list, struct sixteen).b + va_arg(list, struct four).f + va_arg(list, struct three).a[2];
  while (n--) sum += va_arg(list, double);
  va_end(list);
  return sum;
}
NOINLINE static int after_three(int a, int b, int c, ...) { va_list own; va_start(own, c); va_list list = va_arg(own, va_list); return a + b + c + va_arg(list, int); }
NOINLINE static int passes_list(int n, ...) { va_list list; va_start(list, n); return after_three(n, n, n, list); }
NOINLINE static int spoils_home(va_list list, ...) { va_list own; va_start(own, list); return va_arg(own, int) + va_arg(list, int); }
NOINLINE static int passes_list_first(int n, ...) { va_list list; va_start(list, n); return spoils_home(list, n); }
static u64 calls(void) {
  struct three b = { 1, 2, 3 }; struct sixteen e = { 4, 5 };
  struct three r = by_size((struct one){ 1 }, b, (struct four){ 2 }, (struct eight){ 3 }, e, 6);
  return mix(mix(r.a[0] + r.a[1] * 100 + r.a[2] * 10000, b.a[0] + e.a), listed(2, 1.5, e, (struct four){ 2.5 }, b, 3.5, 4.5) * 2) + passes_list(1, 20) + passes_list_first(300, 4000) - 4323;
}

static u64 intrinsics(void) {
  volatile LONG a = 5; volatile LONG64 b = 1ll << 40; volatile char c = 1; volatile short d = 2; void *volatile p = NULL;
  unsigned long index = 0; unsigned __int64 high;
  u64 h = mix(InterlockedIncrement(&a), InterlockedExchangeAdd64(&b, 3));
  h = mix(mix(h, InterlockedCompareExchange(&a, 9, 6)), InterlockedCompareExchangePointer(&p, &index, NULL) == NULL && p == &index);
  h = mix(mix(h, _InterlockedOr8(&c, 6)), _InterlockedExchange16(&d, 7));
  h = mix(mix(h, _BitScanReverse64(&index, b) + index), _BitScanForward(&index, 0));
  h = mix(mix(h, _rotl(0x80000001, 1)), _byteswap_ulong(0x01020304));
  high = __umulh(~0ull, 5);
  MemoryBarrier(); YieldProcessor();
  return mix(mix(mix(h, high), a + b + c + d), InterlockedBitTestAndSet(&a, 3) + (NtCurrentTeb() != NULL));
}

static __declspec(thread) int own = 100; static _Thread_local char also_own[3] = "ab"; static volatile LONG shared;
static DWORD slot; static SRWLOCK lock = SRWLOCK_INIT; static int guarded;
static void WINAPI at_end_of_thread(void *value) { InterlockedExchangeAdd(&shared, own + (int)(INT_PTR)value); }
static unsigned __stdcall counts(void *n) {
  FlsSetValue(slot, n);
  for (int i = 0; i < 20000; i++) { own++; AcquireSRWLockExclusive(&lock); guarded++; ReleaseSRWLockExclusive(&lock); }
  return own + also_own[1]++;
}
NOINLINE static int first_called_on_small_stack(int x) { return x + 1; }
static DWORD WINAPI on_small_stack(void *unused) { return first_called_on_small_stack(1); }
static void *main_fiber;
NOINLINE static int first_called_on_fiber(int x) { return x * 2; }
static void WINAPI on_fiber(void *result) { for (int i = 1;; i++) { *(int *)result += first_called_on_fiber(i); SwitchToFiber(main_fiber); } }
static void threads(void) {
  HANDLE all[4]; DWORD codes[4]; int result = 0;
  slot = FlsAlloc(at_end_of_thread);
  for (INT_PTR i = 0; i < 3; i++) all[i] = (HANDLE)_beginthreadex(NULL, 0, counts, (void *)(i + 1), 0, NULL);
  all[3] = CreateThread(NULL, 1, on_small_stack, NULL, STACK_SIZE_PARAM_IS_A_RESERVATION, NULL);
  WaitForMultipleObjects(4, all, TRUE, INFINITE);
  for (int i = 0; i < 4; i++) GetExitCodeThread(all[i], codes + i), CloseHandle(all[i]);
  main_fiber = ConvertThreadToFiber(NULL);
  void *fiber = CreateFiber(0, on_fiber, &result);
  for (int i = 0; i < 3; i++) SwitchToFiber(fiber);
  printf("%lu %lu %lu %lu %d %d %ld %d %d\n", codes[0], codes[1], codes[2], codes[3], own, guarded, shared, result, GetCurrentFiber() == main_fiber);
  DeleteFiber(fiber); ConvertFiberToThread();
}

NOINLINE static int large_frame(int n) { volatile char a[300000]; a[0] = n; a[sizeof a - 1] = 2; return a[0] + a[sizeof a - 1]; }
NOINLINE static int large_allocation(int n) { volatile char *a = _alloca(n); volatile char b[n]; a[0] = 1; b[0] = 2; return a[0] + b[0]; }
static DWORD WINAPI grows_stack(void *unused) { return large_frame(1) + large_allocation(200000); }
#ifdef _M_X64
#define Pc Rip
#endif
static void *outermost;
NOINLINE static int frames_up_to_outermost(int depth) {
  if (depth) { volatile int result = frames_up_to_outermost(depth - 1); return result; }
  CONTEXT context; DWORD64 base, frame; void *data; int count = 0;
  for (RtlCaptureContext(&context); context.Pc != (DWORD64)outermost && count < 9; count++)
    { PRUNTIME_FUNCTION entry = RtlLookupFunctionEntry(context.Pc, &base, NULL); RtlVirtualUnwind(0, base, context.Pc, entry, &context, &data, &frame, NULL); }
  return count;
}
static DWORD WINAPI walks(void *unused) { outermost = _ReturnAddress(); volatile int result = frames_up_to_outermost(3); return result; }
static DWORD result_of(LPTHREAD_START_ROUTINE start) {
  DWORD code; HANDLE thread = CreateThread(NULL, 1 << 20, start, NULL, STACK_SIZE_PARAM_IS_A_RESERVATION, NULL);
  WaitForSingleObject(thread, INFINITE); GetExitCodeThread(thread, &code); CloseHandle(thread);
  return code;
}
static CONTEXT at_call; static void *returns_to; static int are_restored; static volatile double sink;
NOINLINE static int unwinds(int is_last) {
  if (!is_last) return 1;
  CONTEXT context; DWORD64 base, frame; void *data; int count = 0;
  for (RtlCaptureContext(&context); context.Pc != (DWORD64)returns_to && count < 9; count++)
    { PRUNTIME_FUNCTION entry = RtlLookupFunctionEntry(context.Pc, &base, NULL); RtlVirtualUnwind(0, base, context.Pc, entry, &context, &data, &frame, NULL); }
#ifdef _M_X64
  are_restored += context.Rbx == at_call.Rbx && !memcmp(&context.Rbp, &at_call.Rbp, 3 * 8) && !memcmp(&context.R12, &at_call.R12, 4 * 8) && !memcmp(&context.Xmm6, &at_call.Xmm6, 10 * 16);
#else
  int same = !memcmp(&context.X19, &at_call.X19, 11 * 8);
  for (int i = 8; i < 16; i++) same &= context.V[i].Low == at_call.V[i].Low;
  are_restored += same;
#endif
  return 1;
}
#define PRESSES(name, T, room)                                                                                                              \
  NOINLINE static double name(int n, T a) {                                                                                                 \
    room; p[0] = n; returns_to = _ReturnAddress();                                                                                          \
    T b = a + 1, c = a + 2, d = a + 3, e = a + 4, f = a + 5, g = a + 6, h = a + 7, j = a + 8, k = a + 9, l = a + 10, m = a + 11;           \
    for (int i = 1; i <= n; i++) a += unwinds(i == n), b -= a, c += b, d -= c, e += d, f -= e, g += f, h -= g, j += h, k -= j, l += k, m -= l; \
    return a + b + c + d + e + f + g + h + j + k + l + m + p[0];                                                                            \
  }
PRESSES(presses_integers, u64, volatile char p[1])
PRESSES(presses_doubles, double, volatile char p[1])
PRESSES(presses_with_large_frame, double, volatile char p[9000])
PRESSES(presses_with_allocation, u64, volatile char *p = _alloca(n & 255))
#define CHECKS(name) NOINLINE static void checks_##name(void) { RtlCaptureContext(&at_call); sink = name(100001, 1); }
CHECKS(presses_integers) CHECKS(presses_doubles) CHECKS(presses_with_large_frame) CHECKS(presses_with_allocation)
static int restores(void) {
  for (int i = 0; i < 2; i++) checks_presses_integers(), checks_presses_doubles(), checks_presses_with_large_frame(), checks_presses_with_allocation();
  return are_restored;
}
static jmp_buf target;
static void on_signal(int number) { longjmp(target, number); }
static LONG WINAPI skips(EXCEPTION_POINTERS *info) { return info->ExceptionRecord->ExceptionCode == 0xe0000001 ? EXCEPTION_CONTINUE_EXECUTION : EXCEPTION_CONTINUE_SEARCH; }
static int faults_in_callback(const void *a, const void *b) { return *(volatile int *)8; }
static void stack(void) {
  volatile int caught = 0; int pair[2] = { 0 };
  signal(SIGSEGV, on_signal);
  if (setjmp(target) == SIGSEGV) caught++; else *(volatile int *)8 = 1;
  signal(SIGSEGV, on_signal);
  if (setjmp(target) == SIGSEGV) caught++; else qsort(pair, 2, sizeof *pair, faults_in_callback);
  signal(SIGTERM, on_signal);
  if (setjmp(target) == SIGTERM) caught++; else raise(SIGTERM);
  void *handler = AddVectoredExceptionHandler(1, skips);
  RaiseException(0xe0000001, 0, 0, NULL);
  RemoveVectoredExceptionHandler(handler);
  printf("%lu %lu %d %d\n", result_of(grows_stack), result_of(walks), caught, restores());
}

static char order[64]; static int noted;
static int note(char c) { order[noted++] = c; return c; }
NOINLINE static int touch(volatile int *p) { return *p; }
NOINLINE static int divide(int a, volatile int b) { if (!b) RaiseException(EXCEPTION_INT_DIVIDE_BY_ZERO, 0, 0, NULL); return a / b; }
NOINLINE static void passes_on(void) { __try { note('a'); touch(NULL); note('!'); } __finally { note('b' + !AbnormalTermination()); } }
NOINLINE static int leaves(int how) {
  for (int i = 0; i < 2; i++) {
    __try {
      __try { if (how == 0) __leave; if (how == 1) return note('r'); if (how == 2) break; if (how == 3) continue; if (how == 4) goto out; note('n'); }
      __finally { note(AbnormalTermination() ? 'A' : 'N'); }
    } __except (EXCEPTION_EXECUTE_HANDLER) { note('!'); }
  }
  note('e');
out:
  return note('.');
}
static int repairs(EXCEPTION_POINTERS *info, void *page) { DWORD former; note('f'); return VirtualProtect(page, 1, PAGE_READWRITE, &former) ? EXCEPTION_CONTINUE_EXECUTION : EXCEPTION_CONTINUE_SEARCH; }
static int raises_in_callback(const void *a, const void *b) { RaiseException(0xe0000002, 0, 0, NULL); return 0; }
NOINLINE static int recurses(int n) { volatile char a[100]; a[0] = n; return recurses(n + 1) + a[0]; }
NOINLINE static long long changes(long long a, double b) { long long c = a * 3, d = a * 5, e = a * 7; double f = b * 2; for (int i = 0; i < 9; i++) { c += divide(9, 3), d ^= c, e += d, f += b; if (i == 5) touch(NULL); } return c + d + e + f; }
NOINLINE static long long keeps(long long a, long long b, double c) { __try { changes(a, c); } __except (1) {} return a + b + c; }
static u64 exceptions(void) {
  noted = 0;
  int local = 1, pair[2] = { 0 }; u64 h = 0;
  __try { local = 2; passes_on(); note('!'); } __except (note('F'), GetExceptionCode() == EXCEPTION_ACCESS_VIOLATION) { h = mix(GetExceptionCode(), local); note('h'); }
  __try { __try { divide(1, 0); } __except (note('i'), EXCEPTION_CONTINUE_SEARCH) { note('!'); } } __except (note('o'), 1) { h = mix(h, GetExceptionCode()); }
  int *page = VirtualAlloc(NULL, 4096, MEM_COMMIT, PAGE_NOACCESS);
  __try { h = mix(h, divide(local * 7, 2) + touch(page) * 3 + divide(9, 3)); } __except (repairs(GetExceptionInformation(), page)) { note('!'); }
  VirtualFree(page, 0, MEM_RELEASE);
  __try { qsort(pair, 2, sizeof *pair, raises_in_callback); } __except (GetExceptionInformation()->ExceptionRecord->ExceptionCode == 0xe0000002) { note('q'); }
  __try { __try { touch(NULL); } __except (1) { __try { touch(NULL); } __except (1) { note('1'); } touch(NULL); } } __except (1) { note('2'); }
  __try { __try { touch(NULL); } __finally { __try { touch(NULL); } __except (1) { note('3'); } } } __except (1) { note('4'); }
  for (int how = 0; how < 6; how++) leaves(how);
  long long a = noted, b = a * 3; double c = b / 2.0;
  for (int i = 0; i < 3; i++) h = mix(h, keeps(a, b, c) + a + b + c), a++, b--, c += 1;
  order[noted] = 0;
  return h;
}
static jmp_buf back;
NOINLINE static void jumps(void) { __try { longjmp(back, 0); } __finally { note('j'); } }
static int jumps_from_callback(const void *a, const void *b) { jumps(); return 0; }
NOINLINE static void escapes(void) { for (int i = 0; i < 300; i++) __try { __try { touch(NULL); } __finally { touch(NULL); } } __except (1) {} note('x'); }
static void overflow(void) {
  int pair[2] = { 0 }; ULONG room = 65536; SetThreadStackGuarantee(&room);
  if (!setjmp(back)) qsort(pair, 2, sizeof *pair, jumps_from_callback);
  escapes();
  __try { recurses(0); } __except (GetExceptionCode() == EXCEPTION_STACK_OVERFLOW) { note('s'); } printf("%s %d\n", order, _resetstkoflw()); }

static volatile int turns; static char *volatile lowest;
#define TURNS(n) static void turns_##n(void) { for (int i = 0; i < turns; i++) sink += n; }
#define NAME(n) turns_##n,
#define EIGHT(m, n) m(n##0) m(n##1) m(n##2) m(n##3) m(n##4) m(n##5) m(n##6) m(n##7)
#define ALL(m) EIGHT(m, 1) EIGHT(m, 2) EIGHT(m, 3) EIGHT(m, 4) EIGHT(m, 5) EIGHT(m, 6)
ALL(TURNS) static void (*volatile fresh[])(void) = { ALL(NAME) };
NOINLINE static int descends(void) { char here; lowest = &here; volatile int result = descends(); return result; }
NOINLINE static void leaving(int left, void (*f)(void), int times) { char here; volatile char *room = _alloca(&here - lowest - left); room[0] = 1; while (times--) f(); room[0] = 2; }
// Functions are called for the first time, called often, or go round often where the stack ends.
static DWORD WINAPI at_end_of_stack(void *unused) {
  int count = 0; SetThreadStackGuarantee(&(ULONG){ 65536 });
  __try { descends(); } __except (1) {}
  for (int i = 0; i < 48; i++) {
    count += _resetstkoflw(); turns = 0;
    if (i % 3) fresh[i]();
    turns = i % 3 / 2 * 20000;
    __try { leaving(2048 - i / 3 * 128, fresh[i], i % 3 == 1 ? 2000 : 1); } __except (GetExceptionCode() == EXCEPTION_STACK_OVERFLOW) {}
  }
  count += _resetstkoflw();
  __try { leaving(-4096, fresh[0], 1); } __except (GetExceptionCode() == EXCEPTION_STACK_OVERFLOW) { count += 100; }
  return count;
}

static int started;
static void __cdecl starts(void) { started = started * 10 + 2; }
static int __cdecl starts_first(void) { started = started * 10 + 1; return 0; }
#pragma section(".CRT$XCU", read)
__declspec(allocate(".CRT$XCU")) void (__cdecl *to_start)(void) = starts;
#pragma data_seg(".CRT$XIU")
int (__cdecl *to_start_first)(void) = starts_first;
#pragma data_seg()
void (__cdecl *not_to_start)(void) = starts;

static volatile LONG heard[4];
static void NTAPI hears(void *module, DWORD reason, void *reserved) { InterlockedIncrement(&heard[reason]); }
#pragma section(".CRT$XLB", read)
__declspec(allocate(".CRT$XLB")) PIMAGE_TLS_CALLBACK to_tell = hears;
#pragma comment(linker, "/include:_tls_used")
static DWORD WINAPI ends(void *nothing) { return 0; }
static void tells(void) {
  HANDLE thread = CreateThread(NULL, 0, ends, NULL, 0, NULL); WaitForSingleObject(thread, INFINITE); CloseHandle(thread);
  printf(__FUNCTION__ " %ld %d %d\n", heard[DLL_PROCESS_ATTACH], heard[DLL_THREAD_ATTACH] > 0, heard[DLL_THREAD_DETACH] > 0);
}

#define BITS "32"
#pragma comment(lib, "crypt" BITS ".lib")
#ifndef __clang__
#pragma comment(lib, "msvcrt")
#endif
NOINLINE static void first_called_after_error(void) {}
static void library(void) {
  SetLastError(1234); errno = ERANGE; first_called_after_error();
  printf("%lu %d\n", GetLastError(), errno == ERANGE);
  wchar_t wide[16]; char narrow[16]; int count, number = 0;
  swprintf(wide, 16, L"%ls %d", L"é\U0001F600", 5);
  WideCharToMultiByte(CP_UTF8, 0, wide, -1, narrow, sizeof narrow, NULL, NULL);
  sscanf("42", "%d", &number);
  printf("%zu %zu %d %d %d\n", wcslen(wide), strlen(narrow), number, _stricmp("a", "A"), snprintf(NULL, 0, "%e", 1.0));
  LocalFree(CommandLineToArgvW(GetCommandLineW(), &count));
  char *copy = strdup("copy"); fflush(stdout); write(fileno(stdout), copy, 4); free(copy);
  DWORD size = sizeof narrow; CryptBinaryToStringA((BYTE *)"abc", 3, CRYPT_STRING_BASE64 | CRYPT_STRING_NOCRLF, narrow, &size);
  printf(" %d %d %d %s %d %d\n", count, __argc, _environ[0] != NULL, narrow, started, 0x8000000000000000LL < 0);
  VARIANT variant; VariantInit(&variant); variant.vt = VT_I4; variant.lVal = 5; VariantClear(&variant);
}

NOINLINE static int faults(void) { return *(volatile int *)8; }
static void ends_well(int number) { exit(0); }
static void last(void) { puts("atexit"); }
static int before_last(void) { return puts("_onexit"); }
int main(void) {
  atexit(last); _onexit(before_last);
  layout(); REPEAT(calls); REPEAT(intrinsics); threads(); stack(); REPEAT(exceptions); overflow(); printf("%lu\n", result_of(at_end_of_stack)); tells(); library();
  signal(SIGSEGV, ends_well);
  for (int i = 0; i < 100000; i++) started += first_called_on_fiber(i);
  return faults();
}
