import os from "node:os";
import path from "node:path";

// Applied before every test file imports the app (env is read at import time)
process.env.NODE_ENV = "test";
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://nexus:nexus@localhost:5433/nexus_test";
process.env.JWT_SECRET = "test-jwt-secret-at-least-16-chars";
process.env.SERVER_ID = "test-server";
process.env.UPLOAD_DIR = path.join(os.tmpdir(), "nexus-test-uploads");
