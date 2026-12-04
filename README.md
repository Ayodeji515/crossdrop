# CrossDrop

CrossDrop pairs two browser tabs and transfers selected files directly over an encrypted WebRTC data channel. The receiver must approve each incoming file offer before file bytes are sent.

## Run locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000` in one browser, choose **Create invite**, then open the invite on a second browser or scan its QR code. To use a phone, first open CrossDrop on your computer with its local network address (for example, `http://192.168.x.x:3000`) instead of `localhost`, then create a new invite. Both devices must be able to reach that address.

The current signaling store is in process memory. It is suitable for one local Next.js server and is cleared when that process restarts. It is not suitable for serverless or multi-instance deployment. Supabase signaling is the planned production adapter but needs project credentials and RLS policies before it can be enabled.

## Network configuration

CrossDrop uses public STUN servers by default. Some networks require a TURN relay. For a coturn server configured with REST-style credentials, set these server-only variables in `.env.local`:

```dotenv
TURN_URLS=turn:turn.example.com:3478,turns:turn.example.com:5349
TURN_SHARED_SECRET=replace-with-the-coturn-shared-secret
```

The app issues short-lived TURN credentials from a server route. Never use a `NEXT_PUBLIC_` prefix for `TURN_SHARED_SECRET`. Without a TURN server, transfers still work on networks where a direct WebRTC connection can be established.

## Current limits

- Up to 50 files and 1 GB total per transfer.
- One transfer at a time per connection.
- Received files remain in browser memory until downloaded or the tab is closed.
- Signaling sessions expire after 10 minutes.
- No account, synced device list, stored transfer history, or server-side file storage.

Run `npm run lint` and `npm run build` before publishing changes.
