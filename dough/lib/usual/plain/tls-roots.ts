"use dough";
import { roots } from "node:io/tls";

const errors = require("internal/errors");
const pemsOf = (kind, lines, end) => Object.freeze(roots(kind).map(der => `-----BEGIN CERTIFICATE-----\n${der.toString("base64").match(lines).join("\n")}\n-----END CERTIFICATE-----${end}`));

export const rootCertificates = pemsOf("bundled", /.{1,72}/g, "");

export function getCACertificates(type = "default") {
  errors.expectString(type, "type");
  if (type === "bundled") return rootCertificates;
  if (type === "system" || type === "extra") return pemsOf(type, /.{1,64}/g, "\n");
  if (type !== "default") throw errors.ERR_INVALID_ARG_VALUE("type", type);
  $$lacking();
}
