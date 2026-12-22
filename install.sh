#!/usr/bin/env bash
# LarpBrowser installer — Linux (any distro: Debian/Ubuntu/Mint, Fedora/RHEL, Arch, openSUSE, Alpine).
#
# One-liner (PowerShell equivalent is install.ps1):
#   curl -fsSL https://raw.githubusercontent.com/renaldasscript/LarpBrowser/main/install.sh | bash
#
# Overrides: LARP_REPO=owner/repo  LARP_VERSION=latest|1.0.0  ./install.sh
set -uo pipefail

REPO="${LARP_REPO:-renaldasscript/LarpBrowser}"
VERSION="${LARP_VERSION:-latest}"

cat <<'ASCII'
                      -##:
                     -%++%-
                    +%+==+%=
                   *#==++=+*+
                 .*#==###*==#*
                .#*==#*  *#==##.
=++++++++++++++*%*=+#%++++%#**%#+++++++++++++++=
=%+===========*%+=+%*========================+%-
 :%+--+#+++++%#+=+%*+++++++++##**##++++*#=--+#:
  .#*-=#*   *#==*#:          -%+=+%+  .#*--*#.
   .#*--**:*#==##.            :%*==#+:#+--#*
     *#--*%#==#*               .#*==#@+-=#
      +#=-+%*#+                 .*#==*%+#=
       *%+-=%*                    %#==+@+
      =#*%+-=#+                  ***#+=+%-
     +#==*@*--#*               .#*--%%+=+*=
    *#==*#:**--*#.            :#+--#*-%*==#*
  .#*==#*   *#=-*#.          -%+-=#+  .#*==#*.
 :%*==+%+++++%#**%#+++++++++*%=-=%%++++*%+==*#.
=%*=+++++++++++++++++++++++#%=-=%#++++++++++=*%-
+*++++++++++++++##**#%+++*%#=-+#*+++++++++++++*=
                :#*-=#* .#*--*#.
                 .#*--*##+--#*
                   *#--+=-=*#
                    +#=--=%=
                     =%=+%-
                      -##:
ASCII
echo "downloading the dependencies..."
echo ""

SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then SUDO="sudo"; fi

# --- detect package manager -------------------------------------------------
MGR=""
for m in apt-get dnf yum pacman zypper apk; do
  if command -v "$m" >/dev/null 2>&1; then MGR="$m"; break; fi
done

have() { command -v "$1" >/dev/null 2>&1; }

install_prereqs() {
  # curl + git (+ node/npm for source builds). Best-effort per distro.
  case "$MGR" in
    apt-get)
      have curl || $SUDO apt-get update -qq
      $SUDO apt-get install -y -qq curl git ca-certificates || true
      ;;
    dnf|yum)
      $SUDO "$MGR" install -y -q curl git ca-certificates nodejs npm || true ;;
    pacman)
      $SUDO pacman -Sy --noconfirm --needed curl git ca-certificates nodejs npm || true ;;
    zypper)
      $SUDO zypper --non-interactive install curl git ca-certificates nodejs npm || true ;;
    apk)
      $SUDO apk add --no-cache curl git ca-certificates nodejs npm || true ;;
    *)
      echo "warning: no known package manager found — continuing with what is installed" ;;
  esac
}

ARCH_RAW="$(uname -m)"
case "$ARCH_RAW" in
  x86_64|amd64) ARCH_DEB="amd64"; ARCH_REL="x64" ;;
  aarch64|arm64) ARCH_DEB="arm64"; ARCH_REL="arm64" ;;
  *) echo "error: unsupported architecture: $ARCH_RAW" >&2; exit 1 ;;
esac

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
mkdir -p "$HOME/.local/bin" "$HOME/.local/share/applications"

ICON_FILE="$HOME/.local/share/icons/hicolor/512x512/apps/larpbrowser.png"
install_desktop_icon() {
  # $1 = local source file (optional); falls back to downloading the repo icon.
  mkdir -p "$(dirname "$ICON_FILE")"
  if [ -n "${1:-}" ] && [ -f "$1" ]; then
    cp "$1" "$ICON_FILE" 2>/dev/null || true
  elif have curl; then
    curl -fsSL "https://raw.githubusercontent.com/${REPO}/main/assets/icon.png" -o "$ICON_FILE" 2>/dev/null || true
  fi
  # Refresh the icon cache so Mint/the dock pick up the real logo immediately.
  if have gtk-update-icon-cache; then gtk-update-icon-cache -q "$HOME/.local/share/icons/hicolor" 2>/dev/null || true; fi
}
make_desktop_entry() {
  local exec_line="$1"
  local icon_line="larpbrowser"
  [ -f "$ICON_FILE" ] && icon_line="$ICON_FILE"
  cat > "$HOME/.local/share/applications/larpbrowser.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=LarpBrowser
Comment=LarpBrowser — lightweight customisable Chromium browser
Exec=$exec_line
Icon=$icon_line
Terminal=false
Categories=Network;WebBrowser;
StartupWMClass=larpbrowser
EOF
}

# --- try a published release first -----------------------------------------
RELEASE_OK=0
if have curl; then
  if [ "$VERSION" = "latest" ]; then
    API="https://api.github.com/repos/${REPO}/releases/latest"
  else
    API="https://api.github.com/repos/${REPO}/releases/tags/v${VERSION}"
  fi
  JSON="$(curl -fsSL "$API" 2>/dev/null || true)"
  if [ -n "$JSON" ]; then
    if [ "$MGR" = "apt-get" ]; then
      URL="$(printf '%s' "$JSON" | grep -oE 'https://[^"]+\.deb' | grep -E "(${ARCH_DEB}|${ARCH_REL})" | head -n1 || true)"
      if [ -n "$URL" ]; then
        echo "→ downloading $(basename "$URL")"
        if curl -fL --progress-bar -o "$TMP/larpbrowser.deb" "$URL" && $SUDO apt-get install -y "$TMP/larpbrowser.deb"; then
          RELEASE_OK=1
        fi
      fi
    fi
    if [ "$RELEASE_OK" -ne 1 ]; then
      URL="$(printf '%s' "$JSON" | grep -oE 'https://[^"]+\.AppImage' | head -n1 || true)"
      if [ -n "$URL" ]; then
        echo "→ downloading $(basename "$URL") (AppImage)"
        DEST="$HOME/.local/bin/LarpBrowser.AppImage"
        if curl -fL --progress-bar -o "$DEST" "$URL"; then
          chmod +x "$DEST"
          # AppImages need libfuse2, which Ubuntu 24.04+ and minimal/container
          # systems often lack. --appimage-extract-and-run works everywhere,
          # so use it when FUSE isn't present instead of failing to launch.
          RUNFLAGS=""
          if ! (ldconfig -p 2>/dev/null | grep -q 'libfuse\.so\.2'); then RUNFLAGS="--appimage-extract-and-run"; fi
          LAUNCH="$HOME/.local/bin/larpbrowser"
          cat > "$LAUNCH" <<EOF
#!/usr/bin/env bash
exec "$DEST" $RUNFLAGS "\$@"
EOF
          chmod +x "$LAUNCH"
          install_desktop_icon ""
          make_desktop_entry "$LAUNCH"
          RELEASE_OK=1
        fi
      fi
    fi
  fi
fi

# --- fallback: build from source --------------------------------------------
if [ "$RELEASE_OK" -ne 1 ]; then
  echo "→ no usable release asset found — building from source instead"
  install_prereqs
  have curl || { echo "error: curl is required" >&2; exit 1; }
  have git  || { echo "error: git is required (install it, then re-run)" >&2; exit 1; }
  have node || { echo "error: Node.js is required for the source build (install nodejs/npm, then re-run)" >&2; exit 1; }
  have npm  || { echo "error: npm is required for the source build" >&2; exit 1; }

  SRC="$HOME/.local/share/LarpBrowser"
  if [ -d "$SRC/.git" ]; then
    echo "→ updating $SRC"; git -C "$SRC" pull --ff-only
  else
    echo "→ cloning https://github.com/${REPO}.git"
    git clone --depth 1 "https://github.com/${REPO}.git" "$SRC"
  fi
  cd "$SRC"
  echo "→ downloading the dependencies... (npm install)"
  npm install
  cat > "$HOME/.local/bin/larpbrowser" <<EOF
#!/usr/bin/env bash
cd "$SRC" && exec npx electron .
EOF
  chmod +x "$HOME/.local/bin/larpbrowser"
  install_desktop_icon "$SRC/assets/icon.png"
  make_desktop_entry "$HOME/.local/bin/larpbrowser"
fi

echo ""
echo "✓ LarpBrowser installed."
echo "  Launch:  larpbrowser   (or find 'LarpBrowser' in your applications menu)"

# --- launch (best effort; a headless box just skips it) ----------------------
if command -v larpbrowser >/dev/null 2>&1; then
  (larpbrowser >/dev/null 2>&1 &) || true
elif [ -x "$HOME/.local/bin/larpbrowser" ]; then
  ("$HOME/.local/bin/larpbrowser" >/dev/null 2>&1 &) || true
fi
echo "  Debian/Ubuntu/Mint .deb installs launch as:  larpbrowser"
