# Backlog

## Deploy the poster hook to the cell

Needs locci-storage 0.7.0 (bucket triggers) live on prod. Then: a public
`posters` bucket, a trigger on it pointing at
`https://workerd-cell-s4bovnen.spark.locci.cloud/hooks/storage` with prefix
`posters/`, `TRIGGER_SECRET` set on the cell (`CELLD_VAR_TRIGGER_SECRET`), and
`just deploy`. Check: open `?event=launch`, upload `posters/launch/...` with an
S3 key, see it appear.

## Protect reset

`POST /api/events/:id/reset` has no auth; anyone can empty an event. Gate it
behind a `RESET_TOKEN` Worker variable or drop it.
