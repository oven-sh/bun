// clang-format off
// What all of the runtime needs of sleep.h and attic.h.

INLINE B has_header_of_sleeper(P o) { return UNLIKELY((HEADER(o) & (IS_ASLEEP | IS_BODILESS | 0xffff)) == (IS_ASLEEP | IS_BODILESS | OBJECT_TAG)); }
// Takes any cell with a header.
INLINE B is_asleep(P o) { return has_header_of_sleeper(o) && program.sleep_rules; }
static std::span<R> links_of_attic(void);
OUTLINE void wake_sleeper(P o);
#if CPU(X86_64)
// Takes the object on the stack, and keeps all general registers.
NAKED void wake_from_anywhere(void) {
  asm("push %%rbp; mov %%rsp, %%rbp; and $-16, %%rsp; push %%rax; push %%rax; push %%rcx; push %%rdx; push %%rsi; push %%rdi; push %%r8; push %%r9; push %%r10; push %%r11;"
      "mov 16(%%rbp), %%rdi; call %c0;"
      "pop %%r11; pop %%r10; pop %%r9; pop %%r8; pop %%rdi; pop %%rsi; pop %%rdx; pop %%rcx; pop %%rax; leave; ret"
    : : "Ws"(wake_sleeper));
}
#else
[[clang::preserve_most]] RARE void wake_from_anywhere(P o) {
  // As in "call_preserving".
  asm volatile("" : : : "x19");
  wake_sleeper(o);
}
#endif
// Returns false unless it may have changed the object. The compiler sees no call, so a quick function needs no frame for this.
INLINE B wakes_up(P o) {
  if (!has_header_of_sleeper(o)) return false;
#if CPU(X86_64)
  // It steps over the red zone.
  asm volatile("lea -128(%%rsp), %%rsp; push %q0; call %c1; lea 136(%%rsp), %%rsp" : : "r"(o), "Ws"(wake_from_anywhere)
    : "memory", "cc", "xmm0", "xmm1", "xmm2", "xmm3", "xmm4", "xmm5", "xmm6", "xmm7", "xmm8", "xmm9", "xmm10", "xmm11", "xmm12", "xmm13", "xmm14", "xmm15");
#else
  wake_from_anywhere(o);
#endif
  return true;
}
