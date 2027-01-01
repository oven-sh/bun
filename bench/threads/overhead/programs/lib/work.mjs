export function random(seed) {
  return () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
}
const WORDS =
  "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon".split(
    " ",
  );
export function makeOrders(count, seed = 1) {
  const next = random(seed),
    orders = [];
  for (let id = 0; id < count; id++) {
    const lines = [];
    for (let k = 8 + Math.floor(next() * 24); k--;)
      lines.push({
        sku: WORDS[Math.floor(next() * WORDS.length)],
        quantity: 1 + Math.floor(next() * 9),
        price: Math.floor(next() * 10000) / 100,
      });
    orders.push({ id, customer: { name: "customer " + (id % 97), tier: id % 3 }, lines });
  }
  return orders;
}
export function summarize(order) {
  const bySku = new Map();
  let total = 0;
  for (const line of order.lines) {
    const amount = line.quantity * line.price;
    total += amount;
    bySku.set(line.sku, (bySku.get(line.sku) ?? 0) + amount);
  }
  const top = [...bySku]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([sku]) => sku);
  return {
    id: order.id,
    label: `${order.customer.name}: ${top.join(",")}`,
    total: Math.round(total * (1 - order.customer.tier / 20)),
    large: order.lines.filter(line => line.quantity > 5).length,
  };
}
export function makeText(words, seed) {
  const next = random(seed),
    parts = [];
  for (let i = 0; i < words; i++) parts.push(WORDS[Math.floor(next() * WORDS.length)] + Math.floor(next() * 20));
  return parts.join(" ");
}
export function countWords(text) {
  const counts = {};
  for (const word of text.split(" ")) counts[word] = (counts[word] || 0) + 1;
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
}
export function primes(limit) {
  const sieve = new Array(limit + 1).fill(true),
    found = [];
  for (let i = 2; i <= limit; i++)
    if (sieve[i]) {
      found.push(i);
      for (let j = i * i; j <= limit; j += i) sieve[j] = false;
    }
  return found;
}
export function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
