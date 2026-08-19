# Render deployment

This fork keeps the original stdio MCP entrypoint and adds a separate Streamable HTTP entrypoint for remote hosting.

## Render settings

Use these settings for a Web Service:

- Branch: `render-http` while testing this change; switch to `main` after merge.
- Runtime: Node
- Build command: `npm ci && npm run build`
- Start command: `npm run start:http`
- Health check path: `/health`
- Node version: 22

Render provides `PORT`; the server binds to `0.0.0.0` and uses that value automatically.

After deployment:

- Health endpoint: `https://<service>.onrender.com/health`
- MCP endpoint: `https://<service>.onrender.com/mcp`

## Data persistence

TilbudsTrolden stores household settings, pantry, recipes, meal history, and spend history in one JSON file. The path can be overridden with the `TILBUDSTROLDEN_DATA` environment variable.

A free Render Web Service has an ephemeral filesystem, so saved household data can disappear after a restart, redeploy, or idle spin-down. This is fine for the first connectivity test, but not for long-term use.

For persistent use on a paid Render service:

1. Attach a persistent disk at `/var/data`.
2. Add environment variable:
   `TILBUDSTROLDEN_DATA=/var/data/tilbudstrolden.json`
3. Redeploy.

## Security note

The initial HTTP endpoint does not add authentication. Use it only for the connectivity proof-of-concept. Before treating the service as a permanent personal integration, add an MCP-compatible authentication layer (preferably OAuth) or otherwise restrict access.
