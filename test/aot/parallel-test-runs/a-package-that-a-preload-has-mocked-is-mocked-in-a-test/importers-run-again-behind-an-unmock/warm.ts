import { step } from "./tools.ts";
await step("warm", async () => ((await import("rate-kit")) as any).rate());
export {};
