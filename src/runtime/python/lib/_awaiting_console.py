from _pyrepl import console


class InteractiveColoredConsole(console.InteractiveColoredConsole):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.compile.compiler.flags |= console.ast.PyCF_ALLOW_TOP_LEVEL_AWAIT

    def runcode(self, code):
        try:
            run(code, self.locals)
        except SystemExit:
            raise
        except BaseException:
            self.showtraceback()
            return self.STATEMENT_FAILED


console.InteractiveColoredConsole = InteractiveColoredConsole
