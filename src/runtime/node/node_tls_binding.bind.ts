import * as b from "../../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "bun_jsc::rare_data" });

/** The list given to `tls.setDefaultCACertificates()`, as PEM. `null` until it's called. */
export const getDefaultCA = b.fn({ returns: b.array(b.string.utf8).nullable });
export const setDefaultCA = b.fn({ args: { certs: b.array(b.string.utf8.owned) } });
/** The `tls.getCACertificates()` types that make up `"default"` until then. */
export const getDefaultCACertificateTypes = b.fn({
  returns: b.array(b.string.utf8),
  rustPath: "bun_core::Global::default_ca_certificate_types",
});
export const startLoadingCertificatesOffThread = b.fn({
  args: { useSystemCA: b.bool },
  rustPath: "crate::socket::cert_files::start_loading_certificates_off_thread",
});
export const getCertificateCompressionAlgorithms = b.fn({
  returns: b.array(b.string.utf8),
  rustPath: "crate::socket::cert_compression::algorithms",
});
export const getDefaultMinVersion = b.fn({
  returns: b.string.utf8,
  capability: "heap",
  rustPath: "crate::node::node_options_binding::default_tls_min_version",
});
export const getDefaultMaxVersion = b.fn({
  returns: b.string.utf8,
  capability: "heap",
  rustPath: "crate::node::node_options_binding::default_tls_max_version",
});
