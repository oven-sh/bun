const dgram = require("dgram");
const dns = require("dns");

const name = [1, 0x61, 4, 0x74, 0x65, 0x73, 0x74, 0]; // a.test
const dataOf = { 1: [10, 0, 0, 1], 5: name, 12: name, 15: [0, 10, ...name], 16: [1, 0x61] }; // A, CNAME, PTR, MX, TXT

/** Makes the default resolver ask a server that has one record of each type for every name. */
module.exports = ready => {
  const server = dgram.createSocket("udp4").on("message", (query, { port, address }) => {
    const question = query.subarray(12, query.indexOf(0, 12) + 5);
    const type = question.at(-3);
    const header = [query[0], query[1], 0x81, 0x80, 0, 1, 0, 1, 0, 0, 0, 0];
    const answer = [0xc0, 0x0c, 0, type, 0, 1, 0, 0, 0, 60, 0, dataOf[type].length, ...dataOf[type]];
    server.send(Buffer.from([...header, ...question, ...answer]), port, address);
  });
  server.bind(0, "127.0.0.1", () => {
    dns.setServers(["127.0.0.1:" + server.address().port]);
    ready();
  });
};
