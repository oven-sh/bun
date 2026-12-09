"use on demand";

export type PacketType = u8;

export const PACKET_TYPE_OK: PacketType = 0;
export const PACKET_TYPE_LOCAL_INFILE: PacketType = 251;
export const PACKET_TYPE_EOF: PacketType = 254;
export const PACKET_TYPE_ERROR: PacketType = 255;
export const PACKET_TYPE_MORE_DATA: PacketType = 1;
export const PACKET_TYPE_AUTH_SWITCH: PacketType = 254;
