import { Hono } from "hono";

// Same check as verifyLocciSignature in @locci/storage/events: HMAC-SHA256 of "<t>.<body>", t within 5 minutes.
async function verifyLocciSignature(secret, header, raw) {
  const parts = (header ?? "").split(",");
  const t = Number(parts.find((p) => p.startsWith("t="))?.slice(2));
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`${t}.${raw}`)));
  const want = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  return parts.some((p) => p === `v1=${want}`);
}

const HOLD_MS = 60_000;
const SEATS = 100;

// One Durable Object per event. It is the only writer of its seats and runs one request at a time,
// so a hold (read a free seat, then mark it) can never double-book, with no locks or transactions.
export class Event {
  constructor(state) {
    this.state = state;
    this.sql = state.storage.sql;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS seats (id INTEGER PRIMARY KEY, status TEXT NOT NULL DEFAULT 'free', holder TEXT, until INTEGER)",
    );
    this.sql.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)");
    if (this.sql.exec("SELECT count(*) AS n FROM seats").one().n === 0) this.reset();
  }

  async fetch(request) {
    const action = new URL(request.url).pathname.slice(1);
    if (action === "ws") return this.watch(request);
    const body = request.method === "POST" ? await request.json().catch(() => ({})) : {};
    if (action === "hold") return this.hold(body);
    if (action === "confirm") return this.confirm(body);
    if (action === "poster") return this.setPoster(body);
    if (action === "reset") return this.reset(), this.publish(), Response.json(this.snapshot());
    return Response.json(this.snapshot());
  }

  // Live seat map over a hibernatable WebSocket: the object can sleep while sockets stay open.
  watch(request) {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("expected a WebSocket", { status: 426 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.state.acceptWebSocket(server);
    this.publish();
    return new Response(null, { status: 101, webSocket: client });
  }

  async hold({ name, seat }) {
    name = String(name ?? "").trim().slice(0, 40);
    if (!name) return Response.json({ error: "name is required" }, { status: 400 });
    const free = seat
      ? this.sql.exec("SELECT id FROM seats WHERE id = ? AND status = 'free'", Number(seat)).toArray()[0]
      : this.sql.exec("SELECT id FROM seats WHERE status = 'free' ORDER BY random() LIMIT 1").toArray()[0];
    if (!free) return Response.json({ error: seat ? "seat taken" : "sold out" }, { status: 409 });
    const until = Date.now() + HOLD_MS;
    this.sql.exec("UPDATE seats SET status = 'held', holder = ?, until = ? WHERE id = ?", name, until, free.id);
    await this.scheduleRelease();
    this.publish({ text: `${name} is holding seat ${free.id}` });
    return Response.json({ seat: free.id, until });
  }

  confirm({ name, seat }) {
    const done = this.sql.exec(
      "UPDATE seats SET status = 'sold', until = NULL WHERE id = ? AND status = 'held' AND holder = ?",
      Number(seat),
      String(name ?? ""),
    ).rowsWritten;
    if (!done) return Response.json({ error: "hold expired or not yours" }, { status: 409 });
    this.publish({ text: `${name} bought seat ${seat}` });
    return Response.json({ seat: Number(seat), status: "sold" });
  }

  // Set by a Locci Storage trigger when posters/<event>/... is uploaded; cleared when it is deleted.
  setPoster({ url, key }) {
    if (url) this.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES ('poster', ?)", String(url));
    else this.sql.exec("DELETE FROM meta WHERE key = 'poster'");
    this.publish({ text: url ? `new poster: ${key}` : `poster removed: ${key}` });
    return new Response(null, { status: 204 });
  }

  // Alarms survive restarts: an unpaid hold is released even if the node went down meanwhile.
  async alarm() {
    const expired = this.sql
      .exec("UPDATE seats SET status = 'free', holder = NULL, until = NULL WHERE status = 'held' AND until <= ? RETURNING id", Date.now())
      .toArray();
    await this.scheduleRelease();
    if (expired.length) this.publish({ text: `released ${expired.length} unpaid hold(s)` });
  }

  async scheduleRelease() {
    const next = this.sql.exec("SELECT min(until) AS t FROM seats WHERE status = 'held'").one().t;
    if (next) await this.state.storage.setAlarm(next);
  }

  reset() {
    this.sql.exec("DELETE FROM seats");
    for (let id = 1; id <= SEATS; id++) this.sql.exec("INSERT INTO seats (id) VALUES (?)", id);
  }

  snapshot() {
    const seats = this.sql.exec("SELECT id, status, holder, until FROM seats ORDER BY id").toArray();
    const count = (s) => seats.filter((x) => x.status === s).length;
    const poster = this.sql.exec("SELECT value FROM meta WHERE key = 'poster'").toArray()[0]?.value ?? null;
    return { seats, poster, free: count("free"), held: count("held"), sold: count("sold"), watchers: this.state.getWebSockets().length };
  }

  publish(activity) {
    const message = JSON.stringify({ ...this.snapshot(), activity: activity && { ...activity, at: Date.now() } });
    for (const ws of this.state.getWebSockets()) {
      try {
        ws.send(message);
      } catch {}
    }
  }

  webSocketClose(ws) {
    ws.close();
    this.publish();
  }
}

// A Durable Object per counter name: GET /counters/<name> reads it, POST adds one.
export class Counter {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    let value = (await this.state.storage.get("value")) ?? 0;
    if (request.method === "POST") await this.state.storage.put("value", ++value);
    return Response.json({ value });
  }
}

const app = new Hono();
const event = (c) => c.env.EVENTS.get(c.env.EVENTS.idFromName(c.req.param("id")));
const id = ":id{[a-z0-9-]{1,40}}";

app.get(`/api/events/${id}`, (c) => event(c).fetch("http://event/state"));
app.get(`/api/events/${id}/ws`, (c) => event(c).fetch("http://event/ws", c.req.raw));
for (const action of ["hold", "confirm", "reset"]) {
  app.post(`/api/events/${id}/${action}`, (c) => event(c).fetch(`http://event/${action}`, c.req.raw));
}
// Locci Storage trigger: a signed POST for each object created or deleted in the posters bucket.
// posters/<event>/<file> becomes that event's poster (the bucket must be public for object.url).
app.post("/hooks/storage", async (c) => {
  const raw = await c.req.text();
  if (!c.env.TRIGGER_SECRET || !(await verifyLocciSignature(c.env.TRIGGER_SECRET, c.req.header("Locci-Signature"), raw))) {
    return c.text("bad signature", 401);
  }
  const ev = JSON.parse(raw);
  const match = /^posters\/([a-z0-9-]{1,40})\//.exec(ev.object?.key ?? "");
  if (match && (ev.type === "object.created" || ev.type === "object.deleted")) {
    const room = c.env.EVENTS.get(c.env.EVENTS.idFromName(match[1]));
    const url = ev.type === "object.created" ? (ev.object.url ?? null) : null;
    await room.fetch("http://event/poster", { method: "POST", body: JSON.stringify({ url, key: ev.object.key }) });
  }
  return c.body(null, 204);
});

app.all("/counters/:name{[a-z0-9-]{1,64}}", (c) =>
  c.env.COUNTERS.get(c.env.COUNTERS.idFromName(c.req.param("name"))).fetch(c.req.raw),
);
app.notFound((c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
