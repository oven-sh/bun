//! `bun-cc`: the C compiler by itself, to run test suites and to measure. Never part of the real build.
#![cfg(any(target_os = "linux", target_os = "macos"))]
#![allow(
    clippy::disallowed_macros,
    clippy::disallowed_methods,
    clippy::disallowed_types,
    reason = "links none of Bun's C++"
)]

use bun_cc::{Diagnostic, Interface, Mode, Options, Sink, Source, Target, Tuning};
use bun_cc_runtime::{Backend, Image, Program, System, append_with_huge_pages};
use core::ffi::{CStr, c_char, c_int, c_void};
use std::io::{Read, Write};
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::sync::{Arc, OnceLock};

const USAGE: &str = "usage: bun-cc [options] <file.c>... [-o <image>] [-- <argv>...]
       bun-cc --image <image> <argument>...
  --target=<platform> -nostdinc -I<dir> -D<name>[=<value>] -U<name> -E -std=gnu89 -fno-builtin -fno-math-errno
  --lazy --syntax --time --exact --no-regs --no-split --no-osr --optimize-all --validate
  --inline=<n> --always=<n> --inline2=<n> --always2=<n> --hot=<n> --call-cost=<n>";

struct Process;

impl System for Process {
    fn read_file(&self, path: &[u8], into: Sink<'_>) -> bool {
        let read = || {
            let mut file = std::fs::File::open(std::ffi::OsStr::from_bytes(path)).ok()?;
            Some(match file.metadata().ok()?.len() {
                0 => into.fill(|piece| file.read(piece).ok()),
                size => {
                    let (size, append) = (size as usize, |text: &mut _| file.read_to_end(text));
                    append_with_huge_pages(into.with_room(size)?, size, append).is_ok()
                }
            })
        };
        read() == Some(true)
    }

    fn symbol(&self, name: &CStr) -> *const c_void {
        // SAFETY: the names are terminated.
        unsafe {
            let found = libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr());
            if !found.is_null() {
                return found;
            }
            libc::dlsym(
                libc::dlopen(c"libm.so.6".as_ptr(), libc::RTLD_LAZY),
                name.as_ptr(),
            )
        }
    }

    fn fail(&self, error: &Diagnostic) -> ! {
        fail(error)
    }
}

fn fail(error: &Diagnostic) -> ! {
    let path = String::from_utf8_lossy(&error.path);
    eprintln!(
        "{path}:{}:{}: error: {}",
        error.line, error.column, error.message
    );
    // SAFETY: ends the process.
    unsafe { libc::_exit(1) }
}

static PROGRAM: OnceLock<Program> = OnceLock::new();
static DESTRUCTORS: OnceLock<Vec<usize>> = OnceLock::new();

fn call(function: usize) {
    // SAFETY: the address of a C function without parameters.
    unsafe { core::mem::transmute::<usize, extern "C" fn()>(function)() }
}

extern "C" fn run_destructors() {
    DESTRUCTORS
        .get()
        .into_iter()
        .flatten()
        .rev()
        .copied()
        .for_each(call);
}

extern "C" fn report_at_exit() {
    let Some((s, times)) = PROGRAM.get().map(Program::statistics) else {
        return;
    };
    eprintln!(
        "{{\"lateMs\":{:.2},\"backendMs\":{:.2},\"compiled\":{},\"text\":{},\"optimized\":{},\"osr\":{},\"refused\":{}}}",
        times.ms_after_start,
        times.ms_in_backend,
        s.functions_compiled,
        s.bytes_of_code,
        s.optimized,
        s.entered_in_loop,
        s.refused_by_backend
    );
}

fn run(interface: &Interface, arguments: &[Vec<u8>]) -> ! {
    unsafe extern "C" {
        static environ: *mut *mut c_char;
    }
    let Some(main) = interface
        .exports
        .iter()
        .find(|export| export.name == b"main")
    else {
        fail(&Diagnostic {
            message: "there is no main()".into(),
            ..Diagnostic::default()
        })
    };
    let mut argv: Vec<*mut c_char> = arguments
        .iter()
        .map(|it| [it, &b"\0"[..]].concat().leak().as_mut_ptr().cast())
        .collect();
    argv.push(core::ptr::null_mut());
    DESTRUCTORS.get_or_init(|| interface.destructors.clone());
    // SAFETY: `main` has at most these parameters.
    unsafe {
        libc::atexit(run_destructors);
        interface.constructors.iter().copied().for_each(call);
        let main = core::mem::transmute::<
            usize,
            extern "C" fn(c_int, *mut *mut c_char, *mut *mut c_char) -> c_int,
        >(main.address);
        libc::exit(main(arguments.len() as c_int, argv.as_mut_ptr(), environ))
    }
}

pub fn main(backend: Option<Backend>) -> ! {
    let start = std::time::Instant::now();
    let arguments: Vec<Vec<u8>> = std::env::args_os()
        .skip(1)
        .map(OsStringExt::into_vec)
        .collect();
    if let [flag, path, ..] = &arguments[..]
        && flag == b"--image"
    {
        let bytes =
            std::fs::read(std::ffi::OsStr::from_bytes(path)).expect("the image can be read");
        let image = Image::load(
            &Process,
            &bytes[bytes.iter().position(|&c| c < b' ').map_or(0, |i| i + 1)..],
        )
        .unwrap_or_else(|error| fail(&error));
        run(image.interface(), &arguments[1..]);
    }

    let has = |flag: &str| {
        arguments
            .iter()
            .take_while(|it| *it != b"--")
            .any(|it| it == flag.as_bytes())
    };
    let modes = [
        ("-E", Mode::Preprocess),
        ("--syntax", Mode::CheckSyntax),
        ("-o", Mode::Image),
        ("--lazy", Mode::RunLazily),
    ];
    let mut options = Options::new(
        modes
            .into_iter()
            .find(|it| has(it.0))
            .map_or(Mode::Run, |it| it.1),
    );
    options.tuning = Tuning {
        inline: 0,
        inline_always: 0,
        threshold: 0,
        ..options.tuning
    };
    if let Some(target) = Target::ALL
        .into_iter()
        .find(|it| has(&format!("--target={}", it.name())))
    {
        options.target = target;
    }
    if !has("-nostdinc") {
        let sdk = std::env::var_os("SDKROOT").map(OsStringExt::into_vec);
        let exists =
            |path: &[u8]| std::fs::exists(std::ffi::OsStr::from_bytes(path)).unwrap_or(false);
        options.system_include_dirs =
            (options.target).directories_of_headers(sdk.as_deref(), exists);
    }
    let (mut files, mut output, mut argv) = (Vec::new(), None, None);
    let mut rest = arguments.iter();
    while let Some(argument) = rest.next() {
        let tuning = &mut options.tuning;
        match &argument[..] {
            b"--" => {
                argv = Some(rest.as_slice());
                break;
            }
            b"-o" => output = rest.next(),
            b"--exact" => tuning.captures_bodies = true,
            b"--no-regs" => tuning.allocates_registers = false,
            b"--no-split" => tuning.splits_aggregates = false,
            b"--no-osr" => tuning.enters_loops = false,
            b"--optimize-all" => tuning.optimizes_at_once = true,
            b"--validate" => tuning.validates = true,
            b"-std=gnu89" | b"-fgnu89-inline" => options.gnu89_inline = true,
            b"-fno-builtin" => options.no_builtin = true,
            b"-fno-math-errno" => options.no_math_errno = true,
            [b'-', b'I', dir @ ..] => options.include_dirs.push(dir.to_vec()),
            [b'-', b'D', definition @ ..] => {
                let definition = String::from_utf8_lossy(definition);
                let (name, value) = definition.split_once('=').unwrap_or((&definition, "1"));
                options
                    .prelude
                    .extend_from_slice(format!("#define {name} {value}\n").as_bytes());
            }
            [b'-', b'U', name @ ..] => options
                .prelude
                .extend_from_slice(&[b"#undef ", name, b"\n"].concat()),
            [b'-', b'-', option @ ..] => {
                let option = String::from_utf8_lossy(option);
                let Some((name, Ok(n))) =
                    option.split_once('=').map(|it| (it.0, it.1.parse::<u32>()))
                else {
                    continue;
                };
                match name {
                    "inline" => tuning.inline = n,
                    "always" => tuning.inline_always = n,
                    "inline2" => tuning.inline_when_optimizing = n,
                    "always2" => tuning.inline_always_when_optimizing = n,
                    "hot" => tuning.threshold = n,
                    "call-cost" => tuning.call_cost = n as i32,
                    _ => {}
                }
            }
            [b'-', ..] => {}
            path => files.push(Source {
                path,
                contents: None,
            }),
        }
    }
    if files.is_empty() {
        eprintln!("{USAGE}");
        std::process::exit(2);
    }

    let program = Program::compile(Arc::new(Process), options, backend, &files)
        .unwrap_or_else(|error| fail(&error));
    std::io::stdout()
        .write_all(&program.take_preprocessed())
        .expect("stdout can be written");
    let (s, _) = program.statistics();
    let report = || {
        if has("--time") {
            let ms = start.elapsed().as_secs_f64() * 1e3;
            eprintln!(
                "{{\"ms\":{ms:.2},\"read\":{},\"functions\":{},\"text\":{}}}",
                s.bytes_read, s.functions_compiled, s.bytes_of_code
            );
        }
    };
    if let Some(path) = output {
        let path = std::ffi::OsStr::from_bytes(path);
        let interpreter = format!(
            "#!{} --image\n",
            std::env::current_exe().expect("there is /proc").display()
        );
        std::fs::write(
            path,
            [interpreter.as_bytes(), &program.into_image(true)].concat(),
        )
        .expect("the image can be written");
        std::fs::set_permissions(path, std::os::unix::fs::PermissionsExt::from_mode(0o755))
            .expect("the image is ours");
        report();
        std::process::exit(0);
    }
    report();
    let program = PROGRAM.get_or_init(|| program);
    if let Some(argv) = argv {
        if has("--time") {
            // SAFETY: a function without parameters.
            unsafe { libc::atexit(report_at_exit) };
        }
        run(program.interface(), argv);
    }
    std::process::exit(0)
}
