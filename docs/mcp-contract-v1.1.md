# Headlamp agent MCP 1.1

Version 1.1 adds the `incidents:note` scope. It allows only `add_incident_note`.
The existing `incidents:write` scope still permits notes and acknowledgement.

The optional private HTTPS listener serves `/mcp` and health probes. It
requires a bearer token. Set all four variables to enable it.

| Variable | Value |
| --- | --- |
| `MCP_HTTPS_PORT` | HTTPS listener port |
| `MCP_HTTPS_CERT_FILE` | PEM certificate path |
| `MCP_HTTPS_KEY_FILE` | PEM private key path |
| `MCP_HTTPS_TOKENS_FILE` | Scoped bearer records in the v1 token file format |

Use a separate token file from `AGENT_API_TOKENS_FILE`. The HTTPS listener
accepts only tokens from its own file. Its sessions and grants stay separate
from the HTTP and ACP endpoints. Use the certificate's exact DNS name and
designated CA for all client connections.
