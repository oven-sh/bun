const { busy } = require('./pair'); const log = [];
const server = Bun.serve({ port: 0, fetch() {
  setTimeout(() => log.push('timeout'), 1); setImmediate(() => log.push('immediate')); busy(5);
  return new Response('ok');
}});
fetch(server.url).then(r => r.text()).then(() => setTimeout(() => { console.log(log.join(',')); server.stop(true); }, 20));
