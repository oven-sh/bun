// Port of Node v26.3.0 lib/internal/util/inspector.js
const { validatePort } = require("internal/validators");

const kMinPort = 1024;
const kMaxPort = 65535;
const kInspectArgRegex = /--inspect(?:-brk|-port)?|--debug-port/;

function isUsingInspector(execArgv: string[] = process.execArgv) {
  for (let i = 0; i < execArgv.length; i++) {
    if (kInspectArgRegex.exec(execArgv[i]) !== null) return true;
  }
  return kInspectArgRegex.exec(process.env.NODE_OPTIONS!) !== null;
}

let debugPortOffset = 1;
function getInspectPort(inspectPort: number | (() => number) | null | undefined) {
  if (typeof inspectPort === "function") {
    inspectPort = inspectPort();
  } else if (inspectPort == null) {
    inspectPort = (process.debugPort as number) + debugPortOffset;
    if (inspectPort > kMaxPort) inspectPort = inspectPort - kMaxPort + kMinPort - 1;
    debugPortOffset++;
  }
  validatePort(inspectPort);

  return inspectPort;
}

export default {
  isUsingInspector,
  getInspectPort,
};
