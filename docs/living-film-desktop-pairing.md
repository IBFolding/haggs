# Living Film desktop pairing — staged implementation

The private desktop companion performs the actual editing; Haggs only handles approved clip handoff and the existing private result import. No public worker distribution, remote execution, automatic generation, general account token, or new cloud compute service.

## Device authorization

- The desktop makes a cryptographically random 32-byte proof encoded as 64 lowercase hex characters and an issued Unix-second timestamp.
- Compute SHA-256 of the UTF-8 string `issued:proof`, encoded lowercase hex. The public pairing ID is `issued.digest`. Display the first eight digest hex characters uppercase as a short code (4-4) and last twelve as fingerprint (4-4-4).
- Open `https://haggsfield.studio/living-film/connect#pair=<publicPairId>`. The fragment is merely a public challenge, not a credential. The browser displays the verified signed-in account and fingerprint, and requires the matching code from the user's actual desktop plus explicit 24-hour approval. The fragment is removed from the page URL; no raw proof is passed through it.
- `POST /api/living-film/pair` with JSON `{op:"redeem",pairId,proof}` from the desktop (no cookies, Origin, or bearer). The challenge expires after five minutes. The server validates proof, atomically consumes the approved challenge, and issues a 64-hex device token only once: `{ok:true,deviceId,deviceToken,expiresAt}`. Before approval it returns 202 pending; after expiry or consumption it returns 410. A lost response requires explicit new pairing. Store token securely on-device, not in URLs, logs or project files.
- Browser requests to the pair endpoint require same Origin, an authenticated Haggs bearer and matching expectedOwner. Supported operations: approve, list, revoke, queue, status, cancel. Browser devices are listed by opaque UUID and expiry; revoking cancels all pending jobs and prevents further claims. Device token expires 24 hours after redemption. Scope is only this handoff API, never a Supabase or general Haggs session.

## Send a repair

- Editor → Review → Fix this part → Save repair request. The paired path is available only with a verified signed-in owner-private video and a cut of 0.1–30 seconds. Before a job is sent, its UUID, selected device, and request timestamp are saved in the project. Unknown submission retries use the *same* ID and exact payload.
- Browser submits metadata only. The server validates the source as an immutable owner-private path, inspects size/MIME (only MP4, WebM, QuickTime, 300 MiB max), and pins those values. Device token never authorizes arbitrary media URLs. A handoff is valid at most ten minutes and only until its device expires.
- The desktop polls `POST /api/living-film/desktop`, JSON `{op:"poll"}`, with its device bearer in the Authorization header, no browser Origin or cookie. Each job has `id,expiresAt,claimToken,brief`; brief contains target, instructions, sourceName, from, seconds, start, end. All times are seconds; from is source-file import start, seconds is cut duration, start/end relative to the cut. No source URL, private path, owner data or credentials are returned by poll. Tokens are scoped to that device and job, not URLs.
- The local app shows the exact repair and asks the user to approve receiving the source. It then POSTs `{op:"claim",id,claimToken}` with its device bearer. The job is atomically consumed and the exact source streamed through the owner-checked endpoint. MIME and Content-Length are mandatory and must match the approved metadata; upper bound is enforced again while streaming. No redirects, Range, storage credentials or private storage URL are forwarded.
- If transfer fails after atomic claim, HTTP 409 has `{ok:false,code:"source_unavailable",consumed:true}` where possible; an interrupted response is also an uncertain consumed transfer. Never retry the same claim automatically. Browser status shows claimed. The user can explicitly send a fresh handoff after confirming the desktop needs it. New jobs are not started silently.
- The custom scheme is only `haggs-desktop://open?target=living-film`; it carries no bearer, source URL, job ID or proof.
- Desktop works locally and returns the completed video file. Existing signed-in private media import adds an *inactive* review take (original untouched); user compares and chooses. This staged protocol intentionally has no desktop upload credential or automated return. Browser download-and-import remains available, plus an optional JSON repair instruction file containing only version, sourceName, target, instructions and timing. It contains no media URL, paired identifiers or credentials.

## Isolated security model and release gates

The additive migration uses existing app server-only secret verification (positive equality with a nonempty configured secret, fail-closed); its three tables use RLS and revoke direct public/anon/authenticated table access. Device proof stays outside the database entirely; only public challenge, owner binding, hashed device token and owner-private source metadata are persisted. Server authentication precedes browser owner operations. DB claims/redeem atomically check expiry, device ownership, state, and lock with revocation. Short expiries and per-owner mutable row limits prevent unbounded active jobs; old records are cleaned on subsequent approved activity. Application instance limits additionally throttle anonymous/device calls. There is **no browser-to-loopback CORS relaxation** or cross-origin API access. The existing webhook secret remains server-only, never exposed to desktop.

Before enabling on a deployment:
1. Review migration and its secret guard; run the isolated PostgreSQL test, then confirm migration compatibility in a separately authorized Supabase test project. Do not apply to live until approved.
2. Verify exact hosted origin with native client, browser sign-in/account binding, device approval, queue and claim of synthetic private video, explicit local confirmation, cancellation/revocation, playback and interrupted-transfer behavior. Keep storage private. Provider and GPU generation remain independently authorized and untested by this pairing work.
3. Apply only the reviewed migration on the intended deployment database, then set server `HAGGS_LIVING_FILM_DESKTOP_PAIRING=1` and build with public `NEXT_PUBLIC_LIVING_FILM_DESKTOP_PAIRING=1`. Both flags default off; the server returns 503 without touching DB if disabled. Public UI is hidden until enabled. No credential is in a public variable.
4. On rollback, disable both flags and rebuild first. This immediately disables the API and leaves manual file transfer usable. The three new tables and single new RPC are isolated from existing billing/project/storage schema. Data retention/removal and database rollback are separate owner-approved actions; no destructive down migration runs automatically.

Run the local SQL regression with a fresh external test directory:
```sh
HAGGS_PAIRING_TEST_WORKDIR=/path/to/external-test-dir \
PG_BIN=/path/to/postgresql/bin node scripts/test-living-film-desktop-db.mjs
```
Creates and stops its own Unix-socket-only PostgreSQL cluster, no live DSN or account data. Also run the unit tests and a production build with flags off before release.

## Narrow private upload rollout

While ordinary public-store writes remain unchanged, the enabled pairing path exposes **Add private video** in the Editor. The server advertises private uploads only with the pairing flag and dedicated private credential configured; owner-authenticated new private source and returned take uploads use the explicit private endpoint. Normal uploads retain the existing destination. The private route rejects new tokens when both modes are off, but signed completion callbacks remain supported. This avoids changing normal save and sharing behavior before the separate private-media sharing migration and its acceptance tests. Private sources are not automatically published. Existing public files and their credentials remain untouched.
