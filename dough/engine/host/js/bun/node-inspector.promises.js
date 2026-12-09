// From Bun's src/js/node/inspector.promises by tools/port-node.ts
"use strict";
var inspector = require("inspector"), { Session: BaseSession, console, open, close, url, waitForDebugger } = inspector;

class Session extends BaseSession {
  post(method, params) {
    return new Promise((resolve, reject) => {
      super.post(method, params, (err, result) => {
        if (err)
          reject(err);
        else
          resolve(result);
      });
    });
  }
}
var in_default = {
  console,
  open,
  close,
  url,
  waitForDebugger,
  Session
};
module.exports = in_default;
