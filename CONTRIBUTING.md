# Contributing to LarpBrowser

Open source under the MIT License (see `LICENSE`). Pull requests welcome.

## Dev setup

```bash
git clone https://github.com/renaldasscript/LarpBrowser.git
cd LarpBrowser
npm install
npm start          # run it
npm run dist:linux # .deb + AppImage into dist/
npm run dist:win   # Windows installer (run on Windows)
```

## Where things live

| What | Where |
| --- | --- |
| Window, splash, sessions, proxy, blocker, shortcuts | `src/main.js` |
| Preload bridge (`window.larp`) | `src/preload.js` |
| Splash/loading screen | `src/ui/splash.html` + `assets/logo.gif` |
| Browser UI (tabs, settings, sign-in, customizer) | `src/ui/index.html`, `style.css`, `renderer.js` |
| Terminal installers (ASCII logo included) | `install.sh`, `install.ps1`, `install.bat` |
| Reusable ASCII logo | `scripts/ascii-logo.txt` |

Please keep the UI framework-free (vanilla HTML/CSS/JS in `src/ui/`) and keep
custom-CSS/JS features opt-in. Run `node --check` on every JS file you touch.
