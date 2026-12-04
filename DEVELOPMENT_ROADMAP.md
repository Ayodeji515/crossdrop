# CrossDrop Development Roadmap

**Status:** Cloudflare infrastructure remains proposed. A Supabase PostgREST signaling adapter and SQL schema are implemented for Vercel; deployment still requires Supabase credentials and a migration. Cloudflare hosting and Realtime are not configured.

## Phase 0 — Approve architecture and privacy choices

Decide the four items listed in `ARCHITECTURE.md`: temporary Supabase Anonymous Auth identities, Cloudflare Realtime TURN as first managed fallback, a vinext compatibility spike with OpenNext fallback, and no Durable Objects/SFU in the MVP.

**Gate:** the team accepts that account-free means no user-facing signup, while Supabase may keep short-lived non-PII anonymous Auth rows for private Realtime RLS; retention and cleanup are documented.

## Phase 1 — Cloud and environment foundation

- Select the product domain and Cloudflare zone. Keep registrar ownership unchanged if preferred; verify nameserver and DNSSEC plan before any production cutover.
- Create isolated development/staging/production Cloudflare Worker environments and least-privilege credentials.
- Create a Supabase project in an appropriate region. Configure environment separation and project cost alerts.
- Create Turnstile widgets/sitekeys per environment; keep verification secret server-side.
- Define logs and secret policies before adding real credentials. Do not create `NEXT_PUBLIC_` variables for private keys.

**Gate:** staging domain, HTTPS, secret storage, and environment isolation are verified without touching the production DNS zone.

## Phase 2 — Next.js hosting compatibility spike

- Keep the current `next dev`, `next build`, and standard Next.js deployment working as a control.
- Run Cloudflare's vinext compatibility check against the current Next.js 16.5 app, including `cacheComponents: true`, `partialPrefetching: true`, App Router Route Handlers, dynamic responses, `next/image`, and server-side Node crypto usage.
- Build and exercise the relevant routes under vinext. Record unsupported or behaviorally different features and changes needed.
- If a required feature fails the spike, test OpenNext Cloudflare adapter. Use Pages only if a future static-export decision removes server-side features; it is not the default for this full-stack product.
- Select one hosting path and one app/API deployment. Avoid a separate API Worker if the selected Next.js Worker can own the server routes.

**Gate:** a staging deploy passes build, type, route/API, cache/no-store, and browser checks; session secrets are not present in client bundles. No DNS production cutover is part of this gate.

## Phase 3 — Session API, anonymous identity, and abuse controls

- Implemented prototype: use Supabase PostgREST session and signal tables on Vercel, with an in-memory adapter for local development. Apply the migration and configure server-only credentials.
- Harden this adapter with atomic join RPCs, participant capability design, rate limits, replay controls, TTL cleanup jobs, and RLS/security review.
- Implement short-lived anonymous Supabase Auth identity with no user registration UI; enable Turnstile/CAPTCHA for anonymous sign-in where configured.
- Implement same-origin Worker APIs for session create/join/close. Validate Supabase JWT, invite capability, participant limit, expiry, content size, origin, and rate quotas on the server.
- Keep invite capability in the URL fragment, hash it at rest, exchange it once, and remove it from browser history.
- Add stale anonymous-user cleanup, privacy-safe logs, cost alerts, and safe failure behavior when Supabase or Turnstile is unavailable.

**Gate:** RLS tests prove authorized participants can join/broadcast and unauthorized, expired, replayed, and over-limit clients cannot; no service secret reaches the browser.

## Phase 4 — Supabase Realtime signaling

- Use private Supabase Realtime Broadcast channels for SDP offer/answer, trickled ICE, and small versioned state events.
- Authorize channels through RLS against active participant membership. Disable public channel access.
- Keep file manifests bounded and file bytes completely off Realtime. Use acknowledgements or bounded negotiation retries; handle ICE-before-SDP ordering and reconnection.
- Add metrics for channel setup, connection time, failures, message counts, and direct/relay outcome without logging raw SDP/ICE.
- Do not add Durable Objects in this phase; Supabase Realtime is the sole signaling transport.

**Gate:** two authorized devices pair; unauthorized topic access is rejected; offer/answer/ICE setup survives ordinary network timing; Supabase message/connection usage is observable.

## Phase 5 — TURN fallback and WebRTC transfer

- Add a Worker credential route for Cloudflare Realtime TURN using `TURN_KEY_ID` and `TURN_KEY_API_TOKEN` Worker secrets. Return only short-lived `iceServers` credentials.
- Keep STUN enabled and ICE policy direct-first. Do not route file bytes through a Worker, Supabase, or Realtime SFU.
- Implement explicit receiver approval, chunk sizing/backpressure, progress, cancel/retry, error recovery, and browser-memory cleanup. Keep files in browser memory and download only after transfer.
- Build a provider abstraction and compare Cloudflare Realtime TURN against Twilio and self-hosted coturn using measured relay ratios and regional traffic. Start with Cloudflare if tests and costs fit.
- Test forced-relay mode in staging only to prove TURN credentials, UDP/TCP/TLS alternatives, expiry, and disconnect behavior. Restore normal `iceTransportPolicy: "all"` after diagnostics.

**Gate:** direct P2P succeeds when available; TURN is selected on intentionally blocked-direct networks; no file bytes appear in application server/Supabase logs; incoming approval is never bypassed; cancellation leaves no partial output advertised as complete.

## Phase 6 — Reliability, privacy, browser matrix, and launch readiness

- Test current desktop and mobile browser versions on same-LAN, cross-network, restrictive NAT/VPN, and TURN-only paths.
- Test large/multiple files within explicit limits, tab backgrounding, sleep/wake, signaling disconnect, session expiry, invalid manifests, cancellation, and retry.
- Review IP disclosure, TURN metadata, anonymous-user retention, invite URL handling, RLS, API rate limits, Worker spending limits, and security headers.
- Add user-visible connection diagnostics that do not leak peer network details or provider credentials.
- Run a small staged rollout with cost and direct/relay success dashboards. Do not enable telemetry containing filenames or content.

**Gate:** agreed reliability, privacy, and cost targets are met on the browser/network matrix; rollback and credential-rotation steps are tested.

## Phase 7 — Reassess optional Cloudflare products

Only revisit after measured requirements show a gap:

- **Durable Objects:** consider replacing Supabase Realtime only if room-local WebSocket ownership, strict sequencing, or reconnect semantics are required. If adopted, Supabase remains session metadata storage and Realtime is removed from the live signaling path. Do not dual-write signaling to both systems.
- **Cloudflare Realtime SFU / Calls:** consider only for multi-device fan-out, group transfer, or a product mode requiring server-coordinated DataChannels. It routes traffic through the SFU and is not the direct P2P/TURN fallback path.
- **Alternate TURN provider:** switch or add a provider if measured reachability, geographic availability, support, or egress pricing is better. Keep short-lived credential issuance and relay selection behavior consistent.

## Cost checkpoints

Use published prices as estimates and re-check before production decisions (pricing checked 2026-12-05):

- Cloudflare DNS: free on common plans; domain registration is separate.
- Cloudflare Workers Paid: $5/month account minimum, with included request/CPU usage; static asset requests are free.
- Turnstile: free plan supports common production use.
- Supabase: free for early development but free projects pause after one week inactive; Pro starts at $25/month and includes higher Realtime quotas.
- Cloudflare Realtime TURN/SFU: shared 1,000 GB monthly free tier, then $0.05 per real-time GB.
- Twilio TURN: published regional rates currently range $0.40–$0.80 per GB.
- Durable Objects: no initial cost because they are excluded from the MVP. If introduced, estimate requests, active duration, SQLite/storage, and WebSocket hibernation before rollout.

The intended cost profile is low signaling usage plus direct file traffic between browsers. TURN spend rises with relay usage; SFU spend would apply to every forwarded file byte. Monitor direct-vs-relay connection ratio as a leading cost metric.

## References

- [Cloudflare Next.js on Workers and vinext](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/)
- [Cloudflare OpenNext adapter](https://developers.cloudflare.com/workers/framework-guides/web-apps/opennext/)
- [Cloudflare Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- [Cloudflare Realtime TURN credentials](https://developers.cloudflare.com/realtime/turn/generate-credentials/)
- [Cloudflare Realtime TURN pricing](https://developers.cloudflare.com/realtime/turn/faq/)
- [Supabase Anonymous Auth](https://supabase.com/docs/guides/auth/auth-anonymous)
- [Supabase Realtime authorization](https://supabase.com/docs/guides/realtime/authorization)
- [Supabase Realtime pricing](https://supabase.com/docs/guides/realtime/pricing/)
- [Twilio Network Traversal pricing](https://www.twilio.com/en-us/stun-turn/pricing)
