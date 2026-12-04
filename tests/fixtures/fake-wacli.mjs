#!/usr/bin/env node
// Stand-in for the wacli binary in tests. Records its argv (one JSON line per
// call) and behaves according to FAKE_WACLI_MODE.
import { appendFileSync } from "node:fs";

const args = process.argv.slice(2);
if (process.env.FAKE_WACLI_OUT) {
  appendFileSync(process.env.FAKE_WACLI_OUT, JSON.stringify({ args, mediaRoots: process.env.WACLI_MEDIA_ROOTS }) + "\n");
}
const mode = process.env.FAKE_WACLI_MODE ?? "ok";

if (args.includes("auth")) {
  process.stdout.write(JSON.stringify({ authenticated: mode !== "logged_out" }));
  process.exit(0);
}
switch (mode) {
  case "ok":
    process.stdout.write(JSON.stringify({ sent: true, id: "3EB0FAKE" }));
    process.exit(0);
  case "envelope":
    process.stdout.write(JSON.stringify({ success: true, data: { sent: true, id: "3EB0ENV" } }));
    process.exit(0);
  case "logged_out":
    process.stderr.write("error: not authenticated; run wacli auth\n");
    process.exit(1);
  case "disconnect":
    process.stderr.write("error: websocket disconnected while sending\n");
    process.exit(1);
  case "hang":
    setTimeout(() => process.exit(0), 10_000);
    break;
  default:
    process.exit(2);
}
