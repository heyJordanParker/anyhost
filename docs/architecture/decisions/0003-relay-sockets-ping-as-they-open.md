# Relay sockets ping as they open

workerd closes a hibernated WebSocket that never sent a frame only when the Durable Object is evicted (workerd issue #7566). Until then the Pool counts a dead machine as connected, so every socket sends a ping as it opens.

Revisit when workerd fixes the issue.
