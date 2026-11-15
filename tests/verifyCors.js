import http from "node:http";
import { createApp } from "../load-balancer/src/app.js";

const app = createApp();
const server = app.listen(9005, async () => {
  try {
    console.log("Testing CORS preflight and actual requests on port 9005...");

    const checkPreflight = (path) => {
      return new Promise((resolve, reject) => {
        const req = http.request(
          {
            hostname: "localhost",
            port: 9005,
            path,
            method: "OPTIONS",
            headers: {
              Origin: "http://localhost:3000",
              "Access-Control-Request-Method": "GET",
              "Access-Control-Request-Headers": "x-client, content-type, accept",
            },
          },
          (res) => {
            let body = "";
            res.on("data", (c) => (body += c));
            res.on("end", () => {
              resolve({
                status: res.statusCode,
                origin: res.headers["access-control-allow-origin"],
                headers: res.headers["access-control-allow-headers"],
                methods: res.headers["access-control-allow-methods"],
                credentials: res.headers["access-control-allow-credentials"],
              });
            });
          }
        );
        req.on("error", reject);
        req.end();
      });
    };

    const checkGet = (path) => {
      return new Promise((resolve, reject) => {
        const req = http.request(
          {
            hostname: "localhost",
            port: 9005,
            path,
            method: "GET",
            headers: {
              Origin: "http://localhost:3000",
              "x-client": "load-balancer-dashboard",
              Accept: "application/json",
            },
          },
          (res) => {
            let body = "";
            res.on("data", (c) => (body += c));
            res.on("end", () => {
              resolve({
                status: res.statusCode,
                origin: res.headers["access-control-allow-origin"],
                data: JSON.parse(body || "{}"),
              });
            });
          }
        );
        req.on("error", reject);
        req.end();
      });
    };

    const endpoints = [
      "/api/dashboard/overview",
      "/api/dashboard/servers",
      "/api/dashboard/requests?page=1&limit=6",
      "/api/dashboard/metrics",
    ];

    for (const ep of endpoints) {
      const pref = await checkPreflight(ep);
      console.log(
        `[OPTIONS 204] ${ep} -> Origin: ${pref.origin}, Headers: ${pref.headers}`
      );
      if (
        pref.status !== 204 ||
        pref.origin !== "http://localhost:3000" ||
        !pref.headers.includes("x-client")
      ) {
        throw new Error(`Preflight failed on ${ep}`);
      }

      const getRes = await checkGet(ep);
      console.log(
        `[GET 200] ${ep} -> Origin: ${getRes.origin}, Success: ${getRes.data.success}`
      );
      if (
        getRes.status !== 200 ||
        getRes.origin !== "http://localhost:3000" ||
        !getRes.data.success
      ) {
        throw new Error(`GET failed on ${ep}`);
      }
    }

    console.log("\n>>> ALL CORS TESTS PASSED VERIFIED! <<<");
  } catch (err) {
    console.error("Test error:", err);
    process.exitCode = 1;
  } finally {
    server.close();
  }
});
