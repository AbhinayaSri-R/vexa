# terminal/src/app/api/meeting-detail — the meeting detail view's data

Serves the Meetings hub's detail view from the post-meeting worker
([`core/meetings/services/postprocess`](../../../../../../core/meetings/services/postprocess/README.md)).
See [`[id]/`](%5Bid%5D/README.md) for the route.

**Owner only.** The route asks the gateway, with the signed-in person's own key, whether the meeting is
theirs (`../meeting-postprocess/access.ts`). A person who is not the owner, one with the meeting merely
shared with them included, gets the same 404 as for a meeting that does not exist.
