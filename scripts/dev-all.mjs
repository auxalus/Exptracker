import { spawn } from "node:child_process";

const children = [
  spawn("node", ["whatsapp-service/src/server.ts"], {
    stdio: "inherit",
    env: process.env,
  }),
  spawn("npm", ["run", "dev"], {
    stdio: "inherit",
    env: process.env,
  }),
];

function shutdown(signal) {
  for (const child of children) {
    if (!child.killed) {
      child.kill(signal);
    }
  }
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

for (const child of children) {
  child.on("exit", (code) => {
    if (code && code !== 0) {
      shutdown("SIGTERM");
      process.exitCode = code;
    }
  });
}
