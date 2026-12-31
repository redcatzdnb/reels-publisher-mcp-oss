# Security review

Reviewed configuration, bridge authentication, Graph writes and media staging. Removed account, host, folder, sheet and deployment identifiers and both production public key moduli. A pattern scan and isolated scheduler tests were run. No independent penetration test or production publish was performed.

- Keep the Worker token, signing keys and Meta credentials in separate secret stores. Rotate them independently. Disallow untrusted Apps Script editors.
- The bridge validates signatures and request timestamps. MCP nonces are checked. Renderer signatures are scoped to pending render requests but may be replayed during their short validity window. Treat the render key as sensitive.
- Firebase Hosting assets are temporarily publicly retrievable by URL so Meta can fetch them. Use a dedicated site for this purpose and stage explicitly approved material. Check cleanup after failed or ambiguous jobs, especially legacy staging on the live channel.
- Keep input and render folders private. FFmpeg processes only owner-approved inputs. Run a maintained FFmpeg build and operate one render agent per installation.
- Bearer access grants all MCP tools on the installation. Use a dedicated token and keep PUBLISH_ENABLED unset until validation. This project is single-tenant.
- Real account permissions, quotas, publish confirmation, cleanup and fresh deployment behavior remain to be verified against an isolated test account before public release.

## Reporting

Until a public security contact is configured, report issues privately to the repository owner. Do not include credentials or private media in issues or pull requests.

## Release candidate checks

The review included available GitHub commit patches, explicit secret patterns, and comparison against known private deployment identifiers. A credential-free installation test exercises stdio using the official SDK. It does not deploy Apps Script, Firebase or Meta resources. A full Git object audit and fresh cloud verification remain release gates.

At the time of review, the fresh lockfile installation and npm audit returned zero known advisories. The previous test dependency selection was updated to address advisory findings. Production uses the Node built-ins and its own bridge code. The SDK and HTTP dependencies are test-only.
