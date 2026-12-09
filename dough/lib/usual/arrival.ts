const arrived = new Set<string>();

export async function $afterJobs(count: int, run: Own<() => void>): Promise<void> {
  for (let i = 0; i < count; i++) await null;
  run();
}

/** When `import()` has the file, which has no name if it has been read at the start */
export function $onArrival(file: string, run: Own<() => void>): void {
  if (file === "" || arrived.has(file)) return void $afterJobs(2, run);
  $asTask(() => {
    arrived.add(file);
    run();
  });
}

export function $$arrival(file: string): Promise<void> {
  return new Promise<void>(resolve => $onArrival(file, () => void $afterJobs(6, () => resolve())));
}
