// The macro adds a `Drop` impl that a normal build doesn't have.

pub struct Plain;

#[allow(unused_macros)]
macro_rules! dropped {
    () => {
        impl Drop for Plain {
            fn drop(&mut self) {}
        }
    };
}

#[mordant::ensures({ dropped!(); result })] //~ mordant: only the macros `assert!`, `implies!` and `matches!` are allowed inside this attribute
pub fn needs_drop() -> bool {
    core::mem::needs_drop::<Plain>()
}
