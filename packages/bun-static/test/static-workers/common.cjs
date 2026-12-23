require("node:worker_threads").parentPort.postMessage([require.main === module, typeof exports]);
