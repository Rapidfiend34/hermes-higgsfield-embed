#!/usr/bin/env bash
# Install (or remove) the higgsfield-embed tab in the Hermes Dashboard.
#
#   ./install.sh              install and enable
#   ./install.sh --link       symlink instead of copy, for development
#   ./install.sh --uninstall  disable and remove
#
# Nothing here touches credentials: the plugin reaches Higgsfield through the
# MCP connection Hermes already owns.
set -euo pipefail

PLUGIN_NAME="higgsfield-embed"
HERMES_HOME="${HERMES_HOME:-$HOME/.hermes}"
PLUGIN_DIR="$HERMES_HOME/plugins/$PLUGIN_NAME"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/plugin"
MODE="install"

for arg in "$@"; do
  case "$arg" in
    --link) MODE="link" ;;
    --uninstall) MODE="uninstall" ;;
    -h|--help) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

say()  { printf '  %s\n' "$*"; }
ok()   { printf '  \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
die()  { printf '  \033[31m✗\033[0m %s\n' "$*" >&2; exit 1; }

command -v hermes >/dev/null 2>&1 || die "hermes not found in PATH. Install Hermes Agent first."
[ -d "$HERMES_HOME" ] || die "$HERMES_HOME does not exist. Run hermes once to create it."

restart_dashboard() {
  if systemctl --user list-unit-files 2>/dev/null | grep -q '^hermes-dashboard\.service'; then
    systemctl --user restart hermes-dashboard.service && ok "dashboard restarted"
  else
    warn "no hermes-dashboard.service found — restart your dashboard by hand"
  fi
}

if [ "$MODE" = "uninstall" ]; then
  hermes plugins disable "$PLUGIN_NAME" >/dev/null 2>&1 && ok "plugin disabled" || warn "plugin was not enabled"
  if [ -e "$PLUGIN_DIR" ] || [ -L "$PLUGIN_DIR" ]; then
    rm -rf "$PLUGIN_DIR"
    ok "removed $PLUGIN_DIR"
  else
    warn "nothing to remove at $PLUGIN_DIR"
  fi
  restart_dashboard
  exit 0
fi

[ -f "$SRC_DIR/plugin.yaml" ] || die "plugin/ not found next to this script — run it from the cloned repo."

# An existing install is backed up rather than clobbered: a previous version
# may carry local edits worth keeping.
if [ -e "$PLUGIN_DIR" ] || [ -L "$PLUGIN_DIR" ]; then
  BACKUP="$PLUGIN_DIR.backup-$(date +%Y%m%d%H%M%S)"
  mv "$PLUGIN_DIR" "$BACKUP"
  warn "existing install moved to $BACKUP"
fi

mkdir -p "$HERMES_HOME/plugins"
if [ "$MODE" = "link" ]; then
  ln -s "$SRC_DIR" "$PLUGIN_DIR"
  ok "linked $PLUGIN_DIR -> $SRC_DIR"
else
  cp -a "$SRC_DIR" "$PLUGIN_DIR"
  ok "installed to $PLUGIN_DIR"
fi

hermes plugins enable "$PLUGIN_NAME" >/dev/null && ok "plugin enabled"

# The tab renders whatever the MCP server exposes, so a missing or disabled
# higgsfield server is the usual reason for an empty panel.
if hermes mcp list 2>/dev/null | grep -q '^\s*higgsfield'; then
  ok "higgsfield MCP server is configured"
else
  warn "no 'higgsfield' MCP server configured yet — add it with:"
  say  "    hermes mcp add higgsfield https://mcp.higgsfield.ai/mcp --auth oauth"
  say  "    hermes mcp login higgsfield"
fi

restart_dashboard
echo
ok "done — open the Higgsfield tab in your dashboard"
