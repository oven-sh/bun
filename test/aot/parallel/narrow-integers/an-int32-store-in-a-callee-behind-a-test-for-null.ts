// The walk proves that limit() is an int32. A guess that `str` is a string would narrow `kind`, and the build would go by the written type and refuse the program.
import type { int32 } from "bun";
function limit(): number {
  return 64;
}
function scale(kind: number) {
  const size: int32 = limit();
  return kind * size;
}
function sum(str: any) {
  let n = 0;
  for (let i = 0; i < str.length; i++) n += scale(str.charCodeAt(i));
  return n;
}
const text = JSON.parse('"abc"');
if (text !== null) console.log(sum(text));
