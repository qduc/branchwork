#!/usr/bin/env python3
"""Check the Linux desktop shell against disposable Git fixtures.

This covers what only the native build can show: the WebKitGTK window and webview,
the Tauri IPC bridge, GTK folder pickers, the native menu accelerator, and state the
shell persists across a relaunch. It reaches the app through IPC, X11 and GTK only and
never reads the app's DOM, so UI changes don't break it. UI behavior is covered by
`pnpm -C ui test` and the browser checks in .claude/skills/verify-branchwork.
"""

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
MAIN_WINDOW = "^(.* — )?Branchwork$"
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
    env.pop("BRANCHWORK_NATIVE_TITLEBAR", None)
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

    def ipc(self, command, payload=None):
        """Call a Tauri command the way the frontend does and return its result."""
        result = self.request("POST", self.session + "/execute/async", {"script": """
            const done = arguments[arguments.length - 1];
            window.__TAURI__.core.invoke(arguments[0], arguments[1] || {}).then(
                value => done({ok: true, value: value ?? null}),
                error => done({ok: false, error: String(error)}));
        """, "args": [command, payload]}, timeout=20)
        if not result["ok"]:
            raise RuntimeError(f"{command} failed: {result['error']}")
        return result["value"]

    def start_ipc(self, command, payload=None):
        """Start a command that waits on a native dialog; read it with ipc_result."""
        self.js("""
            window.__smoke = undefined;
            window.__TAURI__.core.invoke(arguments[0], arguments[1] || {}).then(
                value => { window.__smoke = {ok: true, value: value ?? null}; },
                error => { window.__smoke = {ok: false, error: String(error)}; });
        """, command, payload)

    def ipc_result(self, message):
        return wait(lambda: self.js("return window.__smoke"), message)

    def workspace(self):
        reply = self.ipc("desktop_request", {"method": "GET", "path": "/api/workspace", "body": None})
        assert reply["status"] == 200, f"Workspace request failed: {reply}"
        return json.loads(reply["body"])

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


def verify_native(app, checkouts, binary, data_home):
    atlas_one, atlas_two = checkouts / "atlas-one", checkouts / "atlas-two"

    app.launch(binary)
    window = app.window(MAIN_WINDOW)
    app.expect("document.readyState === 'complete' && typeof window.__TAURI__?.core?.invoke === 'function'",
               "The webview did not load the app with the native bridge")
    assert app.workspace()["repos"] == [], "A fresh profile already had saved repositories"
    print("The WebKitGTK window loaded the app and the IPC bridge answered.", flush=True)

    # Ctrl+O is a native menu accelerator: it opens the GTK picker and emits the picked repository.
    app.js("""
        window.__opened = undefined;
        window.__TAURI__.event.listen('branchwork://open-repository', event => { window.__opened = event.payload; });
    """)
    app.xdo("windowfocus", "--sync", window)
    app.key("ctrl+o")
    app.choose_folder(PICKER_WINDOW, 0, places=True)
    opened = app.expect("window.__opened", "Ctrl+O did not open the picked repository")
    saved = {repo["id"]: repo["path"] for repo in app.workspace()["repos"]}
    assert saved.get(opened) == str(atlas_one), f"The picked repository was not saved: {saved}"
    print("Ctrl+O opened a repository through the native GTK picker.", flush=True)

    app.start_ipc("choose_directory", {"purpose": "checkout", "initialPath": None})
    app.xdo("windowfocus", "--sync", app.window("^Choose Repository Folder$"))
    app.key("Escape")
    cancelled = app.ipc_result("Cancelling the folder picker did not return")
    assert cancelled == {"ok": True, "value": None}, f"Cancel returned {cancelled}"

    # A missing initial folder falls back to its nearest existing ancestor.
    app.start_ipc("choose_directory", {"purpose": "discover", "initialPath": str(checkouts / "missing-folder")})
    app.choose_folder("^Choose Folder to Search$", 1)
    picked = app.ipc_result("The folder picker did not return a selection")
    assert picked == {"ok": True, "value": {"path": str(atlas_two), "separator": "/"}}, f"Picker returned {picked}"
    try:
        app.ipc("choose_directory", {"purpose": "unknown", "initialPath": None})
    except RuntimeError as error:
        assert "Unknown folder picker purpose" in str(error), error
    else:
        raise AssertionError("An unknown picker purpose was accepted")
    print("Folder pickers return a selection, a cancellation, and reject unknown purposes.", flush=True)

    app.ipc("remember_checkout", {"id": opened})
    wait(lambda: app.xdo("getwindowname", window) == "atlas-one — Branchwork",
         "The window title did not follow the checkout")
    recent = wait(lambda: next(data_home.glob("*/recent.json"), None), "Recent repositories were not saved")
    assert json.loads(recent.read_text()) == [opened], "The remembered checkout was not first in recents"

    size = (1080, 720)
    app.xdo("windowsize", window, *map(str, size))
    wait(lambda: app.dimensions(window) == size, "Native resize did not apply")
    app.expect("innerWidth === arguments[0]", "The WebKit viewport did not follow the window", size[0])
    close_window(app.env["DISPLAY"], window)
    wait(lambda: not app.xdo("search", "--onlyvisible", "--name", MAIN_WINDOW, check=False),
         "The native window did not close")
    app.end_session()

    app.launch(binary)
    relaunched = app.window(MAIN_WINDOW)
    wait(lambda: app.dimensions(relaunched) == size, "Window size was not restored")
    app.expect("typeof window.__TAURI__?.core?.invoke === 'function'", "The relaunched webview lost the native bridge")
    assert {repo["id"] for repo in app.workspace()["repos"]} == {opened}, "Saved repositories did not survive a relaunch"
    assert json.loads(recent.read_text()) == [opened], "Recent repositories did not survive a relaunch"
    print("A relaunch restored the window size, saved repositories and recents.", flush=True)


def run(binary, verify=verify_native):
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
            verify(app, checkouts, binary, Path(env["XDG_DATA_HOME"]))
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


def main(verify=verify_native, description=__doc__):
    parser = argparse.ArgumentParser(description=description)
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
    run(binary, verify)


if __name__ == "__main__":
    main()
