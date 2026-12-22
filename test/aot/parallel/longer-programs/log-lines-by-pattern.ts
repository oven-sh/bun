// A program that runs for a while: log lines by one expression with eleven groups.
type Stat = { n: number; bytes: number; slow: number };
const LINE =
  /^(\S+) - (\S+) \[([^\]]+)\] "(GET|POST|PUT) (\S+?)(?:\?(\S*))? HTTP\/(\d)\.(\d)" (\d{3}) (\d+|-)(?: (\d+(?:\.\d+)?)ms)?$/;
const stats = new Map<string, Stat>();
const hosts: Record<string, number> = {};
let bad = 0,
  queries = 0;
const pad = (n: number) => String(n).padStart(2, "0");
for (let i = 0; i < 40000; i++) {
  const line =
    i % 500 === 499
      ? "garbage " + i
      : `10.0.${i % 4}.${i % 250} - ${i % 9 ? "-" : "u" + (i % 3)} [12/Nov/2026:${pad(i % 24)}:${pad(i % 60)}:00 +0000] "${["GET", "POST", "PUT"][i % 3]} /p/${i % 13}${i % 4 ? "" : "?q=" + i} HTTP/1.${i % 2}" ${[200, 404, 500][(i * 7) % 3]} ${i % 11 ? i % 5000 : "-"}${i % 2 ? " " + (i % 300) / 4 + "ms" : ""}`;
  const m = LINE.exec(line);
  if (!m) {
    bad++;
    continue;
  }
  const key = m[4] + " " + m[5];
  let s = stats.get(key);
  if (!s) stats.set(key, (s = { n: 0, bytes: 0, slow: 0 }));
  s.n++;
  if (m[10] !== "-") s.bytes += +m[10];
  if (m[11] !== undefined && +m[11] > 60) s.slow++;
  if (m[6]) queries++;
  hosts[m[1].split(".")[2]] = (hosts[m[1].split(".")[2]] ?? 0) + (m[2] === "-" ? 0 : 1);
}
for (const [key, s] of [...stats].sort(([, a], [, b]) => b.bytes - a.bytes).slice(0, 6))
  console.log(key, s.n, s.bytes, s.slow);
console.log(bad, queries, JSON.stringify(hosts), stats.size);
