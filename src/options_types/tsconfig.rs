//! The `compilerOptions` of a tsconfig.json that decide how a file becomes JavaScript. `None` is an option it leaves out.

#[derive(Clone, Copy, Default, Debug)]
pub struct TSConfig {
    /// Only a build sets it: the runtime has one `TSConfig` for all files, whichever project they are from.
    pub is_target_before_es2022: Option<bool>,
    pub emit_decorator_metadata: Option<bool>,
    pub experimental_decorators: Option<bool>,
    pub use_define_for_class_fields: Option<bool>,
}
