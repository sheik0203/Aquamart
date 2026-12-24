import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const testFile = fileURLToPath(
  new URL("./order.integration.test.js", import.meta.url),
);
const result = spawnSync(process.execPath, ["--test", testFile], {
  stdio: "inherit",
  env: { ...process.env, AQUAMART_RUN_DB_TESTS: "1" },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
