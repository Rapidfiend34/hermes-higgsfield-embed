<div align="center">

# Higgsfield for Hermes Dashboard

**Generate images, video, audio and 3D from inside your Hermes Dashboard — no remote browser, no second tab.**

A native panel that talks to Higgsfield through the MCP connection Hermes already owns.
Your OAuth credentials stay in Hermes' token store; this plugin never reads or copies them.

<img src="docs/screenshots/dashboard-teal.png" alt="The Higgsfield panel on the Hermes Teal theme" width="100%">

</div>

---

## What it gives you

| | |
|---|---|
| **Create** | Image, video, audio and 3D generation, with the form built from the live MCP model catalogue — model list, capabilities and credit cost come from the server, not a hardcoded table. |
| **Library** | Your past generations with previews, prompts and one-click copy of the output URL or the prompt itself. |
| **Assets** | Uploaded media, reference elements and characters. |
| **Tools** | The rest of the allow-listed toolbox — upscale, outpaint, reframe, background removal, dubbing, motion control, virality prediction. |

Only an explicit allow-list of creative tools is exposed. The panel cannot reach anything else your MCP server offers.

## Requirements

- [Hermes Agent](https://github.com/NousResearch/hermes-agent) with the dashboard extras (`pip install -e '.[web,pty]'`)
- A `higgsfield` MCP server configured in Hermes
- A Higgsfield account

## Install

```bash
git clone https://github.com/Rapidfiend34/hermes-higgsfield-embed.git
cd hermes-higgsfield-embed
./install.sh
```

That copies the plugin into `~/.hermes/plugins/`, enables it, checks your MCP server is
configured and restarts the dashboard. Open the **Higgsfield** tab and you are done.

<details>
<summary>Other modes</summary>

```bash
./install.sh --link       # symlink instead of copy, so edits are live
./install.sh --uninstall  # disable and remove
```

An existing install is moved to a timestamped backup rather than overwritten.

</details>

<details>
<summary>Manual install</summary>

```bash
cp -r plugin ~/.hermes/plugins/higgsfield-embed
hermes plugins enable higgsfield-embed
systemctl --user restart hermes-dashboard.service
```

User plugins are discovered from `~/.hermes/plugins`, but the frontend only serves the ones
listed in `plugins.enabled`. If the tab is missing from `/api/dashboard/plugins`, the
`enable` step is what you skipped.

</details>

### Setting up the MCP server

If you do not have one yet:

```bash
hermes mcp add higgsfield https://mcp.higgsfield.ai/mcp --auth oauth
hermes mcp login higgsfield
```

> **Authorizing from another machine?** Higgsfield's identity provider refuses any redirect
> URL that is not HTTPS or `*.localhost`. A dashboard served over plain HTTP on a LAN or
> Tailscale address will fail with `invalid_request`. Put it behind HTTPS first —
> `tailscale serve --bg --https=443 http://<host>:9119` is the shortest route — and set
> `hermes config set dashboard.public_url https://<your-host>`.

## Reconnecting when the session expires

An expired OAuth grant used to surface as an opaque
`502 MCP server higgsfield is unreachable after 5 consecutive failures`, with nothing to
click. Now the panel says what happened and offers a **Reconnect** button.

The API returns **503** with a structured body:

```json
{
  "detail": {
    "code": "mcp_auth_required",
    "server": "higgsfield",
    "reason": "auth",
    "auth_start_url": "/api/mcp/servers/higgsfield/auth"
  }
}
```

`reason` separates two cases that look identical from the outside:

- **`auth`** — the grant really expired; the browser step is unavoidable.
- **`transport`** — the transport is down or Hermes' circuit breaker parked the server. The
  grant may still be fine, so the panel re-probes before sending anyone to a login page.

`POST /api/plugins/higgsfield-embed/reconnect` clears the circuit breaker and re-probes.
Only if that fails does the panel start the dashboard's own OAuth flow
(`/api/mcp/servers/{name}/auth`), which means the plugin never handles a token. The
authorization link is always shown and copyable, so you can finish the login on a phone or
another machine.

> 503 and not 401 on purpose: the dashboard's fetch layer reads a 401 as an expired
> *dashboard* session and can bounce you to `/login`.

## Theming

Every color comes from the active dashboard theme. Switch themes and the panel follows.

<img src="docs/screenshots/dashboard-blue.png" alt="The same panel on a light theme" width="100%">

Contrast was measured rather than eyeballed — a headless Chromium driving the real page,
simulating each of the 7 built-in themes and computing the WCAG ratio of every element:
**273 checks, none below 4.5:1**. The tightest is Nous Blue at 4.51:1, limited by its own
palette.

<details>
<summary>Two traps if you are writing your own dashboard plugin</summary>

**Use `--color-*`, not the bare names.** The dashboard exposes its palette through Tailwind
v4's `@theme inline`. Plain `--foreground` exists but is deliberately **alpha 0** — the host
source says so outright — and `--muted-foreground`, `--card`, `--border`, `--secondary`,
`--muted`, `--destructive`, `--ring` and `--input` are not defined at all. Using them leaves
your text invisible or silently inherited.

**The design system is not shadcn.** `Button` takes boolean props (`outlined`, `ghost`,
`invert`, `destructive`) and `Badge` takes `tone`. A `variant="outline"` does not throw — it
lands on the DOM node as an inert attribute and the component falls back to its default. For
`Badge` that default is a `BlendMode` treatment that washes out to unreadable on light
themes.

Both mistakes are covered by regression tests here, so they cannot come back.

</details>

## Tests

```bash
~/.hermes/hermes-agent/venv/bin/python -m pytest plugin/tests -q
```

13 tests: the reconnection contract, the auth/transport classification, and two style
regressions — no unprefixed tokens, no hardcoded colors that ignore the theme.

## License

MIT — see [LICENSE](LICENSE).

Not affiliated with Higgsfield or Nous Research. "Hermes Agent" and "Higgsfield" belong to
their respective owners.
