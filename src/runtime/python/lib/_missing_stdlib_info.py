_MISSING_STDLIB_MODULE_MESSAGES = {
    name: f"Unsupported platform for {'Windows-only ' * (name != '_scproxy')}standard library module {name!r}"
    for name in ("_overlapped", "_scproxy", "_testconsole", "_winapi", "_wmi", "msvcrt", "nt", "winreg", "winsound")
}
