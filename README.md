# LarpBrowser

A lightweight, privacy-focused, **super-customisable** Chromium browser for
**Windows and Linux (Mint / any distro)**. Electron (real Chromium) underneath,
a hand-built vanilla UI on top — no framework between you and the pixels.

Loading screen: the bundled animated logo (`assets/logo.gif`) in a splash
window on every launch. Replace it with any GIF URL in Settings.

## Install — one command

First replace `renaldasscript` below with your GitHub username (see
[Put it on GitHub](#put-it-on-github), step 1). After you cut a release tag,
the one-liners work as-is.

### Linux Mint / Ubuntu / any distro (bash)

```bash
curl -fsSL https://raw.githubusercontent.com/renaldasscript/LarpBrowser/main/install.sh | bash
```

Detects `apt` / `dnf` / `pacman` / `zypper` / `apk`, installs the `.deb` on
Debian-family systems (AppImage elsewhere), and falls back to building from
source if no release asset exists yet. The terminal shows the ASCII logo and
`downloading the dependencies...` while it works.

Overrides: `LARP_REPO=owner/repo LARP_VERSION=1.0.0 ./install.sh`

### Windows — PowerShell

```powershell
irm https://raw.githubusercontent.com/renaldasscript/LarpBrowser/main/install.ps1 | iex
```

Installs the NSIS setup from the latest release silently, or builds from
source (via winget-installed Git/Node) if no release exists yet. Same ASCII
logo banner first.

### Windows — CMD

```bat
curl -fsSL https://raw.githubusercontent.com/renaldasscript/LarpBrowser/main/install.bat -o %TEMP%\larp-install.bat && %TEMP%\larp-install.bat
```

Manual options: the `LarpBrowser-Setup-<version>.exe` from
[Releases](../../releases), `sudo apt install ./LarpBrowser-1.0.0.amd64.deb`,
or the AppImage (`chmod +x … && ./LarpBrowser-*.AppImage`; Mint 22 may need
`sudo apt install libfuse2t64`).

## Sign in with Google / Microsoft / GitHub / Apple

Click the avatar button (top right):

- **Continue with Google / Microsoft / GitHub / Apple** opens that provider's
  real sign-in page in a new tab — sign in there and those accounts work
  normally inside LarpBrowser (sites, YouTube, Gmail web, etc.).
- Save your display name/email to personalize the avatar and profile.

Honest limits: a Chrome profile (passwords, history, extensions) **cannot** be
imported — Chrome encrypts that data per-machine and Google blocks OAuth in
embedded webviews. Nobody can honestly offer that; signing in site-by-site
in the tabs above is the real equivalent.

## Super-customisable — edit anything

Settings (gear button, or `Ctrl+,`) — every change applies live and persists:

- **Appearance:** dark/light, accent, background, toolbar colour, text colour,
  corner radius, font size, font preset *or your own font stack*, density.
- **Layout:** bookmark bar, home/profile/shield buttons on or off.
- **Loading screen:** on/off, 0–5 s duration, **any GIF/PNG/JPG URL** as the
  splash (default: `assets/logo.gif`).
- **Search & home:** DuckDuckGo/Google/Bing/Brave/Startpage/custom URL, home page.
- **Custom CSS** injected into the browser UI, **custom JS** for the UI, and
  optional **page JS** run inside every website.
- **Full config as JSON:** view/edit it raw, **download `larpbrowser-config.json`**,
  **import** a config file, or reset everything to defaults.
- Everything also lives in plain files in this repo: CSS variables in
  `src/ui/style.css`, tracker list + shortcuts in `src/main.js`, defaults in
  `src/ui/renderer.js`.

## Privacy built in

- No telemetry — the app sends nothing anywhere by itself.
- Ad/tracker blocking (editable host list), HTTPS-first upgrading, WebRTC leak shield.
- Proxy routing: **System/VPN** (rides your WireGuard/OpenVPN OS tunnel) or a
  manual SOCKS5/HTTP proxy (e.g. Tor `socks5://127.0.0.1:9050`).
- Encrypted bookmark vault: AES-256-GCM, PBKDF2-SHA256 (250k rounds).
- One-click clear of cookies/cache/site data.

## Proton VPN (built in)

Proton VPN is built into the VPN Center as a real WireGuard tunnel:
**Create Proton account / Sign in** (opens Proton's official site — your
password never enters LarpBrowser; an optional account label can be saved),
**Get WireGuard config** (Proton dashboard downloads), then **Import Proton
.conf** here (optionally label the server), and **Connect to Proton** /
**Disconnect Proton** right in the panel. The toolbar pill shows `VPN` while
connected. WireGuard itself must be installed on the machine (the panel's
install-help button prints the exact command). Proton's Chrome extension
(`jplgfhpmjnbigmhklmmbgecoobifkmpa`) only remote-controls their desktop app
and can't run its MV3 service worker in Electron, so LarpBrowser tunnels via
your Proton WireGuard config directly instead. Tor mode needs no account.

## Chrome extensions

Click the **Extensions** pill in the toolbar (right next to the VPN pill):

- **Install straight from the Chrome Web Store:** browse
  `chromewebstore.google.com` like normal, open any extension's page, and click
  the official **Add to Chrome** button — LarpBrowser catches it and shows an
  install bar (confirm → downloads the official `.crx` → installs). Visiting a
  detail page also shows the bar on its own. Any `.crx` download that reaches
  the browser is intercepted and installed instead of landing in Downloads.
  (Pages can never install silently — the confirm bar is always required.)
  If Google replies *unavailable*, the extension was removed from the store
  or isn't offered in your region — the error says so plainly.
- Or paste a **Web Store page link** / direct `.crx` URL in the panel, or pick
  a local **`.crx` / unzipped-extension `.zip`** file.
- Installed extensions live in your profile's `extensions/` folder and load on
  every launch; **Remove** deletes their files, storage and background.

What actually runs:

- **Content scripts** — injected into matching tabs on reload, with real
  match-pattern matching (`<all_urls>`, `*://host/*`, `*.example.com`, …),
  `exclude_matches`, and injected `content_scripts` CSS.
- **Backgrounds** — MV2 `background.page` opens as a real hidden page; MV2
  `background.scripts` and classic MV3 `service_worker` run in a hidden window
  with an `importScripts` polyfill. `onInstalled` (install/update), `onMessage`
  and `onConnect` fire normally.
- **Popups & options** — the panel's **Popup** / **Options** buttons open the
  extension's real `popup.html` / options page in a window with the full shim;
  an extension without a popup fires `action.onClicked` instead.
- **Messaging** — `chrome.runtime.sendMessage` / `onMessage` (async responses
  supported) and long-lived `runtime.connect` ports route between content
  scripts, backgrounds and pages.
- **`chrome.storage`** — `local` / `sync` / `session` are shared across every
  context of an extension and persisted to disk (no more per-site localStorage).
- **`chrome.tabs`** — real `query` (with `url` pattern filtering), `create`,
  `get`, `sendMessage`, `remove`, `update`, plus `onUpdated` / `onRemoved` /
  `onActivated` events.
- **`chrome.action` / `browserAction`** — `setBadgeText` (badge shows in the
  panel list), `setTitle`, `openPopup`, `onClicked`.
- **`chrome.notifications`** — `create()` shows as a LarpBrowser toast.
- **`chrome.i18n`** — `_locales` messages with `$1` placeholders.
- **`chrome.runtime.getURL`** — resolves to the built-in `larp-ext://` scheme,
  so extension assets (icons, HTML, `web_accessible_resources`) load from disk.
- **`chrome.scripting.executeScript`** — real injection into the tab: `files`
  read from the extension directory, `func` + `args` serialized, results
  returned.
- **External messaging** — pages an extension whitelists in
  `externally_connectable` get `chrome.runtime.sendMessage` / `connect` /
  `onMessage`, and the extension gets `onMessageExternal` /
  `onConnectExternal` with a real `sender` (page URL, origin, tab). This is
  what account sign-in flows use.
- **`chrome.proxy`** — `settings.set` / `get` / `clear` / `onChange` really
  change the browser's proxy, so VPN-style extensions can route traffic
  (verified with Proton VPN: Connect → proxy applied, Disconnect → direct).

**Not available:** MV3 module-type (`"type": "module"`) service workers,
`chrome.debugger`, `chrome.webRequest`, `declarativeNetRequest`,
native messaging, and isolated-world content scripts (scripts run in the page
world). Only install extensions you trust — content scripts run with the page.

## VPN (WireGuard, built in)

- Import any WireGuard `.conf` in the VPN panel, or drop it into
  `<profile>/wireguard-presets/` and it appears as a built-in preset with
  one-click Connect (the Proton Netherlands/US configs show up as chips).
- Connect installs the tunnel through WireGuard for Windows (one UAC prompt);
  the browser follows the system tunnel in System VPN mode.
- Presets stay out of this repository on purpose: a `.conf` contains a private
  key. Yours live only on your machine.

## Lean process model

- **3 processes idle, not 4+** — on Windows the GPU merges into the main
  process (on Linux it keeps its own process, since a driver hang there would
  take the whole app down with it) and background services that only burn RAM
  (translate, media router, occlusion math, background networking) are
  switched off. Every Chromium browser runs helper processes by design —
  that's the sandbox — but LarpBrowser runs the smallest set that still
  renders and stays stable (`--single-process` was tested and crashes; this
  combo doesn't).
- **Boots anywhere** — if a launch dies before the window opens (root shell,
  WSL, container, odd GPU driver), the next launch detects it and retries
  with the sandbox disabled and the GPU isolated, then returns to normal mode
  once a boot succeeds.
- **Nothing outlives the window** — closing the app tears down every process;
  a 2-second force-exit guard makes sure a stuck child can never linger in
  Task Manager.
- **One instance** — launching again focuses the running window instead of
  doubling the process tree.
- **Standalone `.exe`** — `LarpBrowser-Setup-*.exe` installs with one click;
  `LarpBrowser-*-portable.exe` is a single self-contained file you can run
  from anywhere (it unpacks to temp on first run of each session — the
  installed version opens faster).

## VPN & onion routing (super OPSEC)

Click the **VPN pill** in the toolbar (shows `No VPN` / `VPN` / `Tor`):

- **Create a VPN account from the browser:** pick a provider (Mullvad, Proton
  VPN, NordVPN, Surfshark, ExpressVPN, CyberGhost, PIA, Windscribe, IVPN, Tor)
  in the VPN Center, then **Create account** / **Sign in** opens that
  provider's official page in a tab — your password is never entered into or
  stored by LarpBrowser (an optional account email/number *label* can be saved
  locally). Download a **WireGuard config** from the provider's account area
  (**WireGuard config** button links straight there) and import it in the VPN
  Center (name it, paste or pick the `.conf`, **Connect** — Windows shows a
  UAC prompt for `wg /installtunnelservice`, Linux uses `pkexec wg-quick`).
  Requires WireGuard installed on the machine. Multiple profiles can be saved.
- **Tor onion mode:** routes every tab through Tor (`socks5://127.0.0.1:9050`,
  3-relay onion routing). Websites and IP-logger links (e.g. Grabify) only see
  the Tor exit IP, DNS resolves through Tor, and the WebRTC shield blocks UDP
  leaks. The panel has **Start Tor automatically** (finds a `tor` binary on
  PATH — e.g. after `sudo apt install tor` on Mint — or a bundled one), a
  one-click **Copy Tor install command**, an official-download button, and a
  **Check my IP** readout plus IP/DNS leak-test links. If Tor/proxy isn't
  reachable, LarpBrowser probes it first and stays on Direct with a clear
  warning instead of breaking every page with `ERR_PROXY_CONNECTION_FAILED`;
  failed loads also get a branded error card with Retry / Turn-off-proxy.
- **System VPN mode:** follows whatever OS tunnel is up (WireGuard, OpenVPN…).
- **OPSEC mode** (one switch): Tor routing + tracker blocking + WebRTC shield +
  uniform Tor-Browser-style user-agent + Referer/forwarded-IP header stripping
  + optional clear-all-data-on-quit. Fingerprint signals still vary by hardware
  (GPU/canvas/fonts) — treat this as strong browser-level OPSEC, not a
  guarantee; for maximum anonymity use Tor Browser itself.
- Kill-switch note: in proxy/Tor modes, if the proxy dies, web traffic fails
  closed (no direct fallback) inside LarpBrowser.

## New-tab backgrounds

Settings → New-tab background: paste a URL or pick a local file. Images
(jpg/png/webp/gif — animated GIFs play) and videos (mp4/webm/mov — looped,
muted by default, toggle sound) fill the new-tab page behind the dashboard.
Local files are copied into your profile's `backgrounds/` folder, so they
survive restarts and updates. Clear returns to the default night scene.

## Updates

Updating replaces the old install — it does not leave side-by-side versions:
Windows silent-overwrite Setup install (or portable self-replace), Linux
`.deb` upgrade via apt, or AppImage self-replace. Your profile (settings,
bookmarks, extensions) is kept. On launch (and every 30 minutes / on window
focus) LarpBrowser checks GitHub
Releases. The **pill at the top right** always shows the real state:
`✓ Up to date` when current, or a pink `Old version — click to update` when a
newer release exists. Clicking it (or **Update now** in the banner) downloads
the right asset for your platform, installs it, closes LarpBrowser and
reopens the updated version (Windows: silent Setup install, or portable
self-replace; Linux: `.deb` via pkexec, or AppImage self-replace). **Later**
dismisses the banner for that version — the pill keeps showing the update is
pending. Manual re-check: Settings → Updates → Check for updates. (Versions
≤1.2.0 had a CSP bug blocking this check; update to 1.2.1+ manually once.)

## Develop

```bash
git clone https://github.com/renaldasscript/LarpBrowser.git
cd LarpBrowser
npm install
npm start
npm run dist:linux   # or dist:win on Windows
```

## Put it on GitHub

1. Replace `renaldasscript` with your GitHub username in: `package.json` (`homepage`,
   `repository.url`), `install.sh` (`REPO` default), `install.ps1`, `install.bat`,
   this README, and `CONTRIBUTING.md`.
2. Push:

```bash
git init
git add .
git commit -m "LarpBrowser: initial release"
gh repo create LarpBrowser --public --source=. --push
# or: git remote add origin git@github.com:renaldasscript/LarpBrowser.git && git push -u origin main
```

3. Cut a release — GitHub Actions builds the Windows `.exe`, Linux `.deb` and
   AppImage and attaches them to the release:

```bash
git tag v1.0.0
git push origin v1.0.0
```

Now the one-liners above install it on any machine.

## Layout

```
assets/logo.gif            loading-screen artwork (+ icon.png)
src/main.js                splash + main window, sessions, proxy, blocker, IPC
src/preload.js             window.larp bridge
src/ui/splash.html         loading screen (animated GIF + progress bar)
src/ui/index.html          browser chrome, sign-in modal, settings/customizer
src/ui/style.css           theme variables — the look lives here
src/ui/renderer.js         tabs, bookmarks/vault, profile, all customization
install.sh / install.ps1 / install.bat   one-command installers (ASCII logo banner)
scripts/ascii-logo.txt     the terminal ASCII logo, reusable
.github/workflows/release.yml            Windows + Linux release builds
```

## License

MIT — see `LICENSE`. The bundled `assets/logo.gif` is maintainer-requested
artwork; swap in your own before any commercial redistribution.
