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
        self.expect("document.querySelector('#repo')?.textContent.trim() === arguments[0]",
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
        "location.pathname.endsWith('workspace.html') && !!window.__TAURI__ "
        "&& !document.querySelector('#workspace-error')?.textContent",
        "Native Workspace did not load",
    )
    app.expect("['welcome', 'welcome-open', 'welcome-clone', 'welcome-sample']"
               ".every(id => document.getElementById(id)?.hidden === false)",
               "First-run shortcuts did not appear")
    app.js("document.querySelector('#welcome-sample').click()")
    app.expect("!!document.querySelector('#sample-dialog[open]')",
               "Try a sample did not open its destination dialog")
    app.key("Escape")
    app.expect("!document.querySelector('#sample-dialog[open]')",
               "Escape did not dismiss the sample dialog")
    atlas_one = checkouts / "atlas-one"
    app.expect("!document.querySelector('#browse-checkout').hidden", "Workspace picker unavailable")
    app.js("document.querySelector('#browse-checkout').click()")
    repository_picker = "^Choose Repository Folder$"
    app.choose_folder(repository_picker, 0, places=True)
    app.expect("document.querySelector('#repo-path').value === arguments[0]",
               "Checkout picker did not fill the path", str(atlas_one))
    app.expect("!document.querySelector('#repos > li')", "Picking a folder saved a repository unexpectedly")
    app.js("document.querySelector('#browse-checkout').click()")
    app.xdo("windowfocus", "--sync", app.window(repository_picker))
    app.key("Escape")
    app.expect("document.querySelector('#repo-path').value === arguments[0] "
               "&& document.activeElement.id === 'browse-checkout'",
               "Cancel did not preserve the checkout path and restore focus", str(atlas_one))
    app.js("document.querySelector('#add').requestSubmit()")
    app.expect("location.pathname.endsWith('workspace.html') "
               "&& document.querySelector('#repos').textContent.includes('atlas-one')",
               "Submitting a picked checkout did not save it in the workspace")
    app.js("""
        document.querySelector('#folder-path').value = arguments[0];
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
    app.expect("document.querySelector('#subtitle')?.textContent.includes('16 commits')",
               "Fixture history did not load")
    print("Ctrl+O opened the repository in the native GTK picker.", flush=True)

    app.js("document.querySelector('[data-branch=\"feature/saved-places\"]').click()")
    app.expect("document.querySelector('#current').textContent.includes('Checked out: main') "
               "&& !document.querySelector('#switchBranch').hidden "
               "&& document.querySelector('#switchBranch').textContent === 'Switch to feature/saved-places'",
               "Browsing another branch did not show the current checkout and explicit switch action")
    app.js("document.querySelector('#current').focus()")
    app.key("Return")
    app.expect("document.activeElement.matches('.branch-picker input[type=search]')"
               " && document.querySelector('.branch-picker [data-context]').textContent === 'Checked out: main'"
               " && document.querySelector('.branch-picker-results').textContent.includes('feature/saved-places')",
               "The checkout button did not open and focus the local branch picker")
    app.key("Escape")
    app.expect("document.activeElement.id === 'current' && !document.querySelector('.branch-picker[open]')",
               "Closing the branch picker did not restore focus to the checkout button")

    app.js("""
        document.querySelector('[data-branch="feature/saved-places"]').dispatchEvent(
            new MouseEvent('contextmenu', {bubbles:true, button:2, clientX:160, clientY:240}));
        [...document.querySelectorAll('[role=menuitem]')].find(
            item=>item.textContent==='Compare commits with current branch').click();
    """)
    app.expect("!!document.querySelector('dialog[open] button.file')", "Branch comparison did not load")
    app.js("document.querySelector('dialog[open] button.file').click()")
    app.expect("document.activeElement.matches('dialog[open] .divergence-commit input[type=search]')",
               "Opening the comparison commit did not focus the changed-file search")
    app.key("Escape")
    app.expect("document.activeElement === document.querySelector('dialog[open] button.file')",
               "Returning to the comparison did not restore focus")
    app.key("Escape")
    app.expect("!document.querySelector('dialog[open]')", "Comparison did not close")
    app.js("""
        document.querySelector('[data-branch="feature/saved-places"]').dispatchEvent(
            new MouseEvent('contextmenu', {bubbles:true, button:2, clientX:160, clientY:240}));
        [...document.querySelectorAll('[role=menuitem]')].find(
            item=>item.textContent==='Merge into current branch…').click();
    """)
    app.expect("!!document.querySelector('dialog[open] [data-merge-outcome]')?.textContent",
               "The merge confirmation did not explain the relationship between the branches")
    app.key("Escape")
    app.expect("!document.querySelector('dialog[open]')", "Merge confirmation did not close")

    app.js("""
        document.querySelector('[data-branch="feature/saved-places"]').dispatchEvent(
            new MouseEvent('contextmenu', {bubbles:true, button:2, clientX:160, clientY:240}));
        [...document.querySelectorAll('[role=menuitem]')].find(
            item=>item.textContent==='Compare files with HEAD').click();
    """)
    app.expect("!!document.querySelector('dialog[open] .compare-file summary')",
               "The native comparison did not load its first file page")
    app.js("document.querySelector('dialog[open] .compare-file summary').click()")
    app.expect("!!document.querySelector('dialog[open] .compare-file [data-patch][data-loaded=true]')",
               "Opening a comparison file did not load its patch")
    app.key("Escape")
    app.expect("!document.querySelector('dialog[open]')", "File comparison did not close")

    app.js("document.querySelector('#changesNav').click()")
    app.expect("document.querySelector('#workPatch')?.dataset.loaded === 'true'",
               "Local diff did not load")
    app.expect("document.querySelector('#branch-navigation').open === false",
               "Local changes did not collapse the branch browser")
    file_action = '[title="Stage file: src/filters.js"]:enabled'
    undo_file_action = '[title="Unstage file: src/filters.js"]:enabled'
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
                   "&& document.querySelector('.patchhead strong')?.textContent === arguments[0] "
                   "&& document.querySelector('#workPatch')?.dataset.loaded === 'true'",
                   "Opening the changed file lost keyboard focus", path)
    app.js("""
        document.querySelector('#workPatch [data-index-line]').click();
        const draft = document.querySelector('#msg');
        draft.value = 'Draft kept on return';
        draft.dispatchEvent(new Event('input', {bubbles:true}));
        draft.focus();
        draft.setSelectionRange(5, 5);
        const original = refresh;
        refresh = async options => {
            try { await original(options); }
            finally {
                refresh = original;
                window.focusRefreshCompleted = options?.onFocus === true;
            }
        };
        window.dispatchEvent(new Event('focus'));
    """)
    app.expect("window.focusRefreshCompleted && document.activeElement.id === 'msg'"
               " && document.activeElement.selectionStart === 5"
               " && document.activeElement.value === 'Draft kept on return'"
               " && !!document.querySelector('#workPatch [data-index-line][aria-pressed=true]')",
               "Window focus refresh cleared the active draft or line selection")
    app.js("""
        [...document.querySelectorAll('#workPatch button')]
            .find(button => button.textContent.includes('Stage hunk')).click()
    """)
    app.expect("document.querySelector('#commitHelp')?.textContent.includes('1 staged file')",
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
    app.js("""
        window.failedCommitComposer = document.querySelector('#commitError');
        document.querySelector('#refresh').click();
    """)
    app.expect("!!document.querySelector('#commit:enabled') "
               "&& document.querySelector('#commitError') !== window.failedCommitComposer "
               "&& !document.querySelector('#commitError')?.hidden "
               "&& document.querySelector('#msg')?.value === arguments[0]",
               "Refreshing cleared the commit error or draft", subject)
    app.js("""
        document.querySelector('#commit').click();
        const draft = document.querySelector('#msg');
        draft.focus();
        draft.value = 'Draft for the next commit';
        draft.setSelectionRange(9, 9);
        draft.dispatchEvent(new Event('input', {bubbles: true}));
    """)
    app.expect("!!document.querySelector('#viewCommit:enabled')", "Commit did not finish")
    app.expect("document.activeElement.id === 'msg' "
               "&& document.activeElement.value === 'Draft for the next commit' "
               "&& document.activeElement.selectionStart === 9",
               "Finishing the commit cleared the next draft or moved its cursor")
    changed = subprocess.check_output(
        ["git", "-C", str(atlas_one), "show", "--format=", "--name-only", "HEAD"],
        env=app.env, text=True,
    ).strip()
    assert changed == "docs/trails.md", f"Unexpected files in commit: {changed}"
    app.js("document.querySelector('#viewCommit').click()")
    app.expect("document.querySelector('.row.sel .subject')?.textContent.includes(arguments[0])",
               "New commit was not selected", subject)
    app.expect("!!document.querySelector('[data-diff]')", "Changed files did not load")
    pane_width = "Math.round(document.getElementById(arguments[0]).getBoundingClientRect().width)"
    widths = {}
    for pane, direction in (("navigation", "Right"), ("inspector", "Left")):
        original = app.expect(pane_width, f"{pane} had no visible width", pane)
        app.js("""
            document.querySelector(`[role=separator][aria-controls="${arguments[0]}"]`).focus()
        """, pane)
        app.key("shift+" + direction)
        widths[pane] = original + 40
        app.expect(pane_width + " === arguments[1]", f"{pane} did not resize", pane, widths[pane])

    app.js("document.querySelector('[data-diff]').click()")
    diff_text = app.expect("document.querySelector('#diffBody')?.textContent.includes('Before') "
                           "&& document.querySelector('#diffBody').textContent",
                           "Commit diff did not load")
    title = app.js("return document.querySelector('.diffnav strong')?.textContent")
    selected_line = app.js("""
        const line = document.querySelector('#diffBody [data-review-side="after"]');
        line.click();
        return line.dataset.reviewLine;
    """)

    app.open_repo(checkouts / "atlas-two")
    # Advance the other checkout far enough to move the reviewed commit off page one.
    def git(*args):
        return subprocess.check_output(["git", "-C", atlas_one, *args], env=app.env, text=True).strip()

    reviewed = git("rev-parse", "HEAD")
    tree = git("rev-parse", "HEAD^{tree}")
    tip = reviewed
    for index in range(100):
        tip = git("commit-tree", tree, "-p", tip, "-m", f"Arrived while away {index+1}")
    git("update-ref", "HEAD", tip, reviewed)

    app.xdo("windowfocus", "--sync", app.window(MAIN_WINDOW))
    app.key("ctrl+k")
    app.expect("!!document.querySelector('.desktop-switcher[open]')",
               "Ctrl+K did not open the switcher")
    app.type_text("atlas-one")
    app.expect("!!document.querySelector('.desktop-switcher [role=option]')",
               "Switcher did not find Atlas One")
    app.key("Return")

    def expect_restored_diff():
        app.expect("document.querySelector('#repo')?.textContent.trim() === 'atlas-one'",
                   "Atlas One was not restored")
        app.expect(
            "document.querySelector('.diffnav strong')?.textContent === arguments[0] "
            "&& document.querySelector('#diffBody')?.textContent === arguments[1]",
            "Selected commit diff was not restored", title, diff_text,
        )
        app.expect("document.querySelector('#diffBody [data-review-side=after][aria-pressed=true]')"
                   "?.dataset.reviewLine === arguments[0]",
                   "The selected diff line was not restored", selected_line)

    expect_restored_diff()
    app.expect("document.querySelector('#historyPageStatus')?.textContent === 'Page 2' "
               "&& document.querySelector('.row.sel')?.dataset.id === arguments[0]",
               "The selected commit did not follow the updated history", reviewed)
    print("Staged and committed a hunk, then restored the commit diff with Ctrl+K.", flush=True)
    app.js("document.querySelector('#closeDiff').focus()")
    app.key("ctrl+k")
    app.expect("!!document.querySelector('.desktop-switcher[open]')",
               "Ctrl+K did not open from the saved diff")
    app.key("Escape")
    app.expect("document.activeElement.id === 'closeDiff'", "Escape did not restore diff focus")

    window = app.window(MAIN_WINDOW)
    size = (1080, 720)
    app.xdo("windowsize", window, *map(str, size))
    wait(lambda: app.dimensions(window) == size, "Native resize did not apply")
    close_window(app.env["DISPLAY"], window)
    wait(lambda: not app.xdo("search", "--onlyvisible", "--name", MAIN_WINDOW, check=False),
         "Native window did not close")
    app.end_session()
    app.launch(binary)
    expect_restored_diff()
    relaunched = app.window(MAIN_WINDOW)
    wait(lambda: app.dimensions(relaunched) == size, "Window size was not restored")
    app.js("document.querySelector('#closeDiff').click()")
    for pane, width in widths.items():
        app.expect(pane_width + " === arguments[1]", f"{pane} width was not restored", pane, width)
    app.xdo("windowsize", relaunched, "760", "620")
    app.expect("innerWidth <= 880 && !document.querySelector('#navigation').getClientRects().length"
               " && !document.querySelector('#inspector').getClientRects().length",
               "Compact history did not give the log the full pane")
    for spacing, height in (("compact", 28), ("relaxed", 44), ("standard", 36)):
        app.js("const select = document.querySelector('#rowSpacing');"
               "select.value = arguments[0]; select.dispatchEvent(new Event('change'));", spacing)
        app.expect(
            "(() => { const row = document.querySelector('.row.sel');"
            "if (!row) return false;"
            "const graph = row.querySelector('.gr svg');"
            "return row.getBoundingClientRect().height === arguments[0]"
            " && graph.getBoundingClientRect().height === arguments[0]"
            " && graph.getBoundingClientRect().width === graph.viewBox.baseVal.width; })()",
            f"History graph did not fit the {spacing} rows", height,
        )
    app.js("document.querySelector('.row.sel').click()")
    app.expect("!document.querySelector('#log').getClientRects().length"
               " && document.querySelector('#inspector').getClientRects().length"
               " && document.activeElement.id === 'compactBack'",
               "Selecting a commit did not open compact details and focus Back")
    app.key("Escape")
    app.expect("document.activeElement.classList.contains('row')"
               " && !document.querySelector('#inspector').getClientRects().length",
               "Escape did not return focus to the selected commit")
    app.js("document.querySelector('#navigationToggle').click()")
    app.expect("document.querySelector('#navigationToggle').getAttribute('aria-expanded') === 'true'"
               " && document.activeElement.id === 'historyNav'",
               "Compact navigation did not open with focus in the sidebar")
    app.key("Escape")
    app.expect("document.activeElement.id === 'navigationToggle'"
               " && !document.querySelector('#navigation').getClientRects().length",
               "Escape did not close compact navigation and restore focus")
    app.xdo("windowsize", relaunched, *map(str, size))
    wait(lambda: app.dimensions(relaunched) == size, "Native resize did not restore the wide layout")
    for pane, width in widths.items():
        app.expect(pane_width + " === arguments[1]", f"{pane} width changed after resizing", pane, width)
    print("Escape restored focus. Native relaunch restored checkout, diff, window and pane sizes.",
          flush=True)
    verify_destination_pickers(app, checkouts)
    verify_compact_conflict_navigation(app, checkouts / "atlas-two")


def verify_destination_pickers(app, checkouts):
    destinations = checkouts.parent / "destinations"
    clone_parent = destinations / "clones"
    worktree_parent = destinations / "worktrees"
    for path in (clone_parent, worktree_parent):
        path.mkdir(parents=True)

    app.js("""
        const worktreesDisclosure = document.querySelector('#worktreesNav').closest('details');
        if (worktreesDisclosure) worktreesDisclosure.open = true;
        document.querySelector('#worktreesNav').click();
    """)
    app.expect("document.querySelector('[data-browse-parent]')?.disabled === false",
               "Worktree parent picker did not become ready")
    app.js("""
        document.querySelector('#worktree-new-path').value = arguments[0];
        document.querySelector('[data-browse-parent]').click();
    """, str(destinations / "missing-parent" / "saved-places"))
    app.choose_folder("^Choose Parent Folder for Worktree$", 1)
    worktree = worktree_parent / "saved-places"
    app.expect("document.querySelector('#worktree-new-path').value === arguments[0]",
               "Worktree picker did not retain the new folder name", str(worktree))
    app.js("document.querySelector('[data-find-branch]').click()")
    app.expect("[...document.querySelectorAll('.branch-picker-result strong')].some("
               "name=>name.textContent==='feature/saved-places')", "Worktree branch picker did not load")
    app.js("""
        [...document.querySelectorAll('.branch-picker-result')].find(
            row=>row.querySelector('strong').textContent==='feature/saved-places').click();
    """)
    app.expect("document.querySelector('#worktree-start').value==='refs/heads/feature/saved-places'",
               "The selected branch did not fill the worktree form")
    app.js("document.querySelector('.worktree-dialog form').requestSubmit()")
    wait(lambda: (worktree / ".git").is_file(), "Worktree was not created at the selected path")
    app.expect("document.querySelector('.worktree-list').textContent.includes(arguments[0])",
               "The new worktree was not displayed", str(worktree))

    app.js("location.assign('/workspace.html?overview=1')")
    app.expect("!document.querySelector('#manage')?.hidden", "Workspace controls did not reload")
    app.js("""
        document.querySelector('.clone-panel').open = true;
        document.querySelector('#clone-source').value = arguments[0];
        document.querySelector('#clone-destination').value = arguments[1];
        document.querySelector('#browse-clone-parent').click();
    """, str(checkouts / "atlas-one"), str(destinations)+"/")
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
    app.js("document.querySelector('#clone').requestSubmit()")
    app.expect("document.querySelector('#repo')?.textContent.trim() === 'atlas-clone'",
               "The cloned checkout did not open")
    assert (clone_parent / "atlas-clone" / ".git").is_dir()
    app.expect("!!document.querySelector('.current-branch-sync:not([hidden])')",
               "The current branch sync disclosure is missing")
    app.js("document.querySelector('.current-branch-sync summary').click()")
    app.expect("[...document.querySelectorAll('.current-branch-sync[open] button')]"
               ".some(button => button.textContent === 'Push…')",
               "The sync disclosure did not expose the branch's actions")
    app.js("document.querySelector('.current-branch-sync summary').focus()")
    app.key("Escape")
    app.expect("!document.querySelector('.current-branch-sync[open]')",
               "Escape did not close the sync disclosure")
    print("Native parent pickers support a new linked worktree and clone destination.", flush=True)
    new_file = clone_parent / "atlas-clone" / "untracked.txt"
    new_file.write_text("An untracked change\n")
    app.js("document.querySelector('#changesNav').click()")
    app.expect("!!document.querySelector('#stashChanges:enabled:not([hidden])') "
               "&& document.querySelector('#changesFiles')?.textContent.includes('untracked.txt')",
               "Stashing was unavailable with only an untracked file")
    app.js("document.querySelector('#stashChanges').click()")
    app.expect("document.querySelector('dialog[open] [name=includeUntracked]')?.checked "
               "&& !!document.querySelector('dialog[open] button[type=submit]:enabled')",
               "The stash review omitted the only changed file")
    app.js("document.querySelector('dialog[open] button[type=submit]').click()")
    app.expect("document.querySelector('#stashSection summary')?.textContent === 'Stashes (1)'",
               "The new file was not saved to a stash")
    assert not new_file.exists()

    new_file.write_text("Staged content\n")
    subprocess.run(["git", "-C", str(new_file.parent), "add", "--", new_file.name],
                   env=app.env, check=True)
    new_file.write_text("Staged content\nUnstaged addition\n")
    app.js("document.querySelector('#refresh').click()")
    staged_row = 'button[data-staged][title="untracked.txt"]'
    unstaged_row = 'button[data-unstaged][title="untracked.txt"]'
    app.expect("!!document.querySelector(arguments[0]) && !!document.querySelector(arguments[1])",
               "The split file did not appear in both staging areas", staged_row, unstaged_row)
    app.js("""
        const filter = document.querySelector('#changedFileStatus');
        filter.value = 'A';
        filter.dispatchEvent(new Event('change', {bubbles:true}));
        document.querySelector(arguments[0]).click();
    """, staged_row)
    app.js("document.querySelector('#otherFileDiff').click()")
    app.expect("document.querySelector('#changedFileStatus').value === 'M' "
               "&& document.querySelector(arguments[0])?.getAttribute('aria-current') === 'true' "
               "&& document.querySelector('#workPatch')?.textContent.includes('Unstaged addition')",
               "Switching to the unstaged diff did not reveal the selected file", unstaged_row)
    app.js("document.querySelector('#otherFileDiff').click()")
    app.expect("document.querySelector('#changedFileStatus').value === 'A' "
               "&& document.querySelector(arguments[0])?.getAttribute('aria-current') === 'true'",
               "Switching back did not reveal the staged file", staged_row)
    app.js("""
        const filter = document.querySelector('#changedFileStatus');
        filter.value = '';
        filter.dispatchEvent(new Event('change', {bubbles:true}));
    """)
    verify_local_changes_discard(app, clone_parent / "atlas-clone")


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
    app.expect("innerWidth <= 880 && !!document.querySelector('.operation-banner button')",
               "The compact operation banner did not load")
    app.js("document.querySelector('#changesNav').click()")
    staged_file = '#changesFiles .file[title="clean-merge.txt"]'
    app.expect("!!document.querySelector(arguments[0])", "The staged merge file did not load",
               staged_file)
    app.js("document.querySelector(arguments[0]).click()", staged_file)
    app.expect("document.querySelector('#content').hasAttribute('data-compact-detail')",
               "The staged diff did not open in the compact detail pane")
    app.js("document.querySelector('.operation-banner .primary').click()")
    app.expect("!document.querySelector('#content').hasAttribute('data-compact-detail')"
               " && document.activeElement.dataset.conflictFile === 'conflict-a.txt'",
               "Conflict review did not return to the file list and focus a conflict")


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
    app.expect("[...document.querySelectorAll('#changesFiles button.file[data-unstaged]')]"
               ".some(button => button.title === 'docs/trails.md')",
               "Partially staged file did not appear in unstaged changes")
    app.js("""
        [...document.querySelectorAll('#changesFiles button.file[data-unstaged]')].find(
            button => button.title === 'docs/trails.md').click();
    """)
    app.expect("document.querySelector('#discardFile')?.disabled === false",
               "Direct Discard button did not enable for tracked unstaged file")
    app.js("document.querySelector('#discardFile').click()")
    app.expect("document.querySelector('.discard-dialog [data-discard]')?.disabled === false"
               " && document.querySelector('.discard-dialog').textContent.includes('Restore staged version')"
               " && document.querySelector('.discard-dialog').textContent.includes('docs/trails.md')",
               "Single-file discard review did not identify the staged restore target")
    app.js("document.querySelector('.discard-dialog [data-discard]').click()")
    app.expect("!document.querySelector('.discard-dialog')", "Discard dialog did not close")
    wait(lambda: partial.read_text() == staged_text, "Partially staged file did not restore to staged version")
    staged_names = subprocess.run(["git", "-C", str(repo), "diff", "--cached", "--name-only"],
                                  env=app.env, check=True, text=True, capture_output=True).stdout.splitlines()
    assert "docs/trails.md" in staged_names, staged_names
    app.expect("![...document.querySelectorAll('#changesFiles button.file[data-unstaged]')]"
               ".some(button => button.title === 'docs/trails.md')",
               "Discarded file remained in unstaged list after refresh")

    app.js("document.querySelector('#toggleFileSelection').click()")
    app.expect("!!document.querySelector('#batchDiscard')", "Bulk Discard button did not appear in selection mode")
    app.js("""
        for (const path of ['README.md', 'scratch-note.txt']) {
            const box = [...document.querySelectorAll('#changesFiles input[data-file-batch="unstaged"]')]
                .find(input => input.value === path);
            if (box && !box.checked) box.click();
        }
    """)
    app.expect("document.querySelector('#batchDiscard')?.textContent === 'Discard unstaged (1)…'"
               " && !document.querySelector('#batchDiscard').disabled",
               "Bulk Discard button did not count only tracked unstaged files")
    app.js("document.querySelector('#batchDiscard').click()")
    app.expect("document.querySelector('.discard-dialog [data-discard]')?.disabled === false"
               " && document.querySelector('.discard-dialog').textContent.includes('README.md')"
               " && document.querySelector('.discard-dialog').textContent.includes('Restore last commit')"
               " && document.querySelector('.discard-dialog').textContent.includes('1 untracked file')",
               "Bulk discard review did not explain restore target and untouched untracked selection")
    app.js("document.querySelector('.discard-dialog [data-discard]').click()")
    app.expect("!document.querySelector('.discard-dialog')", "Bulk discard dialog did not close")
    wait(lambda: head_only.read_text() == original_head_only, "Tracked file was not restored to HEAD")
    assert untracked.read_text() == "Keep untracked file\n"
    print("Local Changes discard restores staged and HEAD versions while preserving untracked files.", flush=True)
    verify_diverged_sync_and_push_lease(app, repo)


def verify_diverged_sync_and_push_lease(app, repo):
    def git(*args):
        return subprocess.run(["git", "-C", str(repo), *args], env=app.env, check=True,
                              text=True, capture_output=True).stdout.strip()

    bare = repo.parent / "sync-origin.git"
    subprocess.run(["git", "init", "--bare", "--initial-branch=main", str(bare)], env=app.env, check=True,
                   stdout=subprocess.DEVNULL)
    git("remote", "set-url", "origin", str(bare))
    git("push", "-u", "origin", "main")
    git("switch", "-c", "feature/rewrite-sync")
    (repo / "README.md").write_text((repo / "README.md").read_text() + "\nFeature line\n")
    git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-am", "Original feature commit")
    git("push", "-u", "origin", "feature/rewrite-sync")
    (repo / "README.md").write_text((repo / "README.md").read_text() + "Amended line\n")
    git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--amend", "-am", "Amended feature commit")
    amended = git("rev-parse", "HEAD")

    app.js("document.querySelector('#refresh').click()")
    app.expect("document.querySelector('.current-branch-network button')?.textContent.includes('↑1 ↓1')",
               "Diverged branch counts did not appear in the checkout header")
    app.js("document.querySelector('.current-branch-sync summary').click()")
    app.expect("[...document.querySelectorAll('.current-branch-sync[open] button')]"
               ".some(button => button.textContent === 'Force push with lease…')",
               "Force push with lease was not offered for a diverged branch")
    app.js("""
        [...document.querySelectorAll('.current-branch-sync[open] button')]
            .find(button => button.textContent === 'Push…').click();
    """)
    app.expect("document.querySelector('dialog[open]')?.textContent.includes('has diverged')"
               " && !!document.querySelector('dialog[open] [data-switch-lease]')",
               "Diverged Push dialog did not warn or offer Force push with lease")
    app.js("document.querySelector('dialog[open] [data-switch-lease]').click()")
    app.expect("document.querySelector('dialog[open] h2')?.textContent === 'Force push with lease'"
               " && document.querySelector('dialog[open]').textContent.includes('--force-with-lease')",
               "Force push with lease review dialog did not open")
    app.js("document.querySelector('dialog[open] button[type=submit]').click()")
    wait(lambda: subprocess.run(["git", "-C", str(bare), "rev-parse", "refs/heads/feature/rewrite-sync"],
                                env=app.env, check=True, text=True, capture_output=True).stdout.strip() == amended,
         "Force push with lease did not update the remote feature branch")
    print("Diverged branch sync warns on Push and updates remote safely via Force push with lease.", flush=True)

    # Verify single untracked file deletion from the diff header.
    scratch_file = repo / "temp-scratch.txt"
    scratch_file.write_text("Disposable scratch\n")
    app.js("document.querySelector('#changesNav').click()")
    app.js("document.querySelector('#refresh').click()")
    app.expect("[...document.querySelectorAll('#changesFiles button.file[data-unstaged]')]"
               ".some(button => button.title === 'temp-scratch.txt')",
               "Untracked file did not appear in Local Changes")
    app.js("""
        [...document.querySelectorAll('#changesFiles button.file[data-unstaged]')].find(
            button => button.title === 'temp-scratch.txt').click();
    """)
    app.expect("!!document.querySelector('#deleteUntrackedFile')",
               "Direct Delete button did not appear for untracked file")
    app.js("document.querySelector('#deleteUntrackedFile').click()")
    app.expect("document.querySelector('.discard-dialog [data-delete]')?.disabled === false"
               " && document.querySelector('.discard-dialog').textContent.includes('temp-scratch.txt')",
               "Delete untracked file review dialog did not load")
    app.js("document.querySelector('.discard-dialog [data-delete]').click()")
    wait(lambda: not scratch_file.exists(), "Untracked file was not deleted from disk")
    app.expect("![...document.querySelectorAll('#changesFiles button.file[data-unstaged]')]"
               ".some(button => button.title === 'temp-scratch.txt')",
               "Deleted untracked file remained in Local Changes after refresh")

    # Verify Detached HEAD orientation banner and direct Create branch here recovery.
    git("checkout", "--detach", "HEAD")
    app.expect("document.querySelector('#batchStage')?.disabled === false",
               "Local Changes remained busy after deleting untracked file")
    app.js("document.querySelector('#refresh').click()")
    app.expect("!!document.querySelector('.detached-banner:not([hidden])')"
               " && document.querySelector('.detached-banner').textContent.includes('Create branch here…')",
               "Detached HEAD banner did not appear with Create branch here action")
    app.js("document.querySelector('.detached-banner .primary').click()")
    app.expect("!!document.querySelector('dialog[open] input:not([type=checkbox])')",
               "Create branch here dialog did not open from Detached HEAD banner")
    app.js("""
        const input = document.querySelector('dialog[open] input:not([type=checkbox])');
        input.value = 'saved-from-detached';
        document.querySelector('dialog[open] form').requestSubmit();
    """)
    app.expect("document.querySelector('.detached-banner')?.hidden === true",
               "Detached HEAD banner did not hide after creating and switching to a branch")
    assert git("branch", "--show-current") == "saved-from-detached"
    print("Untracked file deletion and Detached HEAD recovery banner work end-to-end.", flush=True)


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
