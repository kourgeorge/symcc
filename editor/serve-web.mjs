// Built by scripts/build-editor.sh from src/hosts/web/serve-web.ts: do not edit by hand.
import { createRequire as __symccRequire } from 'node:module'; const require = __symccRequire(import.meta.url);

// ../web/serve-web.ts
import { spawn as spawn3 } from "node:child_process";
import { closeSync, mkdirSync, openSync, realpathSync } from "node:fs";
import { chmod, readFile as readFile3, realpath as realpath2, rename as rename2, unlink, writeFile as writeFile2 } from "node:fs/promises";
import { connect } from "node:net";
import { homedir } from "node:os";
import { basename, delimiter, dirname as dirname2, join as join2, resolve as resolve2, sep as sep2 } from "node:path";
import { fileURLToPath } from "node:url";

// extension/src/engine.ts
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
var RESTARTS = 3;
var QUEUED = 200;
var closing = (child) => child;
var Engine = class {
  constructor(o, on) {
    this.o = o;
    this.on = on;
  }
  child;
  next = 1;
  pending = /* @__PURE__ */ new Map();
  queue = [];
  crashes = 0;
  stopping = false;
  /** The pending start after a crash; stop() cancels it. */
  again;
  state = { state: "stopped" };
  start() {
    if (this.child) return;
    this.stopping = false;
    this.set({ state: "starting" });
    const args = [this.o.serve(), "--root", this.o.root, ...this.o.args?.() ?? []];
    const own = this.o.node?.();
    const node = own || process.execPath;
    const env = { ...process.env, SYMCC_DEBUG: "1", ...this.o.env?.(), ...own ? {} : { ELECTRON_RUN_AS_NODE: "1" } };
    this.on.log(`starting: ${node} ${args.join(" ")}`);
    const child = spawn(node, args, { cwd: this.o.root, env, stdio: ["pipe", "pipe", "pipe"] });
    this.child = child;
    createInterface({ input: child.stdout }).on("line", (line) => this.line(line));
    createInterface({ input: child.stderr }).on("line", (line) => this.on.log(line));
    let ended = false;
    const end = () => {
      if (ended || this.child !== child) return false;
      ended = true;
      this.child = void 0;
      this.rejectPending();
      return true;
    };
    child.on("error", (err) => {
      if (child.pid !== void 0) return this.on.log(`symcc: ${err.message}`);
      this.on.log(`couldn't start symcc: ${err.message}`);
      if (!end()) return;
      this.queue = [];
      if (this.stopping) return this.set({ state: "stopped" });
      this.set({ state: "failed", text: `couldn't start symcc: ${err.message}. Check symcc.nodePath.` });
    });
    child.stdin?.on("error", (err) => this.on.log(`couldn't write to symcc: ${err.message}`));
    const first = this.o.first?.();
    if (first) child.stdin?.write(`${JSON.stringify(first)}
`);
    const exited = (code, signal) => {
      if (!end()) return;
      this.on.log(`symcc ended (${signal ?? `exit ${code}`})`);
      if (this.stopping) return this.set({ state: "stopped" });
      if (++this.crashes > RESTARTS) return this.set({ state: "failed", text: `symcc stopped ${RESTARTS + 1} times. Its log has the reason.` });
      this.again = setTimeout(() => {
        this.again = void 0;
        this.start();
      }, 1e3 * this.crashes);
    };
    child.on("exit", exited);
    closing(child).on("close", exited);
  }
  rejectPending() {
    for (const p of this.pending.values()) p.reject(new Error("symcc stopped"));
    this.pending.clear();
  }
  set(s) {
    this.state = s;
    this.on.state(s);
  }
  line(line) {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return this.on.log(line);
    }
    if (m.event === "ready") {
      this.crashes = 0;
      this.on.ready(m);
      this.set({ state: "ready" });
      for (const q of this.queue.splice(0)) this.child?.stdin?.write(q);
      return;
    }
    if (m.event === "webview") return this.on.webview(m.message, m.surface === "panel" || m.surface === "side" ? m.surface : void 0);
    if (m.event === "editor" && m.action && typeof m.action === "object") return this.on.editor(m.action);
    const p = typeof m.id === "number" ? this.pending.get(m.id) : void 0;
    if (!p) return;
    this.pending.delete(m.id);
    if (m.ok) p.resolve(m);
    else p.reject(new Error(typeof m.error === "string" ? m.error : "symcc refused it"));
  }
  /** Sends a line that has no answer; while serve starts it waits (the newest few). */
  send(l) {
    const text = `${JSON.stringify(l)}
`;
    if (this.child?.stdin && this.state.state === "ready") return void this.child.stdin.write(text);
    this.queue = [...this.queue, text].slice(-QUEUED);
  }
  /** Sends a request; resolves with serve's answer. */
  request(r) {
    const child = this.child;
    if (!child?.stdin || this.state.state !== "ready") return Promise.reject(new Error("symcc is still starting, try again in a moment"));
    const id = this.next++;
    return new Promise((resolve3, reject) => {
      this.pending.set(id, { resolve: resolve3, reject });
      child.stdin.write(`${JSON.stringify({ ...r, id })}
`);
    });
  }
  /** Stops serve the way it stops itself (its workers are stopped and their tasks go back to "todo"). */
  async stop() {
    const child = this.child;
    this.queue = [];
    if (this.again) clearTimeout(this.again);
    this.again = void 0;
    this.crashes = 0;
    if (!child) return void (this.state.state !== "stopped" && this.set({ state: "stopped" }));
    this.stopping = true;
    if (child.pid === void 0) {
      this.child = void 0;
      this.rejectPending();
      return this.set({ state: "stopped" });
    }
    const ended = new Promise((r) => {
      child.once("exit", () => r());
      closing(child).once("close", () => r());
    });
    child.kill("SIGTERM");
    const late = setTimeout(() => child.kill("SIGKILL"), 2e4);
    await ended;
    clearTimeout(late);
  }
  async restart() {
    await this.stop();
    this.start();
  }
};

// ../web/web-front.ts
import { randomBytes } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { createServer } from "node:http";
import { hostname, networkInterfaces } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import * as nodeZlib from "node:zlib";

// ../web/web-words.ts
var APP = { vscode: "VS Code", claude: "Claude Code" };
var boundSet = (client = "vscode") => `set in ${APP[client]}`;
var BOUND_SET = boundSet("vscode");
var boundClosed = (client = "vscode") => `No connection to ${APP[client]}. It may be closed, or the network or link is down. ` + (client === "claude" ? "Run /symcc-web bind in Claude Code again, or start an own web board with /symcc-web." : "Reopen VS Code, or start an own web board with /symcc-web.");
var BOUND_CLOSED = boundClosed("vscode");

// ../web/web-front.ts
function reportPageIn(root) {
  const pages = ["board.html", "stats.html"].map((f) => join(root, ".symcc", f));
  return async (file) => {
    try {
      const real = await realpath(resolve(root, file));
      const ok = pages.includes(real) || real.startsWith(join(root, ".symcc", "reports") + sep) && extname(real) === ".html";
      if (!ok) return null;
      return await readFile(real, "utf8");
    } catch {
      return null;
    }
  };
}
var LAN_WARNING = "Anyone on your network who has this link can control the board; use --local to keep it on this machine.";
function machineNetwork() {
  const v4 = [];
  const v6 = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.internal) continue;
      const family = String(a.family);
      if (family === "IPv4" || family === "4") v4.push(a.address);
      else if ((family === "IPv6" || family === "6") && !/^fe[89ab]/i.test(a.address)) v6.push(a.address);
    }
  }
  let name = "";
  try {
    name = hostname();
  } catch {
  }
  return { hostname: name, addresses: [.../* @__PURE__ */ new Set([...v4, ...v6])] };
}
var urlHost = (address) => address.includes(":") ? `[${address}]` : address;
function machineNames(lan, net) {
  const names = /* @__PURE__ */ new Set(["127.0.0.1", "localhost"]);
  if (!lan) return names;
  names.add("[::1]");
  const n = net();
  const host = n.hostname.toLowerCase();
  if (/^[a-z0-9.-]+$/.test(host) && host !== "") {
    names.add(host);
    if (host.endsWith(".local")) names.add(host.slice(0, -".local".length));
    else if (!host.includes(".")) names.add(`${host}.local`);
  }
  for (const a of n.addresses) names.add(urlHost(a.toLowerCase()));
  return names;
}
function splitHost(host) {
  const m = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?$/.exec(host.toLowerCase());
  if (!m) return void 0;
  return { name: m[1], port: m[2] === void 0 ? 80 : Number(m[2]) };
}
var TYPES = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png"
};
var MAX_POST = 1024 * 1024;
var EDITOR_ONLY = /* @__PURE__ */ new Set(["log", "open-settings", "choose-symcc", "update-symcc", "providers-set", "api-key"]);
var BOUND_ONLY = /* @__PURE__ */ new Set(["editor-setting", "agents-set", "proxy"]);
var attr = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
var tabTitle = (project) => project?.trim() ? `symcc | ${project.trim()}` : "symcc";
function proxyBlank(m) {
  if (m.type === "editor") return { ...m, settings: { ...m.settings, proxy: "" } };
  const n = m;
  if (n.type === "network" && n.problem) return { ...n, problem: { ...n.problem, proxy: "" } };
  return m;
}
var REPLIES = /* @__PURE__ */ new Set(["reply", "provider-checked", "session-data"]);
var FRONT_IDS = 1e9;
var BEAT_MS = 15e3;
var POLL_MS = 25e3;
var BACKLOG = 200;
var POLL_GONE_MS = 6e4;
var POLL_PENDING = 1e3;
var WRONG_PER_MINUTE = 10;
var WRONG_WAIT_MS = 200;
var WRONG_CLIENTS = 1e4;
var LOOPBACK = /* @__PURE__ */ new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
var VIEWS_KEPT = 4;
var NOTICE_MS = 1e3;
var NOTICE_STALE_MS = 3e4;
var NOTICE_POLL_GAP_MS = 5e3;
function noticeOf(text) {
  let n;
  try {
    n = JSON.parse(text ?? "");
  } catch {
    return void 0;
  }
  if (!isRecord(n) || typeof n.at !== "number" || typeof n.line !== "string" || typeof n.needs_you !== "boolean") return void 0;
  const notify = n.notify;
  if (notify !== "voice" && !(typeof notify === "string" && /^sound [1-7]$/.test(notify))) return void 0;
  const set = typeof n.set === "number" && n.set >= 1 && n.set <= 7 ? Math.floor(n.set) : 1;
  return { at: n.at, message: { type: "web-notice", line: n.line.slice(0, 300), needsYou: n.needs_you, notify, set } };
}
var isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
function idList(v) {
  if (!Array.isArray(v)) return false;
  const ids = /* @__PURE__ */ new Set();
  for (const x of v) {
    if (!isRecord(x) || typeof x.id !== "string" || ids.has(x.id)) return false;
    ids.add(x.id);
  }
  return true;
}
function viewJson(view) {
  const json = /* @__PURE__ */ new Map();
  for (const [k, v] of Object.entries(view)) {
    const text = JSON.stringify(v);
    if (text !== void 0) json.set(k, text);
  }
  return json;
}
var sameJson = (a, b) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
function viewPatch(from, to) {
  const set = {};
  const items = {};
  for (const [k, text] of to.json) {
    if (from.json.get(k) === text) continue;
    const was = from.view[k];
    const now = to.view[k];
    if (from.json.has(k) && idList(was) && idList(now)) {
      const old = new Map(was.map((x) => [x.id, JSON.stringify(x)]));
      const changed = {};
      for (const x of now) if (old.get(x.id) !== JSON.stringify(x)) changed[x.id] = x;
      items[k] = { ids: now.map((x) => x.id), set: changed };
    } else set[k] = now;
  }
  const del = [...from.json.keys()].filter((k) => !to.json.has(k));
  return { type: "view-patch", base: from.n, vn: to.n, set, del, ...Object.keys(items).length ? { items } : {} };
}
function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
var header = (req, name) => {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
};
function acceptsGzip(req) {
  let star = false;
  for (const part of (header(req, "accept-encoding") ?? "").toLowerCase().split(",")) {
    const [name = "", ...params] = part.split(";").map((s) => s.trim());
    const q = params.find((p) => p.startsWith("q="));
    const ok = q === void 0 || Number(q.slice(2)) > 0;
    if (name === "gzip" || name === "x-gzip") return ok;
    if (name === "*") star = ok;
  }
  return star;
}
var packs = (type) => /^(text\/|application\/json|image\/svg)/.test(type);
var zlib = nodeZlib;
function cookie(req, name) {
  for (const part of (header(req, "cookie") ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return void 0;
}
var newToken = () => randomBytes(24).toString("hex");
async function startWebFront(backend, o) {
  const webview = resolve(o.webview);
  const icon = resolve(o.icon ?? join(webview, "..", "..", "website", "media", "favicon.svg"));
  let token = o.token ?? newToken();
  const log = o.log ?? ((line) => process.stderr.write(`symcc web: ${line}
`));
  const gzipped = /* @__PURE__ */ new WeakSet();
  const clients = /* @__PURE__ */ new Map();
  let tabsTold = 0;
  const tabsChanged = () => {
    if (clients.size === tabsTold) return;
    tabsTold = clients.size;
    o.onTabs?.(tabsTold);
  };
  let seq = 0;
  let floor = 0;
  let lastView;
  let lastChat;
  const others = [];
  const record = (data, event) => {
    const e = { seq: ++seq, data, ...event ? { event } : {} };
    const type = !event && data && typeof data === "object" ? data.type : void 0;
    if (type === "view") lastView = e;
    else if (type === "chat") lastChat = e;
    else {
      others.push(e);
      if (others.length > BACKLOG) floor = others.shift().seq;
    }
  };
  const views = [];
  const patches = /* @__PURE__ */ new Map();
  const viewMessage = (base) => {
    const now = views.at(-1);
    const from = base === void 0 ? void 0 : views.find((v) => v.n === base);
    if (!from || from === now) return lastView.data;
    let patch = patches.get(from.n);
    if (!patch) patches.set(from.n, patch = viewPatch(from, now));
    return patch;
  };
  let viewN = 0;
  const newView = (m) => {
    if (!isRecord(m.view)) {
      views.length = 0;
      patches.clear();
      for (const c of clients.values()) c.view = void 0;
      return toAll(m);
    }
    const json = viewJson(m.view);
    const last = views.at(-1);
    if (last && sameJson(last.json, json)) return;
    const held = { n: ++viewN, view: m.view, json };
    views.push(held);
    if (views.length > VIEWS_KEPT) views.shift();
    patches.clear();
    record({ ...m, vn: held.n });
    lastView.n = held.n;
    for (const c of clients.values()) {
      if (!c.res) {
        flush(c);
        continue;
      }
      write(c, viewMessage(c.view));
      c.view = held.n;
    }
  };
  const viewAgain = (c) => {
    const now = views.at(-1);
    if (!c.res || !now) return;
    write(c, lastView.data);
    c.view = now.n;
  };
  const missed = (c, after) => {
    const gap = after === void 0 || after < floor || after > seq;
    const p = c.poll;
    let view = lastView;
    if (lastView?.n !== void 0) {
      const knows = !gap && p.viewAt !== void 0 && after >= p.viewAt.seq;
      const base = knows && (!p.full || p.viewAt.whole) ? p.viewAt.n : void 0;
      p.full = false;
      view = base === lastView.n ? void 0 : { seq: lastView.seq, data: viewMessage(base), n: lastView.n };
    } else if (!gap && lastView && lastView.seq <= after) view = void 0;
    const from = gap ? [view, lastChat] : [view, lastChat, ...others].filter((e) => e && (e === view || e.seq > after));
    const own = gap ? p.pending : p.pending.filter((e) => e.seq > after);
    const messages = [...from, ...own].filter((e) => e !== void 0).sort((a, b) => a.seq - b.seq);
    return { gap, messages };
  };
  const answer = (c, got) => {
    const w = c.poll.waiting;
    if (!w) return;
    clearTimeout(w.timer);
    c.poll.waiting = void 0;
    c.poll.seenMs = Date.now();
    const sent = got.messages.find((e) => e.n !== void 0);
    if (sent) c.poll.viewAt = { n: sent.n, seq, whole: sent.data.type === "view" };
    const body = { seq, messages: got.messages.map((e) => e.event ? { event: e.event, data: e.data } : { data: e.data }), ...got.gap ? { gap: true } : {} };
    send(w.res, 200, JSON.stringify(body), "application/json; charset=utf-8");
  };
  const flush = (c) => {
    const w = c.poll?.waiting;
    if (!w) return;
    const got = missed(c, w.after);
    if (got.gap || got.messages.length) answer(c, got);
  };
  const end = (c) => {
    if (c.gz) c.gz.end();
    else c.res?.end();
    if (c.poll?.waiting) answer(c, { gap: false, messages: [] });
  };
  const write = (c, data, event) => {
    if (c.res) {
      const text = `${event ? `event: ${event}
` : ""}data: ${JSON.stringify(data)}

`;
      if (!c.gz) return void c.res.write(text);
      if (c.gz.destroyed || c.gz.writableEnded) return;
      c.gz.write(text);
      return void c.gz.flush(zlib.constants.Z_SYNC_FLUSH);
    }
    const p = c.poll;
    p.pending.push({ seq: ++seq, data, ...event ? { event } : {} });
    if (p.pending.length > POLL_PENDING) p.pending.shift();
    flush(c);
  };
  const toAll = (data, event) => {
    record(data, event);
    for (const c of clients.values()) {
      if (c.res) write(c, data, event);
      else flush(c);
    }
  };
  const asked = /* @__PURE__ */ new Map();
  let lastStatus;
  let nextId = FRONT_IDS;
  let linkRun;
  const toTab = (m) => {
    const to = asked.get(m.id);
    if (!to) return;
    if (m.type === "reply") asked.delete(m.id);
    const c = clients.get(to.client);
    if (c) write(c, { ...m, id: to.id });
  };
  backend.onEvent((e) => {
    if (e.kind === "state") {
      if (e.state.state !== "ready") asked.clear();
      return toAll({ type: "engine", engine: e.state });
    }
    if (e.kind === "webview") {
      if (e.surface === "side") return;
      const m = e.message;
      if (m && typeof m.type === "string" && REPLIES.has(m.type) && typeof m.id === "number") return toTab(m);
      if (m && m.type === "view") return newView(m);
      return toAll(o.bound && m ? proxyBlank(m) : e.message);
    }
    const a = e.action;
    if (a.do === "confirm") {
      if (clients.size) toAll(a, "host");
      else backend.send({ op: "confirmed", id: a.id, ok: false });
    } else if (a.do === "show-text" || a.do === "copy") toAll(a, "host");
    else if (a.do === "open-board") toAll({ type: "go", page: a.page ?? "tasks", ...a.task ? { task: a.task } : {} });
    else if (a.do === "open-file") {
      if (backend.openFile) backend.openFile(a);
      else toAll({ do: "notify", level: "warning", text: `Could not open ${a.path} here (no editor).` }, "host");
    } else if (a.do === "notify" && !a.board) toAll(a, "host");
    else if (a.do === "toast") toAll(a, "host");
    else if (a.do === "status") {
      lastStatus = a;
      toAll(a, "host");
    } else if (a.do === "setting") {
      if (o.bound) log(`setting ${a.key}: a board bound to the editor's chat changes none of its settings; ignored`);
      else void backend.setting?.(a.key, a.value);
    }
  });
  const fromPage = (clientId, client, m, base) => {
    if (m.type === "ready") {
      if (client) {
        if (client.poll) client.poll.full = true;
        write(client, { type: "engine", engine: backend.state() });
        if (backend.editorInfo) write(client, o.bound ? proxyBlank(backend.editorInfo()) : backend.editorInfo());
        viewAgain(client);
        if (lastStatus) write(client, lastStatus, "host");
      }
    } else if (m.type === "restart") return void backend.restart?.();
    else if (o.bound && BOUND_ONLY.has(m.type)) {
      log(`${m.type}: a board bound to the editor's chat changes none of its settings; ignored`);
      if (client && typeof m.id === "number") write(client, { type: "reply", id: m.id, ok: false, text: `This board is bound to ${o.bound.client === "claude" ? "Claude Code's" : "VS Code's"} chat: that is ${boundSet(o.bound.client)}.` });
      return;
    } else if (m.type === "editor-setting") return void backend.setting?.(m.key, m.value);
    else if (m.type === "open-board") {
      if (client) write(client, { type: "go", page: typeof m.page === "string" ? m.page : "tasks", ...typeof m.task === "string" ? { task: m.task } : {} });
      return;
    } else if (m.type === "pick-folder") {
      if (client && typeof m.id === "number") write(client, { type: "reply", id: m.id, ok: true, text: "" });
      return;
    } else if (m.type === "read-file") {
      if (!client || typeof m.id !== "number") return;
      const id = m.id;
      const file = typeof m.path === "string" ? m.path : "";
      const read = backend.readFile ?? (async () => null);
      return void read(file).then(
        (text) => write(client, text === null ? { type: "reply", id, ok: false, text: `Could not read ${file}.` } : { type: "reply", id, ok: true, text })
      );
    } else if (m.type === "web-confirmed") {
      if (typeof m.id === "number") backend.send({ op: "confirmed", id: m.id, ok: m.ok === true });
      return;
    } else if (m.type === "new-link") {
      const id = typeof m.id === "number" ? m.id : void 0;
      const reply = (ok, text) => client && id !== void 0 && write(client, { type: "reply", id, ok, text });
      if (!backend.newLink) return void reply(false, "This board has no New link: its link is the one its editor gave.");
      if (!linkRun) {
        const next = newToken();
        const run2 = { next, saved: backend.newLink(next), holds: [] };
        linkRun = run2;
        void run2.saved.then(
          async () => {
            for (let n = -1; n !== run2.holds.length; ) {
              n = run2.holds.length;
              await Promise.all(run2.holds);
            }
            linkRun = void 0;
            setToken(next);
          },
          () => {
            linkRun = void 0;
          }
        );
      }
      const run = linkRun;
      run.holds.push(
        run.saved.then(
          async () => {
            const seen = client?.poll?.seenMs;
            reply(true, `${base}/?token=${run.next}`);
            for (let until = Date.now() + 3e3; client?.poll && client.poll.seenMs === seen && clients.get(clientId) === client && Date.now() < until; )
              await new Promise((done) => setTimeout(done, 50));
          },
          (e) => {
            log(`new-link: ${e.message}`);
            reply(false, `Could not make a new link: ${e.message}`);
          }
        )
      );
      return;
    } else if (EDITOR_ONLY.has(m.type)) return log(`${m.type}: only an editor can do that; ignored`);
    if (m.type === "get-task" || m.type === "get-part") return backend.send({ op: "webview", surface: "panel", message: { ...m, tab: clientId }, web: true });
    if (typeof m.id === "number") {
      const id = nextId++;
      asked.set(id, { client: clientId, id: m.id });
      return backend.send({ op: "webview", surface: "panel", message: { ...m, id }, web: true });
    }
    backend.send({ op: "webview", surface: "panel", message: m, web: true });
  };
  let port = 0;
  const lan = o.local !== true;
  const net = o.network ?? machineNetwork;
  const cookieName = () => `symcc_web_${port}`;
  let tunnel;
  const viaTunnel = (req) => {
    const host = (header(req, "host") ?? "").toLowerCase();
    return tunnel !== void 0 && (host === tunnel || host === `${tunnel}:443`);
  };
  const clientIp = (req) => {
    const socket = req.socket?.remoteAddress ?? "";
    const cf = header(req, "cf-connecting-ip");
    return cf && LOOPBACK.has(socket) && viaTunnel(req) ? `cf ${cf.trim().slice(0, 64)}` : socket;
  };
  const wrong = /* @__PURE__ */ new Map();
  const wrongNow = (ip) => {
    const since = Date.now() - 6e4;
    const list = (wrong.get(ip) ?? []).filter((t) => t > since);
    if (list.length) wrong.set(ip, list);
    else wrong.delete(ip);
    return list;
  };
  const refusal = (req, url2) => {
    const host = (header(req, "host") ?? "").toLowerCase();
    const tunneled = viaTunnel(req);
    const at2 = splitHost(host);
    if (!tunneled && (!at2 || at2.port !== port || !machineNames(lan, net).has(at2.name))) return "wrong Host";
    const origin = header(req, "origin");
    if (origin !== void 0 && origin.toLowerCase() !== (tunneled ? `https://${tunnel}` : `http://${host}`)) return "wrong Origin";
    if (req.method === "POST" && origin === void 0) return "a POST with no Origin";
    const pageOpen = req.method === "GET" && (url2.pathname === "/" || url2.pathname === "/index.html") && header(req, "sec-fetch-mode") === "navigate" && header(req, "sec-fetch-dest") === "document";
    if (header(req, "sec-fetch-site") === "cross-site" && !pageOpen) return "cross-site";
    const given = url2.searchParams.get("token") ?? cookie(req, cookieName());
    if (given === void 0) return "no token";
    if (!sameText(given, token)) return "wrong token";
    return void 0;
  };
  const send = (res, status, body, type = "text/plain; charset=utf-8", more = {}) => {
    const gz = gzipped.has(res) && packs(type) && body.length > 0;
    res.writeHead(status, {
      "content-type": type,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      ...packs(type) ? { vary: "Accept-Encoding" } : {},
      ...gz ? { "content-encoding": "gzip" } : {},
      ...more
    });
    res.end(gz ? zlib.gzipSync(body) : body);
  };
  const handle = async (req, res) => {
    let url2;
    try {
      url2 = new URL(req.url ?? "/", "http://127.0.0.1");
    } catch {
      return send(res, 400, "bad request\n");
    }
    const ip = viaTunnel(req) ? clientIp(req) : void 0;
    if (ip !== void 0 && wrongNow(ip).length >= WRONG_PER_MINUTE) {
      log(`refused ${req.method} ${url2.pathname}: too many wrong tokens from ${ip} in a minute`);
      return send(res, 429, "too many wrong tokens; try again in a minute\n", void 0, { "retry-after": "60" });
    }
    const why = refusal(req, url2);
    if (why) {
      log(`refused ${req.method} ${url2.pathname}: ${why}`);
      if (why === "wrong token" && ip !== void 0) {
        const list = wrongNow(ip);
        list.push(Date.now());
        if (!wrong.has(ip) && wrong.size >= WRONG_CLIENTS) wrong.delete(wrong.keys().next().value);
        wrong.set(ip, list);
        await new Promise((done) => setTimeout(done, list.length * (o.wrongWaitMs ?? WRONG_WAIT_MS)));
      }
      return send(res, 403, "forbidden\n");
    }
    if (acceptsGzip(req)) gzipped.add(res);
    const clientId = (url2.searchParams.get("client") ?? "").slice(0, 64);
    const tunneled = viaTunnel(req);
    if (req.method === "GET" && (url2.pathname === "/" || url2.pathname === "/index.html")) {
      if (tunneled && url2.searchParams.has("token")) {
        url2.searchParams.delete("token");
        const rest = url2.searchParams.toString();
        return send(res, 302, "", void 0, {
          location: `${url2.pathname}${rest ? `?${rest}` : ""}`,
          "set-cookie": `${cookieName()}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/`
        });
      }
      const nonce = randomBytes(16).toString("base64");
      let html = o.page.replaceAll("{{NONCE}}", nonce).replaceAll("{{TOKEN}}", token);
      if (o.bound) html = html.replace(/<body\b([^>]*)>/, (_, a) => `<body${a} data-bound="${attr(o.bound.folder)}"${o.bound.client === "claude" ? ' data-bound-client="claude"' : ""} data-closed="${attr(boundClosed(o.bound.client))}">`);
      if (o.project?.trim()) {
        const title = attr(tabTitle(o.project));
        html = html.replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`).replace(/<body\b([^>]*)>/, (_, a) => `<body${a} data-title="${title}">`);
      }
      if (o.poll || tunneled) html = html.replace(/<body\b([^>]*)>/, (_, a) => `<body${a} data-poll="1">`);
      const csp = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'self' 'nonce-${nonce}'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
      return send(res, 200, html, "text/html; charset=utf-8", {
        "content-security-policy": csp,
        "set-cookie": `${cookieName()}=${token}; HttpOnly;${tunneled ? " Secure;" : ""} SameSite=Lax; Path=/`
      });
    }
    if (req.method === "GET" && url2.pathname.startsWith("/webview/")) {
      let file;
      try {
        file = resolve(webview, decodeURIComponent(url2.pathname.slice("/webview/".length)));
      } catch {
        return send(res, 400, "bad path\n");
      }
      const type = TYPES[extname(file)];
      if (!file.startsWith(webview + sep) || !type) return send(res, 404, "not found\n");
      const body = await readFile(file).catch(() => void 0);
      return body ? send(res, 200, body, type) : send(res, 404, "not found\n");
    }
    if (req.method === "GET" && url2.pathname === "/favicon.svg") {
      const body = await readFile(icon).catch(() => void 0);
      return body ? send(res, 200, body, "image/svg+xml") : send(res, 404, "not found\n");
    }
    if (req.method === "GET" && url2.pathname === "/events") {
      if (!clientId) return send(res, 400, "no client\n");
      const zip = gzipped.has(res);
      res.writeHead(200, {
        "content-type": "text/event-stream",
        // no-transform and no buffering: a proxy on the way must pass each event on at once, as it is
        "cache-control": "no-store, no-transform",
        "x-accel-buffering": "no",
        "x-content-type-options": "nosniff",
        vary: "Accept-Encoding",
        ...zip ? { "content-encoding": "gzip" } : {},
        connection: "keep-alive"
      });
      const client = { id: clientId, res };
      if (zip) {
        const gz = zlib.createGzip();
        gz.on("error", () => res.end());
        gz.pipe(res);
        res.on("close", () => gz.destroy());
        client.gz = gz;
        gz.write(": symcc\nretry: 1000\n\n");
        gz.flush(zlib.constants.Z_SYNC_FLUSH);
      } else res.write(": symcc\nretry: 1000\n\n");
      const old = clients.get(clientId);
      if (old) end(old);
      clients.set(clientId, client);
      tabsChanged();
      const left = () => {
        if (clients.get(clientId) === client) clients.delete(clientId);
        tabsChanged();
      };
      res.on("close", left);
      req.on("close", left);
      return;
    }
    if (req.method === "GET" && url2.pathname === "/poll") {
      if (!clientId) return send(res, 400, "no client\n");
      const raw = url2.searchParams.get("after");
      const after = raw !== null && /^\d{1,15}$/.test(raw) ? Number(raw) : void 0;
      let client = clients.get(clientId);
      if (!client?.poll) {
        if (client) end(client);
        client = { id: clientId, poll: { pending: [], seenMs: Date.now() } };
        clients.set(clientId, client);
        tabsChanged();
      }
      const p = client.poll;
      if (p.waiting) answer(client, { gap: false, messages: [] });
      p.seenMs = Date.now();
      if (after !== void 0 && after <= seq) p.pending = p.pending.filter((e) => e.seq > after);
      const c = client;
      const timer = setTimeout(() => answer(c, { gap: false, messages: [] }), o.pollMs ?? POLL_MS);
      const waiting = { res, after, timer };
      p.waiting = waiting;
      res.on("close", () => {
        if (p.waiting !== waiting) return;
        clearTimeout(timer);
        p.waiting = void 0;
      });
      return flush(client);
    }
    if (req.method === "POST" && url2.pathname === "/post") {
      const body = await new Promise((done) => {
        let text = "";
        let size = 0;
        req.on("data", (chunk) => {
          size += chunk.length;
          if (size > MAX_POST) {
            done(void 0);
            req.destroy();
          } else text += chunk.toString();
        });
        req.on("end", () => done(text));
        req.on("error", () => done(void 0));
      });
      if (body === void 0) return send(res, 413, "too large\n");
      let m;
      try {
        m = JSON.parse(body);
      } catch {
        return send(res, 400, "not JSON\n");
      }
      if (!m || typeof m !== "object" || Array.isArray(m) || typeof m.type !== "string") return send(res, 400, "not a message\n");
      fromPage(clientId, clients.get(clientId), m, tunneled ? `https://${tunnel}` : `http://${(header(req, "host") ?? "").toLowerCase()}`);
      return send(res, 204, "");
    }
    if (req.method === "GET" && url2.pathname === "/report-page") {
      const html = await backend.reportPage?.(url2.searchParams.get("file") ?? "") ?? null;
      if (html === null) return send(res, 404, "not found\n");
      return send(res, 200, html, "text/html; charset=utf-8", { "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" });
    }
    return send(res, 404, "not found\n");
  };
  const server = createServer((req, res) => {
    handle(req, res).catch((e) => {
      log(`error: ${e.message}`);
      try {
        send(res, 500, "error\n");
      } catch {
      }
    });
  });
  const listen = (address2) => new Promise((done, fail) => {
    server.on("error", fail);
    server.listen(o.port ?? 0, address2, () => {
      server.off("error", fail);
      done();
    });
  });
  let address = lan ? "::" : "127.0.0.1";
  try {
    await listen(address);
  } catch (e) {
    const code = e.code;
    if (address !== "::" || code !== "EAFNOSUPPORT" && code !== "EADDRNOTAVAIL") throw e;
    address = "0.0.0.0";
    await listen(address);
  }
  const at = server.address();
  port = typeof at === "object" && at ? at.port : 0;
  const beat = setInterval(() => {
    const now = Date.now();
    for (const c of clients.values()) {
      if (c.res) write(c, {}, "beat");
      else if (!c.poll.waiting && now - c.poll.seenMs > POLL_GONE_MS) clients.delete(c.id);
    }
    tabsChanged();
  }, o.beatMs ?? BEAT_MS);
  let noticeAt;
  let reading = false;
  const readNotice = async () => o.notified ? noticeOf(await readFile(o.notified, "utf8").catch(() => null)) : void 0;
  if (o.notified) noticeAt = (await readNotice())?.at ?? 0;
  const notices = o.notified ? setInterval(async () => {
    if (reading) return;
    reading = true;
    try {
      const n = await readNotice();
      if (!n || n.at === noticeAt) return;
      const fresh = noticeAt === void 0 || n.at > noticeAt;
      noticeAt = n.at;
      if (!fresh || Date.now() - n.at > NOTICE_STALE_MS) return;
      const now = Date.now();
      for (const c of clients.values()) if (c.res || c.poll?.waiting || now - (c.poll?.seenMs ?? 0) < NOTICE_POLL_GAP_MS) write(c, n.message);
    } finally {
      reading = false;
    }
  }, o.noticeMs ?? NOTICE_MS) : void 0;
  let closed;
  const close = () => closed ??= (async () => {
    clearInterval(beat);
    if (notices) clearInterval(notices);
    for (const c of clients.values()) end(c);
    clients.clear();
    await new Promise((done) => {
      server.close(() => done());
      server.closeAllConnections?.();
    });
  })();
  const url = (host) => `http://${host}:${port}/?token=${token}`;
  const urls = () => [
    url("127.0.0.1"),
    ...lan ? net().addresses.filter((a) => address === "::" || !a.includes(":")).map((a) => url(urlHost(a))) : [],
    ...tunnel ? [`https://${tunnel}/?token=${token}`] : []
  ];
  const setTunnel = (host) => {
    tunnel = host?.toLowerCase();
  };
  const setToken = (next) => {
    if (next === token) return;
    token = next;
    for (const c of clients.values()) end(c);
    clients.clear();
    tabsChanged();
  };
  return {
    get url() {
      return url("127.0.0.1");
    },
    urls,
    setTunnel,
    port,
    get token() {
      return token;
    },
    setToken,
    address,
    tabs: () => clients.size,
    close
  };
}

// ../web/web-tunnel.ts
import { spawn as spawn2 } from "node:child_process";
import { mkdir, readFile as readFile2, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
var TUNNEL_WAIT_MS = 2e4;
var TUNNEL_MARK = "(anywhere, via Cloudflare)";
var TUNNEL_NOTE = `The trycloudflare.com link works from anywhere, via Cloudflare.`;
var TUNNEL_WARNING = "Anyone with the Cloudflare link can run your agents; don't share it.";
var DOWNLOADS = "https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/";
var installLine = (platform = process.platform) => platform === "darwin" ? "brew install cloudflared" : `see ${DOWNLOADS}`;
var missingLine = (platform) => `No link from anywhere: cloudflared is not installed (${installLine(platform)}); the board runs on this machine and Wi-Fi only.`;
function tunnelHost(text) {
  for (const m of text.matchAll(/https:\/\/([a-z0-9-]+\.trycloudflare\.com)\b/gi)) {
    const name = m[1].toLowerCase();
    if (name !== "api.trycloudflare.com") return name;
  }
  return void 0;
}
function tunnelOn(text) {
  try {
    const j = JSON.parse(text);
    return !!j && typeof j === "object" && j.tunnel === true;
  } catch {
    return false;
  }
}
var readTunnelSetting = async (file) => tunnelOn(await readFile2(file, "utf8").catch(() => ""));
async function setTunnelSetting(file, on) {
  const text = await readFile2(file, "utf8").catch(() => "");
  let j = {};
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) j = parsed;
  } catch {
  }
  const was = j.tunnel === true;
  if (on) j.tunnel = true;
  else delete j.tunnel;
  if (was !== on) {
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.${Date.now()}.tmp`;
    try {
      await writeFile(tmp, `${JSON.stringify(j, null, 2)}
`);
      await rename(tmp, file);
    } catch (e) {
      await rm(tmp, { recursive: true, force: true }).catch(() => {
      });
      throw e;
    }
  }
  if (!on) return was ? "The link from anywhere is off: the next web board starts without cloudflared." : "The link from anywhere is already off.";
  if (was) return "The link from anywhere is already on.";
  return `The link from anywhere is on: each web board start (and bind) also starts cloudflared and shows a https://\u2026.trycloudflare.com link, no account needed (${installLine()} if it is missing). ${TUNNEL_WARNING}`;
}
function startTunnel(o) {
  const log = o.log ?? (() => void 0);
  const bin = o.bin ?? "cloudflared";
  const firstWait = o.restartMs ?? 2e3;
  let wait = firstWait;
  let host;
  let missing = false;
  let stopped = false;
  let child;
  let exited = Promise.resolve();
  let again;
  let first = true;
  let settle = () => void 0;
  const ready = new Promise((done2) => settle = done2);
  const done = (h) => {
    first = false;
    clearTimeout(timer);
    settle(h);
  };
  const timer = setTimeout(() => done(void 0), o.waitMs ?? TUNNEL_WAIT_MS);
  const run = () => {
    if (stopped) return;
    let seen = "";
    let c;
    try {
      c = spawn2(bin, ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${o.port}`], { stdio: ["ignore", "pipe", "pipe"] });
    } catch {
      missing = true;
      log(missingLine());
      return done(void 0);
    }
    child = c;
    const read = (chunk) => {
      if (host && child === c && seen === host) return;
      const h = tunnelHost(chunk.toString());
      if (!h || child !== c) return;
      seen = h;
      host = h;
      wait = firstWait;
      log(`the link from anywhere is https://${h}/ (cloudflared, pid ${c.pid ?? "?"})`);
      if (first) done(h);
      else o.onHost?.(h);
    };
    c.stderr?.on("data", read);
    c.stdout?.on("data", read);
    exited = new Promise((end) => {
      let ended = false;
      const over = (why) => {
        if (ended) return;
        ended = true;
        end();
        if (child === c) {
          child = void 0;
          host = void 0;
        }
        if (stopped) return;
        if (first) done(void 0);
        if (missing) return;
        log(`cloudflared ${why}; starting it again in ${Math.round(wait / 1e3)} s`);
        again = setTimeout(run, wait);
        wait = Math.min(wait * 2, 6e4);
      };
      c.on("error", (e) => {
        if (e.code === "ENOENT") {
          missing = true;
          log(missingLine());
        }
        over(`could not run: ${e.message}`);
      });
      c.on("exit", (code, signal) => over(`stopped (${signal ?? `exit ${code}`})`));
    });
  };
  run();
  return {
    host: () => host,
    ready,
    missing: () => missing,
    pid: () => child?.pid,
    stop: async () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(again);
      settle(void 0);
      const c = child;
      if (!c) return;
      c.kill("SIGTERM");
      const gone = await Promise.race([exited.then(() => true), new Promise((r) => setTimeout(() => r(false), 3e3))]);
      if (!gone) {
        c.kill("SIGKILL");
        await exited;
      }
      child = void 0;
      host = void 0;
    }
  };
}

// ../web/web-settings.ts
var WEB_KEYS = ["agents", "workerAgents", "leadModel", "workerModel", "proxy", "nodePath", "safety.toolList", "safety.checkCalls", "safety.undoCheck", "safety.sandbox", "safety.sandboxWritable"];
var isWebKey = (key) => typeof key === "string" && WEB_KEYS.includes(key);
var WEB_AGENTS = ["cursor", "copilot", "claude"];
var BOOLEAN = ["safety.toolList", "safety.checkCalls", "safety.undoCheck", "safety.sandbox"];
function webSettingValue(key, value) {
  if (!isWebKey(key)) return { why: `the web board keeps no setting ${String(key)}` };
  if (BOOLEAN.includes(key)) return typeof value === "boolean" ? { key, value } : { why: `${key} is on or off, not ${JSON.stringify(value)}` };
  if (key === "safety.sandboxWritable")
    return Array.isArray(value) && value.every((f) => typeof f === "string") ? { key, value: value.map((f) => f.trim()).filter(Boolean) } : { why: `${key} is a list of folders, not ${JSON.stringify(value)}` };
  if (typeof value !== "string") return { why: `${key} is a text, not ${JSON.stringify(value)}` };
  const v = value.trim();
  if ((key === "agents" || key === "workerAgents") && v && !WEB_AGENTS.includes(v)) return { why: `${key} is one of ${WEB_AGENTS.join(", ")}, not ${JSON.stringify(v)}` };
  return { key, value: v };
}
function parseWebSettings(text) {
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    return {};
  }
  if (!j || typeof j !== "object" || Array.isArray(j)) return {};
  const out = {};
  for (const [k, v] of Object.entries(j)) {
    const ok = webSettingValue(k, v);
    if (!("why" in ok)) out[ok.key] = ok.value;
  }
  return out;
}
function optionOf(args, name) {
  let v;
  for (let i = 0; i < args.length - 1; i++) if (args[i] === `--${name}`) v = args[i + 1];
  return v;
}
var SWITCHES = [
  ["safety.toolList", "--tool-list"],
  ["safety.checkCalls", "--check-calls"],
  ["safety.undoCheck", "--undo-check"]
];
function webServeArgs(set, args, delimiter2 = ":") {
  const out = [...args];
  const text = (key, option) => {
    const v = set[key];
    if (v) out.push(option, v);
  };
  text("agents", "--agents");
  text("workerAgents", "--worker-agents");
  text("leadModel", "--lead-model");
  text("workerModel", "--worker-model");
  for (const [key, option] of SWITCHES) if (set[key] !== void 0) out.push(option, set[key] ? "on" : "off");
  if (set["safety.sandbox"] !== void 0) out.push("--sandbox", set["safety.sandbox"] ? "on" : "off");
  const writable = set["safety.sandboxWritable"] ?? [];
  if (set["safety.sandbox"] && writable.length) out.push("--sandbox-writable", writable.join(delimiter2));
  return out;
}
function webAgents(set, args) {
  if (set.agents) return { id: set.agents, from: "file" };
  const a = optionOf(args, "agents")?.trim();
  return a ? { id: a, from: "args" } : { id: WEB_AGENTS[0], from: "none" };
}
function agentsNote(agents, env) {
  if (agents.id === "claude" && !env.ANTHROPIC_API_KEY?.trim()) return "The claude agents need ANTHROPIC_API_KEY; set it, or pick other agents in Settings.";
  if (agents.from === "none") return "This web board runs Cursor's agents: the client that started it (OpenCode, or a start by hand) has none the web board can run. Pick other agents in Settings.";
  return void 0;
}
function shownSettings(defaults, set, args) {
  const fromArgs = (name) => optionOf(args, name)?.trim() || void 0;
  const shown = { ...defaults, "safety.sandboxWritable": [...defaults["safety.sandboxWritable"]] };
  const argsWorker = fromArgs("worker-agents");
  const argsLead = fromArgs("lead-model");
  const argsWorkerModel = fromArgs("worker-model");
  if (argsWorker) shown.workerAgents = argsWorker;
  if (argsLead) shown.leadModel = argsLead;
  if (argsWorkerModel) shown.workerModel = argsWorkerModel;
  Object.assign(shown, set);
  shown.agents = webAgents(set, args).id;
  return shown;
}

// ../web/serve-web.ts
function browserCommand(platform, url) {
  if (platform === "darwin") return ["open", [url]];
  if (platform === "win32") return ["cmd", ["/c", "start", "", url]];
  return ["xdg-open", [url]];
}
function openInBrowser(url, log) {
  const [cmd, args] = browserCommand(process.platform, url);
  const failed = (why) => log(`couldn't open a browser (${cmd}: ${why}); open the link yourself`);
  try {
    const child = spawn3(cmd, args, { detached: true, stdio: "ignore" });
    child.on("error", (err) => failed(err.message));
    child.unref();
  } catch (e) {
    failed(e?.message ?? String(e));
  }
}
var defaultSettingsFile = () => join2(homedir(), ".symcc", "web-settings.json");
async function readWebSettings(file) {
  return parseWebSettings(await readFile3(file, "utf8").catch(() => ""));
}
async function writeWebSettings(file, set) {
  mkdirSync(dirname2(file), { recursive: true });
  const tunnel = tunnelOn(await readFile3(file, "utf8").catch(() => ""));
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile2(tmp, `${JSON.stringify(tunnel ? { ...set, tunnel: true } : set, null, 2)}
`);
  await rename2(tmp, file);
}
var webLinkFile = (root) => join2(root, ".symcc", "web-link.json");
var goodToken = (t) => typeof t === "string" && /^[A-Za-z0-9_-]{16,256}$/.test(t);
var goodPort = (p) => typeof p === "number" && Number.isInteger(p) && p > 0 && p < 65536;
async function readWebLink(root) {
  try {
    const j = JSON.parse(await readFile3(webLinkFile(root), "utf8"));
    return { ...goodToken(j.token) ? { token: j.token } : {}, ...goodPort(j.port) ? { port: j.port } : {} };
  } catch {
    return {};
  }
}
async function writeWebLink(root, link) {
  const file = webLinkFile(root);
  mkdirSync(dirname2(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    await writeFile2(tmp, `${JSON.stringify(link)}
`, { mode: 384 });
    await chmod(tmp, 384);
    await rename2(tmp, file);
  } catch (e) {
    await unlink(tmp).catch(() => {
    });
    throw e;
  }
}
async function newWebLink(root) {
  const real = await realpath2(resolve2(root));
  const link = { ...await readWebLink(real), token: newToken() };
  await writeWebLink(real, link);
  return link;
}
async function portAnswers(port) {
  const at = (host) => new Promise((done) => {
    const s = connect({ host, port });
    const end = (yes) => {
      clearTimeout(timer);
      s.destroy();
      done(yes);
    };
    const timer = setTimeout(() => end(false), 500);
    s.once("connect", () => end(true));
    s.once("error", () => end(false));
  });
  return (await Promise.all([at("127.0.0.1"), at("::1")])).some(Boolean);
}
var LINK_CHECK_MS = 1e3;
var linkLine = (u) => /^https:\/\/[a-z0-9-]+\.trycloudflare\.com\//.test(u) ? `  ${u} ${TUNNEL_MARK}` : `  ${u}`;
function startLines(root, web) {
  const urls = web.urls();
  const lines = [`symcc board for ${root}:`, ...urls.map(linkLine)];
  const warning = web.warning();
  if (warning) lines.push(warning);
  return lines;
}
var here = dirname2(fileURLToPath(import.meta.url));
var home = resolve2(here, ...fileURLToPath(import.meta.url).endsWith(".mjs") ? [".."] : ["..", "..", ".."]);
var defaultNode = () => process.versions?.bun ? "node" : process.execPath;
function isMain() {
  if (import.meta.main) return true;
  const run = process.argv[1];
  if (!run) return false;
  try {
    return realpathSync(resolve2(run)) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}
var DEFAULTS = {
  agents: "cursor",
  workerAgents: "",
  leadModel: "",
  workerModel: "",
  proxy: "",
  pluginPath: "",
  source: "auto",
  nodePath: "",
  notify: true,
  "safety.toolList": true,
  "safety.checkCalls": true,
  "safety.undoCheck": true,
  "safety.sandbox": false,
  "safety.sandboxWritable": []
};
async function startWebServer(o) {
  const root = await realpath2(resolve2(o.root));
  const symcc = resolve2(o.symcc ?? home);
  const webview = join2(symcc, "editor", "webview");
  const log = o.log ?? ((line) => process.stderr.write(`symcc web: ${line}
`));
  const page = await readFile3(join2(home, "src", "hosts", "web", "page.html"), "utf8");
  const version = await readFile3(join2(symcc, ".claude-plugin", "plugin.json"), "utf8").then((t) => String(JSON.parse(t).version ?? "")).catch(() => "");
  const settingsFile = resolve2(o.settings ?? defaultSettingsFile());
  let set = await readWebSettings(settingsFile);
  let noted = "";
  const given = () => o.args ?? [];
  const serveEnv = () => {
    const p = set.proxy;
    return { ...o.env ?? {}, ...p ? { HTTPS_PROXY: p, https_proxy: p, HTTP_PROXY: p, http_proxy: p } : {} };
  };
  const serveArgs = () => {
    const base = optionOf(given(), "state-dir") ? given() : [...given(), "--state-dir", join2(root, ".symcc", "web")];
    const args = webServeArgs(set, base, delimiter);
    const note = agentsNote(webAgents(set, given()), { ...process.env, ...serveEnv() });
    if (!note || note === noted) return args;
    noted = note;
    return [...args, "--note", note];
  };
  const editorInfo = () => ({
    type: "editor",
    version,
    settings: shownSettings(DEFAULTS, set, given()),
    folders: [root],
    symcc: { version, from: "web", root: symcc }
  });
  let saving = Promise.resolve();
  const changeSetting = (key, value) => {
    const v = webSettingValue(key, value);
    if ("why" in v) return log(`the board asked to change a setting: ${v.why}`);
    const next = { ...set };
    if (v.value === "") delete next[v.key];
    else next[v.key] = v.value;
    set = next;
    saving = saving.then(() => writeWebSettings(settingsFile, set)).then(
      () => log(`${v.key} is kept in ${settingsFile}; serve restarts with it`),
      (e) => log(`couldn't write ${settingsFile}: ${e.message}`)
    );
    emit({ kind: "webview", message: editorInfo() });
    return engine.restart();
  };
  const projectText = async (file) => {
    try {
      const real = await realpath2(resolve2(root, file));
      if (real !== root && !real.startsWith(root + sep2)) return null;
      return await readFile3(real, "utf8");
    } catch {
      return null;
    }
  };
  const showInstead = async (a, why) => {
    const text = a.folder ? null : await projectText(a.path);
    log(`open-file: ${why}; ${text === null ? "told the page" : "shown in the page instead"}`);
    if (text === null) emit({ kind: "editor", action: { do: "notify", level: "warning", text: `Could not open ${a.path} here (${why}).` } });
    else emit({ kind: "editor", action: { do: "show-text", name: a.path, language: "markdown", content: text } });
  };
  const openFile = (a) => void showInstead(a, "a web board has no editor");
  const listeners = /* @__PURE__ */ new Set();
  const emit = (e) => {
    for (const l of listeners) l(e);
  };
  const engine = new Engine(
    {
      root,
      serve: () => join2(symcc, "editor", "serve.mjs"),
      node: () => set.nodePath || o.node || defaultNode(),
      args: serveArgs,
      env: serveEnv
    },
    {
      state: (s) => emit({ kind: "state", state: s }),
      ready: (r) => log(`serve ${r.version} is running for ${root}`),
      webview: (message, surface) => emit({ kind: "webview", message, ...surface ? { surface } : {} }),
      editor: (action) => emit({ kind: "editor", action }),
      log
    }
  );
  const backend = {
    state: () => engine.state,
    send: (line) => engine.send(line),
    onEvent: (on) => void listeners.add(on),
    editorInfo,
    restart: () => engine.restart(),
    setting: changeSetting,
    openFile,
    readFile: projectText,
    reportPage: reportPageIn(root),
    // T-2103: the page's New link: saved first (a failure keeps the old one), then the front closes every tab
    newLink: async (t) => {
      gone.add(known);
      known = t;
      await writeWebLink(root, { ...await readWebLink(root), token: t, ...o.port === void 0 ? { port: front.port } : {} });
      log(`a new link was made on the board; phones with the old link lose access: ${linkAt(t)}`);
      setTimeout(() => o.onLinks?.(), 0);
    }
  };
  const frontOptions = (port, token2) => ({
    page,
    webview,
    ...port !== void 0 ? { port } : {},
    ...o.local !== void 0 ? { local: o.local } : {},
    ...o.network ? { network: o.network } : {},
    ...token2 !== void 0 ? { token: token2 } : {},
    // T-2045: the engine's notices (voice.ts NOTICE_FILE), said or chimed in each tab
    notified: join2(root, ".symcc", "notified.json"),
    // T-2126: the project's folder name in each tab's title, as the board's own title shows it
    project: basename(root),
    log
  });
  const saved = o.port === void 0 || o.token === void 0 ? await readWebLink(root) : {};
  const token = o.token ?? saved.token ?? newToken();
  let known = token;
  const gone = /* @__PURE__ */ new Set();
  const linkAt = (t) => `http://127.0.0.1:${front.port}/?token=${t}`;
  const savedPort = o.port === void 0 ? saved.port : void 0;
  let front;
  const heard = new Set(listeners);
  try {
    if (savedPort !== void 0 && await portAnswers(savedPort)) throw Object.assign(new Error(`port ${savedPort} is in use`), { code: "EADDRINUSE" });
    front = await startWebFront(backend, frontOptions(o.port ?? savedPort, token));
  } catch (e) {
    if (savedPort === void 0 || e?.code !== "EADDRINUSE") throw e;
    for (const l of [...listeners]) if (!heard.has(l)) listeners.delete(l);
    front = await startWebFront(backend, frontOptions(0, token));
    log(`port ${savedPort} (this project's saved one) is busy, so the link changed: ${front.url}`);
  }
  if (o.token === void 0 || o.port === void 0) {
    const keep = { ...saved, ...o.token === void 0 ? { token } : {}, ...o.port === void 0 ? { port: front.port } : {} };
    if (keep.token !== saved.token || keep.port !== saved.port)
      await writeWebLink(root, keep).catch((e) => log(`couldn't save the link in ${webLinkFile(root)}: ${e.message}`));
  }
  let closed;
  const linkCheck = o.token === void 0 ? setInterval(() => {
    void readWebLink(root).then((l) => {
      if (!l.token || l.token === known || gone.has(l.token) || closed) return;
      gone.add(known);
      known = l.token;
      front.setToken(l.token);
      log(`the link was changed (serve-web --new-link); phones with the old link lose access: ${front.url}`);
      o.onLinks?.();
    });
  }, o.linkCheckMs ?? LINK_CHECK_MS) : void 0;
  linkCheck?.unref?.();
  engine.start();
  const wanted = o.tunnel === true || await readTunnelSetting(settingsFile);
  const notes = [];
  let tunnel;
  if (wanted && o.local) notes.push("No link from anywhere with --local: the board stays on this machine.");
  else if (wanted) {
    tunnel = startTunnel({
      port: front.port,
      ...o.cloudflared ? { bin: o.cloudflared } : {},
      waitMs: o.tunnelWaitMs ?? TUNNEL_WAIT_MS,
      log,
      onHost: (h2) => {
        front.setTunnel(h2);
        const link = `https://${h2}/?token=${front.token}`;
        log(`cloudflared started again: the link from anywhere is now ${link}`);
        emit({ kind: "editor", action: { do: "notify", level: "info", text: `The link from anywhere changed (cloudflared started again): ${link}` } });
        o.onLinks?.();
      }
    });
    const h = await tunnel.ready;
    front.setTunnel(h);
    if (tunnel.missing()) notes.push(missingLine());
    else if (!h) notes.push("No link from anywhere yet: cloudflared gave no address in time; see the log.");
    else notes.push(TUNNEL_NOTE, ...o.tunnel ? [TUNNEL_WARNING] : []);
  }
  const warning = () => [...front.address !== "127.0.0.1" ? [LAN_WARNING] : [], ...notes].join(" ");
  if (o.open) (o.opener ?? openInBrowser)(front.url, log);
  const close = () => closed ??= (async () => {
    if (linkCheck) clearInterval(linkCheck);
    await tunnel?.stop();
    await front.close();
    await engine.stop();
    await saving;
  })();
  return {
    get url() {
      return front.url;
    },
    urls: front.urls,
    port: front.port,
    get token() {
      return front.token;
    },
    address: front.address,
    warning,
    ...tunnel ? { tunnel } : {},
    close
  };
}
function startupError(e, o) {
  const err = e ?? {};
  const onRoot = typeof err.path !== "string" || resolve2(err.path) === resolve2(o.root);
  if ((err.code === "ENOENT" || err.code === "ENOTDIR") && onRoot) return `symcc web: ${o.root} is not a folder`;
  if (err.code === "EADDRINUSE") return `symcc web: port ${typeof err.port === "number" ? err.port : o.port ?? 0} is in use; pick another --port, or 0 for any free port`;
  return `symcc web: ${typeof err.message === "string" ? err.message : String(e)}`;
}
var USAGE = "usage: node editor/serve-web.mjs (or bun src/hosts/web/serve-web.ts) [--root <project>] [--port <n>] [--local] [--node <node>] [--symcc <folder>] [--settings <file>] [--owner-pid <pid>] [--owner-check-ms <ms>] [--tunnel] [--open] [--set-tunnel on|off] [--new-link] [--background] [serve options]";
function parseArgs(argv, cwd = process.cwd()) {
  const o = { root: "", args: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === void 0) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--root") o.root = value();
    else if (a === "--port") o.port = Number(value());
    else if (a === "--local") o.local = true;
    else if (a === "--node") o.node = value();
    else if (a === "--symcc") o.symcc = value();
    else if (a === "--background") o.background = true;
    else if (a === "--info") o.info = value();
    else if (a === "--log") o.logFile = value();
    else if (a === "--settings") o.settings = value();
    else if (a === "--owner-pid") o.ownerPid = Number(value());
    else if (a === "--owner-check-ms") o.ownerCheckMs = Number(value());
    else if (a === "--tunnel") o.tunnel = true;
    else if (a === "--open") o.open = true;
    else if (a === "--new-link") o.newLink = true;
    else if (a === "--set-tunnel") {
      const v = value();
      if (v !== "on" && v !== "off") return "symcc web: --set-tunnel takes on or off";
      o.setTunnel = v;
    } else if (a === "--cloudflared") o.cloudflared = value();
    else if (a === "--help" || a === "-h") return USAGE;
    else if (a !== void 0) o.args.push(a);
  }
  if (!o.root) o.root = cwd;
  if (o.port !== void 0 && !(Number.isInteger(o.port) && o.port >= 0 && o.port < 65536)) return "symcc web: --port takes a number from 0 to 65535";
  if (o.ownerPid !== void 0 && !(Number.isInteger(o.ownerPid) && o.ownerPid > 1)) return "symcc web: --owner-pid takes a process id";
  if (o.ownerCheckMs !== void 0 && !(Number.isInteger(o.ownerCheckMs) && o.ownerCheckMs > 0)) return "symcc web: --owner-check-ms takes a number of milliseconds";
  return o;
}
function parseWebInfo(text) {
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    return void 0;
  }
  const i = j;
  if (!i || typeof i !== "object" || !Number.isInteger(i.pid) || typeof i.started !== "number" || typeof i.port !== "number" || !Array.isArray(i.urls)) return void 0;
  return {
    pid: i.pid,
    started: i.started,
    port: i.port,
    root: String(i.root ?? ""),
    urls: i.urls.map(String),
    warning: typeof i.warning === "string" ? i.warning : "",
    ...Number.isInteger(i.owner) && i.owner > 0 ? { owner: i.owner } : {}
  };
}
async function writeWebInfo(file, info) {
  mkdirSync(dirname2(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile2(tmp, `${JSON.stringify(info)}
`);
  await rename2(tmp, file);
}
async function removeWebInfo(file, pid) {
  const now = parseWebInfo(await readFile3(file, "utf8").catch(() => ""));
  if (now?.pid === pid) await unlink(file).catch(() => void 0);
}
function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}
var OWNER_CHECK_MS = 1e4;
function watchOwner(owner, o, gone) {
  const log = o.log ?? ((line) => process.stderr.write(`symcc web: ${line}
`));
  let busy = false;
  const t = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      if (o.info) {
        const now = parseWebInfo(await readFile3(o.info, "utf8").catch(() => ""));
        if (now && now.pid === process.pid && now.owner === void 0) {
          clearInterval(t);
          return log(`kept running after process ${owner} ends (/symcc-web keep)`);
        }
      }
      if (!pidAlive(owner)) {
        clearInterval(t);
        log(`process ${owner}, the session that started this board, ended; stopping`);
        gone();
      }
    } finally {
      busy = false;
    }
  }, o.everyMs ?? OWNER_CHECK_MS);
  return () => clearInterval(t);
}
var BACKGROUND_WAIT_MS = 25e3;
async function startInBackground(argv, o, wait = BACKGROUND_WAIT_MS) {
  const root = await realpath2(resolve2(o.root));
  const info = resolve2(o.info ?? join2(root, ".symcc", "web.json"));
  const logFile = resolve2(o.logFile ?? join2(dirname2(info), "web.log"));
  mkdirSync(dirname2(logFile), { recursive: true });
  const fd = openSync(logFile, "w");
  const script = fileURLToPath(import.meta.url);
  const rest = argv.filter((a) => a !== "--background");
  const child = spawn3(process.execPath, [script, ...rest, "--root", root, "--info", info], { cwd: root, detached: true, stdio: ["ignore", fd, fd] });
  closeSync(fd);
  let exited = false;
  child.on("exit", () => void (exited = true));
  child.on("error", () => void (exited = true));
  child.unref();
  const until = Date.now() + wait;
  while (Date.now() < until) {
    const now = parseWebInfo(await readFile3(info, "utf8").catch(() => ""));
    if (now && now.pid === child.pid) return { lines: [`symcc board for ${now.root}:`, ...now.urls.map(linkLine), ...now.warning ? [now.warning] : []], code: 0 };
    if (exited) break;
    await new Promise((done) => setTimeout(done, 100));
  }
  if (!exited) {
    try {
      child.kill();
    } catch {
    }
  }
  const tail = (await readFile3(logFile, "utf8").catch(() => "")).trim().split("\n").slice(-5).filter(Boolean);
  return { lines: tail.length ? tail : [`symcc web: the server did not start in ${Math.round(wait / 1e3)} s; see ${logFile}`], code: 2 };
}
if (isMain()) {
  const argv = process.argv.slice(2);
  let o;
  try {
    o = parseArgs(argv);
  } catch (e) {
    o = `symcc web: ${e.message}`;
  }
  if (typeof o === "string") {
    process.stderr.write(`${o}
`);
    process.exit(o.startsWith("usage") ? 0 : 2);
  }
  if (o.setTunnel) {
    const file = resolve2(o.settings ?? defaultSettingsFile());
    let said = "";
    try {
      said = await setTunnelSetting(file, o.setTunnel === "on");
    } catch (e) {
      const why = e?.code ?? e?.message ?? String(e);
      process.stderr.write(`symcc web: could not write ${file}: ${String(why)}
`);
      process.exit(1);
    }
    process.stdout.write(`${said}
`);
    process.exit(0);
  }
  if (o.newLink) {
    try {
      const link = await newWebLink(o.root);
      const where = link.port ? `http://127.0.0.1:${link.port}/?token=${link.token}` : `?token=${link.token} (the port comes at the board's first start)`;
      process.stdout.write(`symcc web: a new link: ${where}
Phones with the old link lose access; a running board takes it within a second.
`);
      process.exit(0);
    } catch (e) {
      process.stderr.write(`${startupError(e, o)}
`);
      process.exit(2);
    }
  }
  if (o.background) {
    let r;
    try {
      r = await startInBackground(argv, o);
    } catch (e) {
      r = { lines: [startupError(e, o)], code: 2 };
    }
    ;
    (r.code ? process.stderr : process.stdout).write(`${r.lines.join("\n")}
`);
    process.exit(r.code);
  }
  const info = o.info ? resolve2(o.info) : void 0;
  let root = "";
  let web;
  const writeInfo = () => info && web ? writeWebInfo(info, {
    pid: process.pid,
    started: Date.now() - process.uptime() * 1e3,
    port: web.port,
    root,
    urls: web.urls(),
    warning: web.warning(),
    ...o.ownerPid ? { owner: o.ownerPid } : {}
  }) : Promise.resolve();
  const relink = async () => {
    if (!info) return;
    const now = parseWebInfo(await readFile3(info, "utf8").catch(() => ""));
    if (now && now.pid === process.pid && now.owner === void 0) o.ownerPid = void 0;
    await writeInfo();
  };
  try {
    web = await startWebServer({ ...o, onLinks: () => void relink() });
  } catch (e) {
    process.stderr.write(`${startupError(e, o)}
`);
    process.exit(2);
  }
  const lines = startLines(o.root, web);
  process.stdout.write(`${lines.join("\n")}
`);
  root = await realpath2(resolve2(o.root));
  await writeInfo();
  const stop = () => void web.close().then(() => info ? removeWebInfo(info, process.pid) : void 0).then(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  if (o.ownerPid) watchOwner(o.ownerPid, { ...info ? { info } : {}, ...o.ownerCheckMs ? { everyMs: o.ownerCheckMs } : {} }, stop);
}
export {
  LAN_WARNING,
  OWNER_CHECK_MS,
  USAGE,
  browserCommand,
  defaultSettingsFile,
  linkLine,
  machineNetwork,
  newWebLink,
  openInBrowser,
  parseArgs,
  parseWebInfo,
  pidAlive,
  portAnswers,
  readWebLink,
  readWebSettings,
  removeWebInfo,
  splitHost,
  startInBackground,
  startLines,
  startWebServer,
  startupError,
  watchOwner,
  webLinkFile,
  writeWebInfo,
  writeWebLink,
  writeWebSettings
};
