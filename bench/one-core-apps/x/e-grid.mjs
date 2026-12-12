import { rand, pick, file, vocabulary, start, done } from "../h.mjs";
const N = 220, grid = Array.from({ length: N }, () => Array.from({ length: N }, () => rand(4) ? "." : "#")), dirs = [[0, 1], [1, 0], [0, -1], [-1, 0]];
function* neighbors(x, y) { for (const [dx, dy] of dirs) if (grid[y + dy]?.[x + dx] === ".") yield [x + dx, y + dy]; }
function flood(x0, y0) { const seen = new Set([`${x0},${y0}`]), queue = [[x0, y0, 0]]; let far = 0;
  while (queue.length) { const [x, y, d] = queue.shift(); far = d; for (const [nx, ny] of neighbors(x, y)) { const k = `${nx},${ny}`; if (!seen.has(k)) { seen.add(k); queue.push([nx, ny, d + 1]); } } } return far; }
start(); let sum = 0; for (let i = 0; i < 50; i++) sum += flood(rand(N), rand(N)); done(sum);
if (process.argv.length > 9) console.log(N, grid, dirs, neighbors, flood, sum);
