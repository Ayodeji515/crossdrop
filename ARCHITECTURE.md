# CrossDrop Architecture Plan

## 1. Product and technical analysis

CrossDrop has two distinct planes:

- **Control plane:** short-lived pairing, peer discovery, WebRTC offer/answer/ICE exchange, approvals, and connection state. Supabase carries metadata only.
- **Data plane:** file bytes travel directly between browsers over an encrypted WebRTC `RTCDataChannel`; a configured TURN service relays encrypted packets when direct connectivity fails.

This keeps the application server out of the file path in the normal case and avoids storing file contents. WebRTC encrypts data in transit (DTLS/SRTP-derived channel security); it does not by itself protect against connecting to the wrong peer. Pairing and explicit peer confirmation remain essential.

The first release should focus on anonymous, temporary, two-device sessions. A persistent account system and cross-device device registry are separate product decisions; the initial device list can be local to a browser. Transfer history should store metadata only and remain local by default.

## 2. Proposed system architecture

```text
Mobile browser                         Desktop browser
  UI / transfer controls                 UI / transfer controls
  Pairing + QR scanner                   Pairing + QR display
  WebRTC peer + data channel             WebRTC peer + data channel
            \                                  /
             \-- Supabase Realtime signaling -/
                        |
        Supabase Postgres: short-lived session metadata

File bytes: browser A ===== encrypted WebRTC ===== browser B
                    \-- TURN relay if needed --/
```

### Application layers

1. **Presentation:** responsive App Router pages and reusable UI components. Keep browser APIs in small Client Components; use Server Components for static layout and shell content.
2. **Application/use cases:** pair devices, accept/reject an incoming transfer, send/cancel/retry, and manage local device/history preferences. These coordinate domain services without depending on React.
3. **Domain:** typed session, peer, transfer, state-transition, validation, and error models.
4. **Infrastructure:** WebRTC adapter, Supabase signaling/repository adapters, QR encoding/scanning, local IndexedDB history, and browser capability adapters.

Use dependency direction toward the domain: UI invokes use cases; adapters implement domain-facing ports. Keep file chunks in memory while transferring, and release buffers and object URLs when a transfer finishes or is cancelled.

### Deployment components

- Next.js 16 App Router on a platform that supports the selected runtime.
- Supabase Auth only if/when accounts are introduced; Supabase Realtime and Postgres for signaling/session coordination.
- STUN plus an operational TURN provider (for example, coturn or a managed equivalent). TURN credentials must be short-lived and issued by a trusted server endpoint; never ship a static TURN secret.
- HTTPS in production. Browser camera, motion, and WebRTC features require secure contexts, with localhost generally supported for development.

## 3. Repository structure

```text
app/
  layout.tsx
  page.tsx
  (transfer)/
    send/page.tsx
    receive/page.tsx
    session/[sessionId]/page.tsx
  api/
    sessions/route.ts              # create/join/expire session operations if server-mediated
    turn-credentials/route.ts       # short-lived TURN credentials
components/
  ui/                              # shadcn/ui primitives
  pairing/                         # QR display/scanner, code entry
  transfer/                        # file picker, approval, progress, actions
  devices/                         # local device list/settings
features/
  pairing/
    application/                   # pairing use cases
    domain/                        # session and pairing types/rules
    infrastructure/                # Supabase signaling adapter, QR adapter
  transfer/
    application/                   # send/receive/cancel/retry use cases
    domain/                        # transfer states, chunk protocol, errors
    infrastructure/                # WebRTC, chunking, persistence adapters
  devices/                          # local device preferences and capabilities
  history/                          # local metadata history
lib/
  supabase/                         # browser and server clients; no service key in browser
  config/                           # validated public/server configuration
  errors/                           # shared error mapping
hooks/                              # focused React hooks over application services
types/                              # shared boundary types only
```

This is a target structure, not a requirement to create every directory at once. Next.js routes stay under `app/`; domain and application code remains usable without importing React or Next.js. Follow installed Next.js 16 documentation for App Router conventions and server/client boundaries. Since this repo has `cacheComponents: true`, signaling and other request-specific handlers must remain request-time operations; never cache pairing secrets or live session state.

## 4. Packages

Current dependencies already include Next.js 16.5, React 19.3, TypeScript, and Tailwind CSS 4. Add packages only when their corresponding phase starts.

| Package | Purpose | Decision / trade-off |
| --- | --- | --- |
| `@supabase/supabase-js` | Supabase Realtime and database access | Use public anon/publishable client keys with strict RLS. Keep any privileged operations server-side. |
| `@supabase/ssr` | Supabase clients integrated with Next.js cookies | Add if authenticated server-rendered routes are introduced; not needed for anonymous pairing alone. |
| `qrcode` | Render QR codes | Small, mature encoder; type support is available. |
| `@zxing/browser` | Camera-based QR scanning | Browser-focused scanner. Check mobile permissions and bundle size; offer manual code entry as fallback. |
| `lucide-react` | Interface icons | Consistent lightweight icon set; optional. |
| `class-variance-authority`, `clsx`, `tailwind-merge` | shadcn/ui component variants and class composition | Standard utilities for Tailwind-based reusable components. |
| `radix-ui` primitives (or specific `@radix-ui/*` packages) | Accessible dialogs, menus, progress and other controls | Add only primitives used by the UI. shadcn/ui components are copied into the repo and remain editable. |
| `zod` | Validate API payloads and runtime configuration | Useful at untrusted boundaries; avoid duplicating simple TypeScript-only internal types. |
| `idb` | IndexedDB wrapper for local transfer metadata | Optional; native IndexedDB keeps dependencies low but is more verbose. Never persist file bytes by default. |

Prefer native WebRTC and DeviceMotion APIs over a wrapper library so chunking, negotiation, and browser compatibility behavior remain explicit. Evaluate browser support before enabling shake-to-send; it must be opt-in and have a visible manual-send alternative. Package versions should be selected against this repo's installed Next.js/React versions when implementation begins.

## 5. Database and data lifecycle

### Initial schema (Supabase Postgres)

The initial schema is for unauthenticated, expiring sessions. Use UUID primary keys, UTC timestamps, indexes for lookup/expiry, and RLS on every exposed table. These are logical columns; implementation can add constraints and enums.

#### `transfer_sessions`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | Primary key, generated server-side |
| `join_token_hash` | `text` | Hash of high-entropy secret; never store raw join token |
| `status` | `text` | `waiting`, `connecting`, `connected`, `closed`, `expired` |
| `created_at` | `timestamptz` | Default current time |
| `expires_at` | `timestamptz` | Short expiry; enforce during reads/writes and cleanup |
| `closed_at` | `timestamptz nullable` | Set when the session ends |

#### `session_participants`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `session_id` | `uuid` | FK to session, cascade delete |
| `participant_token_hash` | `text` | Per-participant capability hash |
| `role` | `text` | `initiator` or `joiner`; maximum two active participants |
| `device_label` | `text nullable` | User-provided or generic label; no fingerprinting |
| `joined_at` | `timestamptz` | Join time |
| `last_seen_at` | `timestamptz` | Heartbeat for disconnect/cleanup |

Unique constraints should prevent duplicate active roles or participant tokens where practical. Do not use IP address, detailed user agent, or hardware traits as device identity.

#### `signaling_messages`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `bigint` or `uuid` | Primary key/order cursor |
| `session_id` | `uuid` | FK to session, cascade delete |
| `sender_participant_id` | `uuid` | FK to participant |
| `kind` | `text` | `offer`, `answer`, `ice`, `ready`, `close` |
| `payload` | `jsonb` | Bounded, validated SDP/ICE payload; never file contents |
| `created_at` | `timestamptz` | Expiry/cleanup basis |

Index by `(session_id, created_at)` and delete messages with the session. Apply message size and rate limits. If Supabase Realtime Broadcast can meet reliability needs, prefer ephemeral broadcast with a minimal database session record; persisted signal messages are a recovery option and must be short-lived.

### Policies and retention

- Enable RLS and deny broad anonymous table access. Use narrowly scoped RPCs or server-mediated operations that validate hashed capability tokens, session expiry, participant membership, and message type/size.
- A QR code contains a high-entropy, short-lived join capability, not a database ID alone. Never put secrets in analytics, logs, or referrer-bearing third-party URLs.
- Delete expired sessions, participants, and signaling records using a scheduled cleanup job. TTL is a cleanup mechanism, not authorization; every operation checks `expires_at` itself.
- Do not create a server-side transfer-history table for the initial anonymous product. Store optional history metadata locally (IndexedDB), with clear controls to clear it. Keep filenames local; even metadata can be sensitive.
- Never store file bytes or use Supabase Storage for transfers unless a later product decision explicitly requests cloud storage.

## 6. WebRTC signaling and transfer flow

1. **Create:** Device A requests a session. A trusted server operation generates a random session identifier and high-entropy join capability, stores only a hash of the capability, sets a short expiry, and returns a QR/deep link containing the capability.
2. **Join:** Device B scans the QR or enters a short code. It presents the capability to join. The server validates the hash, expiry, and two-participant limit, then issues its own scoped participant capability.
3. **Signal:** Both clients subscribe to session-scoped signaling. A creates an `RTCPeerConnection`, creates the ordered reliable data channel, creates an SDP offer, and publishes it. B sets the remote description, creates/publishes an answer, and A sets it. Both publish trickled ICE candidates. Buffer ICE candidates received before the remote description and apply them afterward. Include STUN and short-lived TURN credentials in `iceServers`.
4. **Verify and connect:** Show the peer label on both devices and require confirmation before a transfer. QR possession proves access to the invitation, not the human identity of the peer. Display a short session confirmation phrase/code if the threat model requires an out-of-band comparison.
5. **Offer files:** Sender sends a bounded JSON manifest (transfer ID, file count, names, MIME hints, sizes, chunk size, and digest strategy). Receiver displays the offer and must explicitly accept or reject before any file chunks are sent. Sanitize displayed filenames; treat MIME types and extensions as untrusted hints.
6. **Transfer:** Split each file into bounded chunks (initial target 16–64 KiB, tune with measurements), with transfer/file IDs, sequence numbers, and final-chunk metadata. Set `binaryType = "arraybuffer"`. Limit `bufferedAmount`; pause sending above a high-water mark and resume on `bufferedamountlow`. Send one chunk at a time or a small bounded window, and update progress from acknowledged bytes.
7. **Complete/cancel:** Validate order, declared size, and digest where feasible; assemble as Blob in memory and offer a browser download. Send explicit completion/cancel messages. On interruption, retain only the minimum in-memory state needed for retry while the page stays open; a resumed transfer must renegotiate and verify file identity/chunk offsets. No server-side file persistence.
8. **Cleanup:** Close data channel/peer connection, unsubscribe, revoke object URLs, clear buffers, and expire session records. Reconnect attempts have bounded retries, user-visible status, and a manual restart option.

Use an explicit finite state machine (`idle → pairing → connecting → connected → awaiting-approval → transferring → completed`; with `rejected`, `cancelled`, `interrupted`, and `failed` exits). Make message schemas versioned so both peers can reject incompatible transfer protocols cleanly.

## 7. Security and privacy risks

| Risk | Mitigation |
| --- | --- |
| QR/code guessed or reused | High-entropy single-use capability, short expiry, server-side hash, rate limits, two-peer limit, rotate/close after join. |
| Unauthorized signaling or session takeover | Validate participant capability on every operation; strict RLS/server-side authorization; bind sender to session; never trust client-supplied participant IDs. |
| Wrong peer / social engineering | Show peer label and session confirmation; require user action to start every receive; explain that QR scanning alone is not identity verification. |
| File content exposure in transit | WebRTC DTLS-encrypted data channel; authenticated signaling; HTTPS; TURN only with short-lived credentials. For stronger protection against a compromised signaling service, add a separately designed end-to-end key verification protocol before claiming protection beyond WebRTC's transport security. |
| Malicious files, misleading filenames/MIME | Require approval; show name/size/type; render no received HTML/SVG as active content; sanitize filename/path separators; enforce practical per-file and total-size limits; download as attachment. Browser downloads still rely on the user's operating-system protections. |
| Denial of service via oversized SDP, ICE, manifests, or chunk floods | Schema validation, payload caps, rate limits, bounded queues, file-count/size limits, timeouts, and per-session quotas. |
| Secrets leaked to browser or logs | Keep service-role and TURN signing secrets server-only; browser gets only public Supabase config and short-lived scoped credentials. Redact tokens and SDP/candidate payloads from logs. |
| Persistent metadata leakage | Local-only history by default, no filenames in telemetry, clear-history control, short server retention, minimal labels, privacy-conscious error logging. |
| Browser permission/privacy surprises | Ask for camera only when scanning; explain and require explicit motion permission/activation; shake-to-send begins an outgoing offer only and can never accept an incoming transfer. |
| XSS / unsafe DOM / cross-site request abuse | React text rendering, avoid raw HTML, strict input validation, secure cookies if auth is added, CSP and security headers, origin checks for state-changing server endpoints. |
| Network loss or tab closure | State machine, timeouts, user-directed retry, progress/ack protocol, no false completion; explicitly explain that in-memory transfers cannot resume after page data is gone. |

## 8. Phased development roadmap

1. **Foundation and UX:** confirm anonymous-first scope and file-size limits; define transfer protocol/state types; establish responsive screens, accessible primitives, and error copy. No signaling or transfer claims yet.
2. **Pairing and signaling:** session lifecycle, QR display/scanning and manual fallback, Supabase RLS/policies, expiry/cleanup, peer labels, STUN/TURN setup, connection diagnostics.
3. **Reliable transfer MVP:** explicit incoming approval, multi-file selection, manifest validation, chunking/backpressure, progress, cancellation, bounded retry, memory cleanup, and file downloads.
4. **Hardening:** test direct and TURN paths, mobile/desktop browser matrix, interruption and malformed-message handling, large-file limits, privacy review, security headers, quotas, observability without file metadata.
5. **Device preferences and history:** local device labels and local metadata history with clear controls; avoid accounts until cross-device persistence is validated as a user need.
6. **Shake-to-send and polish:** opt-in motion permission, threshold calibration and debounce, foreground-only behavior, accessibility alternative, and final responsive/accessibility pass.
7. **Optional accounts / future capabilities:** only after product approval, design authenticated device management and any server-side history separately with retention controls. Cloud file storage remains out of scope unless explicitly requested.

Each phase should have acceptance criteria and tests across supported mobile and desktop browsers before being called complete. Shake-to-send must never bypass outgoing review or incoming approval.

## 9. Key decisions and open constraints

- **Anonymous-first:** minimizes signup friction and data collection; persistent device management across browsers would require accounts or a user-controlled pairing key later.
- **P2P first with TURN fallback:** gives better privacy and avoids server file storage, while TURN improves connectivity at extra bandwidth/provider cost. Some networks may still block both paths.
- **History on device:** avoids building a server record of sensitive activity; it is not synchronized and can disappear when browser storage is cleared.
- **Approval before payload:** receiver sees a metadata manifest first and chooses. The protocol must cap manifest sizes to prevent abuse.
- **Browser limitations:** camera, background tabs, memory, and DeviceMotion behavior vary by browser/OS. Large transfers may require conservative caps; true resumability across reloads needs a separately designed local-file persistence flow and user permission.

## 10. Current implementation status

The first functional prototype uses a short-lived, in-process Next.js signaling store because this repository has no Supabase project URL, keys, or policies configured. Session IDs are random UUID capabilities, signaling messages are size-limited, sessions expire after ten minutes, and the owner can close a session. This store works only when both clients reach the same running Node.js process; it is not safe for multi-instance or serverless deployment. Replace this adapter with Supabase Realtime plus server-validated session capabilities before deploying across multiple instances.

The current browser flow supports QR invite creation, link joining, STUN-based WebRTC, user-approved file offers, up to 50 files / 1 GB per transfer, 64 KiB chunking, buffered-amount backpressure, progress, cancellation, and browser download of received files. It includes an optional coturn REST credential endpoint configured only through server-side `TURN_URLS` and `TURN_SHARED_SECRET`. If these variables are absent, only public STUN servers are used, so some networks will not connect. Retry means sending the selected files again over an active connection; reconnect-resume is not implemented.

This implementation is an initial functional slice, not the production architecture's completion: Supabase RLS, TURN operations, signaling rate limits, authentication, cross-browser/device QA, and persistent local history still need dedicated implementation and review. See `README.md` for setup and current limits.
