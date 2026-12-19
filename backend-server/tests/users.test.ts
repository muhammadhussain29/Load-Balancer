import { beforeAll, describe, expect, it } from "vitest";
import { api, createUser, resetDatabase } from "./helpers.js";

let admin: Awaited<ReturnType<typeof createUser>>;
let alice: Awaited<ReturnType<typeof createUser>>;
let bob: Awaited<ReturnType<typeof createUser>>;

beforeAll(async () => {
  await resetDatabase();
  admin = await createUser("ADMIN");
  alice = await createUser();
  bob = await createUser();
});

describe("users", () => {
  it("requires authentication for every users endpoint", async () => {
    expect((await api().get("/api/users")).status).toBe(401);
    expect((await api().get("/api/users/me")).status).toBe(401);
  });

  it("lets admins list and search users; customers are forbidden", async () => {
    expect((await api().get("/api/users").set(alice.auth)).status).toBe(403);
    const all = await api().get("/api/users").set(admin.auth);
    expect(all.body.meta.total).toBe(3);
    const admins = await api().get("/api/users?role=ADMIN").set(admin.auth);
    expect(admins.body.data).toHaveLength(1);
  });

  it("allows self or admin access to a user record", async () => {
    expect((await api().get(`/api/users/${alice.user.id}`).set(alice.auth)).status).toBe(200);
    expect((await api().get(`/api/users/${alice.user.id}`).set(bob.auth)).status).toBe(403);
    expect((await api().get(`/api/users/${alice.user.id}`).set(admin.auth)).status).toBe(200);
    expect((await api().get("/api/users/not-a-uuid").set(admin.auth)).status).toBe(400);
  });

  it("updates own profile and requires the current password to change it", async () => {
    const renamed = await api().patch("/api/users/me").set(alice.auth).send({ name: "Alice Updated" });
    expect(renamed.body.data.name).toBe("Alice Updated");

    const noCurrent = await api().patch("/api/users/me").set(alice.auth).send({ newPassword: "NewPassword1!" });
    expect(noCurrent.status).toBe(400);
    const wrong = await api()
      .patch("/api/users/me")
      .set(alice.auth)
      .send({ currentPassword: "nope", newPassword: "NewPassword1!" });
    expect(wrong.status).toBe(401);
  });

  it("lets admins change roles but not their own", async () => {
    const promoted = await api().patch(`/api/users/${bob.user.id}/role`).set(admin.auth).send({ role: "ADMIN" });
    expect(promoted.body.data.role).toBe("ADMIN");
    expect((await api().patch(`/api/users/${admin.user.id}/role`).set(admin.auth).send({ role: "CUSTOMER" })).status).toBe(400);
  });
});
