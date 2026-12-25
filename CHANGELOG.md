# Changelog

## Unreleased

- **Event posters from Locci Storage triggers.** `POST /hooks/storage` takes a
  Locci Storage trigger delivery, checks `Locci-Signature` against the
  `TRIGGER_SECRET` Worker variable (401 otherwise), and for keys under
  `posters/<event>/` sets that event's poster on `object.created` or clears it
  on `object.deleted`. The event's Durable Object keeps it in a `meta` table and
  pushes it to every open page over the WebSocket, where it shows above the
  seat map. The bucket must be public, since the poster is the event's
  `object.url`. Tested locally with celld against a locci-storage test API on
  thanos RustFS: the poster appeared on an already open page.
- `just deploy` puts `TRIGGER_SECRET` from `deploy.env` into the Worker's
  `vars` through a throwaway `wrangler.deploy.json`. celld 0.6.3 refuses to
  start when any `CELLD_VAR_*` variable is set on the cell, so a Spark env
  variable is the wrong place for it.
- `.env` is now ignored: `celld dev` reads it as Worker variables, so it holds
  secrets such as `TRIGGER_SECRET`.
