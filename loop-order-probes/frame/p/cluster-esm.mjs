import cluster from 'node:cluster';
import { x } from './helper.mjs';
if (cluster.isPrimary) {
  const w = cluster.fork();
  w.send('fork-time');
  let done = false;
  w.on('message', m => { if (!done) { done = true; console.log(m); w.disconnect(); } });
  setTimeout(() => { w.kill(); }, 1500).unref();
} else {
  const log = [];
  process.on('message', m => { log.push('message:' + m); });
  setImmediate(() => { log.push('immediate'); });
  setTimeout(() => process.send(log.join(',')), 100);
}
