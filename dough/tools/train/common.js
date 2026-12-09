const { readFileSync } = require("node:fs");
exports.rounds = async (count, each) => {
  for (let i = 0; i < count; i++) await each(i);
};
exports.tls = { key: readFileSync(process.env.KEY), cert: readFileSync(process.env.CERT) };
exports.listening = server => new Promise(done => server.listen(0, "127.0.0.1", () => done(server.address().port)));
