// Runs the command with a pseudo terminal as its stdin, stdout and stderr, and ends as it does.
import { writeSync } from "node:fs";

const { promise: drained, resolve } = Promise.withResolvers<void>();
const child = Bun.spawn(process.argv.slice(2), {
  terminal: { data: (_, chunk) => void writeSync(1, chunk), exit: () => resolve() },
});
const [exitCode] = await Promise.all([child.exited, drained]);
if (child.signalCode) process.kill(process.pid, child.signalCode);
process.exit(exitCode);
