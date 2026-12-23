# Browser Profiles

Manage on-demand browser profiles from Headlamp. Inspect running and idle profiles, VPN exits, active client leases, human-attention prompts and live CPU and memory usage. Start or stop profiles and open an interactive VNC viewer in the page.

## Backend API

The plugin calls the launcher Service through the Kubernetes API service proxy:

```text
/api/v1/namespaces/<namespace>/services/http:<service>:<port>/proxy/api/v1/profiles
```

Expected endpoints:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/profiles` | List summary metrics, VPN exits and browser profiles |
| `POST` | `/api/v1/profiles/:name/start` | Start a profile and acquire a client lease |
| `POST` | `/api/v1/profiles/:name/stop` | Stop a profile (`force: true` when clients are active) |
| `DELETE` | `/api/v1/profiles/:name/lease/:holder` | Release an active client lease |
| `DELETE` | `/api/v1/profiles/:name/attention` | Clear a human-attention prompt |

## Settings

Configure settings in Headlamp under **Settings -> Plugins -> browser-profiles**, or place a `defaults.json` file next to `main.js`.

| Setting | Default | Description |
| --- | --- | --- |
| `namespace` | `chrome-mcp` | Namespace of the launcher Service |
| `service` | `chrome-mcp-launcher` | Name of the launcher Service |
| `port` | `8080` | Port name or number of the launcher Service |
| `refreshSeconds` | `10` | Polling interval in seconds (2 to 300) |
| `vncQuery` | `autoconnect=true&resize=scale` | Query string appended to proxied VNC URLs |

Example `defaults.json`:

```json
{
  "namespace": "chrome-mcp",
  "service": "chrome-mcp-launcher",
  "port": "8080",
  "refreshSeconds": 10,
  "vncQuery": "autoconnect=true&resize=scale"
}
```

## VNC viewer

Clicking **VNC** on an idle profile starts the profile with client `headlamp-vnc` and waits until it is running or the start fails. While the profile starts, the page refreshes 2 seconds after each answer. The viewer panel opens inside the Browser Profiles page and points its iframe at the launcher's `vncProxyPath` through the Kubernetes service proxy. When `vncProxyPath` is absent, it falls back to `vncUrl`, which must be an absolute `http` or `https` URL.
