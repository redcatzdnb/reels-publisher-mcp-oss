# Reels Publisher MCP

![Publisher CI](https://github.com/redcatzdnb/reels-publisher-mcp-oss/actions/workflows/publisher-ci.yml/badge.svg)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Self-hosted Instagram publishing tools for professional accounts. Schedule Reels, photos and mixed carousels, manage the queue, and review media before approving a post.

- **Your account and credentials.** Deploy your own bridge, storage and Meta integration.
- **Explicit approval.** Write operations are disabled until you enable them. Scheduling takes a separate approval input.
- **Local MCP support.** Standard stdio works with the official MCP SDK. An optional Worker serves the Sites-oriented HTTP dialect.
- **Media preview.** An optional FFmpeg agent prepares cropped copies and previews.

## Experimental alpha

**v0.1.0-alpha** is intended for evaluation with isolated accounts. Local MCP discovery and mocked publishing flows are tested. End-to-end cloud publishing and cleanup using Apps Script, Firebase and a separate Instagram account have not been verified. Instagram writes are disabled unless an operator explicitly sets `PUBLISH_ENABLED=true` in their Apps Script deployment.

## Architecture

```mermaid
flowchart LR
  Client[MCP client] --> Stdio[Local stdio server]
  Stdio --> GAS[Signed Apps Script bridge]
  GAS --> Drive[Private Drive sources]
  GAS --> Sheets[Queue and registry]
  GAS --> Firebase[Temporary media staging]
  GAS --> Meta[Instagram Graph API]
  Agent[Optional FFmpeg agent] --> GAS
  Meta --> Firebase
```

The bridge owns the Meta credential. Firebase staging URLs are temporarily retrievable so Meta can fetch media. See [Security](SECURITY.md) for boundaries.

## Quick start

Requires Node.js 22 or later. From the repository root run:

```sh
npm ci --ignore-scripts
npm test
```

Register `node /absolute/path/stdio.mjs` in your MCP client and list tools. To wire up a dedicated cloud deployment, follow the [Quick Start](docs/QUICKSTART.md) and [cloud validation checklist](docs/CLOUD-TEST.md).

## Examples

| Task | Tool | Inputs |
| --- | --- | --- |
| Check the destination account | `instagram_status` | Empty arguments |
| Preview one image | `instagram_preview_post_from_drive` | `kind: "photo"` and `items` containing one `IMAGE` with its Drive ID |
| Review scheduled feed posts | `instagram_list_post_queue` | Empty arguments |
| Schedule an approved post | `instagram_schedule_post_from_drive` | Preview revision, original inputs, unique request ID, approval and time with UTC offset |

[All 17 tools](docs/TOOLS.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
