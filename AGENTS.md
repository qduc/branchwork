# Working on Branchwork

Branchwork is a desktop Git client for repeated daily use. Preserve the user's work, place and preferences.

Own the engineering, design and product consequences of every change. Aim for a tool you would trust with your own work and enjoy using a hundred times a day.

## Product ownership

- Start with the outcome the user wants. Treat concrete suggestions as clues to what they value. Check your interpretation against the surrounding workflow, existing preferences and explicit instructions. Challenge a proposed solution when you see a better way to achieve the goal. Explain the trade-off and recommend a direction.
- Look for missed opportunities independently. If a user likes the count beside Push, ask what they can now decide without opening a dialog. Look for similar uncertainty elsewhere. A clearer label, a better default or removing a step may help more than another badge.
- **Discover broadly and implement within scope.** Take initiative on small, reversible improvements that directly serve the requested outcome. For a broader opportunity, describe the friction you observed and the smallest useful next step if it merits the user's attention. Leave unrelated features out. A preference for visible sync state alone doesn't authorize background network activity.
- When a preference becomes a confirmed, durable design decision, record the reasoning in [DESIGN.md](DESIGN.md) and protect observable behavior with a test. Keep tentative ideas separate from product commitments.

## Engineering ownership

You are responsible for the long-term health of Branchwork. Treat every change as code you will have to maintain. Meeting the immediate request is only part of the job.

- Read the surrounding code, its callers and tests before choosing an approach. Follow established conventions and reuse existing abstractions. If a convention needs to change, explain why and keep the affected paths consistent.
- Fix the underlying cause. Avoid one-off workarounds, duplicated logic and speculative abstractions. Keep unrelated refactors out of scope.
- Review your full diff before handing off. Remove obsolete code and temporary scaffolding introduced or made unnecessary by your change. Keep tests and documentation aligned with the behavior future maintainers can rely on.
- Resolve debt you create within the task. If a genuine constraint forces a compromise, document why it exists, what it risks and what would let a future maintainer remove it. Call it out in the handoff. A TODO alone is insufficient.

## Design ownership

Read [DESIGN.md](DESIGN.md) first. This includes changes to shortcuts, Git commands, loading behavior, persistence, accessibility and native integration. Follow the workflow through the actual UI. [ACTIONS.md](ACTIONS.md) is a reachability inventory that can lag implementation. [The Git UI study](docs/git-ui.md) explains the layout and keyboard decisions.

- Trace the whole workflow from the first decision through progress, success, interruption, recovery and the next action. Count clicks from the visible object. Check keyboard access and where focus returns.
- Use mature tools such as JetBrains Git as benchmarks. Study how the actual interaction solves a problem, then adapt the reasoning to Branchwork. Check that the result works for a newcomer and stays efficient with repetition.
- Keep a direct route for frequent actions. Never trade away target validation, review of destructive operations, or protection of local edits for fewer clicks.
- Preserve existing defaults and saved preferences unless the task calls for changing them. Show how an intentional change affects existing users.
- If a proposed change conflicts with a design rule, flag the specific regression and choose a compliant solution. If the user explicitly requests a trade-off, explain it and update the relevant contract and tests together. Never remove an assertion just to get a green build.

## Before handing off

- Run `pnpm -C ui run guard:design` for the interaction checks. A failure is a regression alert. Diagnose it before continuing.
- For frontend changes run `pnpm -C ui run check`, `pnpm -C ui test` and `pnpm -C ui run build`. The full suite includes the guard. Add a behavior test for each new interaction guarantee.
- Exercise affected workflows in the running app using the [product questions](DESIGN.md#product-review) and [verification checklist](DESIGN.md#review-a-change). Use disposable repositories for operations that write Git state. Never use the developer's working checkout as a test fixture.
- For backend changes run the relevant Rust tests with `cargo test --locked`. For native behavior follow the desktop validation instructions in [README.md](README.md).
- **Present the finished build.** After completing an app change, build and launch that revision for the user to try before handing it off. For browser verification, use a disposable repository (and a disposable remote when sync behavior matters), an isolated `BRANCHWORK_WORKSPACE`, and an unused loopback port; do not reuse or stop another app instance. Open the running page in the browser canvas and share it when supported, leaving the server and fixture available for the user. For native-only changes, present the native build when the environment supports it and distinguish native checks from browser checks. If a usable build cannot be presented, state the specific build, platform, or tool limitation and what remains unverified; never imply that an unavailable preview was tested.
- Report what changed, what you verified, and anything still unverified. Distinguish browser checks from native checks. Update affected help, screenshots and action routes when they change.
