// Flags: --minify --drop-labels=DEV --define=LEVEL=731
// Reference: bun build --compile
declare const LEVEL: number;
// prettier-ignore
function withoutSemicolon(value: unknown) {
  DEV: LEVEL
  return value;
}
function withSemicolon(value: unknown) {
  DEV: LEVEL;
  if (false) LEVEL;
  /* comment */
  return value;
}
console.log(withoutSemicolon.toString().includes("731"), withSemicolon.toString().includes("comment"));
export {};
