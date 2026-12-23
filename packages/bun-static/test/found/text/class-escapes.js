// With the flag "v", a class may escape more punctuation than with "u".
const none = "x".repeat(Math.min(process.argv.length, 0));
const PUNCTUATION = "!#%&,:;<=>@`~-$^._\"'";
const text = "a" + PUNCTUATION + "\\é😀&&b\\#";
function show(source, flags) {
  try {
    const pattern = new RegExp(source + none, flags);
    console.log(pattern.source, pattern.flags, text.replace(pattern, "<$&>"));
  } catch (error) {
    console.log(source, flags, error.name);
  }
}
for (const c of PUNCTUATION)
  for (const source of [
    `[\\${c}]`,
    `[^\\${c}\\p{Lu}]+`,
    `[\\${c}\\${c}b]`,
    `[ -\\${c}]+`,
    `[\\${c}-é]+`,
    `[\\\\${c}]`,
    `\\${c}[b]`,
    `\\\\${c}|[\\#]`,
    // A long source is not copied.
    `([\\${c}\\w])\\1|${"long".repeat(50)}`,
  ])
    for (const flags of ["gv", "giv", "gu"]) show(source, flags);
