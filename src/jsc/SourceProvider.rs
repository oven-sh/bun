bun_opaque::opaque_handle! {
    /// Opaque representation of a JavaScript source provider
    pub struct SourceProvider;
}

/// A `RefPtr<JSC::SourceProvider>` that C++ has filled.
#[repr(transparent)]
pub(crate) struct OwnedSourceProvider(core::ptr::NonNull<SourceProvider>);

impl Drop for OwnedSourceProvider {
    fn drop(&mut self) {
        // SAFETY: we own exactly one ref, released once.
        unsafe { crate::cpp::raw::JSC__SourceProvider__deref(self.0.as_ptr()) }
    }
}
