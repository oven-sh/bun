export const lines: string[] = [];
export function log(what: string, about: string, ms: number): void {
  lines.push(`${what} ${about}`);
}
