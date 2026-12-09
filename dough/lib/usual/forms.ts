import { storeLatin1 } from "dough";
import { boundaryOf } from "../../bun/http/mime.ts";
import { partsOf, typeOverDeclared } from "../../bun/http/multipart.ts";
import { lowered } from "../../bun/net/ascii.ts";
import { File, FormData } from "./bodies.ts";
import { Buffer, TextDecoder } from "./bytes.ts";
import { $CodedTypeError } from "./coded.ts";
import { URLSearchParams } from "./url.ts";

export { boundaryOf as $boundaryOf };

function textOf(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
}

function decoded(text: string): string {
  const bytes = new Uint8Array(text.length);
  storeLatin1(bytes, 0, text);
  return textOf(bytes);
}

/** Without a boundary it is like a query. */
export function $formFrom(bytes: Uint8Array, boundary: string): FormData {
  const form = new FormData();
  if (boundary === "") return new URLSearchParams(new TextDecoder().decode(bytes)).forEach((value, name) => form.append(name, value)), form;
  const parts = partsOf(bytes, boundary);
  if (typeof parts === "string") throw new $CodedTypeError("ERR_FORMDATA_PARSE_ERROR", "FormData parse error " + parts);
  for (const part of parts) {
    const body = bytes.subarray(part.start, part.end), { fileName } = part;
    if (fileName === null) {
      form.append(decoded(part.name), textOf(body));
      continue;
    }
    const file = new File([Buffer.from(body)], decoded(fileName), { lastModified: 0 }), said = lowered(part.type);
    const declared = said.includes(",") && said.includes("/", said.indexOf(",")) ? "" : said, type = typeOverDeclared(fileName, declared, body) ?? declared;
    file.$beOfType(type, type);
    form.append(decoded(part.name), fileName === "" ? file.$withoutName() : file);
  }
  return form;
}
