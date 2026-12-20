# Browser tests

Two headless-Chrome regression scripts that drive the real page over the
Chrome DevTools Protocol (`WebSocket`, `fetch`) — they need **Node.js 22 or
newer** and a Chrome/Chromium install. No npm packages are required.

- `ui_test.mjs` — 26 checks on the served app: compressed data loading, Quit
  button visibility, default playback (loop off, ×5, full autoplay), loop
  window, speed chips, keyboard/timeline controls, hover tooltip, station panel
  and chart, Escape handling, legend swap, event tab switching.
- `quit_test.mjs` — the two-step Quit flow against `scripts/serve.py` (confirm
  dialog, Cancel, Stop server → "Application closed", server port closes), or
  that the Quit button is hidden on a plain static server.

## Run locally

1. Start the app for the UI test (leave it running):

   ```powershell
   uv run python scripts/serve.py --port 8123 --no-browser
   ```

2. Start a headless Chrome with remote debugging on port 9333:

   ```powershell
   # Windows
   & "C:\Program Files\Google\Chrome\Application\chrome.exe" --headless=new `
     --remote-debugging-port=9333 --user-data-dir="$env:TEMP\jinm-chrome" `
     --no-first-run --disable-gpu --window-size=1440,900 about:blank
   ```

   On macOS/Linux use the equivalent `google-chrome` / `chromium` binary and a
   profile directory under `/tmp`.

3. Run the tests:

   ```powershell
   node tests/ui_test.mjs          # expects the app on http://127.0.0.1:8123
   node tests/quit_test.mjs serve  # stops the serve.py instance; screenshots -> tests/screenshots/
   ```

4. Static-server case (Quit hidden). Start a plain server on 8124, run the
   static variant, then stop that server:

   ```powershell
   uv run python -m http.server 8124 -d web --bind 127.0.0.1   # separate terminal
   node tests/quit_test.mjs static
   ```

Environment overrides: `BASE_URL` (default `http://127.0.0.1:8123` for UI and
serve mode, `http://127.0.0.1:8124` for static mode) and `CDP_PORT` (default
`9333`). Both scripts exit non-zero if any check fails. Screenshots land in
`tests/screenshots/` (git-ignored).

CI (`.github/workflows/ci.yml`) does not run these browser tests; it runs
`ruff`, the Node syntax check and `scripts/check_data.py`.
