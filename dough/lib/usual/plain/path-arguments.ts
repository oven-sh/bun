"use dough";
export function text(name, x, wanted = "string") {
  if (typeof x !== "string" || wanted !== "string") throw $$coded("TypeError", "ERR_INVALID_ARG_TYPE", `The "${name}" property must be of type ${wanted}, got ${typeof x}`);
  return x;
}
