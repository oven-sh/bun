export function isatty(fd: number): boolean {
  return fd === (fd | 0) && fd >= 0 && $sizeOfTerminal(fd | 0) >= 0;
}
