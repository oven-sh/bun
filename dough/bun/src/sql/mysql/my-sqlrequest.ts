"use on demand";
import { Buf, bytesOf32 } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { CommandType } from "./protocol/command-type.ts";
import { PacketWriter } from "./protocol/packet-writer.ts";

/** The sequence ids start over with every command. */
function writeCommand(command: CommandType, argument: Bytes, out: Pinned<Buf>): void {
  const packet = PacketWriter.withStart(out, 0);
  packet.int1(command);
  packet.write(argument);
  packet.end();
}

export function executeQuery(query: Bytes, out: Pinned<Buf>): void {
  writeCommand(CommandType.COM_QUERY, query, out);
}

export function prepareRequest(query: Bytes, out: Pinned<Buf>): void {
  writeCommand(CommandType.COM_STMT_PREPARE, query, out);
}

/** The server sends no reply. */
export function closeStatement(statementId: u32, out: Pinned<Buf>): void {
  writeCommand(CommandType.COM_STMT_CLOSE, bytesOf32(statementId), out);
}

export function quit(out: Pinned<Buf>): void {
  writeCommand(CommandType.COM_QUIT, NOTHING, out);
}
