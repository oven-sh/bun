pub struct Server {
    pending: u8,
    _pin: std::marker::PhantomPinned,
}

#[mordant::requires(n > 0)] //~ not proved //~ not proved //~ not proved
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

pub fn listed(servers: Vec<Server>, callback: fn()) {
    if servers[0].pending > 0 {
        callback();
        positive(servers[0].pending); //~ `requires` of `positive` may not hold //~ counterexample
    }
}

#[mordant::ensures(server.pending == 0)]
pub fn reset(server: &mut Server) { //~ not supported by `prove`: a `&mut`, `Box` or `Vec` of a type that isn't `Unpin`
    server.pending = 0;
}
