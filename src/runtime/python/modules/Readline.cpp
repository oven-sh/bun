#include "config.h"
#include "PyCAPI.h"

#if !OS(WINDOWS)
#include "AllowingThreads.h"
#include "SystemLibrary.h"
#include <locale.h>
#include <poll.h>
#include <pwd.h>
#include <signal.h>
#include <unistd.h>

extern "C" int (*PyOS_InputHook)();

namespace JSC::Py {

#define RL(name, ...) CALL_IN(readline, int, name, __VA_ARGS__)
#define RL_POINTER(name) VARIABLE_IN(readline, void*, name)
#define RL_TEXT(name) VARIABLE_IN(readline, char*, name)
#define RL_NUMBER(name) VARIABLE_IN(readline, int, name)
using HistoryEntry = const char*; // Its first field.

static bool isEditLine, addsToHistory = true;
static int firstInHistory, offsetOfReplacement, historyLimit = -1, firstCompleted, endOfCompleted;
PY_STATIC(displayHook, &endings[EndOfModules])
PY_STATIC(startupHook, &endings[EndOfModules])
PY_STATIC(preInputHook, &endings[EndOfModules])
PY_STATIC(completer, &endings[EndOfModules])

struct LocaleSaver {
    ~LocaleSaver() { setlocale(LC_CTYPE, saved); }
    CString saved { setlocale(LC_CTYPE, nullptr) };
};
static PyBytes* encodeText(JSValue text) { return !isStr(text) ? badArgument() : Str(text).find(0) >= 0 ? valueError("embedded null character") : encodeLocale(text); }
static void disableBracketedPaste() { isEditLine || RL(rl_variable_bind, "enable-bracketed-paste", "off"); }
static bool freeEntry(HistoryEntry* entry) { return entry && (SYSTEM(free)(CALL_IN(readline, void*, free_history_entry, entry)), true); }
static HistoryEntry* entryAt(int index) { return CALL_IN(readline, HistoryEntry*, history_get, index); }
static int historyLength()
{
    int* state = CALL_IN(readline, int*, history_get_history_state);
    int length = state[isEditLine ? 0 : 3];
    return SYSTEM(free)(state), length;
}
static void setDelimiters(const char* text)
{
    static char* last;
    if (free(std::exchange(last, RL_TEXT(rl_completer_word_break_characters) = strdup(text))); isEditLine)
        RL_TEXT(rl_basic_word_break_characters) = last;
}

template<auto hook> static int runHook()
{
    Attached attached;
    JSValue result = hook() ? call(hook()) : None;
    int code = unlessNone(result) ? toCInt(result).value_or(-1) : 0;
    return clearError(), code;
}
static void displayMatches(char** matches, int count, int longest)
{
    Attached attached;
    PyList* list = newList();
    std::for_each_n(matches + 1, count, [&](char* match) { list->append(decodeLocale(match)); });
    if (JSValue result = unlessNone(call(displayHook(), decodeLocale(*matches), list, pyInt(longest))))
        toInt64(result);
    clearError();
}
static char* nextCompletion(const char* text, int state)
{
    RL_NUMBER(rl_attempted_completion_over) = TRY(!!completer());
    JSValue result = unlessNone(call(completer(), decodeLocale(text), pyInt(state)));
    return SYSTEM(strdup)(TRY_OR(return (clearError(), nullptr), result ? encodeText(result) : nullptr)->chars());
}
static char** complete(const char* text, int start, int end)
{
    Attached attached;
    RL_NUMBER(rl_completion_append_character) = RL_NUMBER(rl_completion_suppress_append) = 0;
    std::string_view line = RL_TEXT(rl_line_buffer);
    firstCompleted = Str(fsDecode(line.substr(0, start))).size();
    endOfCompleted = firstCompleted + Str(fsDecode(line.substr(start, end - start))).size();
    return CALL_IN(readline, char**, rl_completion_matches, text, nextCompletion);
}

static std::atomic<bool> wasResized;
static std::optional<std::string> editLine(FILE* input, FILE* output, const char* prompt)
{
    LocaleSaver saver;
    setlocale(LC_CTYPE, "");
    if ((std::exchange(RL_POINTER(rl_instream), input) != input) | (std::exchange(RL_POINTER(rl_outstream), output) != output))
        RL(rl_prep_terminal, 1);
    static std::optional<char*> line;
    RL_NUMBER(rl_catch_signals) = 0;
    allowingThreads([&] { RL(rl_callback_handler_install, prompt, +[](char* text) { line = text, RL(rl_callback_handler_remove); }); });
    for (line = { }; !line;) {
        if (wasResized.exchange(false))
            RL(rl_resize_terminal);
        pollfd file { fileno(input), POLLIN };
        int count = runInputHook(file.fd) ? allowingThreads([&] { return poll(&file, 1, PyOS_InputHook ? 100 : -1); }) : -1;
        if (count > 0)
            allowingThreads([] { RL(rl_callback_read_char); });
        else if (count && (hasError() || !checkSignals()))
            return RL(rl_free_line_state), RL(rl_callback_sigcleanup), RL(rl_cleanup_after_signal), RL(rl_callback_handler_remove), std::nullopt;
    }
    std::string result = TRY_OR(return "", *line);
    if (int length = historyLength(); addsToHistory && **line && result != *((length ? entryAt(length + isEditLine * (firstInHistory - 1)) : nullptr) ?: std::array { "" }.data()))
        RL(add_history, *line);
    return SYSTEM(free)(*line), result + '\n';
}

PY_MODULE(rl, "readline")(PyModule* module)
{
    LocaleSaver saver;
    displayHook(), startupHook(), preInputHook(), completer();
    if ((isEditLine = std::string_view(RL_TEXT(rl_library_version)).starts_with("EditLine wrapper")))
        module->add("__doc__", STR("Importing this module enables command line editing using libedit readline."));
    for (auto [function, needed] : { std::pair { ID(append_history_file), "append_history" }, { ID(set_pre_input_hook), "rl_pre_input_hook" }, { ID(get_pre_input_hook), "rl_pre_input_hook" } })
        readline.find(needed) || module->dict->pop(function);
    VARIABLE_IN(readline, const char*, rl_readline_name) = "python";
    isEditLine && RL(rl_initialize);
    RL(add_history, "1");
    firstInHistory = !!entryAt(1);
    RL(add_history, "2");
    freeEntry(CALL_IN(readline, HistoryEntry*, replace_history_entry, 1, "X", nullptr));
    auto* first = entryAt(firstInHistory);
    offsetOfReplacement = !first || !*first || !strcmp(*first, "X");
    RL(clear_history), RL(using_history), RL(rl_bind_key, 9, ADDRESS_IN(readline, rl_insert));
    for (int key : { 9, 27 })
        RL(rl_bind_key_in_map, key, ADDRESS_IN(readline, rl_complete), ADDRESS_IN(readline, emacs_meta_keymap));
    static struct sigaction former;
    struct sigaction action { };
    action.sa_handler = [](int signal) { wasResized = true, former.sa_handler == SIG_IGN || former.sa_handler == SIG_DFL ? void() : former.sa_handler(signal); };
    if (struct sigaction old; action.sa_flags = SA_ONSTACK, !sigaction(SIGWINCH, &action, &old) && old.sa_handler != action.sa_handler)
        former = old;
    RL_POINTER(rl_startup_hook) = std::bit_cast<void*>(&runHook<startupHook>), RL_POINTER(rl_pre_input_hook) = std::bit_cast<void*>(&runHook<preInputHook>), RL_POINTER(rl_attempted_completion_function) = std::bit_cast<void*>(&complete);
    setDelimiters(" \t\n`~!@#$%^&*()-=+[{]}\\|;:'\",<>/?");
    isEditLine || isatty(1) || RL(rl_variable_bind, "enable-meta-key", "off");
    isEditLine ? RL(rl_read_init_file, nullptr) : RL(rl_initialize);
    disableBracketedPaste();
    lineEditor = editLine;
    return module->add("_READLINE_VERSION", RL_NUMBER(rl_readline_version)) && module->add("_READLINE_RUNTIME_VERSION", RL_NUMBER(rl_readline_version)) && module->add("_READLINE_LIBRARY_VERSION", newStr(RL_TEXT(rl_library_version)))
        && module->add("backend", isEditLine ? ID(editline) : ID(readline));
}

static JSValue withFile(JSValue filename, const char* usual, JSString* mode, const auto& function)
{
    PyBytes* name = isNone(filename) ? nullptr : TRY(realFile(fsConvert(filename)));
    return noneIf(AUDIT("open", name ? filename : newStr(usual), mode, pyInt(0)) && (!(errno = function(name ? name->chars() : nullptr)) || osError()));
}
// The function of libedit drops the line that marks its files.
static int truncatedUnless(int error, const char* name)
{
    if (error || historyLimit < 0 || !isEditLine)
        return error || historyLimit < 0 || RL(history_truncate_file, name, historyLimit), error;
    FILE* file = TRY(fopen((name ?: TRY(getpwuid(getuid()))->pw_dir + std::string("/.history")).c_str(), "r+e"));
    std::string text = readRest(file);
    size_t first = text.starts_with("_HiStOrY_V2_\n") * 13, kept = first;
    for (ssize excess = std::count(text.begin() + first, text.end(), '\n') + (text.size() > first && text.back() != '\n') - historyLimit; excess > 0; --excess)
        kept = std::min(text.find('\n', kept), text.size() - 1) + 1;
    kept == first || fseek(file, first, SEEK_SET) || fwrite(text.data() + kept, 1, text.size() - kept, file) != text.size() - kept || fflush(file) || ftruncate(fileno(file), first + text.size() - kept);
    return fclose(file), 0;
}
static JSValue setHook(const char* name, Root<JSValue>& hook, JSValue function) { return isNone(function) || isCallable(function) ? hook = unlessNone(function), None : typeError("set_%.50s(func): argument not callable", name); }
static bool checkIndex(int index) { return index >= 0 || valueError("History index cannot be negative"); }

DEF(rl, parse_and_bind)(JSValue text) { return RL(rl_parse_and_bind, std::string(TRY(encodeText(text))->chars()).data()), None; }
DEF(rl, get_line_buffer)() { return decodeLocale(RL_TEXT(rl_line_buffer)); }
DEF(rl, insert_text)(JSValue text) { return RL(rl_insert_text, TRY(encodeText(text))->chars()), None; }
DEF(rl, redisplay)() { return RL(rl_redisplay), None; }
DEF(rl, read_init_file)(JSValue filename) { return withFile(filename, "<readline_init_file>", ID(r), [](const char* name) { return RL(rl_read_init_file, name) ?: (disableBracketedPaste(), 0); }); }
DEF(rl, read_history_file)(JSValue filename) { return withFile(filename, "~/.history", ID(r), [](const char* name) { return RL(read_history, name); }); }
DEF(rl, write_history_file)(JSValue filename) { return withFile(filename, "~/.history", ID(w), [](const char* name) { return truncatedUnless(RL(write_history, name), name); }); }
DEF(rl, append_history_file)(int count, JSValue filename)
{
    return count < 0 ? valueError("nelements must be non-negative") : withFile(filename, "~/.history", ID(a), [&](const char* name) { return truncatedUnless(RL(append_history, count - offsetOfReplacement, name), name); });
}
DEF(rl, get_history_item)(int index) { return decodeLocale(*TRY_OR(return None, !isEditLine ? entryAt(index) : isValidIndex(index - 1LL, historyLength()) ? entryAt(index - 1 + firstInHistory) : nullptr)); }
DEF(rl, get_current_history_length)() { return pyInt(historyLength()); }
DEF(rl, set_history_length)(int length) { return historyLimit = length, None; }
DEF(rl, get_history_length)() { return pyInt(historyLimit); }
DEF(rl, set_completer)(JSValue function) { return setHook("completer", completer(), function); }
DEF(rl, get_completer)() { return orNone(completer()); }
DEF(rl, get_completion_type)() { return pyInt(RL_NUMBER(rl_completion_type)); }
DEF(rl, get_begidx)() { return pyInt(firstCompleted); }
DEF(rl, get_endidx)() { return pyInt(endOfCompleted); }
DEF(rl, set_completer_delims)(JSValue text) { return setDelimiters(TRY(encodeText(text))->chars()), None; }
DEF(rl, set_auto_history)(bool isEnabled) { return addsToHistory = isEnabled, None; }
DEF(rl, add_history)(JSValue text) { return RL(add_history, TRY(encodeText(text))->chars()), None; }
DEF(rl, remove_history_item)(int index) { return noneIf(checkIndex(index) && (freeEntry(CALL_IN(readline, HistoryEntry*, remove_history, index)) || valueError("No history item at position %d", index))); }
DEF(rl, replace_history_item)(int index, JSString* line)
{
    return noneIf(freeEntry(CALL_IN(readline, HistoryEntry*, replace_history_entry, index + offsetOfReplacement, TRY(checkIndex(index) ? encodeText(line) : nullptr)->chars(), nullptr)) || valueError("No history item at position %d", index));
}
DEF(rl, get_completer_delims)() { return decodeLocale(RL_TEXT(rl_completer_word_break_characters)); }
DEF(rl, set_completion_display_matches_hook)(JSValue function)
{
    TRY(!!setHook("completion_display_matches_hook", displayHook(), function));
    return RL_POINTER(rl_completion_display_matches_hook) = displayHook() ? std::bit_cast<void*>(&displayMatches) : nullptr, None;
}
DEF(rl, set_startup_hook)(JSValue function) { return setHook("startup_hook", startupHook(), function); }
DEF(rl, set_pre_input_hook)(JSValue function) { return setHook("pre_input_hook", preInputHook(), function); }
DEF(rl, get_pre_input_hook)() { return orNone(preInputHook()); }
DEF(rl, clear_history)() { return RL(clear_history), None; }

#include "Readline.inc"

} // namespace JSC::Py
#endif
