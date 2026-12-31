//! What gyp and MSBuild leave to `cmd.exe`.

use bun_core::strings;
use bun_paths::Path;

use crate::error::{Result, unsupported};
use crate::host::{Exit, Host, Invocation, Streams, Variable, write_file};

/// The arguments of `command`, if all that `cmd` has to do is to look up the first and run it.
pub(crate) fn simple_command(command: &[u8]) -> Option<Vec<Vec<u8>>> {
    if strings::contains_any(command, b"%^!\r\n\0")
        || strings::contains(command, b"\\\"")
        || strings::contains(command, b"\"\"")
    {
        return None;
    }
    let mut words = Vec::new();
    let mut word: Option<Vec<u8>> = None;
    let mut is_quoted = false;
    for &byte in command {
        match byte {
            b'"' => is_quoted = !is_quoted,
            b' ' | b'\t' if !is_quoted => words.extend(word.take()),
            b'&' | b'|' | b'<' | b'>' | b'(' | b')' if !is_quoted => return None,
            _ => word.get_or_insert_default().push(byte),
        }
    }
    words.extend(word);
    (!is_quoted).then_some(words)
}

/// `cmd` has commands of its own, and it ends an unquoted name at `/`, `,`, `;` and `=`.
fn is_program(name: &[u8]) -> bool {
    matches!(name, b"node" | b"python" | b"python3")
        || (strings::contains_char(name, b'\\') && !strings::contains_any(name, b"/,;="))
}

impl Host {
    /// The executable that `command` runs with `path` for PATH, if it does not take `cmd`.
    pub(crate) fn program_of(&self, command: &[u8], path: &[u8], cwd: &[u8]) -> Option<Path> {
        let words = simple_command(command)?;
        let name = words.first().filter(|it| is_program(it))?;
        let program = bun_which::which_for_spawn(path, cwd, name)?;
        (bun_paths::extension(&program).eq_ignore_ascii_case(b".exe")).then_some(program)
    }

    /// For the commands of the package.
    pub(crate) fn with_python(&self, exported: &[Variable]) -> Vec<Variable> {
        let python = (self.env.get(b"PYTHON").is_none())
            .then(|| (b"PYTHON".to_vec(), self.default_python().to_vec()));
        exported.iter().cloned().chain(python).collect()
    }

    fn cmd(&self) -> Result<Path> {
        let path = self.non_empty_env(b"ComSpec").map(Path::from);
        (path.filter(|it| bun_paths::is_fully_qualified(it)))
            .ok_or_else(|| unsupported!("running without %ComSpec%"))
    }

    /// Python's `subprocess.run(argv)`.
    pub(crate) fn capture(
        &self,
        program: &Path,
        argv: &[&[u8]],
        cwd: &[u8],
    ) -> Result<(Exit, Vec<u8>)> {
        self.invoke(&Invocation {
            program,
            argv,
            cwd,
            streams: Streams::CaptureStdout,
            exported: &self.with_python(&[]),
            is_command_line: false,
        })
    }

    /// Python's `subprocess.run(command, shell=True)`.
    pub(crate) fn capture_shell(&self, command: &[u8], cwd: &[u8]) -> Result<(Exit, Vec<u8>)> {
        let path = self.env.get(b"PATH").unwrap_or_default();
        let (program, line) = match self.program_of(command, path, cwd) {
            Some(program) => (program, command.to_vec()),
            None => {
                let cmd = self.cmd()?;
                let line = [b"\"", &**cmd, b"\" /c \"", command, b"\""].concat();
                (cmd, line)
            }
        };
        self.invoke(&Invocation {
            program: &program,
            argv: &[&line],
            cwd,
            streams: Streams::CaptureStdout,
            exported: &self.with_python(&[]),
            is_command_line: true,
        })
    }

    /// Writes `commands` into the batch file `script`.
    pub(crate) fn run_batch(
        &self,
        commands: &[u8],
        cwd: &[u8],
        exported: &[Variable],
        script: &Path,
    ) -> Result<Exit> {
        // The encoding of the file is that of the console, but the environment has all the characters.
        let mut exported = self.with_python(exported);
        let mut text = b"setlocal\r\nset errorlevel=dummy\r\nset errorlevel=\r\n".to_vec();
        for run in commands.chunk_by(|a, b| a.is_ascii() == b.is_ascii()) {
            if run.is_ascii() {
                text.extend(run);
                continue;
            }
            let name = format!("BUN_GYP_TEXT_{}", exported.len());
            text.extend(format!("%{name}%").bytes());
            exported.push((name.into(), run.into()));
        }
        text.extend(b"\r\n:VCEnd\r\nexit %errorlevel%\r\n");
        write_file(script, &text)?;

        // `%` has no escape on the command line.
        exported.push((b"BUN_GYP_SCRIPT".into(), script.to_vec()));
        let cmd = self.cmd()?;
        let line = [b"\"", &**cmd, b"\" /Q /D /S /C \"\"%BUN_GYP_SCRIPT%\"\""].concat();
        let (exit, _) = self.invoke(&Invocation {
            program: &cmd,
            argv: &[&line],
            cwd,
            streams: Streams::Show,
            exported: &exported,
            is_command_line: true,
        })?;
        Ok(exit)
    }
}
