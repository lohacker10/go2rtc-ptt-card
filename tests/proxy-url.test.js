const fs = require("fs");
const vm = require("vm");
const assert = require("assert");

const registry = new Map();
class HTMLElement {
  attachShadow() {
    this.shadowRoot = { innerHTML: "", querySelector: () => null };
    return this.shadowRoot;
  }
}

global.HTMLElement = HTMLElement;
global.customElements = {
  get: (name) => registry.get(name),
  define: (name, klass) => registry.set(name, klass),
};
global.window = {
  location: {
    origin: "https://ha.example.test",
    href: "https://ha.example.test/lovelace/test",
    protocol: "https:",
  },
  customCards: [],
  addEventListener() {},
  removeEventListener() {},
};
global.document = {
  addEventListener() {},
  removeEventListener() {},
  visibilityState: "visible",
};
global.navigator = { mediaDevices: {} };
global.URL = URL;

vm.runInThisContext(fs.readFileSync("go2rtc-ptt-card.js", "utf8"));
const Card = registry.get("go2rtc-ptt-card");
assert(Card, "custom element must be registered");

(async () => {
  const card = new Card();
  card.setConfig({ stream: "front_door_twoway", frigate_proxy: true });

  let request;
  card.hass = {
    callWS: async (req) => {
      request = req;
      return { path: `${req.path}&authSig=TEST_SIGNATURE` };
    },
  };

  const targets = await card._getSignalingTargets();
  assert.strictEqual(targets.length, 2, "modern and legacy proxy targets should exist");

  const url = await targets[0].resolve();
  assert.strictEqual(request.type, "auth/sign_path");
  assert(request.path.startsWith("/api/frigate/go2rtc/ws/api/ws?"));
  assert(request.path.includes("src=front_door_twoway"));
  assert(request.path.includes("media=microphone"));
  assert(url.startsWith("wss://ha.example.test/api/frigate/go2rtc/ws/api/ws?"));
  assert(url.includes("authSig=TEST_SIGNATURE"));

  const direct = new Card();
  direct.setConfig({
    stream: "front_door_twoway",
    server: "https://go2rtc.example.test",
  });
  const directUrl = direct._buildDirectWsUrl();
  assert(directUrl.startsWith("wss://go2rtc.example.test/api/ws?"));
  assert(directUrl.includes("src=front_door_twoway"));
  assert(directUrl.includes("media=microphone"));

  console.log("proxy/direct URL regression tests passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
