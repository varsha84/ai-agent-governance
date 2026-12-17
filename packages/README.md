# packages/

Code shared between apps. One folder per package, e.g.:

- `packages/types/`: shared data model (Agent, Control, Evidence, ...)
- `packages/controls/`: control definitions and checks, with IDs matching
  [`context/domain/controls.md`](../context/domain/controls.md)
- `packages/sdk/`: the client that customer agents use to report activity, if we build one

Create a package only when two apps need the code.
