/*
 * go2rtc PTT Card v0.3.0
 * Audio-only push-to-talk Lovelace card for go2rtc WebRTC backchannels.
 * Mushroom Legacy-inspired UI, without a Mushroom dependency.
 * MIT License
 */

const CARD_VERSION = "0.3.0";
const DEFAULT_WS_PATH = "/api/ws";
const VALID_LAYOUTS = new Set(["horizontal", "vertical"]);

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

    const layout = VALID_LAYOUTS.has(config.layout) ? config.layout : "horizontal";

    this._config = {
      stream: config.stream,
      server: config.server || window.location.origin,
      ws_path: config.ws_path || DEFAULT_WS_PATH,
      ws_url: config.ws_url || null,
      frigate_proxy: config.frigate_proxy === true,
      frigate_instance_id: config.frigate_instance_id || null,
      signed_path_expires: Number.isFinite(Number(config.signed_path_expires))
        ? Math.max(10, Number(config.signed_path_expires))
        : 60,

      name: config.name ?? "Push to talk",
      icon: config.icon || "mdi:microphone",
      active_icon: config.active_icon || "mdi:microphone-message",
      layout,
      show_name: config.show_name !== false,
      show_state: config.show_state !== false,
      compact: config.compact === true,

      idle_text: config.idle_text ?? "Hold to talk",
      ready_text: config.ready_text ?? "Ready",
      connecting_text: config.connecting_text ?? "Connecting…",
      talking_text: config.talking_text ?? "Talking…",
      permission_text: config.permission_text ?? "Microphone permission…",

      icon_color: config.icon_color || null,
      active_color: config.active_color || null,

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
    return this._config?.layout === "vertical" ? 2 : 1;
  }

  getGridOptions() {
    if (this._config?.layout === "vertical") {
      return { rows: 2, columns: 3, min_rows: 2, min_columns: 2 };
    }
    return { rows: 1, columns: 6, min_rows: 1, min_columns: 2 };
  }

  _log(...args) {
    if (this._config?.debug) console.debug(`[go2rtc-ptt-card ${CARD_VERSION}]`, ...args);
  }

  _redactUrl(url) {
    try {
      const parsed = new URL(url, window.location.href);
      if (parsed.searchParams.has("authSig")) parsed.searchParams.set("authSig", "<redacted>");
      return parsed.toString();
    } catch (_) {
      return String(url);
    }
  }

  _withPttQuery(urlOrPath) {
    const url = new URL(urlOrPath, window.location.origin);
    url.searchParams.set("src", this._config.stream);
    // This is important for go2rtc: advertise an audio-only browser microphone
    // consumer/backchannel rather than the default video+audio receive session.
    url.searchParams.set("media", "microphone");
    return url;
  }

  _buildDirectWsUrl() {
    if (this._config.ws_url) {
      const wsUrl = this._withPttQuery(this._config.ws_url);
      if (wsUrl.protocol === "https:") wsUrl.protocol = "wss:";
      if (wsUrl.protocol === "http:") wsUrl.protocol = "ws:";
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
    base.searchParams.set("media", "microphone");
    return base.toString();
  }

  _getFrigateProxyPaths() {
    const instance = this._config.frigate_instance_id
      ? `/${encodeURIComponent(this._config.frigate_instance_id)}`
      : "";

    // The modern integration route proxies the go2rtc API. The legacy MSE route
    // is kept as a compatibility fallback for older Frigate integrations.
    return [
      {
        label: "Frigate go2rtc proxy",
        path: `/api/frigate${instance}/go2rtc/ws/api/ws`,
      },
      {
        label: "Frigate legacy MSE proxy",
        path: `/api/frigate${instance}/mse/api/ws`,
      },
    ];
  }

  async _signHomeAssistantPath(path) {
    if (!this._hass?.callWS) {
      throw new Error("Home Assistant API unavailable: cannot authenticate Frigate proxy");
    }

    const withQuery = this._withPttQuery(path);
    const unsignedPath = `${withQuery.pathname}${withQuery.search}`;

    this._log("signing Home Assistant proxy path", unsignedPath);
    const result = await this._hass.callWS({
      type: "auth/sign_path",
      path: unsignedPath,
      expires: this._config.signed_path_expires,
    });

    const signedPath = typeof result === "string" ? result : result?.path;
    if (!signedPath) {
      throw new Error("Home Assistant did not return a signed Frigate proxy path");
    }

    const wsUrl = new URL(signedPath, window.location.origin);
    wsUrl.protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    return wsUrl.toString();
  }

  async _getSignalingTargets() {
    if (this._config.frigate_proxy) {
      return this._getFrigateProxyPaths().map((entry) => ({
        ...entry,
        resolve: () => this._signHomeAssistantPath(entry.path),
      }));
    }

    return [{
      label: this._config.ws_url ? "custom WebSocket" : "direct go2rtc",
      resolve: async () => this._buildDirectWsUrl(),
    }];
  }

  async _ensureMicrophone() {
    if (this._micTrack && this._micTrack.readyState === "live") return;

    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone access requires Home Assistant over HTTPS");
    }

    this._status = this._config.permission_text;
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

    if (!this._micTrack) throw new Error("No microphone audio track available");

    // Privacy by default: capture can stay warm, transmission is disabled until press.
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

    this._setState("connecting", this._config.connecting_text);

    const targets = await this._getSignalingTargets();
    const errors = [];

    for (const target of targets) {
      try {
        const wsUrl = await target.resolve();
        this._log("trying signaling target", target.label, this._redactUrl(wsUrl));
        await this._connectViaWebSocket(wsUrl, target.label);
        this._log("signaling connected through", target.label);
        return;
      } catch (err) {
        const message = err?.message || String(err);
        errors.push(`${target.label}: ${message}`);
        this._log("signaling target failed", target.label, err);
        this._closeSignalingOnly();
        if (this._pc) {
          try { this._pc.close(); } catch (_) {}
          this._pc = null;
        }
      }
    }

    if (this._config.frigate_proxy) {
      throw new Error(`Frigate/go2rtc proxy unreachable (${errors.join("; ")})`);
    }
    throw new Error(errors[0] || "Unable to reach go2rtc");
  }

  async _connectViaWebSocket(wsUrl, label) {
    const pc = new RTCPeerConnection({
      iceServers: [{
        urls: [
          "stun:stun.cloudflare.com:3478",
          "stun:stun.l.google.com:19302",
        ],
      }],
    });
    this._pc = pc;

    // Audio-only uplink, matching go2rtc's own microphone WebRTC client.
    pc.addTransceiver(this._micTrack, {
      direction: "sendonly",
      streams: [this._micStream],
    });

    pc.addEventListener("connectionstatechange", () => {
      this._log("peer state", label, pc.connectionState);
      if (pc !== this._pc) return;

      if (pc.connectionState === "connected") {
        this._setState(
          this._pressed ? "talking" : "ready",
          this._pressed ? this._config.talking_text : this._config.ready_text,
        );
      } else if (pc.connectionState === "failed") {
        this._fail(new Error("WebRTC media connection failed"));
      } else if (pc.connectionState === "disconnected") {
        if (!this._pressed) this._setState("idle", "");
      }
    });

    const ws = new WebSocket(wsUrl);
    this._ws = ws;

    await new Promise((resolve, reject) => {
      let answered = false;
      let opened = false;
      let settled = false;
      let timeout = setTimeout(() => finishReject(new Error(`${label} connection timeout`)), 12000);

      const cleanupTimeout = () => {
        if (timeout) clearTimeout(timeout);
        timeout = null;
      };

      const finishResolve = () => {
        if (settled) return;
        settled = true;
        cleanupTimeout();
        resolve();
      };

      const finishReject = (err) => {
        if (settled) return;
        settled = true;
        cleanupTimeout();
        reject(err);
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
          finishReject(err);
        }
      }, { once: true });

      ws.addEventListener("message", async (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          this._log("ws message", label, msg.type);

          if (msg.type === "webrtc/candidate" && msg.value) {
            try {
              await pc.addIceCandidate({ candidate: msg.value, sdpMid: "0" });
            } catch (err) {
              this._log("ICE candidate rejected", err);
            }
          } else if (msg.type === "webrtc/answer") {
            await pc.setRemoteDescription({ type: "answer", sdp: msg.value });
            answered = true;
            finishResolve();
          } else if (msg.type === "error") {
            finishReject(new Error(msg.value || `${label} returned an error`));
          }
        } catch (err) {
          this._log("ws parse/handling error", err);
        }
      });

      ws.addEventListener("error", () => {
        if (!answered) {
          finishReject(new Error(opened ? `${label} WebSocket error` : `${label} could not be opened`));
        }
      });

      ws.addEventListener("close", (ev) => {
        if (!answered) {
          const reason = ev.reason ? `: ${ev.reason}` : "";
          finishReject(new Error(`${label} WebSocket closed (${ev.code})${reason}`));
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
      // getUserMedia remains directly tied to a user gesture.
      await this._ensureMicrophone();
      if (!this._pressed) return;

      this._micTrack.enabled = true;
      this._setState("connecting", this._config.connecting_text);
      await this._ensureSession();

      if (!this._pressed) {
        this._micTrack.enabled = false;
        this._scheduleDisconnect();
        return;
      }

      this._micTrack.enabled = true;
      // Receiving a signaling answer does not guarantee that ICE/DTLS media transport
      // is ready yet. A warm session can talk immediately; a cold session stays in
      // "connecting" until connectionstatechange reports an actually connected peer.
      if (this._pc?.connectionState === "connected") {
        this._setState("talking", this._config.talking_text);
      }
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
      this._setState("ready", this._config.ready_text);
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
    const message = err?.message || String(err || "Unknown error");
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

  _secondaryText() {
    if (this._state === "error") return this._error;
    if (this._state === "talking") return this._config.talking_text;
    if (this._state === "connecting") return this._status || this._config.connecting_text;
    if (this._state === "ready") return this._config.ready_text;
    return this._status || this._config.idle_text;
  }

  _render() {
    if (!this.shadowRoot || !this._config) return;

    const active = this._state === "talking";
    const connecting = this._state === "connecting";
    const error = this._state === "error";
    const ready = this._state === "ready";
    const layout = this._config.layout;
    const secondary = this._secondaryText();

    const iconColor = this._config.icon_color
      ? this._escapeCss(this._config.icon_color)
      : "var(--secondary-text-color, #9e9e9e)";
    const activeColor = this._config.active_color
      ? this._escapeCss(this._config.active_color)
      : "var(--primary-color, #03a9f4)";

    const horizontalMinHeight = this._config.compact ? "52px" : "64px";
    const horizontalIconSize = this._config.compact ? "36px" : "42px";
    const horizontalRadius = this._config.compact ? "11px" : "13px";
    const verticalIconSize = this._config.compact ? "44px" : "52px";

    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: block;
          width: 100%;
          -webkit-tap-highlight-color: transparent;
          --ptt-active-color: ${activeColor};
          --ptt-idle-icon-color: ${iconColor};
        }

        ha-card {
          position: relative;
          box-sizing: border-box;
          width: 100%;
          overflow: hidden;
          padding: 0;
          background: var(--ha-card-background, var(--card-background-color, #1f1f1f));
          border-radius: var(--ha-card-border-radius, 14px);
          border: var(--ha-card-border-width, 0) solid var(--ha-card-border-color, transparent);
          box-shadow: var(--ha-card-box-shadow, none);
          transition: transform 90ms ease, background-color 120ms ease, box-shadow 120ms ease;
        }

        ha-card.active {
          transform: scale(0.985);
        }

        .ptt {
          box-sizing: border-box;
          width: 100%;
          min-width: 0;
          border: 0;
          border-radius: inherit;
          background: transparent;
          color: var(--primary-text-color, #fff);
          font: inherit;
          cursor: pointer;
          user-select: none;
          -webkit-user-select: none;
          -webkit-touch-callout: none;
          touch-action: none;
          outline: none;
        }

        .ptt.horizontal {
          min-height: ${horizontalMinHeight};
          display: grid;
          grid-template-columns: ${horizontalIconSize} minmax(0, 1fr);
          align-items: center;
          gap: ${this._config.compact ? "9px" : "11px"};
          padding: ${this._config.compact ? "7px 10px" : "10px 12px"};
          text-align: left;
        }

        .ptt.vertical {
          min-height: ${this._config.compact ? "108px" : "126px"};
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: ${this._config.compact ? "7px" : "9px"};
          padding: ${this._config.compact ? "12px 10px" : "16px 12px"};
          text-align: center;
        }

        .ptt:focus-visible {
          box-shadow: inset 0 0 0 2px var(--ptt-active-color);
        }

        .icon-wrap {
          width: ${layout === "vertical" ? verticalIconSize : horizontalIconSize};
          height: ${layout === "vertical" ? verticalIconSize : horizontalIconSize};
          border-radius: ${layout === "vertical" ? "14px" : horizontalRadius};
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex: 0 0 auto;
          color: var(--ptt-idle-icon-color);
          background: rgba(var(--rgb-primary-text-color, 255, 255, 255), 0.08);
          transition: color 120ms ease, background-color 120ms ease, transform 90ms ease;
        }

        .ready .icon-wrap,
        .connecting .icon-wrap {
          color: var(--ptt-active-color);
          background: color-mix(in srgb, var(--ptt-active-color) 18%, transparent);
        }

        .active .icon-wrap {
          color: var(--ptt-active-color);
          background: color-mix(in srgb, var(--ptt-active-color) 26%, transparent);
          transform: scale(0.96);
        }

        .error .icon-wrap {
          color: var(--error-color, #db4437);
          background: color-mix(in srgb, var(--error-color, #db4437) 18%, transparent);
        }

        ha-icon {
          --mdc-icon-size: ${layout === "vertical"
            ? (this._config.compact ? "24px" : "28px")
            : (this._config.compact ? "20px" : "22px")};
          width: var(--mdc-icon-size);
          height: var(--mdc-icon-size);
        }

        .text {
          min-width: 0;
          display: ${this._config.show_name || this._config.show_state ? "flex" : "none"};
          flex-direction: column;
          justify-content: center;
          gap: 2px;
          line-height: 1.25;
        }

        .vertical .text {
          align-items: center;
        }

        .primary {
          display: ${this._config.show_name ? "block" : "none"};
          max-width: 100%;
          color: var(--primary-text-color, #fff);
          font-size: 14px;
          font-weight: 600;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .secondary {
          display: ${this._config.show_state ? "block" : "none"};
          max-width: 100%;
          color: ${error ? "var(--error-color, #db4437)" : "var(--secondary-text-color, #bdbdbd)"};
          font-size: 12px;
          font-weight: 600;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .vertical .primary,
        .vertical .secondary {
          white-space: normal;
          text-align: center;
        }

        .spinner {
          position: absolute;
          top: 8px;
          right: 8px;
          display: ${connecting ? "block" : "none"};
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: var(--ptt-active-color);
          animation: pulse 800ms ease-in-out infinite alternate;
        }

        @keyframes pulse {
          from { opacity: 0.25; transform: scale(0.8); }
          to { opacity: 1; transform: scale(1.15); }
        }
      </style>

      <ha-card class="${active ? "active" : ""}">
        <button
          class="ptt ${layout} ${active ? "active" : ""} ${connecting ? "connecting" : ""} ${ready ? "ready" : ""} ${error ? "error" : ""}"
          type="button"
          aria-label="${this._escapeHtml(this._config.aria_label)}"
          aria-pressed="${active ? "true" : "false"}"
          title="${this._escapeHtml(error ? this._error : this._config.idle_text)}">
          <span class="icon-wrap">
            <ha-icon icon="${this._escapeHtml(active ? this._config.active_icon : this._config.icon)}"></ha-icon>
          </span>
          <span class="text">
            <span class="primary">${this._escapeHtml(this._config.name)}</span>
            <span class="secondary">${this._escapeHtml(secondary)}</span>
          </span>
          <span class="spinner" aria-hidden="true"></span>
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

  _escapeCss(value) {
    // CSS custom values are user-authored YAML. Restrict characters that could break
    // out of a single property value while still allowing colors/variables/functions.
    return String(value ?? "").replace(/[;{}<>]/g, "").trim();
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
