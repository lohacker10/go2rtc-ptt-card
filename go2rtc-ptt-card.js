/*
 * go2rtc PTT Card v0.1.0
 * Audio-only push-to-talk Lovelace card for go2rtc WebRTC backchannels.
 * MIT License
 */

const CARD_VERSION = "0.1.0";
const DEFAULT_WS_PATH = "/api/ws";

class Go2RtcPttCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });

    this._config = null;
    this._hass = null;
    this._state = "idle"; // idle | connecting | ready | talking | error
    this._status = "";
    this._error = "";

    this._micStream = null;
    this._micTrack = null;
    this._pc = null;
    this._ws = null;
    this._disconnectTimer = null;
    this._pressed = false;
    this._sessionPromise = null;

    this._boundVisibility = () => {
      if (document.visibilityState !== "visible") this._releaseTalk(true);
    };
    this._boundWindowBlur = () => this._releaseTalk(false);
    this._activePointerId = null;
    this._boundPointerUp = (ev) => {
      if (this._activePointerId === null || ev.pointerId === this._activePointerId) {
        this._releaseTalk(false);
      }
    };
    this._boundPointerCancel = (ev) => {
      if (this._activePointerId === null || ev.pointerId === this._activePointerId) {
        this._releaseTalk(false);
      }
    };
    this._boundGlobalKeyUp = (ev) => {
      if (ev.key === " " || ev.key === "Enter") {
        ev.preventDefault();
        this._releaseTalk(false);
      }
    };
  }

  set hass(hass) {
    this._hass = hass;
  }

  setConfig(config) {
    if (!config || !config.stream) {
      throw new Error("go2rtc-ptt-card: 'stream' is required");
    }

    this._config = {
      stream: config.stream,
      server: config.server || window.location.origin,
      ws_path: config.ws_path || DEFAULT_WS_PATH,
      ws_url: config.ws_url || null,
      name: config.name ?? "Parla",
      icon: config.icon || "mdi:microphone",
      show_name: config.show_name !== false,
      compact: config.compact !== false,
      disconnect_after: Number.isFinite(Number(config.disconnect_after))
        ? Math.max(0, Number(config.disconnect_after))
        : 10,
      debug: config.debug === true,
      echo_cancellation: config.echo_cancellation !== false,
      noise_suppression: config.noise_suppression !== false,
      auto_gain_control: config.auto_gain_control !== false,
      aria_label: config.aria_label || config.name || "Push to talk",
    };

    this._render();
  }

  connectedCallback() {
    document.addEventListener("visibilitychange", this._boundVisibility);
    window.addEventListener("blur", this._boundWindowBlur);
    this._render();
  }

  disconnectedCallback() {
    document.removeEventListener("visibilitychange", this._boundVisibility);
    window.removeEventListener("blur", this._boundWindowBlur);
    this._removeGlobalReleaseListeners();
    this._cleanup(true);
  }

  getCardSize() {
    return 1;
  }

  getGridOptions() {
    return {
      rows: 1,
      columns: this._config?.show_name === false ? 1 : 3,
      min_rows: 1,
      min_columns: 1,
    };
  }

  _log(...args) {
    if (this._config?.debug) console.debug("[go2rtc-ptt-card]", ...args);
  }

  _buildWsUrl() {
    if (this._config.ws_url) {
      const wsUrl = new URL(this._config.ws_url, window.location.href);
      wsUrl.searchParams.set("src", this._config.stream);
      return wsUrl.toString();
    }

    const base = new URL(this._config.server, window.location.href);
    base.protocol = base.protocol === "https:" ? "wss:" : "ws:";

    const prefix = base.pathname.replace(/\/$/, "");
    const path = this._config.ws_path.startsWith("/")
      ? this._config.ws_path
      : `/${this._config.ws_path}`;
    base.pathname = `${prefix}${path}`.replace(/\/+/g, "/");
    base.search = "";
    base.hash = "";
    base.searchParams.set("src", this._config.stream);
    return base.toString();
  }

  async _ensureMicrophone() {
    if (this._micTrack && this._micTrack.readyState === "live") return;

    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      throw new Error("Il microfono richiede Home Assistant aperto in HTTPS");
    }

    this._status = "Permesso microfono…";
    this._render();

    const constraints = {
      audio: {
        echoCancellation: this._config.echo_cancellation,
        noiseSuppression: this._config.noise_suppression,
        autoGainControl: this._config.auto_gain_control,
      },
      video: false,
    };

    this._micStream = await navigator.mediaDevices.getUserMedia(constraints);
    this._micTrack = this._micStream.getAudioTracks()[0];

    if (!this._micTrack) throw new Error("Nessuna traccia microfono disponibile");

    // Privacy by default: the microphone track exists, but is muted until press.
    this._micTrack.enabled = false;
  }

  async _ensureSession() {
    if (this._pc && ["connected", "connecting"].includes(this._pc.connectionState)) {
      return;
    }
    if (this._sessionPromise) return this._sessionPromise;

    this._sessionPromise = this._connectSession();
    try {
      await this._sessionPromise;
    } finally {
      this._sessionPromise = null;
    }
  }

  async _connectSession() {
    await this._ensureMicrophone();

    this._clearDisconnectTimer();
    this._closeSignalingOnly();
    if (this._pc) {
      try { this._pc.close(); } catch (_) {}
      this._pc = null;
    }

    this._setState("connecting", "Connessione…");

    const pc = new RTCPeerConnection();
    this._pc = pc;

    // Audio-only uplink. This intentionally does not request video or camera audio.
    pc.addTransceiver(this._micTrack, {
      direction: "sendonly",
      streams: [this._micStream],
    });

    pc.addEventListener("connectionstatechange", () => {
      this._log("peer state", pc.connectionState);
      if (pc !== this._pc) return;

      if (pc.connectionState === "connected") {
        this._setState(this._pressed ? "talking" : "ready", this._pressed ? "Parla" : "Pronto");
      } else if (pc.connectionState === "failed") {
        this._fail(new Error("Connessione WebRTC fallita"));
      } else if (pc.connectionState === "disconnected") {
        if (!this._pressed) this._setState("idle", "");
      }
    });

    const wsUrl = this._buildWsUrl();
    this._log("signaling", wsUrl);
    const ws = new WebSocket(wsUrl);
    this._ws = ws;

    await new Promise((resolve, reject) => {
      let answered = false;
      let opened = false;
      let timeout = setTimeout(() => reject(new Error("Timeout connessione go2rtc")), 10000);

      const done = () => {
        if (timeout) clearTimeout(timeout);
        timeout = null;
      };

      ws.addEventListener("open", async () => {
        opened = true;
        try {
          pc.addEventListener("icecandidate", (ev) => {
            if (!ev.candidate || ws.readyState !== WebSocket.OPEN) return;
            ws.send(JSON.stringify({
              type: "webrtc/candidate",
              value: ev.candidate.candidate,
            }));
          });

          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          ws.send(JSON.stringify({
            type: "webrtc/offer",
            value: pc.localDescription.sdp,
          }));
        } catch (err) {
          done();
          reject(err);
        }
      }, { once: true });

      ws.addEventListener("message", async (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          this._log("ws message", msg.type);

          if (msg.type === "webrtc/candidate" && msg.value) {
            try {
              await pc.addIceCandidate({ candidate: msg.value, sdpMid: "0" });
            } catch (err) {
              this._log("ICE candidate rejected", err);
            }
          } else if (msg.type === "webrtc/answer") {
            await pc.setRemoteDescription({ type: "answer", sdp: msg.value });
            answered = true;
            done();
            resolve();
          } else if (msg.type === "error") {
            done();
            reject(new Error(msg.value || "Errore go2rtc"));
          }
        } catch (err) {
          this._log("ws parse/handling error", err);
        }
      });

      ws.addEventListener("error", () => {
        if (!answered) {
          done();
          reject(new Error(opened ? "Errore WebSocket go2rtc" : "Impossibile raggiungere go2rtc"));
        }
      });

      ws.addEventListener("close", () => {
        if (!answered) {
          done();
          reject(new Error("Connessione WebSocket chiusa prima della risposta WebRTC"));
        }
      });
    });
  }

  _addGlobalReleaseListeners() {
    window.addEventListener("pointerup", this._boundPointerUp, true);
    window.addEventListener("pointercancel", this._boundPointerCancel, true);
  }

  _removeGlobalReleaseListeners() {
    window.removeEventListener("pointerup", this._boundPointerUp, true);
    window.removeEventListener("pointercancel", this._boundPointerCancel, true);
    window.removeEventListener("keyup", this._boundGlobalKeyUp, true);
    this._activePointerId = null;
  }

  async _pressTalk(ev) {
    if (!this._config || this._pressed) return;

    if (ev?.button !== undefined && ev.button !== 0) return;
    ev?.preventDefault?.();

    this._pressed = true;
    if (ev?.pointerId !== undefined) {
      this._activePointerId = ev.pointerId;
      this._addGlobalReleaseListeners();
    }
    this._clearDisconnectTimer();
    this._error = "";

    try {
      // getUserMedia is intentionally initiated from the pointer/key gesture.
      await this._ensureMicrophone();
      if (!this._pressed) return;

      this._micTrack.enabled = true;
      this._setState("connecting", "Connessione…");
      await this._ensureSession();

      if (!this._pressed) {
        this._micTrack.enabled = false;
        this._scheduleDisconnect();
        return;
      }

      this._micTrack.enabled = true;
      this._setState("talking", "Parla");
    } catch (err) {
      if (this._micTrack) this._micTrack.enabled = false;
      this._fail(err);
    }
  }

  _releaseTalk(forceDisconnect = false) {
    if (!this._pressed && !forceDisconnect) return;
    this._pressed = false;
    this._removeGlobalReleaseListeners();

    if (this._micTrack) this._micTrack.enabled = false;

    if (forceDisconnect) {
      this._cleanup(true);
      this._setState("idle", "");
      return;
    }

    if (this._pc?.connectionState === "connected") {
      this._setState("ready", "Pronto");
    } else if (this._state !== "error") {
      this._setState("idle", "");
    }

    this._scheduleDisconnect();
  }

  _scheduleDisconnect() {
    this._clearDisconnectTimer();
    const seconds = this._config?.disconnect_after ?? 10;
    if (seconds <= 0) return;

    this._disconnectTimer = setTimeout(() => {
      if (this._pressed) return;
      this._cleanup(true);
      this._setState("idle", "");
    }, seconds * 1000);
  }

  _clearDisconnectTimer() {
    if (this._disconnectTimer) clearTimeout(this._disconnectTimer);
    this._disconnectTimer = null;
  }

  _closeSignalingOnly() {
    if (this._ws) {
      try { this._ws.close(); } catch (_) {}
      this._ws = null;
    }
  }

  _cleanup(stopMicrophone = false) {
    this._clearDisconnectTimer();
    this._closeSignalingOnly();

    if (this._pc) {
      try { this._pc.close(); } catch (_) {}
      this._pc = null;
    }

    if (this._micTrack) this._micTrack.enabled = false;

    if (stopMicrophone && this._micStream) {
      for (const track of this._micStream.getTracks()) {
        try { track.stop(); } catch (_) {}
      }
      this._micStream = null;
      this._micTrack = null;
    }
  }

  _fail(err) {
    const message = err?.message || String(err || "Errore sconosciuto");
    this._error = message;
    this._log("error", err);
    this._setState("error", message);
    this._cleanup(true);
  }

  _setState(state, status = "") {
    this._state = state;
    this._status = status;
    this._render();
  }

  _onKeyDown(ev) {
    if ((ev.key === " " || ev.key === "Enter") && !ev.repeat) {
      window.addEventListener("keyup", this._boundGlobalKeyUp, true);
      this._pressTalk(ev);
    }
  }

  _render() {
    if (!this.shadowRoot || !this._config) return;

    const active = this._state === "talking";
    const connecting = this._state === "connecting";
    const error = this._state === "error";
    const ready = this._state === "ready";

    const label = error
      ? this._error
      : active
        ? "Parla ora"
        : connecting
          ? "Connessione…"
          : ready
            ? "Tieni premuto"
            : this._config.name;

    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: block;
          --ptt-height: ${this._config.compact ? "36px" : "48px"};
          --ptt-radius: 999px;
          -webkit-tap-highlight-color: transparent;
        }

        ha-card {
          background: transparent;
          box-shadow: none;
          border: 0;
          overflow: visible;
          padding: 0;
        }

        .ptt {
          box-sizing: border-box;
          width: fit-content;
          min-width: ${this._config.show_name ? "96px" : "var(--ptt-height)"};
          height: var(--ptt-height);
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          padding: ${this._config.show_name ? "0 12px 0 8px" : "0"};
          border: none;
          border-radius: var(--ptt-radius);
          color: var(--primary-text-color, #212121);
          background: var(
            --chip-background,
            rgba(var(--rgb-primary-text-color, 33, 33, 33), 0.10)
          );
          font: inherit;
          font-size: 14px;
          font-weight: 500;
          cursor: pointer;
          user-select: none;
          -webkit-user-select: none;
          -webkit-touch-callout: none;
          touch-action: none;
          transition: transform 90ms ease, background 120ms ease, color 120ms ease, box-shadow 120ms ease;
          outline: none;
        }

        .ptt:hover {
          background: var(
            --chip-background,
            rgba(var(--rgb-primary-text-color, 33, 33, 33), 0.14)
          );
        }

        .ptt:focus-visible {
          box-shadow: 0 0 0 2px var(--primary-color, #03a9f4);
        }

        .ptt.active {
          transform: scale(0.97);
          color: var(--text-primary-color, #fff);
          background: var(--primary-color, #03a9f4);
          box-shadow: 0 2px 10px rgba(0, 0, 0, 0.18);
        }

        .ptt.connecting {
          color: var(--primary-color, #03a9f4);
        }

        .ptt.ready .icon-wrap {
          color: var(--primary-color, #03a9f4);
        }

        .ptt.error {
          color: var(--error-color, #db4437);
          background: rgba(var(--rgb-error-color, 219, 68, 55), 0.12);
        }

        .icon-wrap {
          width: ${this._config.compact ? "28px" : "36px"};
          height: ${this._config.compact ? "28px" : "36px"};
          border-radius: 50%;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex: 0 0 auto;
          color: var(--state-icon-color, var(--secondary-text-color, #727272));
          background: rgba(var(--rgb-primary-text-color, 33, 33, 33), 0.06);
        }

        .active .icon-wrap {
          color: inherit;
          background: rgba(255, 255, 255, 0.14);
        }

        ha-icon {
          --mdc-icon-size: ${this._config.compact ? "19px" : "22px"};
          width: ${this._config.compact ? "19px" : "22px"};
          height: ${this._config.compact ? "19px" : "22px"};
        }

        .label {
          white-space: nowrap;
          line-height: 1;
        }

        .dot {
          display: ${connecting ? "inline-block" : "none"};
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: currentColor;
          animation: pulse 900ms ease-in-out infinite alternate;
        }

        @keyframes pulse {
          from { opacity: 0.25; transform: scale(0.8); }
          to { opacity: 1; transform: scale(1.15); }
        }
      </style>

      <ha-card>
        <button
          class="ptt ${active ? "active" : ""} ${connecting ? "connecting" : ""} ${ready ? "ready" : ""} ${error ? "error" : ""}"
          type="button"
          aria-label="${this._escapeHtml(this._config.aria_label)}"
          aria-pressed="${active ? "true" : "false"}"
          title="${this._escapeHtml(error ? this._error : "Tieni premuto per parlare")}">
          <span class="icon-wrap">
            <ha-icon icon="${this._escapeHtml(active ? "mdi:microphone-message" : this._config.icon)}"></ha-icon>
          </span>
          ${this._config.show_name ? `<span class="label">${this._escapeHtml(label)}</span>` : ""}
          <span class="dot"></span>
        </button>
      </ha-card>
    `;

    const button = this.shadowRoot.querySelector(".ptt");
    if (!button) return;

    button.addEventListener("pointerdown", (ev) => this._pressTalk(ev));
    button.addEventListener("contextmenu", (ev) => ev.preventDefault());
    button.addEventListener("keydown", (ev) => this._onKeyDown(ev));
  }

  _escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }
}

if (!customElements.get("go2rtc-ptt-card")) {
  customElements.define("go2rtc-ptt-card", Go2RtcPttCard);
}

window.customCards = window.customCards || [];
window.customCards.push({
  type: "go2rtc-ptt-card",
  name: "go2rtc PTT Card",
  description: "Audio-only push-to-talk card for go2rtc WebRTC backchannels.",
  preview: false,
});

console.info(
  `%c go2rtc-ptt-card %c v${CARD_VERSION} `,
  "color:white;background:#03a9f4;font-weight:700;padding:2px 5px;border-radius:3px 0 0 3px",
  "color:#03a9f4;background:#e8f6fc;font-weight:700;padding:2px 5px;border-radius:0 3px 3px 0"
);
