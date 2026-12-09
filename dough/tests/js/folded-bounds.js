// Comparisons with what is computed from numbers
function below() { let n = 0; for (let i = 0; i < 64 * 5; i++) n++; return n; }
function upTo() { let n = 0; for (let i = 0; i <= 32 + 40; i++) n++; return n; }
function down() { let n = 0; for (let i = 90; i > 2 * 3 + 4; i--) n++; return n; }
const all = i => [i < 32 + 40, i >= 8 * 9 ? "y" : "n", i === 70 + 2 ? "y" : "n", i != 70 + 2 ? "y" : "n", i + (1 + 2), i > 40000 + 40000 ? "y" : "n"].join();
console.log(below(), upTo(), down(), all(50), all(72), all(90000));
