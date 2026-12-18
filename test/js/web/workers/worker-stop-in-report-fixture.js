// Host of the tests of a stop while a worker reports its uncaught value (worker.test.ts). It starts the worker of
// every row at once and prints, for each, the 'error' events its parent got (and the name and code of the last
// error), its exit code, and the script of the value that ran after the hook of the row.
//
// The node:worker_threads rows run the same under Node:
//   node worker-stop-in-report-fixture.js <an empty directory> '<the rows as JSON>'
const fs = require("node:fs");
const path = require("node:path");
const worker_threads = require("node:worker_threads");

const [directory, rows] = [process.argv[2], JSON.parse(process.argv[3])];
const file = path.join(__dirname, "worker-fixture-stop-in-report.js");

function report(row, index) {
  const { promise, resolve } = Promise.withResolvers();
  const ranFile = path.join(directory, index + ".ran");
  const env = { ...process.env, ROW: JSON.stringify(row), RAN: ranFile };
  let errorEvents = 0;
  let error;
  const done = code => {
    const ran = fs.existsSync(ranFile) ? fs.readFileSync(ranFile, "utf8").trim().split("\n") : [];
    resolve({ errorEvents, code, ran, errorName: error?.name, errorCode: error?.code });
  };
  if (row[0] === "web") {
    const worker = new Worker(file, { env });
    worker.addEventListener("error", event => {
      event.preventDefault();
      errorEvents++;
    });
    worker.addEventListener("message", () => worker.terminate());
    worker.addEventListener("close", event => done(event.code));
  } else {
    const worker = new worker_threads.Worker(file, { env });
    worker.on("error", value => {
      errorEvents++;
      error = value;
    });
    worker.on("message", () => worker.terminate());
    worker.on("exit", done);
  }
  return promise;
}

const results = rows.map(() => "the worker did not close");
// A worker that does not close must not keep this process: it prints what it has and ends itself.
const deadline = setTimeout(() => {
  console.log(JSON.stringify(results));
  process.kill(process.pid, "SIGKILL");
}, 20_000);
Promise.all(rows.map((row, index) => report(row, index).then(result => (results[index] = result)))).then(() => {
  clearTimeout(deadline);
  console.log(JSON.stringify(results));
});
