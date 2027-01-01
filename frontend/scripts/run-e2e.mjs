import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const frontendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const backendDir = path.resolve(frontendDir, "..", "backend");
const baseURL = "http://127.0.0.1:5174";
const backendURL = "http://127.0.0.1:5002/health";
const cliPath = path.join(frontendDir, "node_modules", "playwright", "cli.js");
const children = new Set();

function startNode(args, cwd, env) {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: "inherit",
    windowsHide: true,
  });
  child.closed = new Promise((resolve) => {
    child.once("close", (code, signal) => {
      children.delete(child);
      resolve({ code, signal });
    });
  });
  children.add(child);
  return child;
}

async function waitForServer(url, child, label, timeoutMs) {
  const expiresAt = Date.now() + timeoutMs;
  while (Date.now() < expiresAt) {
    if (child.exitCode !== null || child.signalCode !== null) {
      const result = await child.closed;
      throw new Error(`${label} exited before becoming ready (${JSON.stringify(result)})`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return;
    } catch {
      // The service is still starting; retry until the startup deadline.
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`${label} did not become ready at ${url}`);
}

async function stopChild(child, label) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  const result = await Promise.race([
    child.closed,
    new Promise((resolve) => setTimeout(() => resolve(null), 5000)),
  ]);
  if (result) return;

  console.warn(`${label} did not exit after SIGTERM; terminating its Node process.`);
  child.kill("SIGKILL");
  await child.closed;
}

async function stopAll() {
  await Promise.all([...children].map((child) => stopChild(child, "E2E service")));
}

async function main() {
  const cliArgs = [cliPath, "test", ...process.argv.slice(2)];
  const externalBaseURL = process.env.PLAYWRIGHT_BASE_URL;

  if (externalBaseURL) {
    const externalRunner = startNode(cliArgs, frontendDir, process.env);
    const result = await externalRunner.closed;
    process.exitCode = result.code ?? (result.signal ? 1 : 0);
    return;
  }

  const backendTsc = path.join(backendDir, "node_modules", "typescript", "bin", "tsc");
  const build = spawnSync(process.execPath, [backendTsc], {
    cwd: backendDir,
    stdio: "inherit",
    windowsHide: true,
  });
  if (build.error) throw build.error;
  if (build.status !== 0) {
    process.exitCode = build.status ?? 1;
    return;
  }

  const backend = startNode([path.join(backendDir, "dist", "server.js")], backendDir, {
    NODE_ENV: "test",
    PORT: "5002",
    CORS_ORIGIN: "http://localhost:5173,http://127.0.0.1:5174",
    REDIS_URL: "",
  });
  const frontend = startNode(
    [
      path.join(frontendDir, "node_modules", "vite", "bin", "vite.js"),
      "--host",
      "127.0.0.1",
      "--port",
      "5174",
      "--strictPort",
    ],
    frontendDir,
    {
      VITE_API_URL: baseURL,
      VITE_E2E_PROXY: "true",
      VITE_ENABLE_TEST_LOGINS: "true",
    },
  );

  let testResult = 1;
  try {
    await Promise.all([
      waitForServer(backendURL, backend, "Backend", 60_000),
      waitForServer(baseURL, frontend, "Frontend", 30_000),
    ]);
    const runner = startNode(cliArgs, frontendDir, {
      ...process.env,
      PLAYWRIGHT_BASE_URL: baseURL,
    });
    const result = await runner.closed;
    testResult = result.code ?? (result.signal ? 1 : 0);
  } finally {
    await stopAll();
  }
  process.exitCode = testResult;
}

main().catch(async (error) => {
  console.error(error);
  await stopAll();
  process.exitCode = 1;
});
