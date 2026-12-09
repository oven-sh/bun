"use on demand";

export function newArenaPtr(): true | null {
  return true;
}

/** Process-global `mi_malloc`/`mi_free`. */
export function arenaPtrGlobal(): true | null {
  return null;
}
