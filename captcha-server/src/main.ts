import { loadConfig, startReload } from "./config/index.js";
import { buildApp } from "./app.js";
import type { ArgusContext } from "./app.js";

async function main() {
  const { globals, sites, store } = await loadConfig();

  const app = await buildApp({
    masterKey: globals.masterKey,
    sites,
    publicUrl: globals.publicUrl,
    mode: globals.mode as ArgusContext["opts"]["mode"],
    redisUrl: globals.redisUrl,
    powBits: globals.powBits,
    trustProxy: globals.trustProxy,
    testMode: globals.testMode,
    configDb: store,
    adminToken: globals.adminToken,
    logger: true,
  });

  // Hot-reload: pick up CLI/admin edits made in other processes without restart.
  if (store) {
    startReload(
      store,
      () => app.argus.opts.sites,
      (_sites, added, removed) => {
        if (added.length) app.log.info({ added }, "sites added from config DB");
        if (removed.length) app.log.info({ removed }, "sites removed from config DB");
      },
    );
  }

  const port = Number(process.env.PORT ?? 8080);
  const host = process.env.HOST ?? "0.0.0.0";
  await app.listen({ port, host });
  app.log.info(`Argus listening on http://${host}:${port} (mode=${app.argus.mode})`);
}

main().catch((err) => {
  console.error("fatal:", err instanceof Error ? err.message : err);
  process.exit(1);
});
