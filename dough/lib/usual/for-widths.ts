import { stringWidth } from "../../bun/text/width.ts";

export function $$widthOf(text: string): number {
  return stringWidth(text, false, false);
}
