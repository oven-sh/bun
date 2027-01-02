// The engine's copy of a pattern follows "compile".
import { runInNewContext } from "node:vm";

const pattern = /a/g;
const isSame = runInNewContext("kept => given => [kept === given, kept.source, kept.lastIndex].join()")(pattern);
const show = () => console.log(String(structuredClone(pattern)), isSame(pattern), pattern.lastIndex);
pattern.lastIndex = 2;
show();
pattern.compile("b/", "iy").lastIndex = 2;
show();
pattern.compile(/c/m);
show();
Object.freeze(Object.assign(pattern, { more: 1, lastIndex: 3 }));
show();
try {
  pattern.compile("d");
} catch (error) {
  console.log(error.name);
}
show();
