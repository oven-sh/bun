"use dough";
export const environment = new Map(), isMainThread = true, isInternalThread = false, parentPort = null, workerData = null, threadId = 0, threadName = "", resourceLimits = {};
export const SHARE_ENV = Symbol.for("nodejs.worker_threads.SHARE_ENV");

export function getEnvironmentData(key) {
  return environment.get(key);
}

export function setEnvironmentData(key, value) {
  if (value === undefined) environment.delete(key);
  else environment.set(key, value);
}
