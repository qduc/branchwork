#!/usr/bin/env python3
"""Run the packaged Linux desktop app against disposable Git fixtures."""

import argparse
from contextlib import ExitStack, contextmanager
import ctypes
import json
import os
from pathlib import Path
import select
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_BINARY = ROOT / "src-tauri/target/debug/branchwork"
MAIN_WINDOW = "^Branchwork$"
PICKER_WINDOW = "^Open Repository$"


@contextmanager
def background(command, *, env, log, cwd=None, stdout=None):
    with log.open("w") as output:
        process = subprocess.Popen(
            command,
            env=env,
            cwd=cwd,
            stdout=output if stdout is None else stdout,
            stderr=output,
            start_new_session=True,
            text=True,
        )
        try:
            yield process
        finally:
            try:
                os.killpg(process.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait()
            if process.stdout is not None:
                process.stdout.close()


def isolated_environment(work):
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    env.update(
        GDK_BACKEND="x11",
        GDK_SCALE="1",
        GDK_DPI_SCALE="1",
        GTK_THEME="Adwaita",
        GTK_USE_PORTAL="0",
        LIBGL_ALWAYS_SOFTWARE="1",
        NO_AT_BRIDGE="1",
        GSETTINGS_BACKEND="memory",
        GIT_CONFIG_NOSYSTEM="1",
        GIT_CONFIG_GLOBAL=os.devnull,
        TAURI_WEBVIEW_AUTOMATION="true",
    )
    for key in ("XDG_DATA_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME",
                "XDG_STATE_HOME", "XDG_RUNTIME_DIR"):
        directory = work / key.lower()
        directory.mkdir(mode=0o700)
        env[key] = str(directory)
    return env


def wait(check, message, timeout=15):
    deadline = time.monotonic() + timeout
    last_error = None
    while time.monotonic() < deadline:
        try:
            result = check()
            if result:
                return result
        except (OSError, RuntimeError) as error:
            last_error = error
        time.sleep(0.15)
    raise AssertionError(message) from last_error


def close_window(display, window):
    """Send the same WM_DELETE_WINDOW event a window manager sends."""
    class ClientMessage(ctypes.Structure):
        _fields_ = [
            ("type", ctypes.c_int),
            ("serial", ctypes.c_ulong),
            ("send_event", ctypes.c_int),
            ("display", ctypes.c_void_p),
            ("window", ctypes.c_ulong),
            ("message_type", ctypes.c_ulong),
            ("format", ctypes.c_int),
            ("data", ctypes.c_long * 5),
        ]

    class XEvent(ctypes.Union):
        _fields_ = [("client", ClientMessage), ("padding", ctypes.c_long * 24)]

    xlib = ctypes.CDLL("libX11.so.6")
    xlib.XOpenDisplay.argtypes = [ctypes.c_char_p]
    xlib.XOpenDisplay.restype = ctypes.c_void_p
    xlib.XInternAtom.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int]
    xlib.XInternAtom.restype = ctypes.c_ulong
    xlib.XSendEvent.argtypes = [
        ctypes.c_void_p, ctypes.c_ulong, ctypes.c_int, ctypes.c_long,
        ctypes.POINTER(XEvent),
    ]
    xlib.XCloseDisplay.argtypes = [ctypes.c_void_p]

    connection = xlib.XOpenDisplay(display.encode())
    if not connection:
        raise RuntimeError(f"Could not connect to X11 display {display}")
    try:
        event = XEvent()
        event.client.type = 33  # ClientMessage
        event.client.display = connection
        event.client.window = int(window)
        event.client.message_type = xlib.XInternAtom(connection, b"WM_PROTOCOLS", 0)
        event.client.format = 32
        event.client.data[0] = xlib.XInternAtom(connection, b"WM_DELETE_WINDOW", 0)
        event.client.data[1] = 0  # CurrentTime
        if not xlib.XSendEvent(connection, int(window), 0, 0, ctypes.byref(event)):
            raise RuntimeError("Could not send WM_DELETE_WINDOW")
    finally:
        xlib.XCloseDisplay(connection)


class Desktop:
    def __init__(self, port, env):
        self.port = port
        self.env = env
        self.session = None

    def request(self, method, path, payload=None, timeout=5):
        request = Request(f"http://127.0.0.1:{self.port}{path}", method=method)
        if payload is not None:
            request.data = json.dumps(payload).encode()
            request.add_header("Content-Type", "application/json")
        try:
            with urlopen(request, timeout=timeout) as reply:
                return json.load(reply)["value"]
        except HTTPError as error:
            raise RuntimeError(error.read().decode()) from error

    def launch(self, binary):
        result = self.request(
            "POST", "/session",
            {"capabilities": {"alwaysMatch": {
                "webkitgtk:browserOptions": {"binary": str(binary), "args": []},
            }}},
            timeout=40,
        )
        self.session = "/session/" + result["sessionId"]

    def end_session(self):
        if self.session:
            try:
                self.request("DELETE", self.session)
            finally:
                self.session = None

    def js(self, script, *args):
        return self.request(
            "POST", self.session + "/execute/sync", {"script": script, "args": args},
        )

    def expect(self, expression, message, *args):
        return wait(lambda: self.js("return " + expression, *args), message)

    def xdo(self, *args, check=True):
        return subprocess.run(
            ["xdotool", *args], env=self.env, check=check,
            capture_output=True, text=True, timeout=8,
        ).stdout.strip()

    def window(self, title):
        def visible_window():
            return self.xdo("search", "--onlyvisible", "--name", title, check=False)

        return wait(visible_window, f"Missing X11 window {title}").splitlines()[-1]

    def key(self, chord):
        self.xdo("key", "--clearmodifiers", chord)

    def type_text(self, value):
        self.xdo("type", "--clearmodifiers", "--delay", "20", "--", value)

    def open_repo(self, path):
        self.xdo("windowfocus", "--sync", self.window(MAIN_WINDOW))
        self.key("ctrl+o")
        self.choose_folder(PICKER_WINDOW, 0 if path.name == "atlas-one" else 1, places=True)
        self.expect("document.querySelector('#repo')?.textContent.includes(arguments[0])",
                    f"Native picker did not open {path.name}", path.name)

    def choose_folder(self, title, row, *, places=False):
        picker = self.window(title)
        self.xdo("windowfocus", "--sync", picker)
        time.sleep(0.5)  # GTK maps the dialog before its widgets accept input.
        geometry = self.geometry(picker)

        def click(x, y):
            self.xdo("mousemove", str(geometry["X"] + x), str(geometry["Y"] + y), "click", "1")

        # The driver's working directory contains only the two sorted fixture repos.
        # GTK adds that folder to Places. Use picker-relative offsets in Adwaita.
        if places:
            click(85, 135)
            time.sleep(0.6)
        click(320, 85 + 26 * row)
        click(geometry["WIDTH"] - 40, geometry["HEIGHT"] - 22)
        wait(lambda: not self.xdo("search", "--onlyvisible", "--name", title, check=False),
             f"Native picker did not close: {title}")

    def geometry(self, window):
        output = self.xdo("getwindowgeometry", "--shell", window)
        return {key: int(value) for key, value in
                (line.split("=", 1) for line in output.splitlines())}

    def dimensions(self, window):
        geometry = self.geometry(window)
        return geometry["WIDTH"], geometry["HEIGHT"]


def verify_workflow(app, checkouts, binary):
    app.launch(binary)
    app.expect(
        "['/', '/index.html'].includes(location.pathname) && !!window.__TAURI__ "
        "&& !document.querySelector('#workspace-error')?.textContent",
        "Native SPA workspace did not load",
    )
    app.expect("['welcome', 'welcome-open', 'welcome-clone', 'welcome-sample']"
               ".every(id => document.getElementById(id)?.getClientRects().length)",
               "First-run shortcuts did not appear")
    app.js("document.querySelector('#welcome-clone').click()")
    app.expect("document.activeElement.id === 'clone-source' && document.activeElement.closest('details')?.open",
               "The first-run Clone shortcut did not open and focus the clone form")
    app.js("document.querySelector('#welcome-sample').click()")
    app.expect("document.activeElement === document.querySelector('form[aria-label=\"Try a sample repository\"] input')",
               "Try a sample did not open and focus its folder field")
    app.key("Escape")
    app.expect("!document.querySelector('form[aria-label=\"Try a sample repository\"]')",
               "Escape did not dismiss the sample form")

    atlas_one = checkouts / "atlas-one"
    app.expect("!document.querySelector('#browse-checkout').hidden", "Workspace picker unavailable")
    app.js("document.querySelector('#browse-checkout').click()")
    repository_picker = "^Choose Repository Folder$"
    app.choose_folder(repository_picker, 0, places=True)
    app.expect("document.querySelector('#repo-path').value === arguments[0]",
               "Checkout picker did not fill the path", str(atlas_one))
    app.expect("!document.querySelector('#repos')",
               "Picking a folder saved a repository unexpectedly")
    app.js("document.querySelector('#browse-checkout').click()")
    app.xdo("windowfocus", "--sync", app.window(repository_picker))
    app.key("Escape")
    app.expect("document.querySelector('#repo-path').value === arguments[0] "
               "&& document.activeElement.id === 'browse-checkout'",
               "Cancel did not preserve the checkout path and restore focus", str(atlas_one))
    app.js("document.querySelector('#add').requestSubmit()")
    app.expect("['/', '/index.html'].includes(location.pathname) "
               "&& document.querySelector('#repos')?.textContent.includes('atlas-one')",
               "Submitting a picked checkout did not save it in the workspace")
    app.js("""
        const input = document.querySelector('#folder-path');
        input.value = arguments[0];
        input.dispatchEvent(new Event('input', {bubbles: true}));
        document.querySelector('#browse-discover').click();
    """, str(checkouts / "missing-folder"))
    app.choose_folder("^Choose Folder to Search$", 1)
    atlas_two = checkouts / "atlas-two"
    app.expect("document.querySelector('#folder-path').value === arguments[0]",
               "Discovery picker did not fill the path", str(atlas_two))
    app.js("document.querySelector('#discover').requestSubmit()")
    app.expect("document.querySelector('#candidate-list').textContent.includes('atlas-two')",
               "Discovery did not find the selected checkout")
    print("Native workspace folder selection supports saving, cancellation, and discovery.", flush=True)

    app.open_repo(atlas_one)
    app.expect("document.querySelector('.pagination-status')?.textContent.includes('16 commits')",
               "Fixture history did not load")
    print("Ctrl+O opened the repository in the native GTK picker.", flush=True)

    app.js("document.querySelector('#current').focus()")
    app.key("Return")
    app.expect("!!document.querySelector('[role=dialog][aria-label=\"Switch branch\"]') "
               "&& document.querySelector('[role=dialog]').textContent.includes('feature/saved-places')",
               "The checkout button did not open the local branch picker")
    app.expect("document.activeElement.matches('[role=dialog] input')",
               "Opening the branch picker did not focus its search")
    app.key("Escape")
    app.expect("document.activeElement.id === 'current' && !document.querySelector('[role=dialog]')",
               "Closing the branch picker did not restore focus to the checkout button")
    subprocess.run(["git", "-C", str(atlas_one), "stash", "push", "-m", "Branch picker fixture"],
                   env=app.env, check=True, stdout=subprocess.DEVNULL)
    app.js("document.querySelector('#refresh').click()")
    app.expect("!document.querySelector('#changesNav .badge-dot')?.textContent.trim() "
               "|| document.querySelector('#changesNav .badge-dot').textContent.trim() === '0'",
               "The branch picker fixture did not clear its working changes")
    app.js("""
        document.querySelector('#current').click();
        const dialog = document.querySelector('[role=dialog][aria-label="Switch branch"]');
        [...dialog.querySelectorAll('button')].find(
            button=>button.textContent.includes('feature/saved-places')).click();
    """)
    app.expect("document.querySelector('#current')?.textContent.trim() === 'feature/saved-places'",
               "Switching to the saved-places branch did not update the checkout")

    app.js("document.querySelector('#historyNav').click()")
    app.expect("!!document.querySelector('.commit-row')", "No commit available for comparison")
    app.js("""
        document.querySelector('.commit-row').dispatchEvent(
            new MouseEvent('contextmenu', {bubbles:true, button:2, clientX:160, clientY:120}));
    """)
    app.expect("!!document.querySelector('[role=menuitem]')", "Commit menu did not open")
    app.js("""
        [...document.querySelectorAll('[role=menuitem]')].find(
            item=>item.textContent.trim()==='Compare with HEAD').click();
    """)
    app.expect("!!document.querySelector('[role=dialog][aria-label=\"Compare revisions\"]')",
               "Branch comparison did not open")
    app.expect("!!document.querySelector('[role=dialog] button.file') || "
               "document.querySelector('[role=dialog]')?.textContent.includes('No changed files.')",
               "The initial revision comparison did not finish")
    app.js("""
        const dialog = document.querySelector('[role=dialog][aria-label="Compare revisions"]');
        const labels = [...dialog.querySelectorAll('label')];
        const from = labels.find(label=>label.textContent.includes('From revision')).querySelector('input');
        const to = labels.find(label=>label.textContent.includes('To revision')).querySelector('input');
        from.value = 'main';
        from.dispatchEvent(new Event('input', {bubbles:true}));
        to.value = 'feature/saved-places';
        to.dispatchEvent(new Event('input', {bubbles:true}));
        [...dialog.querySelectorAll('button')].find(
            button=>button.textContent.trim()==='Load changed files').click();
    """)
    app.expect("!!document.querySelector('[role=dialog] button.file')",
               "Comparing main to saved-places did not load changed files")
    app.expect("!!document.querySelector('[role=dialog] .diff-viewer [data-hunk-index]')",
               "The comparison did not automatically preview its first changed file")
    app.key("Escape")
    app.expect("!document.querySelector('[role=dialog]')", "Comparison did not close")
    app.js("""
        document.querySelector('#current').click();
        const dialog = document.querySelector('[role=dialog][aria-label="Switch branch"]');
        [...dialog.querySelectorAll('button')].find(
            button=>button.textContent.trim().startsWith('main')).click();
    """)
    app.expect("document.querySelector('#current')?.textContent.trim() === 'main'",
               "Switching back to main did not update the checkout")
    subprocess.run(["git", "-C", str(atlas_one), "stash", "pop"],
                   env=app.env, check=True, stdout=subprocess.DEVNULL)
    app.js("document.querySelector('#refresh').click()")

    app.js("document.querySelector('#changesNav').click()")
    app.expect("!!document.querySelector('.changes-view') "
               "&& document.querySelector('[aria-label=\"Find changed files\"]')",
               "Local Changes did not expose its file search")
    file_action = '[title="Stage file: src/filters.js"]:enabled'
    undo_file_action = '[title="Unstage file: src/filters.js"]:enabled'
    app.expect("!!document.querySelector(arguments[0])",
               "The file row did not finish refreshing after switching branches", file_action)
    app.js("document.querySelector(arguments[0]).focus()", file_action)
    app.key("Return")
    app.expect("!!document.querySelector(arguments[0])", "File row did not stage the file",
               undo_file_action)
    assert subprocess.check_output(
        ["git", "-C", str(atlas_one), "diff", "--cached", "--name-only"],
        env=app.env, text=True,
    ).splitlines() == ["src/filters.js"]
    app.js("document.querySelector(arguments[0]).click()", undo_file_action)
    app.expect("!!document.querySelector(arguments[0])", "File row did not unstage the file",
               file_action)
    assert subprocess.check_output(
        ["git", "-C", str(atlas_one), "diff", "--cached", "--name-only"],
        env=app.env, text=True,
    ) == ""

    for path in ("src/filters.js", "docs/trails.md"):
        app.js("""
            const search = document.querySelector('#changedFileSearch');
            search.value = arguments[0];
            search.dispatchEvent(new Event('input', {bubbles:true}));
            search.focus();
        """, path)
        app.key("Down")
        app.expect("document.activeElement.title === arguments[0]",
                   "Down did not focus the matching changed file", path)
        app.key("Return")
        app.expect("document.activeElement.title === arguments[0] "
                   "&& document.querySelector('.file-path')?.textContent === arguments[0] "
                   "&& !!document.querySelector('.diff-viewer .patch-hunk')",
                   "Opening the changed file lost keyboard focus", path)

    app.js("""
        document.querySelector('.diff-viewer .diff-code.add, .diff-viewer .diff-code.del').click();
        const draft = document.querySelector('#msg');
        draft.value = 'Draft kept on return';
        draft.dispatchEvent(new Event('input', {bubbles:true}));
        draft.focus();
        draft.setSelectionRange(5, 5);
        window.dispatchEvent(new Event('focus'));
    """)
    app.expect("document.activeElement.id === 'msg'"
               " && document.activeElement.selectionStart === 5"
               " && document.activeElement.value === 'Draft kept on return'"
               " && !!document.querySelector('.diff-viewer .diff-code[aria-pressed=true]')",
               "Window focus cleared the active draft or line selection")
    app.js("""
        [...document.querySelectorAll('.line-review-tools button')].find(
            button=>button.textContent.includes('Stage selected lines')).click();
    """)
    app.expect("document.querySelector('#commitHelp')?.textContent.includes('1 staged')",
               "Selected lines were not staged")
    app.js("""
        const button = [...document.querySelectorAll('.file-action')].find(
            item=>item.getAttribute('aria-label')==='Unstage docs/trails.md');
        button.click();
    """)
    app.expect("!!document.querySelector('[title=\"Stage file: docs/trails.md\"]')",
               "Selected line staging could not be reset")
    app.js("document.querySelector('[title=\"docs/trails.md\"]').click()")
    app.expect("!!document.querySelector('.patch-hunk')", "Local diff did not reload")
    app.js("[...document.querySelectorAll('.hunk-actions button')].find("
           "button=>button.textContent.includes('Stage hunk')).click()")
    app.expect("document.querySelector('#commitHelp')?.textContent.includes('1 staged')",
               "Hunk was not staged")

    subject = "Commit hunk from native app"
    app.js("""
        const input = document.querySelector('#msg');
        input.value = arguments[0];
        input.dispatchEvent(new Event('input', { bubbles: true }));
    """, subject)
    app.expect("!!document.querySelector('#commit:enabled')", "Staging did not finish")
    hook = atlas_one / ".git" / "hooks" / "pre-commit"
    hook.write_text("#!/bin/sh\necho 'Review the sample commit before retrying.' >&2\nexit 1\n")
    hook.chmod(0o755)
    app.js("document.querySelector('#commit').click()")
    app.expect("!document.querySelector('#commitError').hidden "
               "&& document.querySelector('#commitError').textContent.includes('Review the sample commit')",
               "The failed commit did not display its error beside the composer")
    hook.unlink()
    app.js("document.querySelector('#refresh').click()")
    app.expect("!!document.querySelector('#commit:enabled') "
               "&& !document.querySelector('#commitError')?.hidden "
               "&& document.querySelector('#msg')?.value === arguments[0]",
               "Refreshing cleared the commit error or draft", subject)
    app.js("document.querySelector('#commit').click()")
    app.expect("document.querySelector('#msg')?.value === '' "
               "&& !!document.querySelector('.toast.success')",
               "Commit did not finish")
    app.js("""
        const draft = document.querySelector('#msg');
        draft.focus();
        draft.value = 'Draft for the next commit';
        draft.setSelectionRange(9, 9);
        draft.dispatchEvent(new Event('input', {bubbles:true}));
    """)
    app.expect("document.activeElement.id === 'msg' "
               "&& document.activeElement.value === 'Draft for the next commit' "
               "&& document.activeElement.selectionStart === 9",
               "Finishing the commit cleared the next draft or moved its cursor")
    changed = subprocess.check_output(
        ["git", "-C", str(atlas_one), "show", "--format=", "--name-only", "HEAD"],
        env=app.env, text=True,
    ).strip()
    assert changed == "docs/trails.md", f"Unexpected files in commit: {changed}"

    app.js("document.querySelector('#historyNav').click()")
    app.js("document.querySelector('.commit-row').click()")
    app.expect("document.querySelector('.commit-row')?.textContent.includes(arguments[0]) "
               "&& !!document.querySelector('.commit-files button')",
               "New commit was not selected", subject)
    pane_width = "Math.round(document.querySelector(arguments[0]).getBoundingClientRect().width)"
    history_pane = ".history-view .split-first"
    original = app.expect(pane_width, "History pane had no visible width", history_pane)
    app.js("document.querySelector('.history-view .split-resizer').focus()")
    app.key("Left")
    width = original - 16
    app.expect(pane_width + " === arguments[1]", "History pane did not resize",
               history_pane, width)

    app.js("document.querySelector('.commit-files button').click()")
    diff_text = app.expect("document.querySelector('.diff-overlay .patch-hunk')?.textContent",
                          "Commit diff did not load")
    title = app.js("return document.querySelector('.diff-overlay header strong')?.textContent")
    selected_line = app.js("""
        const line = [...document.querySelectorAll('.diff-overlay .diff-code.add [data-review-side="after"]')]
            .find(button => button.getClientRects().length);
        line.click();
        return line.getAttribute('aria-label');
    """)
    app.expect("document.querySelector('.diff-overlay .review-line[aria-pressed=true]')"
               "?.getAttribute('aria-label') === arguments[0]",
               "Selecting a commit diff line did not retain its review state", selected_line)
    app.js("[...document.querySelectorAll('.diff-overlay button')].find("
           "button=>button.textContent.trim()==='Inspect lines').click()")
    app.expect("document.querySelector('[role=dialog][aria-label=\"Line inspection\"]')?.textContent.includes(arguments[0])",
               "The selected diff line did not open inspection for its file", title)
    app.key("Escape")
    app.expect("!document.querySelector('[role=dialog]') && !!document.querySelector('.diff-overlay')",
               "Escape did not return from line inspection to the committed diff")

    app.open_repo(atlas_two)
    def git(*args):
        return subprocess.check_output(
            ["git", "-C", str(atlas_one), *args], env=app.env, text=True
        ).strip()

    reviewed = git("rev-parse", "HEAD")
    tree = git("rev-parse", "HEAD^{tree}")
    tip = reviewed
    for index in range(100):
        tip = git("commit-tree", tree, "-p", tip, "-m", f"Arrived while away {index+1}")
    git("update-ref", "HEAD", tip, reviewed)

    app.xdo("windowfocus", "--sync", app.window(MAIN_WINDOW))
    app.key("ctrl+k")
    app.expect("!!document.querySelector('[role=dialog][aria-label=\"Switch repository\"]')",
               "Ctrl+K did not open the switcher")
    app.type_text("atlas-one")
    app.expect("!!document.querySelector('[role=listbox] [role=option]')",
               "Switcher did not find Atlas One")
    app.js("document.querySelector('[role=listbox] [role=option]').click()")

    def expect_restored_checkout():
        app.expect("document.querySelector('#repo')?.textContent.includes('atlas-one')",
                   "Atlas One was not restored")
        app.expect("!!document.querySelector('.checkout-app') && !!document.querySelector('#historyNav')",
                   "The saved checkout did not restore its SPA shell")

    def expect_restored_diff():
        expect_restored_checkout()
        app.expect("document.querySelector('.history-view .commit-row')?.textContent.includes('Arrived while away 100')",
                   "History did not reflect the commits added while the checkout was closed")
        app.expect("document.querySelector('.diff-overlay header strong')?.textContent === arguments[0] "
                   "&& document.querySelector('.diff-overlay .patch-hunk')?.textContent === arguments[1]",
                   "The reviewed commit diff did not reopen", title, diff_text)

    expect_restored_diff()
    print("Staged lines and a hunk, committed it, and switched checkouts with Ctrl+K.", flush=True)

    window = app.window(MAIN_WINDOW)
    size = (1080, 720)
    app.xdo("windowsize", window, *map(str, size))
    wait(lambda: app.dimensions(window) == size, "Native resize did not apply")
    app.expect("innerWidth === arguments[0]", "The WebKit viewport did not resize", size[0])
    resized_pane_width = app.js("return " + pane_width, history_pane)
    close_window(app.env["DISPLAY"], window)
    wait(lambda: not app.xdo("search", "--onlyvisible", "--name", MAIN_WINDOW, check=False),
         "Native window did not close")
    app.end_session()
    app.launch(binary)
    expect_restored_checkout()
    relaunched = app.window(MAIN_WINDOW)
    wait(lambda: app.dimensions(relaunched) == size, "Window size was not restored")
    app.js("document.querySelector('#historyNav').click()")
    app.expect(pane_width + " === arguments[1]", "History pane width was not restored",
               history_pane, resized_pane_width)
    app.xdo("windowsize", relaunched, "760", "620")
    app.expect("innerWidth <= 880 && !!document.querySelector('.commit-table')",
               "Compact history did not remain visible")
    app.js("document.querySelector('.brand-button').click()")
    for spacing in ("compact", "relaxed", "standard"):
        app.js("""
            [...document.querySelectorAll('[role=group][aria-label="Row density"] button')]
                .find(button=>button.textContent.trim().toLowerCase()===arguments[0]).click();
        """, spacing)
        app.expect("localStorage.getItem('branchwork.row-spacing') === JSON.stringify(arguments[0])",
                   f"History density did not persist as {spacing}", spacing)
    app.js("""
        [...document.querySelectorAll('#repos button')].find(
            button=>button.textContent.includes('atlas-one')).click();
    """)
    app.expect("!!document.querySelector('.checkout-app')", "Returning from Workspace did not open Atlas One")
    app.js("document.querySelector('#historyNav').click()")
    app.js("document.querySelector('[aria-label=\"Show sidebar\"]')?.click()")
    app.expect("!!document.querySelector('.explorer-sidebar')",
               "The compact sidebar could not be opened")
    app.js("document.querySelector('[aria-label=\"Hide sidebar\"]').click()")
    app.expect("!document.querySelector('.explorer-sidebar')",
               "Compact navigation did not hide the sidebar")
    app.expect("""(() => {
            const inspector = document.querySelector('.commit-inspector');
            const search = inspector?.querySelector('.search-input');
            return search && inspector.scrollWidth === inspector.clientWidth
                && search.getBoundingClientRect().right <= inspector.getBoundingClientRect().right;
        })()
    """, "The compact commit inspector clipped the changed-file search")
    app.js("document.querySelector('[aria-label=\"Show sidebar\"]').click()")
    app.expect("!!document.querySelector('.explorer-sidebar')",
               "Compact navigation did not restore the sidebar")
    app.xdo("windowsize", relaunched, *map(str, size))
    wait(lambda: app.dimensions(relaunched) == size, "Native resize did not restore wide layout")
    app.expect(pane_width + " === arguments[1]", "History pane width changed after resizing",
               history_pane, resized_pane_width)
    print("Escape restored focus. Native relaunch restored checkout, window and pane size.", flush=True)

    verify_destination_pickers(app, checkouts)
    verify_compact_conflict_navigation(app, atlas_two)
    verify_hunk_actions(app, atlas_two)


def verify_destination_pickers(app, checkouts):
    destinations = checkouts.parent / "destinations"
    clone_parent = destinations / "clones"
    worktree_parent = destinations / "worktrees"
    for path in (clone_parent, worktree_parent):
        path.mkdir(parents=True)

    app.js("document.querySelector('#worktreesNav').click()")
    app.expect("!!document.querySelector('[role=dialog][aria-label=\"Worktrees\"]')",
               "Worktree manager did not open")
    app.js("""
        const dialog = document.querySelector('[role=dialog][aria-label="Worktrees"]');
        [...dialog.querySelectorAll('button')].find(
            button=>button.textContent.includes('Choose parent folder')).click();
    """)
    app.choose_folder("^Choose Parent Folder for Worktree$", 1)
    worktree = worktree_parent / "saved-places"
    app.js("""
        const dialog = document.querySelector('[role=dialog][aria-label="Worktrees"]');
        const input = [...dialog.querySelectorAll('label')].find(
            label=>label.textContent.includes('New worktree path')).querySelector('input');
        input.value = arguments[0];
        input.dispatchEvent(new Event('input', {bubbles:true}));
        const ref = [...dialog.querySelectorAll('label')].find(
            label=>label.textContent.includes('Starting branch or revision')).querySelector('input');
        ref.value = 'feature/saved-places';
        ref.dispatchEvent(new Event('input', {bubbles:true}));
    """, str(worktree))
    app.js("[...document.querySelectorAll('[role=dialog] button')].find("
           "button=>button.textContent.trim()==='Add worktree').click()")
    wait(lambda: (worktree / ".git").is_file(), "Worktree was not created at selected path")
    app.expect("document.querySelector('[role=dialog]')?.textContent.includes(arguments[0])",
               "The new worktree was not displayed", str(worktree))
    app.js("""
        const row = [...document.querySelectorAll('[role=dialog] .workflow-list section')].find(
            section => section.textContent.includes(arguments[0]));
        [...row.querySelectorAll('button')].find(button => button.textContent.trim() === 'Remove…').click();
    """, str(worktree))
    app.expect("document.querySelector('[role=dialog]')?.textContent.includes('Remove this worktree?')",
               "Worktree removal did not request confirmation")
    assert (worktree / ".git").is_file(), "The worktree was removed before confirmation"
    app.js("[...document.querySelectorAll('[role=dialog] button')].find("
           "button=>button.textContent.trim()==='Cancel').click()")
    app.js("""
        const row = [...document.querySelectorAll('[role=dialog] .workflow-list section')].find(
            section => section.textContent.includes(arguments[0]));
        [...row.querySelectorAll('button')].find(button => button.textContent.trim() === 'Open').click();
    """, str(worktree))
    app.expect("document.querySelector('#repo')?.textContent.includes('saved-places') "
               "&& document.querySelector('.explorer-sidebar .sidebar-bottom')?.textContent.includes('saved-places')",
               "Opening the worktree did not update the saved checkout list")
    app.js("document.querySelector('#repo').click()")
    app.expect("[...document.querySelectorAll('[role=option]')].some(row=>row.textContent.includes('atlas-one'))",
               "The repository switcher did not include the original checkout")
    app.js("[...document.querySelectorAll('[role=option]')].find(row=>row.textContent.includes('atlas-one')).click()")
    app.expect("document.querySelector('#repo')?.textContent.includes('atlas-one')",
               "The worktree could not switch back to its original checkout")
    app.js("document.querySelector('#worktreesNav').click()")
    app.expect("[...document.querySelectorAll('[role=dialog] .workflow-list section')].some("
               "section=>section.textContent.includes(arguments[0]))", "The worktree list did not reload", str(worktree))
    app.js("""
        const row = [...document.querySelectorAll('[role=dialog] .workflow-list section')].find(
            section => section.textContent.includes(arguments[0]));
        [...row.querySelectorAll('button')].find(button => button.textContent.trim() === 'Remove…').click();
    """, str(worktree))
    app.js("[...document.querySelectorAll('[role=dialog] button')].find("
           "button=>button.textContent.trim()==='Remove worktree').click()")
    wait(lambda: not worktree.exists(), "The reviewed worktree was not removed")
    app.expect("!document.querySelector('.explorer-sidebar .sidebar-bottom')?.textContent.includes('saved-places') "
               "&& !document.querySelector('[role=dialog]').textContent.includes(arguments[0])",
               "Removing the worktree left a stale registered checkout", str(worktree))
    app.expect("document.querySelector('[role=dialog][aria-label=\"Worktrees\"] [role=status]')"
               "?.textContent.includes('Worktree removed.') "
               "&& !!document.querySelector('[role=dialog] button[aria-label=\"Close\"]:enabled')",
               "The worktree manager did not finish refreshing after removal")
    app.xdo("windowfocus", "--sync", app.window(MAIN_WINDOW))
    app.key("Escape")
    app.expect("!document.querySelector('[role=dialog]')", "The worktree manager did not close")

    app.js("document.querySelector('.brand-button').click()")
    app.expect("location.pathname.endsWith('index.html') && location.search.includes('overview=1') "
               "&& !!document.querySelector('#manage')",
               "SPA navigation did not return to Workspace controls")
    app.js("""
        const details = [...document.querySelectorAll('#manage details')].find(
            details=>details.textContent.includes('Clone a repository'));
        details.open = true;
        document.querySelector('#clone-source').value = arguments[0];
        document.querySelector('#clone-source').dispatchEvent(new Event('input', {bubbles:true}));
        document.querySelector('#clone-destination').value = arguments[1];
        document.querySelector('#clone-destination').dispatchEvent(new Event('input', {bubbles:true}));
        document.querySelector('#browse-clone-parent').click();
    """, str(checkouts / "atlas-one"), str(destinations) + "/.")
    app.choose_folder("^Choose Parent Folder for Clone$", 0)
    app.expect("document.querySelector('#clone-destination').value === arguments[0] "
               "&& !document.querySelector('#clone-destination').checkValidity()",
               "Clone must wait for a new folder name", str(clone_parent)+"/")
    app.xdo("windowfocus", "--sync", app.window(MAIN_WINDOW))
    app.expect("document.activeElement.id === 'clone-destination'",
               "Folder selection did not move focus to the clone destination")
    app.type_text("atlas-clone")
    app.expect("document.querySelector('#clone-destination').value === arguments[0] "
               "&& document.querySelector('#clone-destination').checkValidity()",
               "Typing the clone name did not complete the path", str(clone_parent / "atlas-clone"))
    app.type_text("/")
    app.expect("document.querySelector('#clone-destination').value === arguments[0] "
               "&& document.querySelector('#clone-destination').checkValidity()",
               "A complete clone path with a trailing slash was rejected", str(clone_parent / "atlas-clone") + "/")
    app.js("document.querySelector('#clone').requestSubmit()")
    app.expect("document.querySelector('#repos')?.textContent.includes('atlas-clone')",
               "The cloned checkout was not saved to the workspace")
    clone = clone_parent / "atlas-clone"
    assert (clone / ".git").is_dir()
    app.js("""
        [...document.querySelectorAll('#repos button')].find(
            button=>button.textContent.includes('atlas-clone')).click();
    """)
    app.expect("document.querySelector('#repo')?.textContent.includes('atlas-clone')",
               "The cloned checkout did not open")
    print("Native parent pickers support a linked worktree and clone destination.", flush=True)

    new_file = clone / "untracked.txt"
    new_file.write_text("An untracked change\n")
    app.js("document.querySelector('#changesNav').click(); document.querySelector('#refresh').click()")
    app.expect("document.querySelector('.changed-files-scroll')?.textContent.includes('untracked.txt')",
               "The untracked file was not exposed in Local Changes")
    app.js("document.querySelector('[aria-label=\"Show sidebar\"]')?.click()")
    app.expect("!!document.querySelector('.explorer-sidebar')", "The stash sidebar was unavailable")
    app.js("""
        const disclosure = [...document.querySelectorAll('.explorer-sidebar .disclosure-heading button')]
            .find(button => button.textContent.trim().startsWith('Stashes'));
        if (disclosure.getAttribute('aria-expanded') === 'false') disclosure.click();
    """)
    app.expect("[...document.querySelectorAll('.explorer-sidebar button')].some("
               "button => button.textContent.trim() === 'Review stashes…')",
               "The stash disclosure did not open")
    app.js("""
        [...document.querySelectorAll('.explorer-sidebar button')].find(
            button=>button.textContent.trim()==='Review stashes…').click();
    """)
    app.expect("document.querySelector('[role=dialog][aria-label=\"Stash preview\"]')"
               "?.textContent.includes('No saved stashes')", "The stash list did not load")
    app.js("""
        const dialog = document.querySelector('[role=dialog][aria-label="Stash preview"]');
        [...dialog.querySelectorAll('button')].find(button=>button.textContent.trim()==='Stash changes…').click();
    """)
    app.expect("!!document.querySelector('[role=dialog][aria-label=\"Save stash\"] input[type=checkbox]:enabled')",
               "The stash review did not load")
    app.js("""
        const dialog = document.querySelector('[role=dialog][aria-label="Save stash"]');
        const name = dialog.querySelector('input:not([type=checkbox])');
        name.value = 'native smoke';
        name.dispatchEvent(new Event('input', {bubbles: true}));
        dialog.querySelector('input[type=checkbox]').click();
    """)
    app.expect("document.querySelector('[role=dialog][aria-label=\"Save stash\"]')"
               "?.textContent.includes('untracked.txt')", "The stash review omitted the untracked file")
    app.js("""
        const dialog = document.querySelector('[role=dialog][aria-label="Save stash"]');
        [...dialog.querySelectorAll('button')].find(button=>button.textContent.trim()==='Save stash').click();
    """)
    wait(lambda: not new_file.exists(), "The new file was not saved to a stash")
    app.expect("document.querySelector('[role=dialog][aria-label=\"Stash preview\"]')"
               "?.textContent.includes('native smoke')",
               "The stash preview did not list the saved change")
    stash_file_button = ("[...document.querySelectorAll('[role=dialog][aria-label=\"Stash preview\"] button:enabled')]"
                         ".find(button => button.textContent.includes('untracked.txt'))")
    app.expect("!!(" + stash_file_button + ")", "The stash preview did not list its files")
    app.js("(" + stash_file_button + ").click()")
    app.expect("document.querySelector('[role=dialog] .workflow-preview')?.textContent.includes('An untracked change')",
               "The saved untracked patch did not load")
    app.expect("!!document.querySelector('[role=dialog] button[aria-label=\"Close\"]:enabled')",
               "The stash preview was still busy after loading the file")
    app.key("Escape")
    app.expect("!document.querySelector('[role=dialog]')", "The stash preview did not close")

    new_file.write_text("Staged content\n")
    subprocess.run(["git", "-C", str(new_file.parent), "add", "--", new_file.name],
                   env=app.env, check=True)
    new_file.write_text("Staged content\nUnstaged addition\n")
    app.js("document.querySelector('#refresh').click()")
    app.expect("[...document.querySelectorAll('.changed-file')].filter("
               "button=>button.title==='untracked.txt').length === 2",
               "The split file did not appear in both staging areas")
    app.js("""
        const rows = [...document.querySelectorAll('.change-group')].flatMap(group=>{
            const title = group.querySelector('header span')?.textContent;
            return [...group.querySelectorAll('.changed-file')].map(button=>({button,title}));
        });
        rows.find(row=>row.title==='Staged' && row.button.title==='untracked.txt').button.click();
    """)
    app.expect("document.querySelector('.diff-viewer')?.textContent.includes('Staged content') "
               "&& document.querySelector('.diff-viewer .hunk-actions')?.textContent.includes('Unstage hunk')",
               "Opening the staged split diff did not reveal staged content")
    verify_local_changes_discard(app, clone)


def verify_compact_conflict_navigation(app, repo):
    def git(*args, check=True):
        return subprocess.run(["git", "-C", str(repo), *args], env=app.env, check=check,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE)

    files = [repo / name for name in ("conflict-a.txt", "conflict-b.txt")]
    for file in files:
        file.write_text("Common base\n")
    git("add", *[file.name for file in files])
    git("commit", "-m", "Conflict fixture base")
    git("switch", "-c", "compact-conflict")
    for file in files:
        file.write_text("Incoming version\n")
    (repo / "clean-merge.txt").write_text("Stages cleanly\n")
    git("add", "conflict-a.txt", "conflict-b.txt", "clean-merge.txt")
    git("commit", "-m", "Incoming fixture")
    git("switch", "main")
    for file in files:
        file.write_text("Current version\n")
    git("add", *[file.name for file in files])
    git("commit", "-m", "Current fixture")
    assert git("merge", "compact-conflict", check=False).returncode == 1

    app.open_repo(repo)
    app.xdo("windowsize", app.window(MAIN_WINDOW), "760", "620")
    app.expect("innerWidth <= 880 && !!document.querySelector('.operation-banner.warning')",
               "The compact operation banner did not load")
    app.js("document.querySelector('#changesNav').click()")
    app.expect("document.querySelector('.changed-files-scroll')?.textContent.includes('clean-merge.txt') "
               "&& document.querySelector('.changed-files-scroll').textContent.includes('conflict-a.txt')",
               "The merge files did not load")
    app.js("[...document.querySelectorAll('.changed-file')].find("
           "button=>button.title==='clean-merge.txt').click()")
    app.expect("!!document.querySelector('.diff-viewer .patch-hunk')",
               "The staged merge file did not open in the diff pane")
    app.expect("document.querySelectorAll('.changed-file[title=\"conflict-a.txt\"]').length === 1",
               "The conflicted file appeared in multiple staging areas")
    app.js("document.querySelector('.changed-file[title=\"conflict-a.txt\"]').click()")
    app.expect("document.querySelector('[role=dialog][aria-label=\"Resolve conflict\"] textarea')"
               "?.value.includes('<<<<<<<')", "The conflict editor did not show the working copy")
    app.js("""
        const dialog = document.querySelector('[role=dialog]');
        [...dialog.querySelectorAll('button')].find(
            button => button.textContent.trim() === 'Keep Theirs in conflict').click();
    """)
    app.expect("document.querySelector('[role=dialog] textarea')?.value === arguments[0]",
               "Resolving the block did not keep the incoming text", "Incoming version\n")
    app.js("""
        const dialog = document.querySelector('[role=dialog]');
        [...dialog.querySelectorAll('button')].find(
            button => button.textContent.trim() === 'Stage resolution').click();
    """)
    wait(lambda: git("show", ":conflict-a.txt", check=False).stdout == b"Incoming version\n",
         "The edited resolution did not stage")
    app.expect("!document.querySelector('[role=dialog]')", "The conflict editor did not close")
    app.js("document.querySelector('.operation-banner.warning button').click()")
    app.expect("!!document.querySelector('[role=dialog][aria-label=\"Recover interrupted operation\"]')",
               "Conflict review did not open")
    app.expect("document.querySelector('[role=dialog]')?.textContent.includes('conflict-b.txt')",
               "Recovery review did not list the remaining conflict")
    app.js("""
        const dialog = document.querySelector('[role=dialog]');
        [...dialog.querySelectorAll('button')].find(
            button => button.textContent.includes('conflict-b.txt')).click();
    """)
    app.expect("document.querySelector('[role=dialog][aria-label=\"Resolve conflict\"] select')",
               "Recovery review did not open the conflict editor")
    app.js("""
        const dialog = document.querySelector('[role=dialog]');
        const select = [...dialog.querySelectorAll('select')].find(
            input => [...input.options].some(option => option.value === 'ours'));
        select.value = 'ours';
        select.dispatchEvent(new Event('change', {bubbles: true}));
        [...dialog.querySelectorAll('button')].find(
            button => button.textContent.trim() === 'Stage resolution').click();
    """)
    wait(lambda: git("show", ":conflict-b.txt", check=False).stdout == b"Current version\n",
         "The whole-file resolution did not stage")
    app.expect("!document.querySelector('[role=dialog]')", "The conflict editor did not close")
    assert not git("ls-files", "--unmerged").stdout
    git("commit", "--no-edit")
    print("Compact Local Changes and Recovery both stage the chosen conflict resolution.", flush=True)


def verify_hunk_actions(app, repo):
    def git(*args):
        return subprocess.check_output(["git", "-C", str(repo), *args],
                                       env=app.env, text=True)

    patch_file = repo / "hunks.txt"
    adjacent_file = repo / "other-edit.txt"
    lines = [f"Original line {index}\n" for index in range(40)]
    patch_file.write_text("".join(lines))
    adjacent_file.write_text("Original other file\n")
    git("add", "--", patch_file.name, adjacent_file.name)
    git("commit", "-m", "Create separate hunk fixtures")
    lines[5:7] = ["Picked addition\n", "Unpicked addition\n"]
    lines[35] = "Keep second hunk\n"
    patch_file.write_text("".join(lines))
    adjacent_file.write_text("Keep unrelated edit\n")

    app.js("document.querySelector('#changesNav').click(); document.querySelector('#refresh').click()")
    app.expect("!!document.querySelector('.changed-file[title=\"hunks.txt\"]')",
               "The two-hunk fixture did not load")
    app.js("document.querySelector('.changed-file[title=\"hunks.txt\"]').click()")
    app.expect("document.querySelectorAll('.worktree-diff .patch-hunk').length === 2",
               "Expected two independently editable hunks")
    app.js("""
        const group = document.querySelector('[aria-label="Diff layout"]');
        [...group.querySelectorAll('button')].find(button => button.textContent === 'Split').click();
        const firstHunk = document.querySelector('.worktree-diff [data-hunk-index="0"]');
        [...firstHunk.querySelectorAll('.split-lines button.add')].find(
            button => button.textContent.includes('Picked addition')).click();
        [...firstHunk.querySelectorAll('button')].find(
            button => button.textContent.trim() === 'Stage selected lines').click();
    """)
    wait(lambda: "+Picked addition" in git("diff", "--cached", "--", patch_file.name),
         "The line selected in Split view did not stage")
    assert "Unpicked addition" not in git("diff", "--cached", "--", patch_file.name)

    app.expect("document.querySelector('.worktree-diff [data-hunk-index=\"0\"]')"
               "?.textContent.includes('Unpicked addition')", "The remaining unstaged patch did not load")
    app.js("""
        const firstHunk = document.querySelector('.worktree-diff [data-hunk-index="0"]');
        [...firstHunk.querySelectorAll('.hunk-actions button')].find(
            button => button.textContent.trim() === 'Discard hunk').click();
    """)
    app.expect("document.querySelector('[role=dialog][aria-label=\"Discard hunk\"]')"
               "?.textContent.includes('Restore this hunk from the staged version')",
               "The hunk review did not identify the staged restore source")
    app.js("""
        const dialog = document.querySelector('[role=dialog]');
        [...dialog.querySelectorAll('button')].find(
            button => button.textContent.trim() === 'Discard hunk').click();
    """)
    wait(lambda: "Unpicked addition" not in patch_file.read_text(),
         "Discard did not remove the reviewed hunk")
    app.expect("!document.querySelector('[role=dialog]') "
               "&& !document.querySelector('.worktree-diff')?.textContent.includes('Unpicked addition')",
               "The working diff did not update after discard")
    assert "Picked addition" in patch_file.read_text()
    assert "Keep second hunk" in patch_file.read_text()
    assert adjacent_file.read_text() == "Keep unrelated edit\n"
    assert "+Picked addition" in git("diff", "--cached", "--", patch_file.name)
    print("Split-view line staging and hunk-only discard preserve the other edits.", flush=True)


def verify_local_changes_discard(app, repo):
    partial = repo / "docs" / "trails.md"
    head_only = repo / "README.md"
    untracked = repo / "scratch-note.txt"
    original_head_only = head_only.read_text()
    staged_text = "Staged trail notes\n"
    partial.write_text(staged_text)
    subprocess.run(["git", "-C", str(repo), "add", "--", "docs/trails.md"], env=app.env, check=True)
    partial.write_text(staged_text + "Unstaged draft line\n")
    head_only.write_text(original_head_only + "\nTemporary edit\n")
    untracked.write_text("Keep untracked file\n")

    app.js("document.querySelector('#refresh').click()")
    app.expect("[...document.querySelectorAll('.changed-file')].some("
               "button=>button.title==='docs/trails.md')",
               "Partially staged file did not appear in unstaged changes")
    app.js("""
        [...document.querySelectorAll('.changed-file')].find(
            button=>button.title==='docs/trails.md').click();
        [...document.querySelectorAll('.changed-filter button')].find(
            button=>button.textContent.includes('Discard')).click();
    """)
    app.expect("!!document.querySelector('[role=dialog][aria-label=\"Discard local changes\"]') "
               "&& document.querySelector('[role=dialog]').textContent.includes('Restore staged version') "
               "&& document.querySelector('[role=dialog]').textContent.includes('docs/trails.md')",
               "Single-file discard review did not identify the staged restore target")
    app.js("""
        const dialog = document.querySelector('[role=dialog]');
        for (const box of dialog.querySelectorAll('input[type=checkbox]')) {
            if (box.value !== 'docs/trails.md' && box.checked) box.click();
        }
    """)
    app.expect("[...document.querySelectorAll('[role=dialog] input[type=checkbox]:checked')]"
               ".map(input=>input.value).join(',') === 'docs/trails.md' "
               "&& [...document.querySelectorAll('[role=dialog] button')].some("
               "button=>button.textContent.trim()==='Discard selected changes' && !button.disabled)",
               "Single-file discard review did not finish")
    app.js("[...document.querySelectorAll('[role=dialog] button')].find("
           "button=>button.textContent.includes('Discard selected changes')).click()")
    app.expect("!document.querySelector('[role=dialog]')", "Discard dialog did not close")
    wait(lambda: partial.read_text() == staged_text,
         "Partially staged file did not restore to staged version")
    staged_names = subprocess.run(
        ["git", "-C", str(repo), "diff", "--cached", "--name-only"],
        env=app.env, check=True, text=True, capture_output=True,
    ).stdout.splitlines()
    assert "docs/trails.md" in staged_names, staged_names

    app.js("[...document.querySelectorAll('.changed-filter button')].find("
           "button=>button.textContent.includes('Discard')).click()")
    app.expect("!!document.querySelector('[role=dialog] input[type=checkbox]')",
               "Bulk Discard review did not load")
    app.js("""
        const dialog = document.querySelector('[role=dialog]');
        for (const box of dialog.querySelectorAll('input[type=checkbox]')) {
            if (box.value === 'README.md' && !box.checked) box.click();
            else if (box.value !== 'README.md' && box.checked) box.click();
        }
    """)
    app.expect("[...document.querySelectorAll('[role=dialog] input[type=checkbox]:checked')]"
               ".map(input=>input.value).join(',') === 'README.md' "
               "&& [...document.querySelectorAll('[role=dialog] button')].some("
               "button=>button.textContent.trim()==='Discard selected changes' && !button.disabled)",
               "Bulk discard review did not isolate the tracked file")
    app.js("[...document.querySelectorAll('[role=dialog] button')].find("
           "button=>button.textContent.includes('Discard selected changes')).click()")
    wait(lambda: head_only.read_text() == original_head_only,
         "Tracked file was not restored to HEAD")
    assert untracked.read_text() == "Keep untracked file\n"
    print("Discard restores staged and HEAD versions while preserving untracked files.", flush=True)
    verify_diverged_sync_and_push_lease(app, repo)


def verify_diverged_sync_and_push_lease(app, repo):
    def git(*args):
        return subprocess.run(["git", "-C", str(repo), *args], env=app.env, check=True,
                              text=True, capture_output=True).stdout.strip()

    bare = repo.parent / "sync-origin.git"
    subprocess.run(["git", "init", "--bare", "--initial-branch=main", str(bare)],
                   env=app.env, check=True, stdout=subprocess.DEVNULL)
    git("remote", "set-url", "origin", str(bare))
    git("push", "-u", "origin", "main")
    git("switch", "-c", "feature/rewrite-sync")
    (repo / "README.md").write_text((repo / "README.md").read_text() + "\nFeature line\n")
    git("-c", "user.name=Test", "-c", "user.email=test@example.com",
        "commit", "-am", "Original feature commit")
    git("push", "-u", "origin", "feature/rewrite-sync")
    (repo / "README.md").write_text((repo / "README.md").read_text() + "Amended line\n")
    git("-c", "user.name=Test", "-c", "user.email=test@example.com",
        "commit", "--amend", "-am", "Amended feature commit")
    amended = git("rev-parse", "HEAD")

    app.js("document.querySelector('#refresh').click()")
    app.expect("document.querySelector('#current')?.textContent.trim() === 'feature/rewrite-sync'",
               "The checkout did not refresh before reviewing its upstream")
    app.js("document.querySelector('.activity-rail [aria-label=\"Remotes\"]').click()")
    app.expect("document.querySelector('[role=dialog][aria-label=\"Remotes\"] input[placeholder]')"
               "?.placeholder === arguments[0]",
               "The Remotes control did not open the configured remote", str(bare))
    app.expect("""(() => {
            const button = [...document.querySelectorAll('[role=dialog] footer button:enabled')]
                .find(button => button.textContent.trim() === 'Close');
            if (!button) return false;
            const rect = button.getBoundingClientRect();
            return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        })()
    """, "Notifications covered the Remotes dialog footer")
    app.key("Escape")
    for direction, subject in (("Outgoing", "Amended feature commit"), ("Incoming", "Original feature commit")):
        app.js("document.querySelector('[aria-label=\"' + arguments[0] + ' commits\"]').click()", direction)
        app.expect("document.querySelector('[role=dialog][aria-label=\"Branch divergence\"] .workflow-list')"
                   "?.textContent.includes(arguments[0])", f"{direction} history did not show the reviewed commit", subject)
        app.key("Escape")
    app.js("[...document.querySelectorAll('.checkout-top button')].find("
           "button=>button.textContent.trim()==='Sync').click()")
    app.expect("document.querySelector('[role=dialog][aria-label=\"Synchronize repository\"]')"
               "?.textContent.includes('1 outgoing') "
               "&& document.querySelector('[role=dialog]').textContent.includes('1 incoming')",
               "Diverged branch counts did not appear in the sync dialog")
    app.js("""
        const select = document.querySelector('[role=dialog] select');
        select.value = 'push-lease';
        select.dispatchEvent(new Event('change', {bubbles:true}));
    """)
    app.expect("document.querySelector('[role=dialog] select').value === 'push-lease'",
               "Force push with lease was not offered for a diverged branch")
    app.js("[...document.querySelectorAll('[role=dialog] button')].find("
           "button=>button.textContent.trim()==='Run action').click()")
    wait(lambda: subprocess.run(
        ["git", "-C", str(bare), "rev-parse", "refs/heads/feature/rewrite-sync"],
        env=app.env, check=True, text=True, capture_output=True,
    ).stdout.strip() == amended, "Force push with lease did not update remote feature branch")
    print("Diverged branch sync updates the remote safely via force push with lease.", flush=True)

    scratch_file = repo / "temp-scratch.txt"
    scratch_file.write_text("Disposable scratch\n")
    app.js("document.querySelector('#changesNav').click(); document.querySelector('#refresh').click()")
    app.expect("document.querySelector('.changed-files-scroll')?.textContent.includes('temp-scratch.txt')",
               "The untracked file did not appear in Local Changes")
    app.js("document.querySelector('[aria-label=\"Delete untracked file: temp-scratch.txt\"]').click()")
    app.expect("document.querySelector('[role=dialog][aria-label=\"Delete untracked files\"]')"
               "?.textContent.includes('temp-scratch.txt')", "The delete review did not list the untracked file")
    assert scratch_file.exists(), "The untracked file was deleted before confirmation"
    app.expect("[...document.querySelectorAll('[role=dialog] button')].some("
               "button=>button.textContent.trim()==='Delete file' && !button.disabled)",
               "The reviewed untracked deletion did not become available")
    app.js("[...document.querySelectorAll('[role=dialog] button')].find("
           "button=>button.textContent.trim()==='Delete file').click()")
    wait(lambda: not scratch_file.exists(), "Untracked file was not deleted from disk")
    app.js("document.querySelector('#refresh').click()")
    app.expect("!document.querySelector('.changed-files-scroll')?.textContent.includes('temp-scratch.txt')",
               "Deleted untracked file remained in Local Changes after refresh")

    git("checkout", "--detach", "HEAD")
    app.js("document.querySelector('#refresh').click()")
    app.expect("document.querySelector('.operation-banner.warning')?.textContent.includes('Detached HEAD') "
               "&& document.querySelector('.operation-banner.warning').textContent.includes('Create branch')",
               "Detached HEAD banner did not appear with Create branch action")
    app.js("document.querySelector('.operation-banner.warning button').click()")
    app.expect("!!document.querySelector('[role=dialog][aria-label=\"Create branch\"] input')",
               "Create branch dialog did not open from Detached HEAD banner")
    app.js("""
        const input = document.querySelector('[role=dialog][aria-label="Create branch"] input');
        input.value = 'saved-from-detached';
        input.dispatchEvent(new Event('input', {bubbles:true}));
        [...document.querySelectorAll('[role=dialog] button')].find(
            button=>button.textContent.trim()==='Create branch').click();
    """)
    app.expect("!document.querySelector('.operation-banner.warning')?.textContent.includes('Detached HEAD')",
               "Detached HEAD banner did not hide after creating a branch")
    assert git("branch", "--show-current") == "saved-from-detached"
    print("Detached HEAD recovery creates and switches to a branch.", flush=True)

def run(binary):
    with tempfile.TemporaryDirectory(prefix="branchwork-native-") as directory, ExitStack() as stack:
        work = Path(directory)
        env = isolated_environment(work)
        checkouts = work / "checkouts"
        checkouts.mkdir()
        for name in ("atlas-one", "atlas-two"):
            subprocess.run([sys.executable, str(ROOT / "demo.py"), str(checkouts / name)],
                           env=env, check=True, stdout=subprocess.DEVNULL)

        xvfb_log = work / "xvfb.log"
        driver_log = work / "webdriver.log"
        xvfb = stack.enter_context(background(
            ["Xvfb", "-displayfd", "1", "-screen", "0", "1440x900x24", "-ac"],
            env=env, log=xvfb_log, stdout=subprocess.PIPE,
        ))
        if not select.select([xvfb.stdout], [], [], 10)[0]:
            raise RuntimeError(f"Timed out starting Xvfb\n{xvfb_log.read_text()}")
        display = xvfb.stdout.readline().strip()
        if not display.isdecimal():
            raise RuntimeError(f"Could not start Xvfb\n{xvfb_log.read_text()}")
        env["DISPLAY"] = ":" + display

        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        stack.enter_context(background(
            ["WebKitWebDriver", "--host=127.0.0.1", f"--port={port}"],
            env=env, log=driver_log, cwd=checkouts,
        ))
        app = Desktop(port, env)
        try:
            wait(lambda: app.request("GET", "/status").get("ready"), "WebDriver unavailable")
            verify_workflow(app, checkouts, binary)
        except Exception:
            if app.session:
                try:
                    print("App contents:", app.js("return document.body.innerText.slice(0, 2400)"),
                          file=sys.stderr)
                except (OSError, RuntimeError):
                    pass
            print("WebKitWebDriver log:", driver_log.read_text()[-4000:], file=sys.stderr)
            raise
        finally:
            try:
                app.end_session()
            except (OSError, RuntimeError):
                pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binary", type=Path, default=DEFAULT_BINARY,
                        help=f"Packaged desktop executable (default: {DEFAULT_BINARY.relative_to(ROOT)})")
    binary = parser.parse_args().binary.resolve()
    if not binary.is_file() or not os.access(binary, os.X_OK):
        parser.error(f"Desktop executable is missing or not executable: {binary}")
    missing = [tool for tool in ("git", "Xvfb", "WebKitWebDriver", "xdotool")
               if not shutil.which(tool)]
    if missing:
        parser.error("Install required commands: " + ", ".join(missing))
    if not os.environ.get("DBUS_SESSION_BUS_ADDRESS"):
        parser.error("Run under dbus-run-session, or supply a D-Bus session bus")
    run(binary)


if __name__ == "__main__":
    main()
