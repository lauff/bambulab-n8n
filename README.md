# n8n-nodes-bambulab-cloud

n8n community node for Bambu Lab 3D printers via the Bambu Cloud.

> Status: early development.
> Requires **self-hosted n8n** (the node uses MQTT, which n8n Cloud does not allow for community nodes).

## Connections

Both nodes can talk to the printer in two ways, chosen per node via **Connection**:

| | Bambu Cloud | LAN |
|---|---|---|
| Credential | Bambu Lab Cloud API (access token) | Bambu Lab LAN API (IP, serial, access code) |
| Works from | anywhere | same network as the printer |
| Printer list, print history | yes | no |
| Status, control, start print | yes | yes |
| File upload / list / delete (FTPS) | no | yes |

## Operations

| Resource | Operation | Description |
|---|---|---|
| Printer | Get Many | All printers bound to your account (Cloud) |
| Printer | Get Status | Live status: state, progress, temperatures, AMS, HMS errors |
| Printer | Pause / Resume / Stop Print | Control the running print |
| Printer | Start Print | Print a file that is on the SD card (3MF plate or G-code) |
| Printer | Set Temperature | Nozzle or bed target temperature |
| Printer | Set Fan Speed | Part cooling, auxiliary or chamber fan in % |
| Printer | Set Light | Chamber or work light on/off |
| Printer | Set Print Speed | Silent, Standard, Sport, Ludicrous |
| Printer | Load / Unload Filament | AMS tray (unit × 4 + slot, 254 = external spool) |
| Printer | Send G-Code | Raw G-code lines (use with care) |
| File | Upload | Upload e.g. a `.gcode.3mf` to the SD card, optionally start printing right away (LAN) |
| File | Get Many / Delete | Manage files on the SD card (LAN) |
| Print Task | Get Many | Print history with status text and real duration (Cloud) |

### Bambu Lab Cloud Trigger

Keeps an MQTT connection to the printer and starts the workflow on: print started, finished, failed, paused, resumed, progress every N %, any state change, and new errors/HMS messages. Each event carries the simplified printer status. "Test step" in the editor emits the current status once.

## Installation (self-hosted n8n)

Once published: *Settings → Community Nodes → Install* → `n8n-nodes-bambulab-cloud`.

Before that, from a tarball (`npm pack` output) in Docker:

```bash
docker cp n8n-nodes-bambulab-cloud-0.2.0.tgz n8n:/tmp/
docker exec -it n8n sh -c "mkdir -p ~/.n8n/nodes && cd ~/.n8n/nodes && npm install /tmp/n8n-nodes-bambulab-cloud-0.2.0.tgz"
docker restart n8n
```

## LAN mode

Enable LAN access on the printer and note IP, serial number and access code (printer display → Settings). The printer must be reachable from your n8n host on ports 8883 (MQTT) and 990 (FTPS). The printer uses a self-signed certificate, which the node accepts.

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

Since Bambu Lab's "Authorization Control" firmware, the cloud may reject some control commands from third-party software. Tested on a P3C (Dec 2026): status and light control work via the cloud. Control operations wait up to 10 s for the printer's reply and fail if the printer answers with an error; without a reply they return `acknowledged: false`. A LAN mode is planned as a fallback.
