import { createServer } from "node:http";

const rpcUrl = "https://api.devnet.solana.com";
const methods = new Set([
  "getGenesisHash",
  "getLatestBlockhash",
  "sendTransaction",
  "getSignatureStatuses",
  "getBlockHeight",
  "getSignaturesForAddress",
  "getTransaction",
  "getTokenAccountBalance",
]);

createServer(async (request, response) => {
  if (request.method !== "POST" || request.url !== "/") {
    response.writeHead(404).end();
    return;
  }

  try {
    let body = "";
    for await (const chunk of request) {
      body += chunk.toString("utf8");
      if (body.length > 8192) {
        response.writeHead(413).end();
        return;
      }
    }
    const rpc = JSON.parse(body);
    if (!methods.has(rpc?.method)) {
      response.writeHead(400).end();
      return;
    }
    const upstream = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      redirect: "error",
      body,
      signal: AbortSignal.timeout(7500),
    });
    response.writeHead(upstream.status, { "content-type": "application/json" }).end(await upstream.text());
  } catch {
    if (!response.headersSent) response.writeHead(502, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "local_devnet_rpc_failed" }));
  }
}).listen(8896, "127.0.0.1", () => console.log("Local Devnet RPC relay is listening on 127.0.0.1:8896"));
