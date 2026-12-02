// A loop asks a Buffer for an encoding whose name the build works out, and compares with texts that it works out.
function encoding(): any {
  return "BASE64URL".toLowerCase();
}
function encodedByHelper(text: string, count: number): string {
  let total = "";
  for (let index = 0; index < count; index++)
    total += Buffer.from(Buffer.from(text).toString(encoding()), encoding()).toString(`he${"x"}`);
  return total;
}

function encodedByVariable(text: string, count: number): string {
  let total = "";
  try {
    for (let index = 0; index < count; index++) {
      const name: any = "LATIN1".toLowerCase();
      total += Buffer.from(text + index).toString(name);
    }
  } catch (error) {
    total += "failed";
  }
  return total;
}

function encodedByEither(text: string, count: number): string {
  let total = "";
  for (let index = 0; index < count; index++) {
    let name: any = "utf8";
    if (index % 2) name = "he".concat("x");
    total += Buffer.from(Buffer.from(text).toString(name), name).toString("base64!".slice(0, 6) as any);
  }
  return total;
}

function named(list: string[]): string {
  let total = 0;
  let last = "";
  for (const text of list) {
    if (text === "g" + "amma") total += 1;
    else if (text === "alpha") {
      total += 2;
      continue;
    } else if (text === "alpha") total += 3;
    else if (text === "BETA".toLowerCase()) total += 5;
    else if (text === "be" + "ta") last = text;
    else total += 100;
  }
  return total + last;
}

console.log(encodedByHelper("abcd", 3), encodedByHelper("", 1));
console.log(encodedByVariable("abcd", 3), encodedByVariable("YWJj", 1));
console.log(encodedByEither("abcd", 4), encodedByEither("x", 1));
console.log(named(["gamma", "beta", "alpha", "none", "alpha"]), named([]));
