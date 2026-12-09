"use on demand";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import {
  Secure,
  agreedProtocol,
  certificateAt,
  certificateCount,
  hashForBinding,
  nameServer,
  offerProtocols,
  troubleOf,
} from "../../../rust/sockets.ts";
import { getCertErrorFromNo, httpErrorErrorName as errorName } from "../../ahead.ts";
import { cStrRefToCstr } from "../../bun-core/c-str-list.ts";
import { US_BUN_VERIFY_ERROR_T_HOSTNAME_MISMATCH, UsBunVerifyErrorT } from "../../uws-sys/index.ts";

export class SSL {
  constructor(readonly value: Secure) {}

  static of(it: Secure): SSL {
    return new SSL(it);
  }

  trouble(): UsBunVerifyErrorT {
    const troubleOf2 = troubleOf(this.value);
    if (troubleOf2 === null) return UsBunVerifyErrorT.default();
    const [code, reason] = troubleOf2;
    const isIt = (number: i32): boolean => isText(code.subarray(0, code.length - 1), errorName(getCertErrorFromNo(number)));
    let errorNo: i32;
    if (isText(code, "EPROTO\u0000")) {
      errorNo = -71;
    } else if (isText(code, "ERR_TLS_CERT_ALTNAME_INVALID\u0000")) {
      errorNo = US_BUN_VERIFY_ERROR_T_HOSTNAME_MISMATCH;
    } else {
      const ref: Gc<Ref<[i32, i32]>> = new Ref<[i32, i32]>([2, 77]);
      const from = ref.value[0];
      const end = ref.value[1];
      let found: i32 | null = null;
      for (let item = from; item < end; item++) {
        if (isIt(item)) {
          found = item;
          break;
        }
      }
      errorNo = found ?? 1;
    }
    return new UsBunVerifyErrorT(errorNo, code, reason);
  }

  setAlpnProtos(protos: Bytes): boolean {
    "use inline";
    offerProtocols(this.value, protos);
    return true;
  }

  alpnSelected(): Bytes {
    return agreedProtocol(this.value);
  }

  peerLeafCertificate(): Bytes | null {
    const chain = SSL_get_peer_cert_chain(this);
    if (chain === null) return null;
    return skX509Value(chain, 0);
  }
}

export function EVP_sha256(): string {
  return "SHA256";
}

export function x509TlsServerEndPointHash(self: Bytes, out: Bytes): usize | null {
  "use inline";
  const hash = hashForBinding(self);
  if (hash === null) return null;
  out.set(hash);
  return hash.length;
}

export function SSL_get_peer_cert_chain(ssl: SSL): Secure | null {
  "use inline";
  return certificateCount(ssl.value) > 0 ? boxed(ssl.value).value : null;
}

export function skX509Value(chain: Secure, index: usize): Bytes | null {
  "use inline";
  return index < certificateCount(chain) ? boxed(certificateAt(chain, index)).value : null;
}

export function SSL_set_tlsext_host_name(ssl: SSL, name: Bytes): i32 {
  "use inline";
  nameServer(ssl.value, cStrRefToCstr(name));
  return 1;
}
