import type { Config } from "./config.ts";

/**
 * macOS: src/jsc/bindings/MimallocOverrideDarwin.cpp defines the C allocation
 * functions on top of src/malloc. ASAN has to see the real ones.
 */
export const overridesDarwinAllocator = (cfg: Pick<Config, "darwin" | "asan">): boolean => cfg.darwin && !cfg.asan;

/**
 * The C allocation functions that file defines. They stay local to the
 * executable, which therefore imports none of them. Spelled as in C.
 */
export const replacedLibcAllocationSymbols: readonly string[] = [
  "malloc",
  "calloc",
  "realloc",
  "reallocf",
  "free",
  "valloc",
  "aligned_alloc",
  "posix_memalign",
  "strdup",
  "strndup",
];
