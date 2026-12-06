import { step } from "./tools";
await step("warm", async () => ((await import("kit")) as any).next());
export {};
