pub struct CertificateInfo {
    pub cert: Box<[u8]>,
    pub hostname: Box<[u8]>,
    /// `rejectUnauthorized` of this peer. Without it the callback still runs, like Node's, and its verdict is not enforced.
    pub is_verdict_enforced: bool,
    pub is_tunneled: bool,
}

// All owned fields are `Box<[u8]>` and drop automatically — no explicit
// `Drop` impl needed.
