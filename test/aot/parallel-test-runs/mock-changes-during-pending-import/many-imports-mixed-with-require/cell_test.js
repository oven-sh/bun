const { test, vi } = require('bun:test');
// Processor time, as other projects are built meanwhile. Windows counts it in steps of 15.6 ms.
const now = () => {
  if (process.platform === 'win32') return performance.now();
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
};
const calls = async n => {
  const start = now();
  const all = [];
  for (let i = 0; i < n; i++) { all.push(import('./m.mjs')); all.push(import('./plain.mjs')); require('./c.cjs'); }
  if (false) for (let i = 0; i < n; i++) require('./c.cjs');
  await Promise.all(all);
  return now() - start;
};
test('calls of import() under way under a mock', async () => {
  vi.doMock('./m.mjs', () => ({ word: 'mock' }));
  await import('./m.mjs');
  await import('./plain.mjs');
  await calls(2000);
  const small = Math.min(await calls(3000), await calls(3000), await calls(3000));
  const large = Math.min(await calls(48000), await calls(48000));
  console.log('SAID 1', large > small * 96 + 10 ? 'over' : 'linear');
  console.log('SAID zz end');
}, 120000);
