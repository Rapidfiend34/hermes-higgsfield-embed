from __future__ import annotations

import importlib.util
import json
import re
import sys
from pathlib import Path

import pytest

MODULE_PATH = Path(__file__).resolve().parents[1] / "dashboard" / "plugin_api.py"
spec = importlib.util.spec_from_file_location("higgsfield_plugin_api", MODULE_PATH)
assert spec and spec.loader
plugin_api = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = plugin_api
spec.loader.exec_module(plugin_api)


class FakeTool:
    def __init__(self, name: str):
        self.name = name

    def model_dump(self, mode: str = "json") -> dict:
        return {
            "name": self.name,
            "title": self.name.replace("_", " ").title(),
            "description": f"Schema for {self.name}",
            "inputSchema": {"type": "object", "properties": {"value": {"type": "string"}}},
        }


class FakeServer:
    def __init__(self):
        self._tools = [
            FakeTool("balance"),
            FakeTool("list_workspaces"),
            FakeTool("models_explore"),
            FakeTool("generate_image"),
            FakeTool("upscale_image"),
            FakeTool("sandbox_exec"),
        ]


class FakeRuntime:
    def __init__(self):
        self._servers: dict[str, FakeServer] = {}
        self.calls: list[tuple[str, dict]] = []

    def _load_mcp_config(self) -> dict:
        return {"higgsfield": {"url": "https://example.invalid/mcp", "enabled": True}}

    def register_mcp_servers(self, servers: dict) -> list[str]:
        self._servers["higgsfield"] = FakeServer()
        return [tool.name for tool in self._servers["higgsfield"]._tools]

    def _make_tool_handler(self, server_name: str, tool_name: str, timeout: int):
        def handler(arguments: dict) -> str:
            self.calls.append((tool_name, arguments))
            if tool_name == "balance":
                data = {"credits": 42.5, "subscription_plan_type": "plus"}
            elif tool_name == "list_workspaces":
                data = {"workspaces": [{"id": "ws-1", "type": "private"}]}
            elif tool_name == "models_explore":
                data = {"items": [{"id": "model-1"}], "received": arguments}
            elif tool_name == "generate_image":
                data = {"jobs": [{"id": "job-1", "status": "queued"}], "received": arguments}
            elif tool_name == "show_characters":
                data = {"items": [{"id": "soul-1", "name": "Ana", "image_url": "https://example.invalid/ana.png"}]}
            elif tool_name == "media_upload":
                data = {"id": "upload-1", "url": "https://example.invalid/upload-1.png", "received": arguments}
            else:
                data = {"ok": True, "received": arguments}
            return json.dumps({"result": "human text", "structuredContent": data})

        return handler


@pytest.fixture(autouse=True)
def fake_runtime(monkeypatch: pytest.MonkeyPatch):
    runtime = FakeRuntime()
    monkeypatch.setattr(plugin_api, "_MCP_RUNTIME", runtime)
    plugin_api.gateway.reset()
    yield runtime
    plugin_api.gateway.reset()


def test_status_and_overview_use_hermes_mcp(fake_runtime: FakeRuntime):
    assert plugin_api.status() == {
        "connected": True,
        "server": "higgsfield",
        "credits": 42.5,
        "plan": "plus",
    }

    result = plugin_api.overview()

    assert result["balance"]["credits"] == 42.5
    assert result["workspaces"][0]["id"] == "ws-1"
    assert [name for name, _ in fake_runtime.calls].count("balance") == 2


def test_models_forward_filters(fake_runtime: FakeRuntime):
    result = plugin_api.models(kind="video", query="portrait", after="20", limit=12)

    assert result["data"]["items"] == [{"id": "model-1"}]
    assert result["data"]["received"] == {
        "action": "search",
        "type": "video",
        "query": "portrait",
        "after": "20",
        "limit": 12,
    }


def test_souls_forward_to_higgsfield(fake_runtime: FakeRuntime):
    result = plugin_api.souls()
    assert result["data"]["items"][0]["id"] == "soul-1"
    assert fake_runtime.calls[-1][0] == "show_characters"


def test_upload_image_forwards_base64(fake_runtime: FakeRuntime):
    result = plugin_api.upload_image(
        plugin_api.ImageUploadRequest(
            filename="reference.png",
            content_type="image/png",
            data="data:image/png;base64,aGVsbG8=",
        )
    )
    assert result["data"]["id"] == "upload-1"
    assert fake_runtime.calls[-1] == (
        "media_upload",
        {"filename": "reference.png", "content_type": "image/png", "data": "aGVsbG8="},
    )


def test_generation_preflight_adds_get_cost(fake_runtime: FakeRuntime):
    request = plugin_api.GenerationRequest(
        kind="image",
        params={"model": "nano_banana_2", "prompt": "editorial portrait"},
        preflight=True,
    )

    result = plugin_api.generate(request)

    assert result["data"]["jobs"][0]["id"] == "job-1"
    assert fake_runtime.calls[-1] == (
        "generate_image",
        {
            "params": {
                "model": "nano_banana_2",
                "prompt": "editorial portrait",
                "get_cost": True,
            }
        },
    )


def test_capabilities_exclude_dangerous_unlisted_tools():
    names = {item["name"] for item in plugin_api.capabilities()["items"]}

    assert "generate_image" in names
    assert "upscale_image" in names
    assert "sandbox_exec" not in names


def test_creative_tool_allowlist(fake_runtime: FakeRuntime):
    result = plugin_api.invoke_tool(
        "upscale_image",
        plugin_api.ToolRequest(arguments={"media_id": "media-1"}),
    )
    assert result["data"]["ok"] is True

    with pytest.raises(plugin_api.HTTPException, match="not allowed"):
        plugin_api.invoke_tool("sandbox_exec", plugin_api.ToolRequest(arguments={}))


def test_parse_result_supports_text_json_and_errors():
    parsed = plugin_api._parse_result(json.dumps({"result": '{"items":[1,2]}'}))
    assert parsed == {"data": {"items": [1, 2]}, "text": '{"items":[1,2]}'}

    # OAuth wording is routed to the re-authorization path, not a plain failure.
    with pytest.raises(plugin_api.MCPAuthRequired, match="expired"):
        plugin_api._parse_result(json.dumps({"error": "OAuth expired"}))

    with pytest.raises(plugin_api.MCPCallFailed, match="rate limit"):
        plugin_api._parse_result(json.dumps({"error": "rate limit reached"}))


def test_auth_signals_cover_expired_grant_and_parked_server():
    assert plugin_api._auth_failure_reason(
        "MCP OAuth requires browser authorization but no interactive session is available"
    ) == "auth"
    # A parked/down transport is reported separately: the grant may still be
    # valid, so the UI must offer a re-probe rather than claim it expired.
    assert plugin_api._auth_failure_reason(
        "MCP server 'higgsfield' is unreachable after 5 consecutive failures."
    ) == "transport"
    assert plugin_api._auth_failure_reason(
        "MCP server 'higgsfield' transport is down; reconnect requested."
    ) == "transport"
    assert plugin_api._auth_failure_reason("model returned an empty response") is None
    assert not plugin_api._looks_like_auth_problem("model returned an empty response")


def test_auth_required_error_is_503_with_reconnect_contract():
    exc = plugin_api._auth_required_error("token expired")

    # 401 would be read by the dashboard fetch layer as an expired *dashboard*
    # session and could bounce the user to /login.
    assert exc.status_code == 503
    assert exc.detail["code"] == "mcp_auth_required"
    assert exc.detail["server"] == "higgsfield"
    assert exc.detail["auth_start_url"] == "/api/mcp/servers/higgsfield/auth"
    assert exc.detail["reason"] == "auth"
    assert plugin_api._auth_required_error(
        "transport is down"
    ).detail["reason"] == "transport"


def test_chromium_bridge_was_removed():
    source = MODULE_PATH.read_text()

    assert "subprocess" not in source
    assert "captureScreenshot" not in source
    assert "remote-debugging-port" not in source


def test_stylesheet_uses_host_color_tokens():
    """The dashboard palette lives on ``--color-*`` (Tailwind v4 @theme inline).

    The bare ``--foreground`` is deliberately alpha-0 in the host theme
    ("in LENS_0, ``--foreground`` itself has alpha 0") and ``--muted-foreground``
    / ``--card`` / ``--border`` are not defined at all, so using the unprefixed
    names renders text invisible or wrongly inherited.
    """
    css = (MODULE_PATH.parent / "dist" / "style.css").read_text()

    for token in (
        "foreground",
        "muted-foreground",
        "card",
        "border",
        "secondary",
        "muted",
        "destructive",
        "ring",
        "input",
    ):
        assert f"var(--{token})" not in css, f"unprefixed --{token} is not a host token"
        assert f"var(--{token}," not in css, f"unprefixed --{token} is not a host token"


def test_stylesheet_colors_follow_the_active_theme():
    """Panel colors must come from theme tokens, not fixed literals.

    The dashboard repaints by rewriting ``--background-base`` /
    ``--midground-base``, so any hardcoded slate/amber survives a theme switch
    and can end up invisible — lime text on a light theme, for instance.
    """
    css = (MODULE_PATH.parent / "dist" / "style.css").read_text()

    for literal in ("#e5e7eb", "#0b0d10", "#05070a", "#f59e0b"):
        assert literal not in css, f"{literal} does not follow the theme"

    # The lime accent stays, but only as decoration or over its own dark ink —
    # never as a text color over a theme-controlled surface.
    # Match the declaration, not the tail of ``border-color``.
    assert not re.search(r"(?<![-\w])color:\s*var\(--hf-accent\)", css)
    assert "--hf-accent-ink" in css
