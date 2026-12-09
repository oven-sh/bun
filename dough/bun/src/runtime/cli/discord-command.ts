"use on demand";
import { type Bytes, bytesOf } from "../../../rust/bytes.ts";
import { openUrl } from "./index.ts";

const DISCORD_COMMAND_DISCORD_URL: Bytes = bytesOf("https://bun.com/discord");

export function discordCommandExec(): void {
  "use tool";
  openUrl(DISCORD_COMMAND_DISCORD_URL);
}
