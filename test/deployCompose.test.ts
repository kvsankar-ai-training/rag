/**
 * Local pgvector provisioning: the docker-compose config plus a TCP connection
 * smoke check that succeeds when the service is up and reports clearly when it
 * is down (NFR-DEPLOY-COMPOSE, AT-DEPLOY-COMPOSE, TEST-DEPLOY-COMPOSE).
 */
import { describe, it, expect } from "vitest";
import net from "node:net";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

/** Probe whether a TCP service is reachable, reporting a clear message either way. */
function smokeCheck(
  host: string,
  port: number,
  timeoutMs = 1000,
): Promise<{ reachable: boolean; message: string }> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const finish = (reachable: boolean, message: string): void => {
      socket.destroy();
      resolve({ reachable, message });
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true, `pgvector service reachable at ${host}:${port}`));
    socket.once("timeout", () =>
      finish(false, `pgvector service unreachable at ${host}:${port}: connection timed out`),
    );
    socket.once("error", (err) =>
      finish(false, `pgvector service unreachable at ${host}:${port}: ${err.message}`),
    );
    socket.connect(port, host);
  });
}

/** Start a throwaway TCP listener and return its port. */
async function listen(): Promise<{ port: number; close: () => Promise<void> }> {
  const server = net.createServer();
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const port = (server.address() as net.AddressInfo).port;
  return { port, close: () => new Promise<void>((res) => server.close(() => res())) };
}

describe("pgvector deployment", () => {
  it("declares the pgvector image and exposed port in docker-compose.yml", async () => {
    // Covers: NFR-DEPLOY-COMPOSE, AT-DEPLOY-COMPOSE, TEST-DEPLOY-COMPOSE (PR-DEPLOY-COMPOSE)
    const compose = await readFile(path.join(repoRoot, "docker-compose.yml"), "utf-8");
    expect(compose).toContain("pgvector/pgvector:pg16");
    expect(compose).toMatch(/5433:5432/);
  });

  it("provides a pgvector connection string in the config example", async () => {
    // Covers: NFR-DEPLOY-COMPOSE, AT-DEPLOY-COMPOSE (PR-DEPLOY-COMPOSE)
    const example = JSON.parse(
      await readFile(path.join(repoRoot, "rag.config.example.json"), "utf-8"),
    );
    expect(example.vectorStoreBackend).toBe("pgvector");
    expect(String(example.pgConnectionString)).toContain("5433");
  });

  it("reports a reachable service as up", async () => {
    // Covers: AT-DEPLOY-COMPOSE, TEST-DEPLOY-COMPOSE (PR-DEPLOY-COMPOSE)
    const server = await listen();
    try {
      const result = await smokeCheck("127.0.0.1", server.port);
      expect(result.reachable).toBe(true);
      expect(result.message).toContain("reachable");
    } finally {
      await server.close();
    }
  });

  it("reports a clear failure when the service is down", async () => {
    // Covers: AT-DEPLOY-COMPOSE, TEST-DEPLOY-COMPOSE (PR-DEPLOY-COMPOSE)
    const server = await listen();
    const closedPort = server.port;
    await server.close(); // nothing is listening on closedPort now
    const result = await smokeCheck("127.0.0.1", closedPort, 500);
    expect(result.reachable).toBe(false);
    expect(result.message).toContain("unreachable");
  });
});
