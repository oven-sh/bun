// The child of the 2026-09-14 comment on #41355: process.send() first, 'message' listener in the first setImmediate.
process.send({ stage: 'booting' });
setImmediate(() => {
  process.on('message', message => { process.send({ echo: message.seq }); });
  process.send({ stage: 'listening' });
});
