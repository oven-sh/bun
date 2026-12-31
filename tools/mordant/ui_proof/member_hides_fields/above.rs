#[mordant::requires(port < below::Port::LEAST)] //~ not supported by `prove`: the private fields of `below::Port` in a `requires`, a type invariant or a `trusted` `ensures`
fn never(port: below::Port) {}
