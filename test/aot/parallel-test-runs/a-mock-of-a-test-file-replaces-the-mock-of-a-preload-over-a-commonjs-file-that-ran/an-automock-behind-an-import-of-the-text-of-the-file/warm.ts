import { step } from "./tools.ts";
await step("warm", async () => ((await import("./rate.cjs")) as any).rate());
export {};
