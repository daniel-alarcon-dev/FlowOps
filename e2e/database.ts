import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { assertTestDatabaseUrl } from "../api/test/guard";

const URL_FILE = path.resolve(".e2e-db-url");
const PASSWORD = "postgres";
const DATABASE = "flowops_e2e";

export interface E2eDatabase {
  url: string;
  stop: () => Promise<void>;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not allocate a free port"));
        return;
      }
      const { port } = address;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
    server.on("error", reject);
  });
}

export async function startE2eDatabase(): Promise<E2eDatabase> {
  const fromEnv = process.env.TEST_DATABASE_URL?.trim();
  if (fromEnv) {
    return { url: assertTestDatabaseUrl(fromEnv), stop: async () => undefined };
  }

  const port = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "flowops-e2e-pg-"));
  const server = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: "postgres",
    password: PASSWORD,
    port,
    persistent: false,
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
  });

  await server.initialise();
  await server.start();
  await server.createDatabase(DATABASE);

  const url = assertTestDatabaseUrl(`postgresql://postgres:${PASSWORD}@127.0.0.1:${port}/${DATABASE}`);
  fs.writeFileSync(URL_FILE, url, "utf8");

  return {
    url,
    stop: async () => {
      await server.stop();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(URL_FILE, { force: true });
    },
  };
}
