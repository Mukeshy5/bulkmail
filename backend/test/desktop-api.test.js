import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, rmdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { loadCredentialStore } from "../src/credential-store.js";
import { openDatabase } from "../src/database.js";
import { createDesktopApp } from "../src/desktop-app.js";
import { createRecoveryCode, newSession } from "../src/admin-service.js";

async function serve(db, credentials) {
  const server = createDesktopApp(db, credentials).listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  return {
    async call(channel, input, token, extraHeaders = {}) {
      const response = await fetch(origin + "/api/desktop/" + channel.replace(":", "/"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Bulk-Mail-Client": "desktop-v1",
          ...(token ? { Authorization: "Bearer " + token } : {}),
          ...extraHeaders,
        },
        body: JSON.stringify({ input }),
      });
      return { status: response.status, result: await response.json() };
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

test("desktop HTTP API authenticates, applies permissions, and writes persistent backend data", async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "bulk-mail-desktop-api-"));
  const filename = path.join(folder, "backend.sqlite");
  const credentials = await loadCredentialStore(folder, Buffer.alloc(32, 7).toString("base64"));
  let db = openDatabase(filename);
  let api = await serve(db, credentials);
  try {
    assert.equal((await api.call("contacts:list")).status, 401);
    assert.equal(
      (
        await api.call("auth:needs-setup", undefined, undefined, {
          Origin: "https://example.test",
        })
      ).status,
      403,
    );
    assert.equal((await api.call("auth:needs-setup")).result.needsSetup, true);
    const loginDetails = {
      fullName: "Integration Admin",
      username: "testadmin",
      email: "admin@example.test",
      password: "ReliableTest#81",
    };
    assert.equal((await api.call("auth:register", loginDetails)).result.ok, true);
    assert.equal((await api.call("auth:needs-setup")).result.needsSetup, false);
    const loggedIn = (await api.call("auth:login", loginDetails)).result;
    assert.equal(loggedIn.user.role, "super_admin");
    const { token } = loggedIn;
    assert.equal(
      (await api.call("auth:current-user", undefined, token)).result.user.username,
      "testadmin",
    );

    const added = await api.call(
      "contacts:create",
      {
        fullName: "First Contact",
        email: "first@example.test",
        company: "Example Company",
        phone: "555-0100",
      },
      token,
    );
    assert.ok(added.result.ok, added.result.error);
    const fileData = Buffer.from("Name,Email\r\nImported Person,second@example.test\r\n").toString(
      "base64",
    );
    assert.equal(
      (await api.call("contacts:preview-import", { fileName: "contacts.csv", fileData }, token))
        .result.totalRows,
      1,
    );
    const imported = (
      await api.call(
        "contacts:import",
        {
          fileName: "contacts.csv",
          fileData,
          mapping: { fullName: "Name", email: "Email" },
        },
        token,
      )
    ).result;
    assert.equal(imported.report.imported, 1);
    const contactsCsv = (await api.call("contacts:export", {}, token)).result;
    assert.equal(contactsCsv.count, 2);
    assert.match(contactsCsv.file.text, /first@example\.test/);
    const report = (
      await api.call("workspace:exportReport", { type: "contacts", format: "xlsx" }, token)
    ).result;
    assert.ok(report.ok, report.error);
    assert.equal(Buffer.from(report.file.base64, "base64").subarray(0, 2).toString(), "PK");

    const createdUser = await api.call(
      "workspace:saveUser",
      {
        ...loginDetails,
        email: "second-admin@example.test",
        username: "secondadmin",
      },
      token,
    );
    assert.ok(createdUser.result.ok, createdUser.result.error);
    const secondAdmin = (
      await api.call("auth:login", {
        username: "secondadmin",
        password: loginDetails.password,
      })
    ).result;
    assert.equal(secondAdmin.user.role, "super_admin");
    assert.equal((await api.call("contacts:list", {}, secondAdmin.token)).result.total, 2);
    assert.equal((await api.call("workspace:users", undefined, secondAdmin.token)).result.users.length, 2);
    const deniedRole = await api.call("workspace:saveUser", {
      ...loginDetails, username: "viewer", email: "viewer@example.test", role: "viewer",
    }, token);
    assert.equal(deniedRole.result.ok, false);

    await api.close();
    db.close();
    db = openDatabase(filename);
    api = await serve(db, credentials);
    assert.equal((await api.call("contacts:list", {}, token)).result.total, 2);
    assert.equal((await api.call("auth:logout", undefined, token)).result.ok, true);
    assert.equal((await api.call("contacts:list", {}, token)).status, 401);
  } finally {
    await api.close();
    if (db.open) db.close();
    await rm(filename, { force: true });
    await rmdir(folder);
  }
});

test("deleting notifications only affects the signed-in admin's list and desktop alerts", async () => {
  const db = openDatabase(":memory:");
  const api = await serve(db, {});
  try {
    const now = new Date().toISOString();
    const addUser = db.prepare(
      "INSERT INTO users (id, full_name, username, email, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, 'unused', 'super_admin', ?, ?)",
    );
    for (const id of ["first", "second"])
      addUser.run(id, id, id, id + "@example.test", now, now);
    const first = newSession(db, { id: "first" }, false);
    const second = newSession(db, { id: "second" }, false);
    db.prepare("INSERT INTO application_settings VALUES ('desktopNotifications', 'true')").run();
    const addNotice = db.prepare("INSERT INTO notifications VALUES (?, 'campaign.completed', 'Sent', ?)");
    for (const id of ["read", "unread", "keep"]) addNotice.run(id, now);
    const notices = async (token) => (await api.call("workspace:notifications", undefined, token)).result.rows;
    const alerts = async (token) =>
      (await api.call("workspace:desktopNotifications", "2000-01-01T00:00:00.000Z", token)).result.rows;
    const remove = (id, token) => api.call("workspace:deleteNotification", id, token);
    assert.equal((await remove("read")).status, 401);
    assert.equal((await remove({ id: "read", userId: "second" }, first)).result.ok, false);
    assert.equal((await remove("missing", first)).result.ok, false);
    assert.ok((await api.call("workspace:readNotification", "read", first)).result.ok);
    assert.equal((await notices(first)).find((row) => row.id === "read").read, 1);
    assert.ok((await remove("read", first)).result.ok);
    assert.ok((await remove("unread", first)).result.ok);
    assert.ok((await remove("unread", first)).result.ok);
    await api.call("workspace:readNotification", "unread", first);
    assert.deepEqual((await notices(first)).map((row) => row.id), ["keep"]);
    assert.deepEqual((await alerts(first)).map((row) => row.id), ["keep"]);
    assert.equal((await notices(second)).filter((row) => !row.read).length, 3);
    assert.equal((await alerts(second)).length, 3);
  } finally {
    await api.close();
    db.close();
  }
});

test("admin-only upgrade preserves admin access and revokes former user access", async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "bulk-mail-admin-only-"));
  const filename = path.join(folder, "workspace.sqlite");
  let db = openDatabase(filename);
  let api;
  const password = "ReliableTest#81";
  const admin = {
    fullName: "Integration Admin",
    username: "testadmin",
    email: "admin@example.test",
    password,
  };
  try {
    api = await serve(db, {});
    const setup = (await api.call("auth:register", admin)).result;
    assert.ok(setup.ok, setup.error);
    await api.close();
    api = null;
    db.exec("ALTER TABLE users DROP COLUMN phone; ALTER TABLE notification_reads DROP COLUMN deleted; CREATE TABLE roles (id TEXT PRIMARY KEY); CREATE TABLE permissions (role_id TEXT);");
    db.exec("ALTER TABLE campaigns DROP COLUMN footer_logo_id; ALTER TABLE campaigns DROP COLUMN footer_details;");
    db.pragma("user_version = 10");
    const insert = db.prepare(
      "INSERT INTO users (id, full_name, username, email, password_hash, role, created_at, updated_at) SELECT ?, ?, ?, ?, password_hash, ?, created_at, updated_at FROM users WHERE id = ?",
    );
    insert.run("legacy-admin", "Legacy Admin", "legacyadmin", "legacyadmin@example.test", "administrator", setup.user.id);
    insert.run("legacy-user", "Legacy Viewer", "legacyviewer", "legacyviewer@example.test", "viewer", setup.user.id);
    const adminToken = newSession(db, { id: "legacy-admin" }, false);
    db.exec("INSERT INTO notifications VALUES ('old', 'campaign.completed', 'Sent', '2000'); INSERT INTO notification_reads VALUES ('old', 'legacy-admin');");
    const viewerToken = newSession(db, { id: "legacy-user" }, false);
    const { code } = createRecoveryCode(db, { id: "legacy-user" });
    db.close();

    db = openDatabase(filename);
    api = await serve(db, {});
    const oldNotice = (await api.call("workspace:notifications", undefined, adminToken)).result.rows[0];
    assert.equal(oldNotice.read, 1);
    assert.ok((await api.call("workspace:deleteNotification", oldNotice.id, adminToken)).result.ok);
    assert.deepEqual((await api.call("workspace:notifications", undefined, adminToken)).result.rows, []);
    assert.equal(db.prepare("SELECT is_active FROM users WHERE id = 'legacy-user'").pluck().get(), 0);
    assert.equal((await api.call("contacts:list", {}, viewerToken)).status, 401);
    assert.equal((await api.call("auth:login", { username: "legacyviewer", password })).result.ok, false);
    assert.equal((await api.call("workspace:resetPassword", { code, password })).result.ok, false);
    assert.equal((await api.call("auth:login", { username: "legacyadmin", password })).result.user.role, "super_admin");
    const { users } = (await api.call("workspace:users", undefined, adminToken)).result;
    assert.equal(users.length, 2);
    assert.ok(users.every((user) => user.phone === ""));
    const directoryInput = { scope: "all" };
    assert.equal((await api.call("workspace:users", directoryInput)).status, 401);
    assert.equal((await api.call("workspace:users", directoryInput, viewerToken)).status, 401);
    const directory = (await api.call("workspace:users", directoryInput, adminToken)).result.users;
    assert.equal(directory.length, 3);
    const formerViewer = directory.find((user) => user.id === "legacy-user");
    assert.equal(formerViewer.role, "viewer");
    assert.equal(formerViewer.active, false);
    assert.ok(directory.every((user) => !("password_hash" in user)));
    assert.equal((await api.call("workspace:savePermissions", {}, adminToken)).status, 404);
    const registration = (await api.call("auth:register", { ...admin, username: "anotheradmin", email: "another@example.test" })).result;
    assert.match(registration.error, /setup is complete/);
  } finally {
    if (api) await api.close();
    if (db.open) db.close();
    await rm(filename, { force: true });
    await rmdir(folder);
  }
});

test("the local desktop can directly create accounts in an initialized workspace", async () => {
  const db = openDatabase(":memory:");
  const registrationKey = randomBytes(32).toString("base64url");
  const api = await serve(db, { registrationKey });
  const admin = {
    fullName: "First Admin",
    username: "firstadmin",
    email: "firstadmin@gmail.com",
    phone: "+91 98765 43210",
    password: "a",
    confirmPassword: "a",
  };
  const nextAdmin = {
    ...admin,
    fullName: "Second Admin",
    username: "secondadmin",
    email: "secondadmin@gmail.com",
    phone: "+91 87654 32109",
    password: "123",
    confirmPassword: "123",
  };
  try {
    const missingPassword = await api.call("auth:register", { ...admin, password: "", confirmPassword: "" });
    assert.match(missingPassword.result.error, /Enter a password/);
    const mismatch = await api.call("auth:register", { ...admin, confirmPassword: "DifferentPassword#1" });
    assert.match(mismatch.result.error, /Passwords do not match/);
    const invalidNumber = await api.call("auth:register", { ...admin, phone: "12" });
    assert.match(invalidNumber.result.error, /valid contact number/);
    const first = await api.call("auth:register", admin);
    assert.equal(first.result.user.phone, admin.phone);

    const missingKey = await api.call("auth:register", nextAdmin);
    assert.equal(missingKey.result.setupComplete, true);
    const invalidKey = await api.call("auth:register", nextAdmin, undefined, {
      "X-Bulk-Mail-Registration": randomBytes(32).toString("base64url"),
    });
    assert.equal(invalidKey.result.ok, false);
    assert.equal(db.prepare("SELECT COUNT(*) FROM users").pluck().get(), 1);

    const created = await api.call("auth:register", nextAdmin, undefined, {
      "X-Bulk-Mail-Registration": registrationKey,
    });
    assert.ok(created.result.ok, created.result.error);
    assert.equal((await api.call("auth:current-user")).result.user, null);
    const login = await api.call("auth:login", nextAdmin);
    assert.ok(login.result.ok, login.result.error);
    assert.equal(login.result.user.phone, nextAdmin.phone);
    assert.equal(db.prepare("SELECT COUNT(*) FROM activity_log WHERE action = 'user.created' AND entity_id = ?").pluck().get(login.result.user.id), 1);
  } finally {
    await api.close();
    db.close();
  }
});

test("backend encrypts and authenticates SMTP credentials with its own key", async () => {
  const credentials = await loadCredentialStore(
    os.tmpdir(),
    Buffer.alloc(32, 5).toString("base64"),
  );
  const encoded = credentials.encrypt("temporary test credential");
  assert.equal(encoded.includes(Buffer.from("temporary test credential")), false);
  assert.equal(credentials.decrypt(encoded), "temporary test credential");
  const tampered = Buffer.from(encoded);
  tampered[tampered.length - 1] ^= 1;
  assert.throws(() => credentials.decrypt(tampered));
  assert.throws(() => credentials.decrypt(Buffer.from("legacy")), {
    code: "BULK_MAIL_LEGACY_SECRET",
  });
});
