const net = require('net');
const server = net.createServer().listen(0, () => {
  setImmediate(() => { Promise.reject(new Error('rejected in an immediate')); });
});
