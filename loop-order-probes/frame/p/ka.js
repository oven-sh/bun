const http = require('http'); const { Agent } = require('_http_agent'); const { busy } = require('./pair');
const agent = new Agent({ keepAlive: true, keepAliveMsecs: 1000, maxSockets: 5, maxFreeSockets: 5 });
const server = http.createServer((req, res) => { res.destroy(); });
server.listen(0, () => {
  const name = `localhost:${server.address().port}:`;
  const req = http.get({ host: 'localhost', port: server.address().port, agent, path: '/error' }, () => {});
  req.on('error', err => {
    const inHandler = agent.sockets[name] ? agent.sockets[name].length : 'undefined';
    setTimeout(() => {
      console.log(`${err.message}; in handler sockets=${inHandler}; in 1ms timer sockets=${agent.sockets[name] ? agent.sockets[name].length : 'undefined'} total=${agent.totalSocketCount}`);
      server.close();
    }, 1);
    if (process.env.BUSY) busy(5);
  });
});
