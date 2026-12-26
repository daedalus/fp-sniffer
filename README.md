# FP Sniffer

I, Darío Clavijo can only take credit for prompting several LLMs to make this piece of work.

Shows which scripts on a page are fingerprinting your browser, and how.
It only observes: pages still get real values, and nothing leaves the browser.

## Install

Chrome, Edge, Brave (123+): open `chrome://extensions`, turn on Developer mode,
choose **Load unpacked**, and pick this folder.

Firefox (128+): open `about:debugging#/runtime/this-firefox`, choose
**Load Temporary Add-on**, and pick `manifest.json`. It is removed when Firefox closes.
If needed, grant site access under the extension's Permissions tab.

Reload tabs that were already open.

## Use

The badge counts scripts scoring 60 or more. Click the icon for scores,
techniques and raw API counts. Export JSON saves the current tab's report.

| Score | Label |
|---|---|
| 60-100 | Likely fingerprinting |
| 30-59 | Suspicious |
| 0-29 | Low |

Weights are hand-tuned heuristics in `score.js`. Bot and fraud checks use the
same techniques, so a high score shows what a script did, not why.

## Files

- `hook.js`: wraps the APIs in the page's JS world and attributes calls via stack traces
- `bridge.js`: relays reports to the extension over a per-frame random channel
- `background.js`: per-tab state in `storage.session` (memory only), and the badge
- `score.js`: scoring rules
- `popup.*`: the report
- `test/`: unit tests, run with `node --test` (no dependencies)

## Limits

- Web Workers are not hooked, so fingerprinting done entirely in one is missed.
- Server-side fingerprinting (TLS/JA4, HTTP header order, IP) is invisible here.
- A page can detect the hooks, or grab clean APIs from a fresh iframe.
- `document.open()` after load can cut reporting for that frame.
- Script attribution stops at 300 calls per API per frame; later calls are
  credited to the last script identified.

## License

MIT, see `LICENSE`.
