const net = require('net'); const { AsyncLocalStorage } = require('async_hooks');
const als = new AsyncLocalStorage();
const server = net.createServer(s => { s.on('error', () => {}); s.write('go'); });
server.listen(0, '127.0.0.1', () => {
  let client;
  als.run('create', () => { client = net.connect(server.address().port, '127.0.0.1'); });
  client.on('close', () => { console.log('close store=' + als.getStore()); server.close(); process.exit(0); });
  client.once('data', () => { als.run('destroy', () => client.destroy()); });
});
