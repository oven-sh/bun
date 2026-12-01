import { vi } from "bun:test";

vi.mock("./prices.ts", () => ({ price: () => 99 }));

export function withoutTax() {
  vi.mock("./taxes.ts", () => ({ tax: () => 0 }));
}
