# CrossDrop

CrossDrop pairs two browser tabs and transfers selected files directly over an encrypted WebRTC data channel. The receiver must approve each incoming file offer before file bytes are sent.

## Run locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000` in one browser, choose **Create invite**, then open the invite on a second browser or scan its QR code. To use a phone, first open CrossDrop on your computer with its local network address (for example, `http://192.168.x.x:3000`) instead of `localhost`, then create a new invite. Both devices must be able to reach that address.

Local development uses an in-memory signaling store. Vercel uses Supabase Postgres so invites and signaling events are shared across function instances. Apply `supabase/migrations/202612050001_signaling.sql`, then add `SUPABASE_URL` and a Supabase Secret API key as `SUPABASE_SECRET_KEY` in the Vercel server environment and redeploy. A legacy service-role JWT can be set as `SUPABASE_SERVICE_ROLE_KEY`. Keep either key server-only; never add a `NEXT_PUBLIC_` prefix. On Vercel, invite creation returns an actionable setup error if these variables are missing.

## Network configuration

CrossDrop uses public STUN servers by default. Some networks require a TURN relay. For a coturn server configured with REST-style credentials, set these server-only variables in `.env.local`:

```dotenv
TURN_URLS=turn:turn.example.com:3478,turns:turn.example.com:5349
TURN_SHARED_SECRET=replace-with-the-coturn-shared-secret
```

The app issues short-lived TURN credentials from a server route. Never use a `NEXT_PUBLIC_` prefix for `TURN_SHARED_SECRET`. Without a TURN server, transfers work only on networks where STUN can establish a direct WebRTC connection; some mobile, school, office, and VPN networks require TURN.

## Current limits

- Up to 50 files and 1 GB total per transfer.
- One transfer at a time per connection.
- Received files remain in browser memory until downloaded or the tab is closed.
- Signaling sessions expire after 10 minutes.
- No account, synced device list, stored transfer history, or server-side file storage.

Run `npm run lint` and `npm run build` before publishing changes.
