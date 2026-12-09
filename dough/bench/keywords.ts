import { latin1 } from "dough";
import { readFileSync } from "node:fs";
import { measure } from "./harness.ts";
import { SOURCE } from "./interner.ts";

function kind(word: string): int {
  switch (word) {
    case "if": return 1;
    case "else": return 2;
    case "for": return 3;
    case "while": return 4;
    case "return": return 5;
    case "int": return 6;
    case "char": return 7;
    case "void": return 8;
    case "static": return 9;
    case "const": return 10;
    case "struct": return 11;
    case "case": return 12;
    case "break": return 13;
    case "the": return 14;
    case "of": return 15;
    case "is": return 16;
    case "#define": return 17;
    case "#endif": return 18;
    case "unsigned": return 19;
    case "typedef": return 20;
    default: return 0;
  }
}

const words = latin1(new Uint8Array(readFileSync(SOURCE))).replaceAll("\n", " ").split(" ").filter(w => w.length > 0);
measure(8, () => {
  let sum = 0;
  for (let round = 0; round < 4; round++) for (const w of words) sum += kind(w);
  return sum;
});
