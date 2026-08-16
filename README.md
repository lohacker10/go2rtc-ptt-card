# 🎙️ go2rtc PTT Card

![go2rtc PTT Card preview](docs/preview.svg)

A small **audio-only push-to-talk Lovelace card** for Home Assistant and [go2rtc](https://github.com/AlexxIT/go2rtc).

It opens a WebRTC session containing only the browser microphone and sends it to a go2rtc stream with a working two-way-audio/backchannel track. **No camera video is rendered or hidden in the background.**

The default UI is deliberately inspired by the classic **Mushroom Legacy card** look: rounded full card, square icon tile, primary text and secondary state. Mushroom itself is **not** required.

> 🧪 **Project status:** v0.3.0. This is an early community project; test it carefully before using it for critical intercom or access-control workflows.

## ✨ Features

- 🎤 **Hold to talk, release to mute**.
- 🔊 Audio-only WebRTC uplink — no hidden video player.
- 🍄 Mushroom Legacy-inspired appearance without a Mushroom dependency.
- ↔️ `layout: horizontal` and ↕️ `layout: vertical`.
- 📱 Touch, mouse and keyboard support.
- ⚡ Keeps the WebRTC session warm briefly after release for faster repeated PTT.
- 🎨 Uses Home Assistant theme variables and supports optional icon/accent colors.
- 🧩 Zero JavaScript dependencies and no build step.
- 🐦 Works with any go2rtc source that exposes a working audio backchannel: Tapo, compatible RTSP cameras, doorbells, intercoms and more.
- 🐺 Optional same-origin proxy support through the official Home Assistant Frigate integration.

## ✅ Requirements

1. A go2rtc stream with a working backchannel/two-way-audio track.
2. Home Assistant must be opened in a **secure context (HTTPS)** for browser microphone access.
3. The browser must reach the go2rtc WebSocket signaling API either directly or through a reverse/proxy endpoint.
4. WebRTC ICE candidates/ports must be reachable for your network topology.

💡 Use **Probe** in the go2rtc WebUI to confirm the source exposes a usable audio backchannel before troubleshooting the card.

## 📹 go2rtc example

The card is source-agnostic. This is only an example of a dedicated talk stream:

```yaml
go2rtc:
  streams:
    front_door_twoway:
      - "tapo://YOUR_WORKING_TAPO_SOURCE@192.168.1.50?subtype=1"
```

For cameras where your normal live/record stream should not occupy the backchannel, keep Main/Sub separate and dedicate a third stream to PTT.

## 📦 Installation

### HACS custom repository

1. Publish this repository on GitHub as `go2rtc-ptt-card`.
2. HACS → three-dot menu → **Custom repositories**.
3. Add the GitHub repository URL as type **Dashboard**.
4. Install **go2rtc PTT Card**.
5. Reload the Home Assistant frontend.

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

During development, adding a version query helps bypass frontend cache:

```yaml
url: /local/go2rtc-ptt-card.js?v=0.3.0
type: module
```

## 🍄 Mushroom Legacy-style layouts

### ↔️ Horizontal — default

This is closest to the classic Mushroom card shown in most dashboards: icon tile on the left, name and state stacked on the right.

```yaml
type: custom:go2rtc-ptt-card
stream: front_door_twoway
frigate_proxy: true
name: Parla
icon: mdi:microphone
layout: horizontal
idle_text: Tieni premuto
ready_text: Pronto
talking_text: Sto parlando…
connecting_text: Connessione…
```

### ↕️ Vertical

```yaml
type: custom:go2rtc-ptt-card
stream: front_door_twoway
frigate_proxy: true
name: Parla
icon: mdi:microphone
layout: vertical
idle_text: Tieni premuto
```

The vertical layout centers the icon above the name/state, similar to Mushroom's vertical layout option.

### 🎤 Icon-only

```yaml
type: custom:go2rtc-ptt-card
stream: front_door_twoway
frigate_proxy: true
show_name: false
show_state: false
icon: mdi:microphone
```

## 🐺 Home Assistant Frigate integration proxy

If the official Frigate integration exposes the go2rtc proxy, use:

```yaml
type: custom:go2rtc-ptt-card
stream: front_door_twoway
frigate_proxy: true
name: Parla
```

The card uses Home Assistant's same-origin WebSocket proxy instead of exposing the go2rtc API directly to the browser.

🔐 In `frigate_proxy` mode the card automatically asks Home Assistant for a short-lived signed path (`auth/sign_path`) before opening the WebSocket. This is required because a browser WebSocket cannot attach Home Assistant's normal Authorization header. The card first tries the modern Frigate go2rtc proxy and automatically falls back to the legacy MSE proxy for older Frigate integrations.

For multiple Frigate integration instances:

```yaml
type: custom:go2rtc-ptt-card
stream: front_door_twoway
frigate_proxy: true
frigate_instance_id: YOUR_INSTANCE_ID
```

Equivalent manual override:

```yaml
ws_url: /api/frigate/go2rtc/ws/api/ws
```

Relative HTTP(S) proxy URLs are automatically upgraded to `ws://` / `wss://`. If you manually set `ws_url`, authentication/signing is your responsibility; `frigate_proxy: true` is the recommended Home Assistant mode.

## 🌐 Direct go2rtc / reverse proxy

```yaml
type: custom:go2rtc-ptt-card
stream: front_door_twoway
server: https://go2rtc.example.com
name: Push to talk
```

This resolves signaling to:

```text
wss://go2rtc.example.com/api/ws?src=front_door_twoway&media=microphone
```

If go2rtc is mounted under a path prefix:

```yaml
type: custom:go2rtc-ptt-card
stream: front_door_twoway
server: https://home.example.com/go2rtc
```

Or provide a full WebSocket URL override:

```yaml
ws_url: wss://home.example.com/go2rtc/api/ws
```

The card appends both `src=<stream>` and `media=microphone` automatically.

## ⚙️ Configuration

| Option | Required | Default | Description |
|---|---:|---|---|
| `stream` | yes | — | go2rtc stream name. |
| `server` | no | current HA origin | Base HTTP/HTTPS URL of go2rtc or its reverse proxy. |
| `ws_path` | no | `/api/ws` | WebSocket API path appended to `server`. |
| `ws_url` | no | — | Full or same-origin relative WebSocket proxy URL override. |
| `frigate_proxy` | no | `false` | Use the Home Assistant Frigate integration go2rtc WebSocket proxy. |
| `frigate_instance_id` | no | — | Optional Frigate integration instance ID when multiple instances exist. |
| `signed_path_expires` | no | `60` | Lifetime in seconds of the Home Assistant signed proxy URL used to establish the WebSocket. |
| `name` | no | `Push to talk` | Primary card text. |
| `icon` | no | `mdi:microphone` | Idle icon. |
| `active_icon` | no | `mdi:microphone-message` | Icon shown while transmitting. |
| `layout` | no | `horizontal` | `horizontal` or `vertical`. |
| `show_name` | no | `true` | Show the primary text. |
| `show_state` | no | `true` | Show the secondary state line. |
| `compact` | no | `false` | Use slightly smaller Mushroom-like dimensions. |
| `idle_text` | no | `Hold to talk` | Secondary text while idle. |
| `ready_text` | no | `Ready` | Secondary text while the warm session is ready. |
| `connecting_text` | no | `Connecting…` | Secondary text during WebRTC setup. |
| `talking_text` | no | `Talking…` | Secondary text while transmitting. |
| `permission_text` | no | `Microphone permission…` | Text while browser permission is requested. |
| `icon_color` | no | theme default | CSS color used by the idle icon. |
| `active_color` | no | `var(--primary-color)` | CSS color used for ready/talking feedback. |
| `disconnect_after` | no | `10` | Seconds to keep the WebRTC session alive after release. `0` keeps it until unload. |
| `echo_cancellation` | no | `true` | Browser microphone constraint. |
| `noise_suppression` | no | `true` | Browser microphone constraint. |
| `auto_gain_control` | no | `true` | Browser microphone constraint. |
| `aria_label` | no | `name` | Accessible button label. |
| `debug` | no | `false` | Log signaling state to the browser console. |

## 🎨 Color example

```yaml
type: custom:go2rtc-ptt-card
stream: front_door_twoway
frigate_proxy: true
name: Citofono
layout: horizontal
icon_color: var(--secondary-text-color)
active_color: var(--warning-color)
```

The card intentionally relies on Home Assistant theme variables for its background, typography, border radius and shadows, so it follows light/dark themes naturally.

## 🔐 Security notes

⚠️ **Do not expose the go2rtc API openly to the Internet.** Prefer the Home Assistant Frigate proxy, a protected same-origin reverse proxy, VPN, or another authenticated setup.

Signaling and WebRTC media are separate paths. Remote operation may also require suitable go2rtc WebRTC candidates, firewall/NAT rules, or TURN depending on your topology.

## 🧠 How it works

1. 👆 You press and hold the card.
2. 🎙️ The browser requests/uses microphone capture.
3. 🔁 A `RTCPeerConnection` creates one `sendonly` audio transceiver.
4. 🔌 The card connects to `/api/ws?src=<stream>&media=microphone`. In Frigate proxy mode it first signs the same-origin proxy path through Home Assistant.
5. 🤝 It exchanges `webrtc/offer`, `webrtc/answer` and ICE candidates with go2rtc.
6. 🔊 While held, the microphone track is enabled.
7. ✋ On release, the microphone track is disabled immediately.
8. ⚡ The session can remain warm for `disconnect_after` seconds for faster repeated presses.

## 🛡️ Privacy behavior

- 🔒 The microphone is requested only from an explicit user interaction.
- 🔇 The audio track is disabled whenever the PTT control is not held.
- 👁️ Hiding/leaving the page immediately releases the talk state.
- 🧹 Removing the card stops microphone capture tracks.

## 🧰 Troubleshooting

### “Microphone access requires Home Assistant over HTTPS”

Browser microphone capture requires a secure context. Open Home Assistant through HTTPS.

### “Frigate/go2rtc proxy unreachable” / WebSocket error

With `frigate_proxy: true`, v0.3.0+ automatically signs the proxy path through Home Assistant and tries both the modern go2rtc proxy and the legacy MSE proxy. If both fail, verify that the official Frigate integration is installed/configured and that its camera streams already work through Home Assistant.

For the Frigate proxy, temporarily enable:

```yaml
debug: true
```

and inspect the browser console. Signed URLs are redacted in debug logs.

If you are upgrading from v0.2.x and still see the old generic **Unable to reach go2rtc** error, clear the frontend cache or add a new resource query such as `/local/go2rtc-ptt-card.js?v=0.3.0`.

### Connects locally but not remotely

Signaling and media are separate. Verify go2rtc WebRTC ICE candidates, firewall/NAT, listener ports or TURN setup.

### The button connects but the camera is silent

Probe the go2rtc stream and confirm a real audio backchannel is available. Test the same source with go2rtc's own WebRTC microphone client or another known-good two-way client.

## 🧑‍💻 Development

There is no build step. Edit `go2rtc-ptt-card.js`, copy it into Home Assistant as a module resource, then hard-refresh the frontend.

Suggested repository topics:

```text
home-assistant lovelace go2rtc webrtc push-to-talk ptt intercom doorbell camera hacs mushroom
```

## 🤝 Contributing

Issues and pull requests are welcome. When reporting a problem, include:

- Home Assistant version
- browser / Companion App version
- go2rtc / Frigate version
- camera/intercom model
- whether the stream works in go2rtc's own two-way WebRTC test
- relevant browser console logs with `debug: true`

## 📄 License

MIT — see [LICENSE](LICENSE).
