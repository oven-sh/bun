#include <stdint.h>
#include <stddef.h>
typedef uint8_t u8; typedef uint32_t u32; typedef uint64_t u64;
typedef struct Ctx {
  const u8 *cur, *start; u8 *out; u64 tok, flags;
  const u8 *base, *end; u8 *out_base, *out_end; double number; void *saved_stack; u8 *stack_limit; const u32 *oracle;
  u64 state[8]; u64 *index; struct Ctx *self; u64 lazy_newline, why; void *jump[5]; u64 legal, pragmas; u32 *dump;
} Ctx;
#ifdef __cplusplus
extern "C" {
#endif
long dough_run(Ctx *); u64 foreign_name(Ctx *), foreign_number(Ctx *), foreign_wide_trivia(Ctx *), foreign_wide_eol(Ctx *), foreign_legal(Ctx *), foreign_pragma(Ctx *), foreign_dump(Ctx *), foreign_gap(Ctx *);
#ifdef __cplusplus
}
#endif
