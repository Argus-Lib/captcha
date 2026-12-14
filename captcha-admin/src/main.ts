import { startFromEnv } from "./app.js";

startFromEnv(process.env).catch((err) => {
  console.error("fatal:", err instanceof Error ? err.message : err);
  process.exit(1);
});
