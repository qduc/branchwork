#!/usr/bin/env python3
"""Exercise the handoff between the native Open dialog and the in-app switcher."""

import subprocess

from native_linux_smoke import MAIN_WINDOW, PICKER_WINDOW, main


def verify_switching(app, checkouts, binary, _data_home):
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

    def open_folder(row, name):
        app.key("ctrl+o")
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
    print("Ctrl+O and Ctrl+K shared both checkouts and preserved the draft, caret and Git state.")


if __name__ == "__main__":
    main(verify_switching, __doc__)
