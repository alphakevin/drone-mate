# AGENTS.md — Engineering & Design Principles

High-level rules for keeping **Drone Mate** safe, maintainable, fast, and pleasant to use as it grows.

---

## 1. Data Safety & Privacy First

- **Non-Destructive by Default:** Never modify, rename, move, or delete user media files unless the user explicitly triggers a write action on a writable target. Prefer non-destructive metadata/overlays over mutating source files.
- **Zero Secret Leakage:** Never read, print, log, hardcode, or commit secrets, `.env*` files, or API keys. Keep credentials in OS-encrypted storage or gitignored local environment files.
- **Assume External State Can Change:** Local files, drives, and network APIs can disappear or fail at any moment. Validate file availability at point of use, handle errors gracefully, and recover state without crashing or leaving stale UI.

---

## 2. Clean Architecture & Process Boundaries

- **Respect Electron Boundaries:**
  - `src/main/` owns filesystem IO, native integrations, persistence, background jobs, and secrets.
  - `src/preload/` exposes a minimal, typed, context-isolated bridge—never expose raw Node/Electron APIs to the renderer.
  - `src/renderer/` owns presentation and UI state only.
  - `src/shared/` is the single source of truth for cross-process types and IPC contracts.
- **Single Responsibility & Cohesion:** Keep domain services modular and decoupled from UI components. Avoid god files and avoid duplicating transformation or formatting logic across views.
- **Never Block the UI:** Push heavy IO, media processing, disk scanning, and external API calls off the render path and run them asynchronously with progressive updates.
- **Preserve User Context:** Keep view state predictable across navigation and refreshes; avoid unnecessary remounts or discarding user filters, selections, or camera positions.

---

## 3. Code Quality & Maintainability

- **Strict Typing, Explicit Contracts:** Model states explicitly in TypeScript; avoid `any`, silent catches, and implicit assumptions across IPC or external data boundaries.
- **Prefer Simplicity Over Cleverness:** Write straightforward, readable code. Introduce abstractions only when there is clear reuse or separation of concerns—not speculatively.
- **Smallest Correct Diff:** Keep changes tightly scoped to the task. Avoid unrelated refactors, drive-by reformatting, or leaving behind dead code, debug logs, or scratch files.
- **Platform Awareness:** Treat Windows and macOS differences (paths, shell commands, OS terminology) explicitly rather than hardcoding one platform's assumptions.

---

## 4. UX & Interaction Standards

- **Clarity Over Ambiguity:** Favor self-describing controls (labeled menus, explicit segmented switches, clear active states, tooltips) over cryptic single-icon cycles.
- **Consistency Across Views:** Maintain uniform shortcuts, context menus, visual hierarchy, and terminology across the entire app.
- **Fast Feedback & Calm Aesthetics:** Surface progress for long-running work and clear, auto-dismissing notifications for warnings or recoveries. Keep chrome unobtrusive so user media stays the focus.
- **Bilingual & Accessible Copy:** Keep user-facing strings consistent across supported languages and use native OS wording where appropriate.

---

## 5. Verification & Repo Hygiene

- **Always Verify Before Wrapping Up:** Run typechecking and a full production build after every meaningful change, and fix all errors before reporting done.
- **Respect Running Environments:** Avoid spawning duplicate dev instances or leaving orphan background processes behind. Note clearly when main/preload changes require restarting the app.
- **Clean Commits:** Never commit build outputs, caches, dependencies, or local secrets. Keep commit messages concise and focused on *why* the change was made.
