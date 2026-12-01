import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { importContacts, previewContactImport } from "../src/contact-import-service.js";
import { createContact } from "../src/contacts-service.js";
import { openDatabase } from "../src/database.js";

const databases = [];

function createTestDatabase() {
  const database = openDatabase(":memory:");
  databases.push(database);
  return database;
}

afterEach(() => {
  for (const database of databases.splice(0)) {
    database.close();
  }
});

test("CSV import previews columns and reports imported, duplicate, invalid, and suppressed rows", async () => {
  const database = createTestDatabase();
  createContact(database, null, {
    fullName: "Suppressed Contact",
    email: "blocked@example.com",
    company: "Example Company",
    phone: "555-0100",
    subscriptionStatus: "unsubscribed",
  });
  const fileData = new TextEncoder().encode(
    [
      "Full Name,Email,Company",
      "Alice Example,alice@example.com,Example Co",
      "Duplicate Alice,alice@example.com,Example Co",
      "Invalid Contact,not-an-email,Example Co",
      "Suppressed Contact,blocked@example.com,Example Co",
    ].join("\n"),
  );
  const input = {
    fileName: "contacts.csv",
    fileData,
    mapping: {
      fullName: "Full Name",
      email: "Email",
      company: "Company",
    },
  };

  const preview = await previewContactImport(input);
  const imported = await importContacts(database, null, input);

  assert.deepEqual(preview.headers, ["Full Name", "Email", "Company"]);
  assert.equal(preview.totalRows, 4);
  assert.deepEqual(imported.report, {
    filename: "contacts.csv",
    totalRows: 4,
    imported: 1,
    duplicates: 1,
    invalid: 1,
    suppressed: 1,
    issues: [
      { row: 3, reason: "Duplicate email address." },
      { row: 4, reason: "Enter a valid email address." },
      { row: 5, reason: "Address is suppressed (unsubscribed)." },
    ],
  });

  const contact = database
    .prepare("SELECT subscription_status FROM contacts WHERE email = ?")
    .get("alice@example.com");
  assert.equal(contact.subscription_status, "pending");
});

test("import rejects unsupported formats and missing email mapping", async () => {
  const database = createTestDatabase();
  const fileData = new TextEncoder().encode("Name,Email\nAlice,alice@example.com\n");
  const unsupported = await previewContactImport({
    fileName: "contacts.xls",
    fileData,
  });
  const unmapped = await importContacts(database, null, {
    fileName: "contacts.csv",
    fileData,
    mapping: { fullName: "Name" },
  });

  assert.equal(unsupported.ok, false);
  assert.match(unsupported.error, /Only \.csv, \.xlsx, and \.txt/);
  assert.equal(unmapped.ok, false);
  assert.match(unmapped.error, /Map a spreadsheet column to Email/);
});

test("TXT email lists import with inferred names and can assign multiple lists", async () => {
  const database = createTestDatabase();
  const firstList = database
    .prepare(
      "INSERT INTO contact_lists VALUES ('list-a', 'List A', '', 'now', 'now')",
    )
    .run();
  const secondList = database
    .prepare(
      "INSERT INTO contact_lists VALUES ('list-b', 'List B', '', 'now', 'now')",
    )
    .run();
  assert.equal(firstList.changes, 1);
  assert.equal(secondList.changes, 1);

  const result = await importContacts(database, null, {
    fileName: "subscribers.txt",
    fileData: new TextEncoder().encode(
      "ada.lovelace@example.com\r\nGrace Hopper <grace@example.com>\r\n",
    ),
    mapping: { fullName: "Full Name", email: "Email" },
    listIds: ["list-a", "list-b"],
  });
  const members = database
    .prepare("SELECT list_id, contact_id FROM contact_list_members ORDER BY list_id")
    .all();
  const ada = database
    .prepare("SELECT full_name, designation FROM contacts WHERE email = ?")
    .get("ada.lovelace@example.com");

  assert.equal(result.ok, true);
  assert.equal(result.report.imported, 2);
  assert.equal(ada.full_name, "ada lovelace");
  assert.equal(ada.designation, "");
  assert.equal(members.length, 4);
});
