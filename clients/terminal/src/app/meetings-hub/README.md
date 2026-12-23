# terminal/src/app/meetings-hub — the Meetings hub route

`/meetings-hub` renders `MeetingsHub` (see [`src/minutes/hub`](../../minutes/hub/README.md)) behind
`AuthGate`, so it is signed-in only like every other page. It is a client-only page for the same reason
the workbench is: it reads the signed-in account's browser storage, so render waits until mounted.

The Workbench's left rail links here ("Meetings hub").
