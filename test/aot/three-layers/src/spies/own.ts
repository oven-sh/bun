export function own(): string {
  return "own";
}
export function callsOwn(): string {
  return own();
}
export const arrow = (): string => "arrow";
