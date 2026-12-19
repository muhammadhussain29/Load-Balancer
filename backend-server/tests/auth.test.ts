import { beforeAll, describe, expect, it } from "vitest";
import { api, resetDatabase } from "./helpers.js";

beforeAll(resetDatabase);

describe("auth", () => {
  const credentials = { email: "Jane@Example.com", name: "Jane Doe", password: "Sup3rSecret!" };
  let refreshToken = "";
  let accessToken = "";

  it("registers a user (email normalised, no password hash leaked)", async () => {
    const res = await api().post("/api/auth/register").send(credentials);
    expect(res.status).toBe(201);
    expect(res.body.data.user).toMatchObject({ email: "jane@example.com", role: "CUSTOMER" });
    expect(res.body.data.user.passwordHash).toBeUndefined();
    expect(res.body.data.tokenType).toBe("Bearer");
  });

  it("rejects duplicate registration with 409", async () => {
    const res = await api().post("/api/auth/register").send(credentials);
    expect(res.status).toBe(409);
  });

  it("validates registration input", async () => {
    const res = await api().post("/api/auth/register").send({ email: "nope", name: "J", password: "x" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual(["email", "name", "password"]);
  });

  it("rejects wrong passwords without revealing whether the account exists", async () => {
    const wrong = await api().post("/api/auth/login").send({ email: credentials.email, password: "bad" });
    const unknown = await api().post("/api/auth/login").send({ email: "ghost@example.com", password: "bad" });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });

  it("logs in and returns the current user", async () => {
    const login = await api().post("/api/auth/login").send(credentials);
    expect(login.status).toBe(200);
    accessToken = login.body.data.accessToken;
    refreshToken = login.body.data.refreshToken;

    const me = await api().get("/api/auth/me").set("Authorization", `Bearer ${accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body.data.email).toBe("jane@example.com");
  });

  it("rejects missing and tampered access tokens", async () => {
    expect((await api().get("/api/auth/me")).status).toBe(401);
    const tampered = await api().get("/api/auth/me").set("Authorization", `Bearer ${accessToken}x`);
    expect(tampered.status).toBe(401);
  });

  it("rotates refresh tokens and rejects reuse", async () => {
    const first = await api().post("/api/auth/refresh").send({ refreshToken });
    expect(first.status).toBe(200);
    const reuse = await api().post("/api/auth/refresh").send({ refreshToken });
    expect(reuse.status).toBe(401);
    refreshToken = first.body.data.refreshToken;
  });

  it("revokes refresh tokens on logout", async () => {
    expect((await api().post("/api/auth/logout").send({ refreshToken })).status).toBe(204);
    expect((await api().post("/api/auth/refresh").send({ refreshToken })).status).toBe(401);
  });
});
