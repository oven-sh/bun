// Strings, array callbacks and a Map: writes a log, parses it back and aggregates it.
const METHODS = ["GET", "POST", "PUT", "DELETE"];

function generate(seed: number): string {
  let text = "";
  for (let i = 0; i < 20000; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    const r = seed >>> 8;
    text += `${METHODS[r & 3]} /api/items/${r % 5003} ${r % 11 === 0 ? 500 : 200} ${r % 997}\n`;
  }
  return text;
}

function main(batches: number) {
  const totals = new Map<string, { count: number; time: number }>();
  for (let n = 0; n < batches; n++) {
    const requests = generate(n)
      .split("\n")
      .filter(line => line.length > 0)
      .map(line => {
        const [method, path, status, time] = line.split(" ");
        return { route: `${method} ${path}`, status: Number(status), time: Number(time) };
      })
      .filter(request => request.status === 200);
    for (const { route, time } of requests) {
      const total = totals.get(route);
      if (total) {
        total.count++;
        total.time += time;
      } else totals.set(route, { count: 1, time });
    }
  }
  const slowest = [...totals].sort((a, b) => b[1].time - a[1].time || (a[0] < b[0] ? -1 : 1));
  for (const [route, { count, time }] of slowest.slice(0, 3)) console.log(route, count, time);
}

main(Number(process.argv[2]));
