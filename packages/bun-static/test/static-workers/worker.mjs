import { workerData } from "node:worker_threads";
import { jobs } from "./cases.mjs";

jobs[workerData.job](workerData.data);
