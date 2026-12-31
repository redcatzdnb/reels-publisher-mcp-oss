# Quick start

Use Node.js 22+ and run the following from the publisher directory.

```sh
npm ci
npm test
```

Register the following in a client that launches local MCP servers. Use absolute paths and your client’s configuration location.

```json
{"mcpServers":{"reels-publisher":{"command":"node","args":["/absolute/publisher/stdio.mjs"]}}}
```

The client can discover all tools before any backend is configured. Calls requiring Apps Script return a configuration error at this stage.

For a functional installation use your own dedicated Instagram professional account and follow the cloud acceptance guide for Apps Script, Firebase and Drive setup. Add GAS_URL and BRIDGE_KEY_FILE to the client server's environment. Keep PUBLISH_ENABLED unset while testing. Call instagram_status and inspect the account name. Next, try an unmodified photo preview with kind photo and an items array containing one item with type IMAGE and file set to your own Drive file ID. Review the returned revision. Enable writes only after verifying the destination and storage behavior on an isolated account.

For the full independent cloud setup and end-to-end validation, see [Cloud acceptance](CLOUD-TEST.md).
