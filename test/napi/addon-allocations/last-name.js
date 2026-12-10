// bun last-name.js
const addon = require(process.env.ADDON);
const { Worker, isMainThread } = require("worker_threads");

if (isMainThread) new Worker(__filename).on("exit", code => console.log("exit", code, addon.countBlocksOnLoan()));
else void {}[addon.createExternalLatin1String(300)];
