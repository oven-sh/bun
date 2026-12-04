#include "config.h"
#include "Py.h"

#if !OS(WINDOWS)
#include "SystemLibrary.h"
#endif

namespace JSC::Py {

#if OS(DARWIN)
constinit SystemLibrary readline { "readline", "libedit.3.dylib" }, curses { "_curses", "libncurses.5.4.dylib" }, panel { "_curses_panel", "libpanel.5.4.dylib" }, ndbm { "_dbm", "libSystem.B.dylib" },
    gdbm { "_gdbm", "gdbm/lib/libgdbm.6.dylib" }, tcl { "_tkinter", "tcl-tk/lib/libtcl9.0.dylib tcl-tk@8/lib/libtcl8.6.dylib tcl-tk/lib/libtcl8.6.dylib /Library/Frameworks/Tcl.framework/Tcl" },
    tk { "_tkinter", "tcl-tk/lib/libtcl9tk9.0.dylib tcl-tk@8/lib/libtk8.6.dylib tcl-tk/lib/libtk8.6.dylib /Library/Frameworks/Tk.framework/Tk" };
#elif !OS(WINDOWS)
constinit SystemLibrary readline { "readline", "libreadline.so.8 libreadline.so.7 libreadline.so.6 libedit.so.2 libedit.so.0 libedit.so.8" }, curses { "_curses", "libncursesw.so.6 libncursesw.so.9" },
    panel { "_curses_panel", "libpanelw.so.6" }, ndbm { "_dbm", "libc.so.7 libgdbm_compat.so.4" }, gdbm { "_gdbm", "libgdbm.so.6" }, tcl { "_tkinter", "libtcl8.6.so libtcl8.6.so.0 libtcl86.so.1 libtcl9.0.so" },
    tk { "_tkinter", "libtk8.6.so libtk8.6.so.0 libtk86.so.1 libtcl9tk9.0.so" };
#endif

#if !OS(WINDOWS)
// Extensions of Tk look for it among the symbols of the program.
bool SystemLibrary::load()
{
    for (int index = 0; auto part : std::string_view(names) | std::views::split(' ')) {
        if (std::string name { std::string_view(part) }; ++index, !handle && (this != &tcl || index == tk.chosen))
            chosen = index, handle = dlopen((name.find('/') + 1 < 2 ? name : (isARM64() ? "/opt/homebrew/opt/" : "/usr/local/opt/") + name).c_str(), RTLD_LAZY | (this == &tcl || this == &tk ? RTLD_GLOBAL : RTLD_LOCAL));
    }
    return handle && (embedder.willLoadLibrary(), true);
}
bool hasLibrariesFor(JSString* module) { return std::ranges::all_of(std::array { &readline, &curses, &panel, &ndbm, &gdbm, &tk, &tcl }, [&](auto* library) { return !equalStrings(module, library->module) || library->load(); }); }
#endif

} // namespace JSC::Py
