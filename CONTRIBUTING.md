# Contributing

Issues and pull requests are welcome.

When reporting a compatibility problem, include:

- Home Assistant version
- Browser / Home Assistant Companion App version
- go2rtc version
- Source type (RTSP, ONVIF, Tapo, HomeKit, etc.)
- The relevant `medias` section from go2rtc Probe with credentials removed
- Whether go2rtc signaling is same-origin or reverse-proxied

Never post camera passwords, cloud credentials, API tokens, or private URLs in issues.

## Local development

There is no build step.

1. Copy `go2rtc-ptt-card.js` to `/config/www/`.
2. Register it as a Lovelace JavaScript module.
3. Hard-refresh the Home Assistant frontend after edits.
4. Use `debug: true` in the card configuration to log WebRTC signaling state.

Before opening a pull request, run:

```bash
node --check go2rtc-ptt-card.js
```
