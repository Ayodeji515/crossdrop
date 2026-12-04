# CrossDrop Architecture

**Status:** Cloudflare hosting is still proposed. The app now has an optional Supabase PostgREST signaling adapter for Vercel; local development retains the in-memory adapter. Supabase Realtime, Cloudflare hosting, and managed TURN are not configured yet.

## 1. Recommendation

Use Cloudflare as the public edge and application platform, Supabase for short-lived session metadata and private Realtime Broadcast signaling, WebRTC DataChannels for file bytes, and Cloudflare Realtime TURN as the first relay option. Keep the existing account-free product experience: users do not register or create a persistent profile. Supabase Anonymous Auth may provide temporary backend identities for Realtime authorization; those identities are technical records, not user-facing accounts, and need abuse controls and cleanup.

Keep each service to one clear job:

- **Cloudflare DNS:** manage the product domain and app hostnames.
- **Cloudflare Workers:** host the Next.js app and its server routes when the compatibility spike passes. Use those routes for session lifecycle, Turnstile verification where enabled, and short-lived TURN credential issuance. Do not create a second API Worker unless the app is hosted elsewhere.
- **Cloudflare Turnstile:** add friction only to abuse-prone entry points or when risk controls require it.
- **Supabase Postgres:** store expiring session and participant metadata.
- **Supabase Realtime Broadcast:** deliver offer, answer, ICE, and session-control signals over private channels.
- **WebRTC:** transfer file bytes directly between the two browsers whenever ICE can establish a direct path.
- **Cloudflare Realtime TURN:** relay WebRTC packets only when ICE cannot use a direct path. TURN carries encrypted WebRTC packets; it does not upload files to Workers or Supabase.
- **Durable Objects:** do not introduce initially. They overlap with Supabase Realtime for room coordination. Revisit only if a measured requirement justifies replacing Realtime signaling with a Cloudflare-owned WebSocket room service.

Do not use Cloudflare Realtime SFU (formerly Cloudflare Calls SFU) for the initial one-to-one transfer path. An SFU forwards DataChannels through Cloudflare for every transfer, which defeats the direct-first requirement and adds an intermediary to the data path. It is a future option for multi-recipient sharing or server-coordinated real-time features if the product accepts the routing and security trade-offs.

## 2. System topology

```mermaid
flowchart LR
  A[Phone browser] <-->|SDP / ICE only| S[Supabase Realtime private Broadcast]
  B[Desktop browser] <-->|SDP / ICE only| S
  A <-->|Direct encrypted WebRTC DataChannel when possible| B
  A -. TURN relay only if direct ICE fails .-> T[Cloudflare Realtime TURN]
  T -. encrypted packets .-> B
  A -->|HTTPS app + session APIs| W[CrossDrop Next.js Worker]
  B -->|HTTPS app + session APIs| W
  W -->|short-lived session metadata| D[(Supabase Postgres)]
  W -->|TURN key secret stays server-side| C[Cloudflare TURN credential API]
  A -->|public sitekey + one-time challenge token| TS[Turnstile]
  TS -->|server-side verification| W
  DNS[Cloudflare DNS] --> W
```

The Cloudflare reverse proxy/DNS path handles the website's HTTPS requests. It is not the WebRTC transport. Keep ICE policy at `all`: provide STUN and TURN candidates, let ICE select a working direct candidate where available, and use a relay candidate only if direct connectivity fails. Do not set `iceTransportPolicy: "relay"` in normal product sessions.

## 3. Service responsibilities and boundaries

| Component | Owns | Must not own |
| --- | --- | --- |
| Cloudflare DNS and app hostname | Domain records, TLS routing for the website, DNSSEC operations | File bytes or WebRTC TURN traffic |
| CrossDrop Worker / Next route handlers | Session create/join/close authorization, abuse checks, Supabase server calls, TURN credential minting | File upload/download endpoints or permanent file storage |
| Turnstile | Bot-risk signal for protected actions | User identity, session authorization, or transfer approval |
| Supabase Postgres | Expiring session and participant records; cleanup metadata | File contents; persistent history by default |
| Supabase Realtime | Private signaling messages only (SDP, ICE, and small state events) | File chunks, file manifests larger than a strict cap, or media/data forwarding |
| WebRTC DataChannel | Direct file transfer, approval protocol, progress/cancel/completion | Authentication by itself; the invitation and membership checks still authorize the peer |
| TURN provider | Relay encrypted packets when direct ICE fails | Decrypt, scan, persist, or host files |

Workers and Next route handlers should use a small server-only data-access layer. The browser gets only public configuration, Supabase's publishable key, the Turnstile sitekey, temporary session capability material, and short-lived TURN credentials. It never receives Supabase secret/service-role credentials, a Cloudflare API token, or a TURN key secret.

## 4. Cloudflare DNS and domain

- Put the public zone on Cloudflare authoritative DNS. DNS hosting and DNS queries are free on Free, Pro, and Business plans; the domain registration price remains TLD/registrar-dependent. The domain can remain at its existing registrar; only nameservers need to change to use Cloudflare DNS. [Cloudflare DNS FAQ](https://developers.cloudflare.com/dns/faq/)
- Use one canonical app origin such as `app.example.com` (or the apex if preferred). Bind that hostname to the Cloudflare Worker deployment and use Cloudflare-managed TLS.
- Keep TURN provider hostnames separate from the app hostname. A proxied orange-cloud HTTP record is not a general-purpose WebRTC/TURN relay. Use the TURN provider's documented ICE URLs; if self-hosting TURN on a custom name, configure it as DNS-only unless a specifically supported product is selected.
- Enable DNSSEC after the registrar nameserver change is verified. Use least-privilege Cloudflare API tokens for automation, never a global API key.

## 5. Application hosting decision

### Preferred target: Cloudflare Workers running the Next.js app

Use a single Worker deployment for the app and its request-specific server APIs. This keeps the session API, Turnstile verification, and TURN credential route on the same origin, avoids CORS/token forwarding between separate apps, and lets static assets remain on Cloudflare's edge.

Cloudflare currently recommends **vinext** for new Next.js-on-Workers projects. vinext reimplements the Next.js API surface on Vite and is in beta; Cloudflare requires a compatibility check before migration. This project currently uses Next.js 16.5 with `cacheComponents`, `partialPrefetching`, and Node crypto in server routes, so the decision gate is to run `vinext check` and exercise production behavior before choosing it. Keep the standard Next.js build as the working baseline while evaluating.

**OpenNext** is the fallback adapter if vinext does not support a required feature or the compatibility test fails. Cloudflare documents App Router, Route Handlers, SSR, and Cache Components support in OpenNext, but now treats it as the path for existing apps and migration where vinext compatibility is insufficient. It has a more adapter-specific build/runtime configuration.

### Cloudflare Pages

Use Pages only if CrossDrop is reduced to a static export and all server APIs move to a separate Worker. The current product needs session authorization, Turnstile validation, and secret-backed TURN credentials, so Pages static hosting alone is not enough. Pages Functions are billed as Workers; splitting the app and APIs would add an origin boundary without reducing the required server work. Cloudflare's current Next.js guidance points full-stack Next.js apps to Workers and vinext. [Cloudflare Next.js guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/), [Pages Next.js guide](https://developers.cloudflare.com/pages/framework-guides/nextjs/)

### Hosting comparison

| Choice | Complexity | Cost shape | CrossDrop fit |
| --- | --- | --- | --- |
| Workers + vinext | Medium; beta compatibility gate and Vite-based reimplementation | Workers usage pricing; static assets are free | Preferred if the current app passes compatibility checks |
| Workers + OpenNext | Medium-high; Next output adapter and Cloudflare runtime configuration | Same Workers pricing | Fallback when vinext compatibility is inadequate |
| Pages static export + separate Worker API | Medium-high; two deployments and explicit API origin/CORS rules | Static asset requests free; Functions/API billed as Workers | Only if app becomes fully static |
| Existing Node host + Cloudflare DNS/Turnstile/TURN | Lowest framework migration risk; adds a second hosting vendor | Existing host plus Cloudflare services | Safe fallback if Workers adapters block required Next behavior |

## 6. Pairing, authorization, and signaling flow

1. Each browser obtains an anonymous Supabase Auth identity only when needed. This has no signup form, email, password, or cross-device account. It does create an `auth.users` record, so enable Turnstile for anonymous sign-in if available in the Supabase Auth configuration, rate-limit sign-in, and schedule deletion of stale anonymous users. Supabase explicitly recommends CAPTCHA/Turnstile for anonymous sign-in abuse prevention. [Supabase anonymous sign-ins](https://supabase.com/docs/guides/auth/auth-anonymous)
2. The creator requests a session through a same-origin Worker route. The route validates the Supabase access token, applies risk/rate checks, creates a short-lived session and owner participant, and returns a high-entropy invite capability. Store only a hash of the join capability in Postgres. Put the raw capability in the QR/deep link fragment (for example, `#join=<capability>`) so browsers do not send it in the HTTP request path or Referer header. The client exchanges it once, then removes it from browser history.
3. The joiner presents the invitation and its anonymous Supabase JWT to a Worker route. The route checks expiry, one-join limit, capability hash, and rate limits, then records the second participant. It must not trust client-supplied participant IDs by themselves.
4. Both clients join a **private** Realtime channel with a topic derived from the session ID. Supabase Realtime Authorization RLS checks that `auth.uid()` is an active participant for that session. Disable public channel access in production. Do not expose an unscoped policy that lets every `authenticated` user listen to every channel. [Supabase Realtime Authorization](https://supabase.com/docs/guides/realtime/authorization), [Realtime settings](https://supabase.com/docs/guides/realtime/settings)
5. Clients exchange SDP offer/answer and trickled ICE via Realtime Broadcast. Use acknowledgements or a bounded fallback when setup messages must be confirmed; Supabase documents that Broadcast sending without `ack` does not confirm server receipt. Realtime is a transient signaling path, not an authoritative transfer log. Keep all messages small and versioned.
6. When ICE connects, transfer bytes directly over the ordered/reliable DataChannel. The receiver sees a bounded file manifest, then explicitly approves or rejects before chunks are sent.
7. Close the channel, peer connection, Realtime subscription, and session record on completion/cancel. Expire abandoned sessions and prune stale anonymous identities according to retention policy.

Supabase recommends Broadcast over Postgres Changes for scalable Realtime notification. Prefer direct ephemeral Broadcast for offer/answer/ICE rather than writing every ICE candidate to a Postgres table. Persist only the minimum session/participant state needed for authorization, expiry, and cleanup. [Supabase Broadcast](https://supabase.com/docs/guides/realtime/broadcast), [Realtime database-change guidance](https://supabase.com/docs/guides/realtime/subscribing-to-database-changes)

## 7. Data model and retention

Keep Postgres limited to authorization and lifecycle metadata:

### `transfer_sessions`

`id uuid primary key`, `join_token_hash text`, `status text`, `created_at timestamptz`, `expires_at timestamptz`, and `closed_at timestamptz nullable`. Use a short invite/session TTL. Verify expiry in every Worker operation; cleanup is not authorization.

### `session_participants`

`id uuid primary key`, `session_id uuid references transfer_sessions on delete cascade`, `auth_user_id uuid references auth.users on delete cascade`, `role text`, `joined_at timestamptz`, and `last_seen_at timestamptz`. Enforce at most two participants and one guest per active session. RLS helpers should check both `auth.uid()` membership and active/unexpired session state.

### Realtime messages

Do not create a general-purpose persisted `signaling_messages` table for the normal Broadcast path. If a later reliability requirement needs short replay, choose a bounded, expiring database-broadcast design and account for its storage and message-metering behavior. Never store file bytes in Postgres, Realtime, Workers KV, Durable Objects, or object storage for this product.

### Retention

- Session and participant rows: delete at expiry/close, with a scheduled cleanup safety net.
- Anonymous Auth users: Supabase does not automatically delete them; schedule cleanup for stale anonymous users while respecting the maximum intended session lifetime.
- Transfer history: local metadata only, opt-in, clearable by the user; no server-side history by default.
- Turnstile/Worker logs: no invite token, filename, SDP, ICE payload, or file data. Redact authorization headers and URL query values.

## 8. TURN and WebRTC provider choice

### Primary: Cloudflare Realtime TURN

Use Cloudflare STUN (`stun.cloudflare.com`) and Realtime TURN ICE URLs. The Worker calls Cloudflare's `generate-ice-servers` endpoint using `TURN_KEY_ID` and `TURN_KEY_API_TOKEN` stored as Worker secrets, and returns only the generated short-lived ICE server credentials to the browser. The TURN key is never sent to the browser. [Cloudflare TURN credential generation](https://developers.cloudflare.com/realtime/turn/generate-credentials/)

Cloudflare Realtime TURN works with standard WebRTC. If the browser selects this relay candidate, WebRTC DTLS continues to encrypt the peer transport; Cloudflare relays packets and sees connection metadata, not the file plaintext. Use short-lived credentials, per-session issuance limits, and provider usage alerts.

### Alternatives

| Provider | Data-path behavior | Published relay pricing checked 2026-12-05 | Complexity / trade-off |
| --- | --- | --- | --- |
| Cloudflare Realtime TURN | TURN fallback; direct P2P remains possible | $0.05 per real-time GB, with a shared 1,000 GB monthly free tier across Realtime TURN and SFU; Cloudflare STUN is free | Best fit with Workers/DNS; globally anycast; short-lived credentials use a Cloudflare TURN key |
| Twilio Network Traversal | TURN fallback | STUN free; TURN $0.40/GB in US/Europe, $0.60/GB in listed Asia regions, $0.80/GB in Oceania/South America | Mature managed alternative and geographic pricing; higher listed relay rate than Cloudflare; regional pricing applies |
| Self-hosted coturn | TURN fallback | No provider list price; VM, bandwidth/egress, monitoring, patching, and availability costs depend on the host | More operational work and capacity planning; consider only if provider control, region placement, or measured economics justify it |
| Cloudflare Realtime SFU / Calls | Both peers connect to the SFU; SFU forwards DataChannels | $0.05 per real-time GB with the same shared 1,000 GB free tier as TURN | Managed fan-out and room routing, but all payloads take the SFU path; reserve for group sharing or server-mediated real-time features, not the default one-to-one file path |

Cloudflare bills Realtime TURN for data sent from the Cloudflare edge to the TURN client, including TURN overhead, after a shared 1,000 GB tier. Twilio's published list varies by region. These are usage prices, not a complete monthly bill; confirm provider pricing and taxes before a launch decision. [Cloudflare Realtime TURN pricing/FAQ](https://developers.cloudflare.com/realtime/turn/faq/), [Twilio Network Traversal pricing](https://www.twilio.com/en-us/stun-turn/pricing), [Cloudflare Realtime SFU pricing](https://developers.cloudflare.com/realtime/sfu/pricing/)

### ICE behavior

- Gather STUN and TURN candidates. Allow ICE to choose direct first.
- Use TURN only when the direct candidate pair fails or cannot be selected.
- Test UDP and TCP/TLS TURN URLs because some mobile, school, workplace, and VPN networks block UDP.
- Keep a provider-neutral `IceServerProvider` boundary so Cloudflare TURN can be replaced or supplemented without changing file-transfer logic.
- Never silently fall back to an SFU for an ordinary transfer. Any SFU path is a separately disclosed product/security mode.

## 9. Turnstile placement

Turnstile is free on its Free plan for up to 20 widgets with unlimited challenges and hostname management for common use. Its sitekey is public; the secret stays in the Worker/Supabase server configuration. A token must be verified server-side using Siteverify and must not be treated as user identity or proof of session membership. [Turnstile plans](https://developers.cloudflare.com/turnstile/plans/), [Turnstile setup](https://developers.cloudflare.com/turnstile/get-started/)

Use Turnstile to protect anonymous sign-in/session creation when abuse signals or product policy justify a challenge. Keep normal QR joining low-friction; first use short TTLs, two-participant limits, per-IP/per-session rate limits, and request caps, then challenge suspicious traffic or bursty sign-in/session creation. Do not challenge every ICE event, Realtime message, file chunk, or download.

## 10. Durable Objects decision

**Do not add Durable Objects while Supabase Realtime is the signaling transport.** A per-session Durable Object would provide room affinity, an authoritative in-memory room state machine, and a hibernatable WebSocket coordinator. Those are useful if CrossDrop later needs application-owned WebSocket signaling, strict ordering/acknowledgements, or room-level coordination that Supabase Broadcast cannot meet. They would duplicate Realtime's channel role today and create two sources of session state if not carefully split.

If adopted later, make the boundary explicit: Supabase Postgres remains the durable session/authorization record; a Durable Object owns only transient live socket coordination; Supabase Realtime is removed from that signaling path. Use SQLite-backed Durable Objects and WebSocket Hibernation. On the Workers Free plan, current SQLite DO limits include 100,000 requests/day, 13,000 GB-s/day, 5 million row reads/day, and 100,000 row writes/day. Paid usage includes 1 million requests/month and 400,000 GB-s/month, then $0.15/million requests and $12.50/million GB-s; SQLite storage has 50 million row writes/month included, then $1/million, and 5 GB-month included, then $0.20/GB-month. The $5 Workers Paid account minimum is additional context for a deployment using paid Workers. [DO WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/), [DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)

## 11. Pricing and operating-cost comparison

Published USD list prices checked **2026-12-05**; actual usage, taxes, region, overages, and plan terms can change.

| Service | Entry cost / included usage | Cost notes |
| --- | --- | --- |
| Cloudflare DNS | Free for DNS on Free/Pro/Business | DNS query volume is not charged on these plans; domain registration is separate and TLD-dependent |
| Workers | Free: 100,000 requests/day and 10 ms CPU per invocation. Paid starts at $5/month, including 10M requests and 30M CPU-ms/month | Additional requests: $0.30/million; additional CPU: $0.02/million ms. Static asset requests are free. [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) |
| Pages | Static asset requests free/unlimited | Pages Functions count against Workers pricing. Full-stack Next.js is better targeted at Workers than Pages static export. [Pages Functions pricing](https://developers.cloudflare.com/pages/functions/pricing/) |
| Turnstile | Free plan | Up to 20 widgets, unlimited challenges; Enterprise is sales-priced. [Turnstile plans](https://developers.cloudflare.com/turnstile/plans/) |
| Durable Objects (optional) | Free includes 100k requests/day, 13k GB-s/day, 5M row reads/day, and 100k row writes/day. Paid Worker account minimum: $5/month | Paid DO: 1M requests and 400k GB-s/month included, then $0.15/M requests and $12.50/M GB-s; SQLite storage/write quotas have separate rates. See [DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) |
| Supabase Realtime | Free plan: 2M messages/month, 200 peak connections, 256 KB max message | Pro: 5M messages and 500 peak connections included; $2.50/million extra messages and $10/1,000 extra peak connections. Count one broadcast as a send plus each recipient. [Realtime pricing](https://supabase.com/docs/guides/realtime/pricing/) |
| Supabase project | Free for prototype; free projects pause after one week inactive | Pro starts at $25/month for production use; project/compute/egress and other usage may add cost. [Supabase plans](https://supabase.com/pricing) |
| Cloudflare Realtime TURN or SFU | Shared first 1,000 GB/month free | $0.05/real-time GB after included tier. SFU and TURN use one shared quota/line item. |
| Twilio TURN | STUN free | $0.40–$0.80/GB by listed relay region. |

For two-device signaling, Realtime messages and Worker session API calls should be small compared with file size. Most transferred bytes should incur no TURN/SFU relay charge when direct P2P succeeds. TURN cost scales with relayed bytes; SFU cost scales with all bytes forwarded through the SFU. Set spending alerts, limits, and dashboards before public launch.

## 12. Current repository and migration notes

The prototype uses in-memory signaling locally and can use a Supabase PostgREST adapter when `SUPABASE_URL` and the server-only `SUPABASE_SECRET_KEY` (or legacy `SUPABASE_SERVICE_ROLE_KEY`) are configured. The current adapter stores bounded signaling payloads in an expiring table and polls PostgREST; move SDP/ICE delivery to private Supabase Realtime Broadcast as the next scale and security step. The schema migration is in `supabase/migrations/`. The optional coturn-style HMAC route remains the only TURN credential provider. Invitations still put the session ID in a query parameter; the production design should move the bearer capability into a URL fragment and use a separately scoped join capability. This is a functional Vercel signaling path, not the final production security design.

The repo currently uses Next.js 16.5, `cacheComponents: true`, `partialPrefetching: true`, and Node crypto in server routes. The current Vercel path uses Node Route Handlers plus Supabase PostgREST. A later Cloudflare hosting spike should determine whether vinext or OpenNext supports the features CrossDrop actually needs before adding Cloudflare configuration.

## 13. Open decisions for approval

1. Is an invisible, temporary Supabase anonymous Auth identity acceptable for Realtime RLS while keeping the product account-free for users?
2. Approve Cloudflare Realtime TURN as the initial managed fallback, with Twilio or coturn as alternatives if testing/pricing requires them?
3. Approve a vinext compatibility spike, retaining OpenNext as the fallback for unsupported Next.js behavior?
4. Keep Durable Objects and Cloudflare Realtime SFU out of the first implementation unless measured requirements change?
