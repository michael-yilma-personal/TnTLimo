// Development-only WebSocket → TCP proxy.
//
// The Neon serverless driver speaks the Postgres protocol over WebSockets. Neon
// terminates that at its own edge; a plain local Postgres cannot. This proxy
// accepts `ws://localhost:<port>/v1?address=host:port` and pipes the bytes to
// that TCP address, which is all the driver needs (see `neonConfig.wsProxy`).
//
// Started by scripts/dev-db.sh. Only ever forwards to localhost.
import net from "node:net";
import { WebSocketServer } from "ws";

const port = Number(process.env.DEV_WS_PORT ?? 54330);
const server = new WebSocketServer({ port, host: "127.0.0.1" });

server.on("connection", (socket, request) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  const address = url.searchParams.get("address") ?? "";
  const [host, portText] = address.split(":");
  const targetPort = Number(portText);

  if (!["localhost", "127.0.0.1"].includes(host) || !Number.isInteger(targetPort)) {
    socket.close(1008, "Only localhost targets are allowed");
    return;
  }

  const tcp = net.connect({ host: "127.0.0.1", port: targetPort });
  tcp.on("data", (chunk) => {
    if (socket.readyState === socket.OPEN) socket.send(chunk);
  });
  tcp.on("close", () => socket.close());
  tcp.on("error", () => socket.close());

  socket.on("message", (data) => {
    tcp.write(Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data));
  });
  socket.on("close", () => tcp.destroy());
  socket.on("error", () => tcp.destroy());
});

console.log(`[dev-ws-proxy] listening on ws://127.0.0.1:${port}`);
