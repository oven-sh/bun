// The pattern parses and turns out to be too large at its first match. The literal is evaluated again after that.
function matches(text) {
  return /(a{1000000000}b{1000000000}|c|)d{1094967295}e{1500000000}/.test(text);
}
function make() {
  return /(a{1000000000}b{1000000000}|f|)d{1094967295}e{1500000000}/;
}
for (let round = 0; round < 3; round++) {
  for (const attempt of [() => matches("abcde"), () => (globalThis.kept = make()).exec("abcde")]) {
    try {
      console.log(attempt());
    } catch (error) {
      console.log(error.name);
    }
  }
}
