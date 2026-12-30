pub struct CertificateInfo {
    pub cert: Box<[u8]>,
    pub hostname: Box<[u8]>,
    /// Tells it from the other certificates of its request.
    pub check_id: u32,
}

// All owned fields are `Box<[u8]>` and drop automatically — no explicit
// `Drop` impl needed.
