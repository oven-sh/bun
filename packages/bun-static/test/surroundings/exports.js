import * as buffer from "node:buffer";
import { schedulingPolicy } from "node:cluster";
import * as events from "node:events";
import * as ofProcess from "node:process";
import { checkpoint, log, needEngine } from "../system/common.js";

const read = (namespace, ...keys) => log(keys.map(key => `${key} ${namespace[key]}`));
log(schedulingPolicy);
read(buffer, "INSPECT_MAX_BYTES");
read(events, "usingDomains");
read(ofProcess, "debugPort", "_eval");
checkpoint();

needEngine();
buffer.default.INSPECT_MAX_BYTES = 2;
events.default.usingDomains = true;
process.debugPort = 2000;
log(buffer.default.INSPECT_MAX_BYTES, events.default.usingDomains, process.debugPort);
