pub struct Server {
    pending: u8,
    _pin: std::marker::PhantomPinned,
}

#[mordant::requires(n > 0)] //~ not proved //~ not proved
fn positive(n: u8) {}

pub fn borrowed(server: &mut Server, callback: fn()) {
    if server.pending > 0 {
        callback();
        positive(server.pending); //~ `requires` of `positive` may not hold //~ counterexample
    }
}

pub fn boxed(server: Box<Server>, callback: fn()) {
    if server.pending > 0 {
        callback();
        positive(server.pending); //~ `requires` of `positive` may not hold //~ counterexample
    }
}

#[mordant::ensures(server.pending == 0)]
pub fn reset(server: &mut Server) { //~ not supported by `prove`: a `&mut` or `Box` of a type that isn't `Unpin`
    server.pending = 0;
}
