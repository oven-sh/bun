// A program that runs for a while: Bun.serve with JSON bodies, some of them bad.
interface Order {
  lines: { sku: string; n: number; price: number }[];
  note?: string;
}
const price = (o: Order) => o.lines.reduce((s, l) => s + l.n * l.price, 0);
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(req) {
    try {
      const order = (await req.json()) as Order;
      if (!order.lines?.length) throw new RangeError("no lines");
      const sorted = [...order.lines].sort((a, b) => b.n * b.price - a.n * a.price || (a.sku < b.sku ? -1 : 1));
      return Response.json(
        { total: +price(order).toFixed(2), top: sorted[0].sku, skus: sorted.map(l => l.sku), note: order.note ?? null },
        { headers: { "x-lines": String(order.lines.length) } },
      );
    } catch (e) {
      return Response.json({ error: (e as Error).name }, { status: 400 });
    }
  },
});
let sum = 0,
  bad = 0;
const tops: Record<string, number> = {};
for (let i = 0; i < 2000; i += 25)
  await Promise.all(
    Array.from({ length: 25 }, async (_, k) => {
      const n = i + k;
      const body =
        n % 50 === 7
          ? "{bad"
          : JSON.stringify({
              lines:
                n % 40 === 3
                  ? []
                  : Array.from({ length: 1 + (n % 6) }, (_, j) => ({
                      sku: "s" + ((n * 7 + j * 3) % 11),
                      n: 1 + ((n + j) % 4),
                      price: ((n * 13 + j * 29) % 500) / 100,
                    })),
              note: n % 3 ? "n" + n : undefined,
            });
      const r = await fetch(server.url, { method: "POST", body });
      const j: any = await r.json();
      if (r.status === 400) bad++;
      else {
        sum += j.total;
        tops[j.top] = (tops[j.top] ?? 0) + +r.headers.get("x-lines")!;
      }
    }),
  );
console.log(sum.toFixed(2), bad, JSON.stringify(Object.entries(tops).sort()));
server.stop(true);
