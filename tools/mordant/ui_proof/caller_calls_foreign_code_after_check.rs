pub struct Link {
    open: bool,
}
unsafe extern "C" {
    fn callback();
}
#[mordant::requires(link.open)] //~ not proved
fn close(link: &mut Link) {
    link.open = false;
}
pub unsafe fn run(link: *mut Link) {
    let link = unsafe { &mut *link };
    if link.open {
        unsafe { callback() };
        close(link); //~ `requires` of `close` may not hold //~ counterexample
    }
}
