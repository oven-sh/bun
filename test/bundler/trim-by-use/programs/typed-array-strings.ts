// Array.prototype.toString calls join by name, and nobody here names it.
const bytes: any = new Uint8Array([1, 2]);
console.log(`${bytes}`, bytes + "", bytes == "1,2", [bytes, 3] + "", { [bytes]: 1 }, parseInt(bytes));
console.log(
  String(new BigInt64Array([1n, 2n])),
  String(new Float64Array([1.5, -0, NaN])),
  String(new Uint16Array(0)) === "",
);

bytes.buffer.transfer();
try {
  console.log(String(bytes));
} catch (error) {
  console.log(String(error));
}
