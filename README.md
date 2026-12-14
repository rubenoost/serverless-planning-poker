# Planning Poker

## [Use it here: planning.oost.io →](https://planning.oost.io)

A zero-setup planning poker room that runs entirely in the browser. The invite link is the room: open it, pick a name, and start voting. No sign-up, no host, no database, no server.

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

## Credits

Built on [Trystero](https://github.com/dmotz/trystero) and [blobatar](https://github.com/Alain00/blobatar). Development uses [Vite+](https://viteplus.dev).

## License

[MIT](LICENSE) © Ruben Oost

Found a security issue? Report it privately as described in [SECURITY.md](SECURITY.md).
