<script>
  import { onMount } from "svelte";

  const event = new URLSearchParams(location.search).get("event") || "launch";
  const api = `/api/events/${event}`;

  let name = $state(localStorage.getItem("name") ?? "");
  let data = $state({ seats: [], free: 0, held: 0, sold: 0, watchers: 0 });
  let mine = $state(null);
  let message = $state("");
  let live = $state("connecting");
  let feed = $state([]);
  let now = $state(Date.now());

  $effect(() => localStorage.setItem("name", name));

  onMount(() => {
    const tick = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(tick);
  });

  // The live part of the page: seat map and activity feed over a WebSocket, polling as a fallback.
  onMount(() => {
    let ws;
    let poll;
    let stopped = false;
    const apply = (next) => {
      data = next;
      if (next.activity) feed = [next.activity, ...feed].slice(0, 8);
    };
    const connect = () => {
      ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${api}/ws`);
      ws.onopen = () => {
        live = "live";
        clearInterval(poll);
      };
      ws.onmessage = (e) => apply(JSON.parse(e.data));
      ws.onclose = () => {
        if (stopped) return;
        live = "polling";
        clearInterval(poll);
        poll = setInterval(async () => apply(await (await fetch(api)).json()), 3000);
        setTimeout(connect, 5000);
      };
    };
    fetch(api).then((r) => r.json()).then(apply);
    connect();
    return () => {
      stopped = true;
      clearInterval(poll);
      ws?.close();
    };
  });

  async function post(action, body) {
    const res = await fetch(`${api}/${action}`, { method: "POST", body: JSON.stringify(body) });
    const out = await res.json();
    message = out.error ?? "";
    return res.ok ? out : null;
  }

  async function hold(seat) {
    if (!name.trim()) return (message = "Enter your name first");
    const out = await post("hold", { name, seat });
    if (out) mine = out;
  }

  async function confirm() {
    if (await post("confirm", { name, seat: mine.seat })) {
      message = `Seat ${mine.seat} is yours`;
      mine = null;
    } else mine = null;
  }

  const left = $derived(mine ? Math.max(0, Math.ceil((mine.until - now) / 1000)) : 0);
</script>

<main>
  <h1>Event <code>{event}</code></h1>
  {#if data.poster}<img class="poster" src={data.poster} alt="Poster for {event}" />{/if}
  <p class="sub">One Durable Object owns these 100 seats: its own SQLite, an alarm for unpaid holds, and WebSockets for everyone watching.</p>

  <section class="controls">
    <input name="name" bind:value={name} placeholder="Your name" maxlength="40" aria-label="Your name" />
    <button onclick={() => hold()}>Hold any seat</button>
    {#if mine}
      <button class="buy" onclick={confirm} disabled={left === 0}>Buy seat {mine.seat} ({left}s left)</button>
    {/if}
    {#if message}<span class="msg" role="status">{message}</span>{/if}
  </section>

  <section class="board" aria-live="polite">
    <header>
      <span class="dot {live}"></span>
      {live === "live" ? "Live" : live === "polling" ? "Polling (WebSocket down)" : "Connecting"}
      · {data.watchers} watching · {data.free} free · {data.held} held · {data.sold} sold
    </header>

    <div class="grid">
      {#each data.seats as seat (seat.id)}
        <button
          class={["seat", seat.status, { mine: seat.holder && seat.holder === name }]}
          disabled={seat.status !== "free"}
          title={seat.holder ? `${seat.status} by ${seat.holder}` : `Seat ${seat.id}`}
          onclick={() => hold(seat.id)}>{seat.id}</button
        >
      {/each}
    </div>

    <ol class="feed">
      {#each feed as item (item.at + item.text)}
        <li><time>{new Date(item.at).toLocaleTimeString()}</time> {item.text}</li>
      {/each}
    </ol>
  </section>
</main>

<style>
  :global(body) {
    margin: 0;
    font: 15px/1.5 system-ui, sans-serif;
    background: #0f1115;
    color: #e6e6e6;
  }
  main {
    max-width: 760px;
    margin: 2rem auto;
    padding: 0 1rem;
  }
  .poster {
    display: block;
    max-width: 100%;
    max-height: 320px;
    margin: 0.5rem 0 1rem;
    border-radius: 8px;
  }
  .sub {
    color: #9aa0a6;
  }
  .controls {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
    align-items: center;
    margin: 1rem 0;
  }
  input,
  button {
    font: inherit;
    padding: 0.45rem 0.8rem;
    border-radius: 6px;
    border: 1px solid #333;
    background: #1b1e24;
    color: inherit;
  }
  button {
    cursor: pointer;
  }
  .buy {
    background: #1f6f43;
  }
  .msg {
    color: #f2c94c;
  }
  .board {
    border: 1px solid #2a2e36;
    border-radius: 10px;
    padding: 1rem;
  }
  .dot {
    display: inline-block;
    width: 0.6rem;
    height: 0.6rem;
    border-radius: 50%;
    background: #888;
  }
  .dot.live {
    background: #3ddc84;
  }
  .dot.polling {
    background: #f2c94c;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(10, 1fr);
    gap: 4px;
    margin: 1rem 0;
  }
  .seat {
    padding: 0.4rem 0;
    font-size: 0.8rem;
  }
  .seat.free {
    background: #1d3b2a;
  }
  .seat.held {
    background: #5a4a14;
    cursor: default;
  }
  .seat.sold {
    background: #3a1d1d;
    cursor: default;
  }
  .seat.mine {
    outline: 2px solid #4ea1ff;
  }
  .feed {
    list-style: none;
    padding: 0;
    margin: 0;
    color: #9aa0a6;
    font-size: 0.85rem;
  }
  time {
    color: #6b7280;
  }
</style>
