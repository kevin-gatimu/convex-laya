# Security Policy

## Reporting a vulnerability

If you discover a security vulnerability in `convex-laya`, please do **not**
open a public GitHub issue. Report it privately using GitHub Security
Advisories:

<https://github.com/kevin-gatimu/convex-laya/security/advisories/new>

Include a clear description of the issue, reproduction steps, affected versions,
and potential impact. You will receive an acknowledgment as soon as possible.

## Security model and guarantees

- **Credential isolation:** `LAYA_API_KEY` (`lsk_live_...`) is bound via Convex
  typed component environment variables (`env`) and read only inside actions. It
  is never stored in component database tables, serialized into
  scheduler/Workpool arguments, or written to logs or errors.
- **Hardened HTTP transport:** Requests target the fixed
  `https://api.laya.studio` origin with `redirect: "error"` on every `fetch()`
  call so redirects can never leak `Authorization` headers.
- **Ephemeral input payloads:** `pendingInputs` rows exist only while inference
  is pending or inflight and are deleted on completion, terminal failure, or
  `remove()`.
- **Optional Swiss data residency:** Setting `LAYA_RESIDENCY=ch` sends
  `x-laya-residency: ch` on Laya Studio requests (requires Swiss-only routing
  enabled in your Laya Studio workspace settings).
- **Host responsibility:** Host applications must authorize caller access and
  `scope` (tenant partition) before calling `LayaIndex` reads or mutations, and
  should project only necessary fields inside `state(doc)` to minimize data sent
  off-platform.
