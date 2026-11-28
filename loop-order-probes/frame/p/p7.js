const { busy, pair, finish } = require('./pair'); const crypto = require('crypto'); const log = [];
pair((client, server, ss) => {
  const done = () => log.length === 2 && finish(log, client, server, ss);
  crypto.pbkdf2('a', 'b', 1, 8, 'sha256', () => (log.push('pool'), done()));
  setTimeout(() => (log.push('timeout'), done()), 1);
  busy(20);
});
