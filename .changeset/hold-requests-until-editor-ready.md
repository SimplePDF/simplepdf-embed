---
"@simplepdf/embed": patch
"@simplepdf/react-embed-pdf": patch
---

An action called while the editor iframe still boots is held and posted once the editor first answers (an editor event or the bridge's readiness probe), instead of reaching an iframe with no listener and timing out after 60 seconds. An agent's first tool call can now race the iframe's load. Disposing the embed while a request waits resolves it with `unexpected:bridge_disposed`, unposted.
