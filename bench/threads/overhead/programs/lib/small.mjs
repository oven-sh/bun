if (new Thread(() => 1).join() !== 1) throw new Error("no thread");
