# go2rtc PTT Card

![go2rtc PTT Card preview](docs/preview.svg)

A tiny **audio-only push-to-talk Lovelace card** for Home Assistant and [go2rtc](https://github.com/AlexxIT/go2rtc).

It opens a WebRTC session containing only the browser microphone and sends it to a go2rtc stream that exposes a two-way-audio/backchannel track. No camera video is rendered.

The default UI is intentionally inspired by the compact **Mushroom legacy chip** aesthetic, but Mushroom is **not** a dependency.

> Early release: v0.1.0. Test it on your own setup before relying on it for intercom/access-control workflows.

## Features

- Audio-only WebRTC: no hidden video player.
- Hold to talk, release to mute.
- Touch, mouse and keyboard support.
- Keeps the WebRTC session warm briefly after release for fast repeated PTT.
- Uses Home Assistant theme variables.
- Zero JavaScript dependencies and no build step.
- Works with any go2rtc source that exposes a working audio backchannel (Tapo, compatible RTSP/ONVIF cameras, doorbells, intercoms, etc.).

## Requirements

1. A go2rtc stream with a working backchannel/two-way-audio track.
2. Home Assistant must be opened in a **secure context (HTTPS)** for browser microphone access.
3. The browser must be able to reach the go2rtc WebSocket API (`/api/ws`) over `wss://` when Home Assistant is HTTPS.
4. WebRTC ICE candidates/ports must be reachable for your network topology.

You can verify the source in the go2rtc WebUI using **Probe**. A two-way capable producer normally exposes an audio media direction usable as a backchannel.

## go2rtc example

The card is source-agnostic. This is only an example of a dedicated talk stream:

```yaml
go2rtc:
  streams:
    front_door_twoway:
      - "tapo://YOUR_WORKING_TAPO_SOURCE@192.168.1.50?subtype=1"
```

For cameras where the regular video stream should not occupy the backchannel, keep your normal Main/Sub streams separate and dedicate a third stream to PTT.

## Installation

### HACS custom repository

1. Publish this repository on GitHub as `go2rtc-ptt-card`.
2. HACS → three-dot menu → **Custom repositories**.
3. Add your GitHub repository URL as type **Dashboard**.
4. Install **go2rtc PTT Card**.
5. Reload Home Assistant frontend.

HACS expects dashboard plugins to provide a matching `.js` file and a root `hacs.json`; this repository is laid out for that use.

### Manual

Copy `go2rtc-ptt-card.js` to:

```text
/config/www/go2rtc-ptt-card.js
```

Then add a Lovelace resource:

```yaml
url: /local/go2rtc-ptt-card.js
type: module
```

## Basic card

```yaml
type: custom:go2rtc-ptt-card
stream: front_door_twoway
server: https://go2rtc.example.com
name: Parla
icon: mdi:microphone
```

Press and hold the chip to transmit. Release it to mute the microphone track.

## Compact icon-only chip

```yaml
type: custom:go2rtc-ptt-card
stream: front_door_twoway
server: https://go2rtc.example.com
show_name: false
icon: mdi:microphone
```

## Same-origin reverse proxy

If `/api/ws` is reverse-proxied on the **same origin as Home Assistant**, `server` can be omitted:

```yaml
type: custom:go2rtc-ptt-card
stream: front_door_twoway
name: Parla
```

If go2rtc is mounted under a path prefix:

```yaml
type: custom:go2rtc-ptt-card
stream: front_door_twoway
server: https://home.example.com/go2rtc
name: Parla
```

This resolves signaling to:

```text
wss://home.example.com/go2rtc/api/ws?src=front_door_twoway
```

You can also provide a full `ws_url` override:

```yaml
type: custom:go2rtc-ptt-card
stream: front_door_twoway
ws_url: wss://home.example.com/go2rtc/api/ws
```

The card appends the `src` query parameter automatically.

## Configuration

| Option | Required | Default | Description |
|---|---:|---|---|
| `stream` | yes | — | go2rtc stream name. |
| `server` | no | current HA origin | Base HTTP/HTTPS URL of go2rtc or its reverse proxy. Converted to WS/WSS automatically. |
| `ws_path` | no | `/api/ws` | WebSocket API path appended to `server`. |
| `ws_url` | no | — | Full WebSocket URL override. |
| `name` | no | `Parla` | Chip label. |
| `icon` | no | `mdi:microphone` | Idle icon. |
| `show_name` | no | `true` | Set `false` for an icon-only chip. |
| `compact` | no | `true` | Compact 36 px chip; `false` uses 48 px. |
| `disconnect_after` | no | `10` | Seconds to keep the WebRTC session alive after release. `0` keeps it until the card/page is unloaded. |
| `echo_cancellation` | no | `true` | Browser microphone constraint. |
| `noise_suppression` | no | `true` | Browser microphone constraint. |
| `auto_gain_control` | no | `true` | Browser microphone constraint. |
| `aria_label` | no | `name` | Accessible button label. |
| `debug` | no | `false` | Log signaling state to the browser console. |

## Mushroom-style horizontal row

The card is a normal Lovelace card, so you can place it beside other compact controls:

```yaml
type: horizontal-stack
cards:
  - type: custom:go2rtc-ptt-card
    stream: front_door_twoway
    server: https://go2rtc.example.com
    name: Parla

  # Other cards/chips can live beside it.
```

For a true chip-row composition, use your preferred layout card/grid solution; this project intentionally has no dependency on Mushroom or layout-card.

## Reverse proxy and security

**Do not expose the go2rtc API openly to the Internet.** go2rtc's API can provide access to camera streams and other powerful functions. Put it behind a properly configured reverse proxy/authentication layer or an internal/same-origin proxy.

For cross-origin browser access, go2rtc may also require an appropriate API origin configuration. Prefer a same-origin reverse proxy where practical.

WebRTC media itself may additionally require the go2rtc WebRTC listener/candidates (commonly port 8555 TCP/UDP) or a TURN-capable topology for remote access.

## How it works

The card follows go2rtc's documented WebSocket WebRTC signaling:

1. Browser requests microphone permission.
2. A `RTCPeerConnection` gets one audio transceiver with direction `sendonly`.
3. The card connects to `/api/ws?src=<stream>`.
4. It exchanges `webrtc/offer`, `webrtc/answer` and ICE candidates with go2rtc.
5. While the user is holding the button, the microphone track is enabled.
6. On release, the microphone track is disabled immediately.

The connection may remain alive for `disconnect_after` seconds, making the next press faster without continuously transmitting microphone audio.

## Privacy behavior

- The microphone is requested only from an explicit user press.
- The audio track is disabled whenever the PTT button is not held.
- Leaving/hiding the page immediately releases talk state.
- Removing the card stops the microphone capture tracks.

## Troubleshooting

**“Microphone requires HTTPS”**  
Open Home Assistant through HTTPS. Browser microphone capture is restricted to secure contexts.

**“Unable to reach go2rtc” / WebSocket error**  
Check the `server`/`ws_url`, reverse-proxy WebSocket Upgrade support, TLS certificate, and go2rtc origin policy.

**Connects locally but not remotely**  
Signaling and media are separate. Verify go2rtc WebRTC ICE candidates, firewall/NAT, TCP/UDP listener, or TURN setup.

**Button connects but camera is silent**  
Probe the go2rtc source and verify that the stream really exposes a working audio backchannel. Also test the same source with go2rtc's own `webrtc.html?media=microphone` or another known two-way client.

## Project status / compatibility

This card uses the documented go2rtc `/api/ws` WebRTC signaling interface. It does not depend on private Advanced Camera Card or WebRTC Camera APIs.

Tested design target:

- Home Assistant modern Lovelace frontend
- Chromium/Chrome/Android WebView with HTTPS
- go2rtc WebSocket signaling API

Please report camera/browser/go2rtc versions when filing issues.

## Development

There is no build step. Edit `go2rtc-ptt-card.js`, copy it into Home Assistant as a module resource, then hard-refresh the frontend.

Suggested repository topics:

```text
home-assistant lovelace go2rtc webrtc push-to-talk ptt intercom doorbell camera hacs
```

## License

MIT. See [LICENSE](LICENSE).

## Acknowledgements

- [go2rtc](https://github.com/AlexxIT/go2rtc) for the streaming and WebRTC signaling platform.
- [Home Assistant](https://www.home-assistant.io/) for Lovelace/custom-card support.
- Mushroom for the visual inspiration only. This project is not affiliated with Mushroom and does not import its code.
