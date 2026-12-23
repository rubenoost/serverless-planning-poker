# Planning Poker

## [Use it here: planning.oost.io →](https://planning.oost.io)

A zero-setup planning poker room that runs entirely in the browser. The invite link is the room: open it, pick a name, and start voting. No sign-up, no host, no database.

We host it at [planning.oost.io](https://planning.oost.io). To run it yourself, double-click `dist/index.html` — the built page is self-contained, so it works straight from your computer with no build step or server. You can also put that file on any static host; HTTPS is required online because the browser's Web Crypto API only works in secure contexts.

Share the room link to invite people. The room key lives after the `#`, so it never reaches a server. Treat the link like a meeting invite.

## Development

Requires Node.js.

```bash
npm install
npm run dev     # start the dev server
npm run build   # rebuild dist/index.html
npm run check   # format, lint, and type checks
```

If you change the source, rebuild and commit `dist/index.html` too — that is the file people run directly.

## Optional Cloudflare TURN relay

On `planning.oost.io`, the browser requests temporary credentials from `POST /api/turn` when joining a room. This lets WebRTC relay encrypted traffic through Cloudflare when a direct connection fails. The Worker receives no room key or votes. If the endpoint is unavailable, the app uses Trystero's default STUN servers. Opening the file directly or running `npm run dev` skips the request.

To deploy with TURN, set your own Worker name and domain in `wrangler.jsonc`, then [create a Cloudflare TURN key](https://developers.cloudflare.com/realtime/turn/generate-credentials/). Store the key ID and its secret in the Worker:

```bash
npx wrangler secret put TURN_KEY_ID
npx wrangler secret put TURN_KEY_API_TOKEN
npm run deploy
```

For local testing, put the same two values in an untracked `.dev.vars` file, run `npm run build`, then `npx wrangler dev`. Keep the secret out of browser code and `VITE_` variables.

Credentials last four hours. Reload to get fresh credentials for a longer session. The endpoint is anonymous and limits requests to 60 per minute per IP at each Cloudflare location. Monitor TURN usage since anyone can request credentials and relay traffic can incur charges.

## Credits

Built on [Trystero](https://github.com/dmotz/trystero) and [blobatar](https://github.com/Alain00/blobatar). Development uses [Vite+](https://viteplus.dev).

## License

[MIT](LICENSE) © Ruben Oost

Found a security issue? Report it privately as described in [SECURITY.md](SECURITY.md).
