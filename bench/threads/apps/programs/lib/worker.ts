import { parentPort, workerData } from "node:worker_threads";
parentPort!.postMessage(
  (
    await Promise.all(
      [0, 1, 2].map(i =>
        new Thread(async () => {
          await Bun.sleep(1);
          return workerData + i;
        }).asyncJoin(),
      ),
    )
  ).reduce((a, b) => a + b),
);
