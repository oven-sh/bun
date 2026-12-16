use crate::shell::EnvStr;
use crate::shell::builtin::{Arg, Builtin, IoKind};
use crate::shell::interpreter::{Interpreter, NodeId};
use crate::shell::yield_::Yield;
use bun_collections::index_sort;
use bun_shell_parser::is_valid_var_name;

pub(crate) fn start(interp: &mut Interpreter, cmd: NodeId, args: &[Arg]) -> Yield {
    let mut operands = args;
    if let Some((first, rest)) = args.split_first()
        && first.len() > 1
        && first[0] == b'-'
    {
        // `-p` without names prints what is exported, as no argument does.
        if !matches!(&first[..], b"--" | b"-p") {
            // No other option is supported. `export -n NAME` must not reach NAME.
            let end = bun_core::strings::index_of_char_usize(first, b'=').unwrap_or(first.len());
            let msg = [b"export: ", &first[..end], b": invalid option\n"].concat();
            return Builtin::finish(interp, cmd, IoKind::Stderr, &msg, 1);
        }
        operands = rest;
    }
    if operands.is_empty() {
        return print_all(interp, cmd);
    }
    let mut errors = Vec::new();
    for s in operands {
        if s.is_empty() {
            continue;
        }
        let shell = Builtin::shell_mut(interp, cmd);
        let (name, value) = match bun_core::strings::index_of_char_usize(s, b'=') {
            Some(eq) if eq > 0 => (&s[..eq], &s[eq + 1..]),
            None if is_valid_var_name(s) => {
                // A bare NAME without a value stores an empty one (#45371). Do not do that after a refused word.
                if !errors.is_empty() {
                    continue;
                }
                // `A=1 export A`
                (&s[..], shell.cmd_local_env.get(s).unwrap_or_default())
            }
            refused => {
                errors.extend_from_slice(b"export: `");
                errors.extend_from_slice(if refused.is_some() { b"=" } else { s });
                errors.extend_from_slice(b"`: not a valid identifier\n");
                continue;
            }
        };
        let label = EnvStr::init_ref_counted(name.into());
        let val = EnvStr::init_ref_counted(value.into());
        shell.export_env.insert(label, val);
    }
    if errors.is_empty() {
        return Builtin::done(interp, cmd, 0);
    }
    Builtin::finish(interp, cmd, IoKind::Stderr, &errors, 1)
}

fn print_all(interp: &mut Interpreter, cmd: NodeId) -> Yield {
    let mut entries: Vec<(&EnvStr, &EnvStr)> =
        Builtin::shell(interp, cmd).export_env.iter().collect();
    index_sort::sort_slice_by(&mut entries, |a, b| a.0.slice().cmp(b.0.slice()));

    let mut buf = Vec::new();
    for (k, v) in &entries {
        buf.extend_from_slice(k.slice());
        buf.push(b'=');
        buf.extend_from_slice(v.slice());
        buf.push(b'\n');
    }
    Builtin::finish(interp, cmd, IoKind::Stdout, &buf, 0)
}
