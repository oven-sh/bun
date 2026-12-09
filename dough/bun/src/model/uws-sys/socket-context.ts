"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isText } from "../../../rust/bytes.ts";
import { Ref, orNull } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Secrets, newSecrets, refusalOfSecrets } from "../../../rust/sockets.ts";
import { mappedList, pinned } from "../../../rust/vec.ts";
import { cStrRefToCstr } from "../../bun-core/c-str-list.ts";
import { fdCwd } from "../../bun-core/util.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { CreateBunSocketErrorT } from "../../uws-sys/index.ts";
import type { BunSocketContextOptions } from "../../uws-sys/socket-context.ts";

export function cStrArrayFrom(all: Lasting<Bytes[]> | null): Lasting<Bytes[]> {
  return all !== null ? all : [];
}

function text(it: Bytes | null): Bytes {
  return it !== null ? cStrRefToCstr(it) : NOTHING;
}

function pem(given: Lasting<Bytes[]>, file: Bytes | null): Pinned<Buf> | null {
  if (file !== null) return orNull(() => File.readFromFd(fdCwd(), text(file)), ThrownSysErrorError);
  const all = mappedList<Bytes, Bytes>(given, item => text(item));
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const item of all.all()) {
    if (!isFirst) buf.push(10);
    isFirst = false;
    buf.add(item);
  }
  return buf;
}

export function createSslContext(it: Pinned<BunSocketContextOptions>, err: Ref<CreateBunSocketErrorT>): Secrets | null {
  const ca = pem(it.ca, it.caFileName);
  if (ca === null) {
    err.value = CreateBunSocketErrorT.load_ca_file;
    return null;
  }
  if (ca.length === 0 && (it.caFileName !== null || it.ca.length > 0)) {
    err.value = it.caFileName !== null ? CreateBunSocketErrorT.load_ca_file : CreateBunSocketErrorT.invalid_ca;
    return null;
  }
  const key = pem(it.key, it.keyFileName);
  if (key === null) return null;
  const cert = pem(it.cert, it.certFileName);
  if (cert === null) return null;
  const crl = pem(it.crl, null);
  if (crl === null) return null;
  const made = newSecrets(
    [key.bytes(), cert.bytes(), ca.bytes(), crl.bytes(), text(it.sslCiphers), text(it.sigalgs), text(it.ecdhCurve)],
    [it.sslMinVersion >>> 0, it.sslMaxVersion >>> 0, it.clientRenegotiationLimit, it.clientRenegotiationWindow],
    it.allowPartialTrustChain !== 0,
  );
  if (made === null) {
    const refusal = refusalOfSecrets();
    err.value =
      isText(refusal, "Invalid CA") && it.caFileName !== null
        ? CreateBunSocketErrorT.load_ca_file
        : isText(refusal, "Invalid CA")
          ? CreateBunSocketErrorT.invalid_ca
          : isText(refusal, "No cipher match")
            ? CreateBunSocketErrorT.invalid_ciphers
            : isText(refusal, "Failed to parse CRL")
              ? CreateBunSocketErrorT.invalid_crl
              : isText(refusal, "Failed to set ECDH curve")
                ? CreateBunSocketErrorT.invalid_ecdh_curve
                : CreateBunSocketErrorT.none;
  }
  return made !== null ? boxed(made).value : null;
}
