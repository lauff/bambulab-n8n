# n8n-nodes-bambulab

n8n community node for Bambu Lab 3D printers via the Bambu Cloud.

> Status: early development. Read operations are in place; control operations and the trigger node follow.
> Requires **self-hosted n8n** (the node uses MQTT, which n8n Cloud does not allow for community nodes).

## Operations

| Resource | Operation | Description |
|---|---|---|
| Printer | Get Many | All printers bound to your account |
| Printer | Get Status | Live status via MQTT: state, progress, temperatures, AMS, HMS errors |
| Print Task | Get Many | Recent print tasks, optionally filtered by printer |

## Credentials

**Bambu Lab Cloud API**: region, access token and (optional) user ID.

To get an access token, run the login helper from this repo on your machine:

```bash
cd spike && npm install && npm run cloud
```

It logs in (password or e-mail code), and stores the token in `spike/.bambu-token.json`. Copy `accessToken` from there into the n8n credential. The token is valid for roughly three months.

## Development

```bash
npm install
npm run dev     # starts n8n with this node loaded
npm run lint
npm run build
```

## Notes

Since Bambu Lab's "Authorization Control" firmware, the cloud may reject control commands from third-party software. Reading status works. A LAN mode is planned as a fallback for control.
