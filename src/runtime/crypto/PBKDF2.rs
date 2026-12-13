use bun_boringssl_sys as boringssl;
use bun_core::Utf8Bytes;
use bun_jsc::job::WithArg;
use bun_jsc::{JSGlobalObject, JSValue, Job, JobContext, JsResult, JsThread, Strong, Ticket};

pub(crate) struct PBKDF2 {
    iteration_count: u32,
    pub length: usize,
    digest: Digest,
}

type Digest = &'static boringssl::EVP_MD;

unsafe extern "C" {
    /// The lookup of `createHmac()` and the rest of `node:crypto`.
    fn Bun__getDigestByName(name: *const u8, length: usize) -> Option<Digest>;
}

pub(crate) fn digest_by_name(global_this: &JSGlobalObject, name: &[u8]) -> JsResult<Digest> {
    // SAFETY: `name` is valid for `name.len()` bytes, and the callee does not keep it.
    match unsafe { Bun__getDigestByName(name.as_ptr(), name.len()) } {
        Some(digest) => Ok(digest),
        None => Err(global_this
            .err(
                bun_jsc::ErrorCode::CRYPTO_INVALID_DIGEST,
                format_args!("Invalid digest: {}", bstr::BStr::new(name)),
            )
            .throw()),
    }
}

impl PBKDF2 {
    pub(crate) fn new(
        global_this: &JSGlobalObject,
        password: &[u8],
        salt: &[u8],
        iteration_count: u32,
        length: usize,
        digest: Digest,
    ) -> JsResult<Self> {
        if salt.len() > i32::MAX as usize {
            return Err(global_this.throw_invalid_arguments(format_args!("salt is too long")));
        }
        if password.len() > i32::MAX as usize {
            return Err(global_this.throw_invalid_arguments(format_args!("password is too long")));
        }
        Ok(PBKDF2 {
            iteration_count,
            length,
            digest,
        })
    }

    pub(crate) fn run(&self, password: &[u8], salt: &[u8], output: &mut [u8]) -> bool {
        output.fill(0);
        debug_assert!(self.length == output.len());
        // Node.js (OpenSSL) rejects a zero-length derivation; BoringSSL accepts it.
        if output.is_empty() {
            return false;
        }
        boringssl::ERR_clear_error();
        boringssl::pbkdf2_hmac(password, salt, self.iteration_count, self.digest, output)
    }
}

/// `crypto.pbkdf2` off the JS thread.
pub(crate) struct Pbkdf2Job {
    pub pbkdf2: PBKDF2,
    pub output: Vec<u8>,
    pub err: bool,
}

impl JobContext for Pbkdf2Job {
    type OffThread = Self;
    /// The password and the salt, and the user callback, invoked as `(err)` or `(null, buffer)`.
    type Js = WithArg<(Utf8Bytes<'static>, Utf8Bytes<'static>), Strong>;

    fn run(this: &mut Self, (password, salt): (&[u8], &[u8]), _: &Ticket) {
        let len = this.pbkdf2.length;
        // `Vec` allocation aborts on OOM; use try_reserve to surface an error instead.
        let mut buf = Vec::new();
        if buf.try_reserve_exact(len).is_err() {
            this.err = true;
            return;
        }
        buf.resize(len, 0);
        this.output = buf;

        if !this.pbkdf2.run(password, salt, &mut this.output) {
            this.err = true;
            boringssl::ERR_clear_error();
            this.output = Vec::new();
        }
    }

    fn then(
        mut this: Self,
        WithArg(_password_and_salt, callback): Self::Js,
        cx: &JsThread<'_>,
    ) -> JsResult<()> {
        let global_this = cx.global();
        let event_loop = global_this.bun_vm().event_loop();
        let callback = callback.get();
        if this.err {
            let err = global_this.create_error_instance(format_args!("PBKDF2 derivation failed"));
            event_loop.run_callback(
                bun_event_loop::ContextId::NONE,
                callback,
                global_this,
                JSValue::UNDEFINED,
                &[err],
            );
            return Ok(());
        }

        debug_assert!(this.output.len() == this.pbkdf2.length);
        match JSValue::create_buffer(global_this, core::mem::take(&mut this.output)) {
            Ok(buffer_value) => event_loop.run_callback(
                bun_event_loop::ContextId::NONE,
                callback,
                global_this,
                JSValue::UNDEFINED,
                &[JSValue::NULL, buffer_value],
            ),
            // The result could not be built (allocation failure): that is this
            // derivation's error.
            Err(err) => event_loop.run_callback(
                bun_event_loop::ContextId::NONE,
                callback,
                global_this,
                JSValue::UNDEFINED,
                &[global_this.take_error(err)],
            ),
        }
        Ok(())
    }
}

/// Schedule the derivation on the work pool.
pub(crate) fn create_job(
    cx: &bun_jsc::JsThread<'_>,
    data: PBKDF2,
    password: Utf8Bytes<'static>,
    salt: Utf8Bytes<'static>,
    callback: JSValue,
) {
    let callback = callback.with_async_context_if_needed(cx.global());
    let callback = Strong::create(callback, cx.global());
    Job::<Pbkdf2Job>::schedule(
        cx,
        Pbkdf2Job {
            pbkdf2: data,
            output: Vec::new(),
            err: false,
        },
        WithArg((password, salt), callback),
    );
}
