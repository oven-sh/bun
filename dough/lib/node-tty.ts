export function isatty(fd: i32): boolean {
  return $sizeOfTerminal(fd) >= 0;
}
