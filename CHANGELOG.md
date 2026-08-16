# Changelog

## 0.3.0 - 2026-08-17

- Fix Frigate proxy authentication by requesting a short-lived Home Assistant `auth/sign_path` URL before opening the WebSocket.
- Add automatic fallback from the modern Frigate go2rtc proxy to the legacy MSE WebSocket proxy.
- Add `media=microphone` to signaling URLs so go2rtc negotiates an audio-only microphone uplink.
- Match go2rtc's browser WebRTC client with public STUN servers for more robust ICE negotiation.
- Improve proxy/WebSocket error messages and redact `authSig` values from debug logs.
- Add `signed_path_expires` configuration (default 60 seconds).
- Add regression validation for the signed Frigate proxy URL construction.

## 0.2.0 - 2026-08-17

- Redesign the UI to closely follow the classic Mushroom Legacy card structure: rounded full card, square icon tile, primary label and secondary state.
- Add `layout: horizontal` and `layout: vertical`.
- Add `show_state`, `active_icon`, customizable state labels, `icon_color` and `active_color`.
- Change the default presentation from a pill/chip to a full Mushroom-style card.
- Keep icon-only and compact configurations available.
- Expand README with emoji-led documentation and layout examples.

## 0.1.1 - 2026-08-16

- Fix relative `ws_url` values using `https://` instead of `wss://`.
- Add `frigate_proxy: true` for the official Home Assistant Frigate integration proxy.
- Add optional `frigate_instance_id`.

## 0.1.0 - 2026-08-16

- Initial public prototype.
- Audio-only go2rtc WebRTC PTT using `/api/ws` signaling.
- Hold/release pointer and keyboard interaction.
- Theme-aware UI.
- Warm-session timeout for faster repeated talk bursts.
- HACS metadata and validation workflow.
