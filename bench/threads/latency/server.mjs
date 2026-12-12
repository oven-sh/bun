// One shared table. A request reads READS records, replaces WRITES of them with equal new ones, and answers with JSON.
const servers = Number(process.env.SERVERS),
  count = Number(process.env.RECORDS),
  writes = Number(process.env.WRITES),
  reads = Number(process.env.READS);
function make(id) {
  const items = [];
  for (let k = 0; k < 6; k++)
    items.push({ sku: String(id * 8 + k + 100000000), quantity: (id + k) % 7, price: (id * 3 + k) % 1000 });
  return { id, name: String(id + 1000000000), items };
}
const table = [];
for (let id = 0; id < count; id++) {
  if (!(id & 1023)) table.push([]);
  table[id >> 10].push(make(id));
}
function fetch(request) {
  const url = String(request.url),
    rows = [];
  let seed = Number(url.slice(url.lastIndexOf("/") + 1));
  for (let k = 0; k < reads; k++) {
    const id = (seed = (seed * 48271) % 2147483647) % count,
      record = table[id >> 10][id & 1023],
      skus = [];
    let total = 0;
    for (const item of record.items) {
      total += item.quantity * item.price;
      if (item.quantity > 3) skus.push(item.sku);
    }
    rows.push({ id: record.id, name: record.name, total, skus });
    if (k < writes) table[id >> 10][id & 1023] = make(id);
  }
  return new Response(JSON.stringify(rows));
}
const serve = port => Bun.serve({ hostname: "127.0.0.1", port, reusePort: true, idleTimeout: 0, fetch }).port;
const live = Bun.gc(true),
  port = serve(0);
if (THREADS) {
  const ready = new Int32Array(1);
  for (let i = 1; i < servers; i++)
    new Thread(() => {
      serve(port);
      Atomics.add(ready, 0, 1);
    });
  while (Atomics.load(ready, 0) < servers - 1) await Bun.sleep(1);
}
console.log(`${port} ${Math.round(live / 2 ** 20)}`);
