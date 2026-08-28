"""Native Higgsfield application backend for Hermes Dashboard.

The dashboard talks to Higgsfield through Hermes' configured MCP connection.
OAuth credentials stay in Hermes' token store; this plugin never reads or
copies them. Only an explicit allow-list of creative tools is exposed.
"""
from __future__ import annotations

import json
import base64
import threading
from typing import Any, Literal, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

try:
    from tools import mcp_tool as _MCP_RUNTIME
except ImportError:  # Unit tests and standalone inspection.
    _MCP_RUNTIME = None


router = APIRouter()
SERVER_NAME = "higgsfield"

GENERATION_TOOLS = {
    "image": "generate_image",
    "video": "generate_video",
    "audio": "generate_audio",
    "3d": "generate_3d",
}

READ_TOOLS = {
    "balance",
    "list_workspaces",
    "models_explore",
    "presets_show",
    "show_generations",
    "show_marketing_studio_generations",
    "show_medias",
    "job_status",
    "reveal_generation",
    "show_generation_by_ids",
    "show_reference_elements",
    "show_characters",
    "media_upload",
    "animation_actions",
    "apps_search",
}

CREATIVE_TOOLS = {
    "generate_image",
    "generate_video",
    "generate_audio",
    "generate_3d",
    "media_import_url",
    "remove_background",
    "outpaint_image",
    "upscale_image",
    "upscale_video",
    "reframe",
    "motion_control",
    "voice_change",
    "dubbing",
    "virality_predictor",
}

PUBLIC_TOOLS = READ_TOOLS | CREATIVE_TOOLS
TOOL_TIMEOUTS = {
    "generate_image": 120,
    "generate_video": 120,
    "generate_audio": 120,
    "generate_3d": 120,
    "dubbing": 120,
    "motion_control": 120,
}


class MCPUnavailable(RuntimeError):
    """Hermes MCP runtime or configured Higgsfield server is unavailable."""


class MCPCallFailed(RuntimeError):
    """Higgsfield MCP returned an application or transport error."""


class MCPAuthRequired(RuntimeError):
    """Higgsfield MCP rejected the call because OAuth must be (re)authorized."""


# Substrings Hermes emits when the MCP OAuth grant is missing or expired.
_AUTH_SIGNALS = (
    "browser authorization",
    "hermes mcp login",
    "oauth",
    "unauthorized",
    "invalid_grant",
    "token expired",
    "401",
    "403",
)

# Substrings for a transport that is down or a circuit breaker that parked the
# server. An expired grant is the usual cause, but a genuinely transient
# outage looks identical from here — so the UI must not claim the login died
# until a re-probe has actually failed.
_TRANSPORT_SIGNALS = (
    "is unreachable after",
    "is not connected",
    "could not connect",
    "transport is down",
    "reconnect requested",
)


def _auth_failure_reason(message: str) -> Optional[str]:
    """Return ``"auth"``, ``"transport"``, or ``None`` for an error message."""
    text = str(message or "").lower()
    if any(signal in text for signal in _AUTH_SIGNALS):
        return "auth"
    if any(signal in text for signal in _TRANSPORT_SIGNALS):
        return "transport"
    return None


def _looks_like_auth_problem(message: str) -> bool:
    return _auth_failure_reason(message) is not None


class GenerationRequest(BaseModel):
    kind: Literal["image", "video", "audio", "3d"]
    params: dict[str, Any]
    preflight: bool = False


class ToolRequest(BaseModel):
    arguments: dict[str, Any] = Field(default_factory=dict)


class ImageUploadRequest(BaseModel):
    filename: str = "reference-image.png"
    content_type: str = "image/png"
    data: str


def _parse_result(raw: str) -> dict[str, Any]:
    try:
        envelope = json.loads(raw)
    except (TypeError, json.JSONDecodeError) as exc:
        raise MCPCallFailed("Hermes returned an invalid MCP response") from exc

    error = envelope.get("error")
    if error:
        if _looks_like_auth_problem(error):
            raise MCPAuthRequired(str(error))
        raise MCPCallFailed(str(error))

    text = envelope.get("result")
    structured = envelope.get("structuredContent")
    if structured is not None:
        data = structured
    elif isinstance(text, (dict, list, int, float, bool)) or text is None:
        data = text
    elif isinstance(text, str):
        try:
            data = json.loads(text)
        except json.JSONDecodeError:
            data = None
    else:
        data = None
    return {"data": data, "text": text if isinstance(text, str) else ""}


class HiggsfieldGateway:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._ready = False
        self._handlers: dict[str, Any] = {}
        self._schemas: dict[str, dict[str, Any]] = {}

    def reset(self) -> None:
        with self._lock:
            self._ready = False
            self._handlers.clear()
            self._schemas.clear()

    def _ensure_ready(self) -> None:
        global _MCP_RUNTIME
        with self._lock:
            if self._ready:
                return
            if _MCP_RUNTIME is None:
                raise MCPUnavailable("Hermes MCP runtime is not available")
            servers = _MCP_RUNTIME._load_mcp_config()
            config = servers.get(SERVER_NAME)
            if not isinstance(config, dict) or not config.get("enabled", True):
                raise MCPUnavailable("Higgsfield MCP is not configured and enabled in Hermes")

            _MCP_RUNTIME.register_mcp_servers({SERVER_NAME: config})
            server = _MCP_RUNTIME._servers.get(SERVER_NAME)
            if server is None:
                raise MCPUnavailable("Hermes could not connect to Higgsfield MCP")

            self._schemas = {
                item.name: item.model_dump(mode="json")
                for item in getattr(server, "_tools", [])
                if item.name in PUBLIC_TOOLS
            }
            self._ready = True

    def call(self, tool_name: str, arguments: Optional[dict[str, Any]] = None) -> dict[str, Any]:
        if tool_name not in PUBLIC_TOOLS:
            raise ValueError(f"Tool is not exposed by this application: {tool_name}")
        self._ensure_ready()
        with self._lock:
            handler = self._handlers.get(tool_name)
            if handler is None:
                timeout = TOOL_TIMEOUTS.get(tool_name, 45)
                handler = _MCP_RUNTIME._make_tool_handler(SERVER_NAME, tool_name, timeout)
                self._handlers[tool_name] = handler
        return _parse_result(handler(arguments or {}))

    def capabilities(self) -> list[dict[str, Any]]:
        self._ensure_ready()
        return [
            {
                "name": name,
                "title": schema.get("title") or name.replace("_", " ").title(),
                "description": schema.get("description", ""),
                "input_schema": schema.get("inputSchema") or {},
                "read_only": name in READ_TOOLS,
            }
            for name, schema in sorted(self._schemas.items())
        ]


gateway = HiggsfieldGateway()


def _call(tool_name: str, arguments: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    try:
        return gateway.call(tool_name, arguments)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except MCPAuthRequired as exc:
        gateway.reset()
        raise _auth_required_error(str(exc)) from exc
    except MCPUnavailable as exc:
        gateway.reset()
        if _looks_like_auth_problem(exc):
            raise _auth_required_error(str(exc)) from exc
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except MCPCallFailed as exc:
        if _looks_like_auth_problem(exc):
            gateway.reset()
            raise _auth_required_error(str(exc)) from exc
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except Exception as exc:
        gateway.reset()
        if _looks_like_auth_problem(exc):
            raise _auth_required_error(str(exc)) from exc
        raise HTTPException(status_code=502, detail=f"Higgsfield MCP call failed: {exc}") from exc


def _auth_required_error(message: str) -> HTTPException:
    """Structured error the dashboard tab can turn into a "reconnect" button.

    The re-authorization itself runs through the dashboard's own MCP OAuth
    routes (``/api/mcp/servers/{name}/auth``), so this plugin never handles
    tokens; it only tells the UI which flow to start.
    """
    # 503, not 401: the dashboard's fetch layer treats a 401 as an expired
    # *dashboard* session and may force a reload/login redirect. This failure
    # is about the Higgsfield grant, not the user's dashboard session.
    return HTTPException(
        status_code=503,
        detail={
            "code": "mcp_auth_required",
            "server": SERVER_NAME,
            "reason": _auth_failure_reason(message) or "auth",
            "message": message,
            "auth_start_url": f"/api/mcp/servers/{SERVER_NAME}/auth",
        },
    )


def _clear_circuit_breaker() -> None:
    """Drop the parked-server state so the next call probes the transport.

    After a successful re-authorization the breaker would otherwise keep
    returning "unreachable after N consecutive failures" for the rest of its
    cooldown, making a good login look like a failed one.
    """
    if _MCP_RUNTIME is None:
        return
    reset = getattr(_MCP_RUNTIME, "_reset_server_error", None)
    if callable(reset):
        reset(SERVER_NAME)


@router.post("/reconnect")
def reconnect() -> dict[str, Any]:
    """Re-probe Higgsfield after the user completed (or may not need) OAuth.

    Returns ``{"connected": true}`` when the existing grant still works — the
    common case where only the circuit breaker was tripped — and the same 401
    contract as every other route when a browser authorization is required.
    """
    _clear_circuit_breaker()
    gateway.reset()
    balance = _call("balance")
    payload = balance.get("data") or {}
    return {
        "connected": True,
        "server": SERVER_NAME,
        "credits": payload.get("credits"),
        "plan": payload.get("subscription_plan_type"),
    }


@router.get("/status")
def status() -> dict[str, Any]:
    balance = _call("balance")
    payload = balance.get("data") or {}
    return {
        "connected": True,
        "server": SERVER_NAME,
        "credits": payload.get("credits"),
        "plan": payload.get("subscription_plan_type"),
    }


@router.get("/overview")
def overview() -> dict[str, Any]:
    balance = _call("balance")
    workspaces = _call("list_workspaces")
    return {
        "balance": balance.get("data") or {},
        "workspaces": (workspaces.get("data") or {}).get("workspaces", []),
    }


@router.get("/capabilities")
def capabilities() -> dict[str, Any]:
    try:
        return {"items": gateway.capabilities()}
    except (MCPUnavailable, MCPCallFailed) as exc:
        gateway.reset()
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/models")
def models(
    kind: Literal["image", "video", "audio", "3d"] = "image",
    query: Optional[str] = None,
    after: Optional[str] = None,
    limit: int = Query(default=50, ge=1, le=100),
) -> dict[str, Any]:
    arguments: dict[str, Any] = {
        "action": "search" if query else "list",
        "type": kind,
        "limit": limit,
    }
    if query:
        arguments["query"] = query
    if after:
        arguments["after"] = after
    return _call("models_explore", arguments)


@router.get("/souls")
def souls() -> dict[str, Any]:
    """Return user's reusable Soul/character references with preview metadata."""
    return _call("show_characters")


@router.post("/upload")
def upload_image(request: ImageUploadRequest) -> dict[str, Any]:
    """Upload a browser-selected reference image through Higgsfield MCP."""
    encoded = request.data.split(",", 1)[-1]
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (ValueError, base64.binascii.Error) as exc:
        raise HTTPException(status_code=400, detail="La imagen adjunta no es base64 válida") from exc
    if not raw:
        raise HTTPException(status_code=400, detail="La imagen adjunta está vacía")
    if len(raw) > 15 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="La imagen adjunta supera 15 MB")

    # Higgsfield MCP versions have used both `data`/`content_type` and
    # `base64`/`mime_type`. Try the canonical payload first; fallback keeps
    # this plugin compatible with older server deployments.
    candidates = [
        {"filename": request.filename, "content_type": request.content_type, "data": encoded},
        {"file_name": request.filename, "mime_type": request.content_type, "base64": encoded},
    ]
    last_error: Exception | None = None
    for arguments in candidates:
        try:
            return _call("media_upload", arguments)
        except HTTPException as exc:
            last_error = exc
    assert last_error is not None
    raise last_error


@router.get("/generations")
def generations(
    kind: Literal["image", "video", "audio", "3d"] = "image",
    cursor: Optional[str] = None,
    size: int = Query(default=24, ge=1, le=100),
) -> dict[str, Any]:
    arguments: dict[str, Any] = {"type": kind, "size": size}
    if cursor:
        arguments["cursor"] = cursor
    return _call("show_generations", arguments)


@router.get("/medias")
def medias(
    kind: Literal["image", "video", "audio"] = "image",
    cursor: Optional[float] = None,
    size: int = Query(default=24, ge=1, le=100),
) -> dict[str, Any]:
    arguments: dict[str, Any] = {"type": kind, "size": size}
    if cursor is not None:
        arguments["cursor"] = cursor
    return _call("show_medias", arguments)


@router.get("/presets")
def presets() -> dict[str, Any]:
    return _call("presets_show")


@router.post("/generate")
def generate(request: GenerationRequest) -> dict[str, Any]:
    tool_name = GENERATION_TOOLS[request.kind]
    params = dict(request.params)
    if request.preflight:
        params["get_cost"] = True
    return _call(tool_name, {"params": params})


@router.get("/jobs/{job_id}")
def job(job_id: str, sync: bool = False) -> dict[str, Any]:
    return _call("job_status", {"jobId": job_id, "sync": sync})


@router.post("/tools/{tool_name}")
def invoke_tool(tool_name: str, request: ToolRequest) -> dict[str, Any]:
    if tool_name not in CREATIVE_TOOLS:
        raise HTTPException(status_code=400, detail=f"Creative tool is not allowed: {tool_name}")
    return _call(tool_name, request.arguments)
