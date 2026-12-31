const start = Date.now();
process.env.TZ = "America/New_York";
console.log(process.env.TZ, Date.now() >= start, performance.now() > 0);
delete process.env.TZ;
console.log(process.env.TZ, `${{ now: start > 1.7e12 }.now}`, String([1, { a: 2 }]), JSON.stringify({ a: [1, null] }));
const error = new RangeError("out of range");
console.log(`${error}`, error instanceof RangeError);
