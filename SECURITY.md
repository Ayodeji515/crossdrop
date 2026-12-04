# CrossDrop Security Design

**Status:** design and prototype notes; this is not a security certification. The Vercel prototype can store signaling in Supabase using a server-only service-role key. Pairing capability hardening, rate limits, and Realtime RLS remain launch requirements.

## Security goals

- Keep file bytes out of Cloudflare Workers, Supabase, Durable Objects, and persistent storage.
- Prefer direct browser-to-browser WebRTC. Use TURN only when direct ICE fails; TURN relays encrypted packets.
- Do not require user-facing accounts. If approved, use short-lived Supabase Anonymous Auth identities only to authorize private Realtime channels.
- Require explicit receiver approval before sending any file bytes.
- Keep all provider secrets server-side and expire pairing/TURN credentials quickly.
- Collect only the session metadata needed for authorization, recovery, and abuse prevention.

## Trust boundaries

| Boundary | Information crossing it | Security meaning |
| --- | --- | --- |
| Browser ↔ CrossDrop API over HTTPS | Session create/join/close, SDP/ICE signaling, TURN credential request | API keeps Supabase and TURN secrets server-side. It never accepts or streams files. Current participant IDs are client-generated and need stronger capability binding before public launch. |
| Vercel API ↔ Supabase PostgREST | Short-lived session rows and SDP/ICE events | Uses `SUPABASE_SECRET_KEY` (or legacy `SUPABASE_SERVICE_ROLE_KEY`) only on the server. Tables deny direct `anon` and `authenticated` access; secret-key requests use the service role and bypass RLS. Signaling payloads are metadata, never file bytes. |
| Browser ↔ Supabase Auth | Anonymous sign-in and short-lived access token | Temporary technical identity, not a signup/profile. Abuse can create Auth user rows, so sign-in needs rate control, CAPTCHA where configured, and stale-user cleanup. |
| Browser ↔ Supabase Realtime | Private room offer/answer/ICE and small session events | RLS authorizes active room membership. Realtime sees signaling metadata, not the file payload. |
| Browser ↔ browser over WebRTC | File manifest, approval messages, chunks, progress/cancel | DTLS encrypts the DataChannel transport. Pairing still needs capability checks and receiver approval. A compromised app origin can serve malicious code, so transport encryption does not protect against a compromised website. |
| Browser ↔ TURN provider when relayed | Encrypted WebRTC packets, IP/port and connection timing metadata | TURN routes packets; it is not file storage. The paired peer remains the WebRTC endpoint. |
| Browser ↔ Cloudflare Realtime SFU if ever enabled | WebRTC connections and forwarded DataChannels | The SFU becomes a transport endpoint/intermediary. Do not claim peer-to-peer or peer-only content visibility on this path without separately designed and verified application-level encryption. |

## Pairing and identity

1. **Current prototype gap:** the invitation uses a session UUID in the URL and participant IDs are client-generated values sent to the API. Before public launch, use scoped, cryptographically random invite/participant capabilities, store hashes, and remove the invite token from the URL after joining.
2. Make invitations short-lived, single-use for joining, limited to two participants, and invalid after close/expiry. Check expiry and participant membership in every Worker and database operation.
3. Keep the raw invite capability in a URL fragment, not the query string or path. Fragments are not sent in the initial HTTP request or Referer header. Exchange it once, then remove it from browser history. Do not place it in analytics, logs, crash reports, or third-party referrers.
4. Bind each anonymous Supabase Auth `auth.uid()` to one participant row. Realtime RLS must check the caller's `auth.uid()`, session membership, session expiry, and allowed Broadcast extension/topic. Disable public Realtime channels in production.
5. Treat a QR scan as possession of an invite, not proof of the other person's real-world identity. Display the peer and offered file names/sizes. A receiver must approve each offer before chunks begin.
6. Anonymous identities are not persistent customer accounts, but Supabase stores user records. Rate-limit anonymous sign-in, configure Turnstile/CAPTCHA for it where supported, and delete stale anonymous records with an audited retention job. Never promise zero identity records while using Supabase Anonymous Auth.

## Turnstile and abuse prevention

- Use Turnstile for anonymous sign-in or session creation when policy/risk signals justify the challenge. Prefer rate limits and quotas for normal QR joins so regular sharing stays quick.
- The sitekey may be in browser code. The secret and Siteverify call stay in the Worker or Supabase Auth configuration.
- Verify each token server-side. Check success, expected hostname, action, and freshness; reject reused/invalid tokens. Turnstile is an anti-abuse signal, not authentication and not proof of room membership.
- Do not reuse a one-time token across Supabase Auth and a separate Worker Siteverify call. Configure one validation path per protected action.
- Apply independent limits to anonymous sign-ins, session creation, join attempts, TURN credential issuance, signaling message size/rate, active sessions per caller, and active participants per session.
- Set Cloudflare Worker and Supabase usage alerts/limits. Turnstile alone does not stop someone from exhausting anonymous identities, Realtime messages, TURN bandwidth, or API requests.

## Supabase controls

- Use the browser-safe Supabase publishable key only. Keep Supabase secret/service-role keys in Worker secrets and use them only in server code.
- Enable RLS on `transfer_sessions` and `session_participants`; default to deny. Expose only the minimum fields needed by a participant.
- Use **private** Realtime Broadcast channels. Authorize channel SELECT/send through RLS tied to active participants. Do not use a broad `authenticated USING (true)` policy for room data.
- Use Supabase Realtime Broadcast for SDP/ICE/control messages only. Bound payload sizes, validate message schema/version, and avoid logging full SDP/candidate content.
- Keep a single source of truth for authorization: Postgres session/participant state plus Realtime RLS membership. Do not mirror room membership in Durable Objects unless the architecture is deliberately changed.
- Delete session rows on close/expiry and cascade participant rows. Independently prune stale anonymous Auth users according to the retention policy.

## WebRTC, TURN, and file handling

- Permit direct ICE paths and configure STUN. Include TURN candidates as fallback; let ICE select the direct candidate when possible. Do not route every transfer through TURN, an SFU, or a Worker.
- Mint short-lived Cloudflare TURN credentials in a Worker by calling Cloudflare's credential endpoint. Store the TURN key ID/token as Worker secrets. Return only temporary username/credential and ICE URLs to the browser; never expose a long-lived TURN/API key.
- Validate offers and manifests before prompting. Cap file count, declared size, total size, file name length, MIME hint length, chunk size, and transfer duration. Treat file names, MIME types, and extensions as untrusted.
- The receiver approves before data chunks. Never start a transfer because a peer connected, a QR was scanned, or shake-to-send fired. Reject concurrent/invalid offers cleanly.
- Use bounded chunks and `RTCDataChannel.bufferedAmount` backpressure. Clear partial chunks on cancel/disconnect. Do not claim resumability unless identity, chunk integrity, and restart handling have been implemented and tested.
- Assemble files in browser memory, offer them as downloads, and revoke object URLs. Do not render received HTML/SVG/other active content inside the app.
- STUN/TURN negotiation reveals network metadata. A direct connection can reveal the client's public IP to the paired peer; a TURN relay hides the peer-to-peer address from the other peer but reveals endpoint IPs/timing to the TURN provider. Explain this in privacy copy and offer a relay-only privacy mode only if it is deliberately designed and clearly costed.
- Do not send files to Cloudflare Realtime SFU for the MVP. If an SFU feature is added later, design app-level encryption/key verification before making peer-only confidentiality claims.

## Cloudflare and application controls

- Protect Worker secrets with Cloudflare Secrets; separate development/staging/production credentials and least-privilege API tokens. Rotate credentials after suspected exposure.
- Keep Worker APIs on the same app origin where possible. Validate HTTP method, origin/host expectations, content type, request size, session capability, and schema. Use `Cache-Control: no-store` on session/auth/TURN responses. Never cache tokens, invite data, private Realtime state, or TURN credentials.
- Apply rate limits to session and credential endpoints. Add request quotas so a publicly callable endpoint cannot mint unlimited TURN credentials or create unlimited Auth users.
- Use HTTPS-only app hostnames, secure headers/CSP, dependency updates, and protected deploy credentials. Do not place Turnstile or Cloudflare API tokens in `NEXT_PUBLIC_*` variables.
- Cloudflare DNS/proxy protects and routes the website hostname; it does not turn an HTTP reverse proxy into a TURN relay. Use provider-documented TURN endpoints and ports.

## Logging, privacy, and incident response

- Safe operational fields: opaque session ID hash, event type/count, response code, duration, connection state, provider relay/direct outcome, and aggregate byte counts.
- Never log: raw invite/participant tokens, cookies/JWTs, TURN credentials, filenames, file contents, full SDP, ICE candidate strings, or Turnstile secrets/tokens.
- Keep telemetry free of filenames and file metadata unless separately approved. Avoid third-party analytics on invite pages.
- Alert on unusual session creation, repeated invalid joins, large volumes of failed Turnstile checks, TURN credential bursts, Realtime message spikes, and unexpectedly high relay ratio.
- Define a response path: revoke the Cloudflare TURN key/API token, rotate Supabase server secrets, invalidate active sessions, disable the affected Worker deployment, and notify users if a privacy incident requires it.

## Required review before public launch

- Verify RLS with both authorized and unauthorized anonymous Auth users, including attempts to subscribe/send to guessed and expired room topics.
- Test Turnstile verification server-side, replay rejection, hostname/action checks, rate limits, and fallback behavior when Siteverify is unavailable.
- Verify direct ICE is selected on reachable networks and Cloudflare TURN is selected only on blocked-direct tests. Confirm file bytes never appear in Worker, Supabase, or Realtime logs.
- Test that a receiver cannot receive chunks before approval; reject oversized, malformed, replayed, concurrent, and interrupted transfers.
- Confirm only short-lived TURN credentials reach browser devtools and that all static secrets remain in Worker/Supabase secret stores.
- Review privacy copy for peer IP visibility, TURN metadata, ephemeral anonymous Auth records, and local-only transfer history.
