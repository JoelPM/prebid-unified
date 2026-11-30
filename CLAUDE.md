# prebid-unified

An attempt to build one Prebid codebase, in one language, that runs in the browser, on servers and at the edge. It unifies Prebid.js, prebid-server (Go) and prebid-server-java. Third-party code (bid adapters, RTD modules, etc.) and core code (the auction, etc.) live in shared libraries. OpenRTB is the data model wherever possible.

`Prebid.js/`, `prebid-server/` and `prebid-server-java/` are read-only clones of the upstream repos, kept here for reference. They're gitignored. Don't edit them, and don't open issues or PRs against upstream from them.

## Agent skills

### Issue tracker

Issues live in GitHub Issues on `JoelPM/prebid-unified` (via `gh`). See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: root `GLOSSARY.md` + `docs/adr/`. See `docs/agents/domain.md`.
