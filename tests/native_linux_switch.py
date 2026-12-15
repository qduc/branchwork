#!/usr/bin/env python3
"""Exercise the handoff between the native Open dialog and the in-app switcher."""

import subprocess

from native_linux_smoke import MAIN_WINDOW, PICKER_WINDOW, close_window, main, wait


def verify_switching(app, checkouts, binary, data_home):
    def snapshot():
        return [
            subprocess.check_output(["git", "-C", repo, *args], env=app.env)
            for repo in (checkouts / "atlas-one", checkouts / "atlas-two")
            for args in (("rev-parse", "HEAD"), ("ls-files", "--stage"), ("diff", "--binary"),
                         ("status", "--porcelain"))
        ]

    def expect_checkout(name):
        app.expect("document.querySelector('h1')?.textContent === arguments[0] + ' · main'",
                   f"Did not open {name}", name)
        wait(lambda: app.xdo("getwindowname", window) == f"{name} — Branchwork",
             f"Window title did not follow {name}")

    def file_menu(key):
        app.key(key)
        app.expect("""document.querySelector('[aria-keyshortcuts="Alt+F F10"]')
                   ?.getAttribute('aria-expanded') === 'true'""", "File did not open")

    def open_folder(row, name):
        if row == 0:
            app.key("ctrl+o")
        else:
            file_menu("F10")
            app.key("Down")
            app.key("Return")
        app.choose_folder(PICKER_WINDOW, row, places=True)
        app.xdo("windowfocus", "--sync", window)
        expect_checkout(name)

    def switch(name):
        app.key("ctrl+k")
        app.expect("document.activeElement.matches('[aria-label=\"Search saved repositories\"]')",
                   "The switcher did not focus its search field")
        app.xdo("type", "--clearmodifiers", name)
        app.expect("""document.querySelector('[role=option][aria-selected=true]')
                   ?.textContent.includes(arguments[0])""", f"{name} is missing from the switcher", name)
        app.key("Return")
        expect_checkout(name)

    before = snapshot()
    app.launch(binary)
    window = app.window(MAIN_WINDOW)
    app.expect("document.readyState === 'complete' && document.body.innerText.includes('Branchwork')",
               "The workspace did not load")
    app.xdo("windowfocus", "--sync", window)
    open_folder(0, "atlas-one")
    app.expect("document.querySelector('[data-command=commit][aria-disabled=false]')",
               "Commit did not become available")
    button = app.request("POST", app.session + "/element",
                         {"using": "css selector", "value": "[data-command=commit]"})
    app.request("POST", app.session + "/element/" + next(iter(button.values())) + "/click", {})
    app.expect("document.activeElement.matches('[aria-label=\"Commit message\"]')",
               "Commit did not focus the draft")
    app.xdo("type", "--clearmodifiers", "Nearby routes")
    app.key("Home")
    app.key("Right")

    # The second native Open reuses the mounted checkout shell. Its switcher
    # needs the newly saved path even if the user never revisits Workspace.
    open_folder(1, "atlas-two")
    switch("atlas-one")
    app.expect("document.activeElement.value === 'Nearby routes' && document.activeElement.selectionStart === 1",
               "The draft, focus or caret did not return")
    switch("atlas-two")
    assert snapshot() == before, "Switching changed Git state"
    print("Ctrl+O, File and Ctrl+K shared both checkouts and preserved the draft, caret and Git state.")

    # Switch both ways. The choice must outlive the process without changing its size.
    size = app.dimensions(window)
    for integrated in (True, False):
        file_menu("alt+f")
        app.key("End")
        app.key("Return")
        wait(lambda: bool(list(data_home.glob("*/system-titlebar"))) == integrated,
             "System title bar preference did not change")
        if integrated:
            app.js("""document.querySelector('[aria-label="Close window"]').click()""")
        else:
            close_window(app.env["DISPLAY"], window)
        wait(lambda: not app.xdo("search", "--onlyvisible", "--name", MAIN_WINDOW, check=False),
             "The native window did not close")
        app.end_session()
        app.launch(binary)
        window = app.window(MAIN_WINDOW)
        app.expect("!!document.querySelector('.launcher-titlebar,.checkout-top')",
                   "The app header did not load")
        assert bool(app.js("return !!document.querySelector('.window-controls')")) != integrated
        wait(lambda: app.dimensions(window) == size, "Changing title bar changed window size")
        app.xdo("windowfocus", "--sync", window)
    print("Both Linux title bar choices survived relaunch at the saved size.")


if __name__ == "__main__":
    main(verify_switching, __doc__)
