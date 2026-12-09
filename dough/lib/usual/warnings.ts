let hasHinted = false;

export function $printWarning(name: string, message: string, code: string | undefined, detail: string | undefined): void {
  const program = $pathOfHost() ?? process.argv[1], hint = hasHinted ? "" : "(Use `" + program.slice(program.lastIndexOf("/") + 1) + " --trace-warnings ...` to show where the warning was created)\n";
  hasHinted = true;
  $print(2, "(node:" + process.pid + ") " + (code === undefined ? "" : "[" + code + "] ") + name + ": " + message + "\n" + (detail === undefined ? "" : detail + "\n") + hint);
}

export function $warn(name: string, message: string, code?: string): void {
  if ($mentions("process.on")) process.emitWarning(message, name, code);
  else process.nextTick(() => $printWarning(name, message, code, undefined));
}

export function $warnOf(warning: Error): void {
  if ($mentions("process.on")) process.emitWarning(warning);
  else $warn(warning.name, warning.message);
}
