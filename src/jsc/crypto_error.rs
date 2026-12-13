//! BoringSSL errors, as Node reports them.
#![forbid(unsafe_code)]

use bstr::BStr;
use bun_crypto::ErrorQueue;

use crate::JSObject;
use crate::bindgen::{Error, JsLocal, JsScope, Result};

impl<'a> JsScope<'a> {
    /// With `default_message` if there is no error to report.
    #[cold]
    pub fn crypto_error(&mut self, queue: &ErrorQueue, default_message: &str) -> Error<'a> {
        match self.try_create_crypto_error(queue, default_message) {
            Ok(error) => Error::from_value(error),
            Err(error) => error,
        }
    }

    /// Node assigns the properties, so an inherited setter runs.
    fn try_create_crypto_error(
        &mut self,
        queue: &ErrorQueue,
        default_message: &str,
    ) -> Result<'a, JsLocal<'a>> {
        let message = queue.message();
        let message = BStr::new(message.as_deref().unwrap_or(default_message.as_bytes()));
        let value = self
            .heap
            .error(format_args!("{message}"))
            .into_value(self)?;
        let Some(error) = value.downcast::<JSObject>() else {
            return Ok(value);
        };
        if queue.stack().len() != 0 {
            let stack = (self.heap).create_array(queue.stack(), |heap, it| {
                Ok(heap.create_latin1_string(&it).as_value())
            })?;
            error.set_named(self, "opensslErrorStack", stack.as_value())?;
        }
        if let Some(details) = queue.details() {
            for (name, text) in [
                ("library", details.library),
                ("function", details.function),
                ("reason", &details.reason),
                ("code", &details.code),
            ] {
                let text = self.heap.create_latin1_string(text);
                error.set_named(self, name, text.as_value())?;
            }
        }
        Ok(value)
    }
}
