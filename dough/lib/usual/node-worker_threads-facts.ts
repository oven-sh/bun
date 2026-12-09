const environment = new Map<unknown, unknown>();

export const isInternalThread = false, parentPort = null, workerData: unknown = null, threadId = 0, threadName = "", resourceLimits: $Shared<$Record<unknown>> = new $Record<unknown>();
export const SHARE_ENV = Symbol.for("nodejs.worker_threads.SHARE_ENV");

export function getEnvironmentData(key: Own<unknown>): unknown {
  return environment.get(key);
}

export function setEnvironmentData(key: Own<unknown>, value?: Own<unknown>): void {
  if (value === undefined) environment.delete(key);
  else environment.set(key, value);
}
