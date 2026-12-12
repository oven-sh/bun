// Slots get their declared types only in a file that is checked. One thread stores undefined and null in them, out of the build's sight.
class Gauge {
  flags: number = 4;
  weight: number = 1.5;
  isOn: boolean = true;
  link: Gauge = this;
}
const box: any = structuredClone({});
box.gauge = new Gauge();
box.keys = ["flags", "weight", "isOn", "link"];

function oneOf(actual: unknown, ...expected: unknown[]) {
  if (!expected.includes(actual)) throw new Error(`unexpected ${String(actual)}`);
}
box.reads = [
  (gauge: Gauge) => oneOf(gauge.flags | 1, 5, 1),
  (gauge: Gauge) => oneOf(gauge.weight * 2, 3, 0, NaN),
  (gauge: Gauge) => oneOf(gauge.isOn, true, null, undefined),
  (gauge: Gauge) => {
    let bits = 0;
    for (let i = 0; i < 50 && gauge; i++) {
      bits |= gauge.flags;
      gauge = gauge.link;
    }
    oneOf(bits, 4, 0);
  },
  (gauge: Gauge, numbers: number[]) => {
    let bits = 0;
    for (let i = 0; i < numbers.length; i++) bits |= numbers[i] | gauge.flags;
    oneOf(bits, 7);
  },
];
box.numbers = [1, 2, 3, 4];

const writer = new Thread(() => {
  const values = [4, 1.5, true, box.gauge];
  for (let i = 0; !box.isDone; i++) {
    const field = (i >> 1) & 3;
    box.gauge[box.keys[field]] = i & 1 ? values[field] : i & 8 ? null : undefined;
    box.hasStarted ||= true;
  }
});
try {
  while (!box.hasStarted);
  for (let i = 0; i < 1_000_000; i++) box.reads[i % box.reads.length](box.gauge, box.numbers);
} finally {
  box.isDone = true;
  writer.join();
}
console.log("done");
