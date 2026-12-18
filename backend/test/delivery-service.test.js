import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "../src/database.js";
import { createCampaignDraft, getCampaign } from "../src/campaign-service.js";
import { importContacts } from "../src/contact-import-service.js";
import {
  createContact,
  createContactList,
  getContact,
  replaceContactListMembers,
  updateContact,
} from "../src/contacts-service.js";
import { saveSegment, resolveAudience, listSegments } from "../src/audience-service.js";
import {
  controlCampaign, createDeliveryWorker, personalize, planCampaign,
  reviewCampaign, scheduleDate, sendCampaignTest,
} from "../src/delivery-service.js";
import { campaignMetrics, analytics, report } from "../src/report-service.js";
import { saveSettings, settings, setSetting } from "../src/operations.js";

function fixture(t) {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  saveSettings(db, {
    publicUrl: "https://public.example.test",
    businessAddress: "12 Example Road",
    trackOpen: true,
    trackClick: true,
  });
  setSetting(db, "publicInstance", "test-instance");
  const date = new Date().toISOString();
  db.prepare(
    "INSERT INTO smtp_accounts VALUES ('smtp', NULL, 'Example', 'smtp.example.test', 587, 'starttls', 'user', ?, 'Example sender', 'sender@example.test', '', 1, 1, 'connected', ?, ?, ?, 'password')",
  ).run(Buffer.from("example"), date, date, date);
  const contact = (email, name, status = "subscribed") =>
    createContact(db, null, {
      fullName: name,
      email,
      company: "Example Company",
      phone: "555-0100",
      subscriptionStatus: status,
      consentAt: date,
      consentSource: "integration test",
    }).contact;
  const list = (name, ids) => {
    const item = createContactList(db, null, { name }).list;
    replaceContactListMembers(db, null, item.id, ids);
    return item.id;
  };
  const campaign = (input) =>
    createCampaignDraft(db, null, {
      name: "Newsletter",
      subject: 'Hello {{first_name | default: "there"}}',
      customHtml:
        '<p>Hi {{first_name}}</p><a href="https://example.test/news">News</a><script>unsafe()</script>',
      ...input,
    }).campaign;
  return { db, date, contact, list, campaign };
}

test("schedule converts wall-clock times and rejects ambiguous DST times", () => {
  assert.equal(scheduleDate("2030-01-01T10:00", "Asia/Kolkata"), "2030-01-01T04:30:00.000Z");
  assert.equal(scheduleDate("2030-11-03T01:30", "America/New_York"), null);
  assert.equal(scheduleDate("2030-03-10T02:30", "America/New_York"), null);
});

test("personalization uses simplified contact fields and escapes HTML values", () => {
  const rendered = personalize(
    "{{name}}|{{first_name}}|{{last_name}}|{{email}}|{{company}}|{{phone}}",
    {
      full_name: "Ada <Lovelace>",
      email: "ada@example.test",
      company: "Analytical Engines",
      phone: "555-0101",
    },
    "https://public.example.test/unsubscribe",
    true,
  );

  assert.equal(
    rendered,
    "Ada &lt;Lovelace&gt;|Ada|&lt;Lovelace&gt;|ada@example.test|Analytical Engines|555-0101",
  );
});

test("campaigns can target selected subscribed contacts without a group", (t) => {
  const { db, contact, campaign } = fixture(t);
  const active = contact("selected@example.test", "Selected Contact");
  const pending = contact(
    "pending@example.test",
    "Pending Contact",
    "pending",
  );
  const draft = campaign({
    contactIds: [active.id, pending.id, active.id],
  });

  const planned = planCampaign(db, null, draft.id);
  const recipients = db
    .prepare("SELECT email FROM campaign_recipients WHERE campaign_id = ?")
    .all(draft.id);

  assert.equal(planned.ok, true);
  assert.equal(planned.count, 1);
  assert.deepEqual(recipients.map((row) => row.email), [active.email]);
});

test("legacy segments with removed contact fields cannot resolve recipients", (t) => {
  const { db, contact, list } = fixture(t);
  const subscriber = contact("segment@example.test", "Segment Contact");
  const listId = list("Legacy segment list", [subscriber.id]);
  db.prepare("INSERT INTO contact_segments VALUES (?, ?, ?, ?, ?)").run(
    "legacy-segment",
    "Legacy country segment",
    "and",
    JSON.stringify([{ field: "country", operator: "eq", value: "India" }]),
    new Date().toISOString(),
  );

  const segment = listSegments(db)[0];
  assert.equal(segment.compatible, false);
  assert.deepEqual(
    resolveAudience(db, { listIds: [listId], segmentId: segment.id }),
    [],
  );
  assert.equal(
    saveSegment(db, {
      name: "New country segment",
      mode: "and",
      rules: [{ field: "country", operator: "eq", value: "India" }],
    }).ok,
    false,
  );
});

test("imported contacts can be consent-confirmed and sent through campaign completion", async (t) => {
  const { db, campaign } = fixture(t);
  const imported = await importContacts(db, null, {
    fileName: "audience.csv",
    fileData: new TextEncoder().encode(
      "Full Name,Email,Company,Phone\nAda Lovelace,ada@example.test,Analytical Engines,555-0101\n",
    ),
    mapping: {
      fullName: "Full Name",
      email: "Email",
      company: "Company",
      phone: "Phone",
    },
  });
  const row = db
    .prepare("SELECT id FROM contacts WHERE email = ?")
    .get("ada@example.test");
  const pending = getContact(db, row.id).contact;
  const confirmed = updateContact(db, null, row.id, {
    ...pending,
    subscriptionStatus: "subscribed",
    consentSource: "Confirmed website form",
    consentAt: new Date().toISOString().slice(0, 10),
  });
  const draft = campaign({
    subject: "Hello {{name}}",
    customHtml: "<p>Welcome {{name}} from {{company}}</p>",
    contactIds: [row.id],
  });
  const planned = planCampaign(db, null, draft.id);
  const messages = [];
  const worker = createDeliveryWorker(db, {
    decrypt: () => "password",
    checkPublicService: async () => true,
    createTransport: () => ({
      close() {},
      async sendMail(mail) {
        messages.push(mail);
        return { accepted: [mail.to.address] };
      },
    }),
  });
  await worker.tick();
  const metrics = campaignMetrics(db, draft.id);

  assert.equal(imported.report.imported, 1);
  assert.equal(pending.subscriptionStatus, "pending");
  assert.equal(confirmed.contact.subscriptionStatus, "subscribed");
  assert.equal(planned.count, 1);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].to.address, "ada@example.test");
  assert.match(messages[0].html, /Welcome Ada Lovelace from Analytical Engines/);
  assert.equal(metrics.campaign.status, "completed");
  assert.equal(metrics.states.submitted, 1);
});

test("campaign queue deduplicates, rechecks consent, and records SMTP submission separately from delivery", async (t) => {
  const { db, contact, list, campaign } = fixture(t);
  const optIn = contact("ready@example.test", "Alice Ready");
  const blocked = contact("blocked@example.test", "Bob Blocked");
  const pending = contact("pending@example.test", "Pat Pending", "pending");
  const a = list("A list", [optIn.id, blocked.id, pending.id]);
  const b = list("B list", [optIn.id]);
  assert.equal(
    saveSegment(db, {
      name: "Company",
      mode: "and",
      rules: [{ field: "company", operator: "eq", value: "Example Company" }],
    }).ok,
    true,
  );
  const segment = listSegments(db)[0];
  assert.equal(resolveAudience(db, { listIds: [a, b], segmentId: segment.id }).length, 2);
  const draft = campaign({ listIds: [a, b], segmentId: segment.id });
  assert.equal(planCampaign(db, null, draft.id).count, 2);
  db.prepare("UPDATE contacts SET subscription_status='unsubscribed' WHERE id=?").run(blocked.id);
  const messages = [];
  const worker = createDeliveryWorker(db, {
    decrypt: () => "password",
    checkPublicService: async () => true,
    createTransport: () => ({
      close() {},
      async sendMail(mail) {
        messages.push(mail);
        return { accepted: [mail.to.address] };
      },
    }),
  });
  await worker.tick();
  await worker.tick();
  await worker.tick();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].to.address, optIn.email);
  assert.equal(messages[0].subject, "Hello Alice");
  assert.match(messages[0].html, /https:\/\/public\.example\.test\/r\//);
  assert.match(messages[0].html, /https:\/\/public\.example\.test\/o\//);
  assert.doesNotMatch(messages[0].html, /<script|unsafe\(\)/);
  assert.match(messages[0].headers["List-Unsubscribe"], /\/u\//);
  assert.equal(messages[0].headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.deepEqual(campaignMetrics(db, draft.id).states, {
    skipped: 1,
    submitted: 1,
  });
  assert.equal(campaignMetrics(db, draft.id).rates.open, 0);
  assert.equal(campaignMetrics(db, draft.id).delivered, 0);
  assert.equal(analytics(db, {}).submitted, 1);
  assert.equal(report(db, { type: "campaigns" }).rows[0].delivered, 0);
});

test("worker retries a temporary SMTP refusal and leaves interrupted acceptance uncertain", async (t) => {
  const { db, contact, list, campaign } = fixture(t);
  const person = contact("one@example.test", "One Person");
  const draft = campaign({ listIds: [list("Opted in", [person.id])] });
  assert.equal(planCampaign(db, null, draft.id).ok, true);
  const options = {
    decrypt: () => "password",
    checkPublicService: async () => true,
    createTransport: () => ({
      close() {},
      async sendMail() {
        throw Object.assign(new Error("Deferred"), { responseCode: 451 });
      },
    }),
  };
  const worker = createDeliveryWorker(db, options);
  await worker.tick();
  await worker.tick();
  assert.deepEqual(campaignMetrics(db, draft.id).states, { pending: 1 });
  const queue = db.prepare("SELECT * FROM email_queue").get();
  assert.equal(queue.attempts, 1);
  assert.ok(Date.parse(queue.next_at) > Date.now());
  db.prepare("UPDATE email_queue SET state = 'working'").run();
  await createDeliveryWorker(db, options).tick();
  assert.deepEqual(campaignMetrics(db, draft.id).states, { uncertain: 1 });
  assert.equal(campaignMetrics(db, draft.id).campaign.status, "failed");
});

function mockDelivery() {
  const messages = [];
  const checks = [];
  const options = {
    decrypt: () => "password",
    checkPublicService: async (url) => {
      checks.push(url);
      return false;
    },
    createTransport: () => ({
      close() {},
      async sendMail(mail) {
        messages.push(mail);
        return { accepted: [mail.to.address] };
      },
    }),
  };
  return { messages, checks, options };
}

test("Direct SMTP needs no public URL or instance and uses a monitored reply mailbox", async (t) => {
  const { db, campaign, contact } = fixture(t);
  const person = contact("person@example.test", "Test Person");
  const draft = campaign({
    contactIds: [person.id],
    replyToEmail: "optout+news@example.test",
    customHtml: '<a href="{{unsubscribe_url}}">Leave</a><a href="https://example.test/news">Read</a>',
  });
  db.prepare("DELETE FROM application_settings WHERE key IN ('publicInstance','publicUrl')").run();
  const saved = saveSettings(db, { ...settings(db), deliveryMode: "direct", publicUrl: "" });
  assert.ok(saved.ok);
  assert.equal(settings(db).deliveryMode, "direct");
  assert.equal(settings(db).publicUrl, "");
  assert.equal(settings(db).trackOpen, true);
  assert.equal(settings(db).trackClick, true);
  const review = reviewCampaign(db, draft.id);
  assert.deepEqual(review.issues, []);
  assert.equal(review.deliveryMode, "direct");
  assert.equal(review.replyTo, "optout+news@example.test");
  const { messages, checks, options } = mockDelivery();
  assert.ok((await sendCampaignTest(db, draft.id, "admin@example.test", options)).ok);
  assert.match(messages[0].html, /reply with UNSUBSCRIBE/);
  assert.deepEqual(messages[0].headers, {});
  assert.ok(planCampaign(db, null, draft.id, { deliveryMode: "direct" }).ok);
  assert.equal(getCampaign(db, draft.id).campaign.deliveryMode, "direct");
  const worker = createDeliveryWorker(db, options);
  await worker.tick();
  assert.deepEqual(checks, []);
  assert.equal(messages.length, 2);
  const mail = messages[1];
  assert.equal(mail.replyTo, "optout+news@example.test");
  assert.equal(mail.headers["List-Unsubscribe"], "<mailto:optout%2Bnews@example.test?subject=UNSUBSCRIBE>");
  assert.equal(mail.headers["List-Unsubscribe-Post"], undefined);
  assert.match(mail.html, /href="mailto:optout%2Bnews@example.test\?subject=UNSUBSCRIBE">Leave/);
  assert.match(mail.html, /href="https:\/\/example\.test\/news"/);
  assert.match(mail.text, /reply with UNSUBSCRIBE/);
  assert.match(mail.text, /12 Example Road/);
  assert.doesNotMatch(mail.html + mail.text, /\/[uor]\/|<img|tracking is enabled|unsubscribe_url/);
  assert.equal(db.prepare("SELECT count(*) FROM tracking_links").pluck().get(), 0);
  const metrics = campaignMetrics(db, draft.id);
  assert.equal(metrics.campaign.status, "completed");
  assert.equal(metrics.states.submitted, 1);
  assert.deepEqual(metrics.rates, { open: null, click: null });
});

test("a restarted worker drains a new campaign despite legacy limits and recent submissions", async (t) => {
  const { db, campaign, contact } = fixture(t);
  const contactIds = [contact("one@example.test", "One").id, contact("two@example.test", "Two").id];
  setSetting(db, "hourlyLimit", 1);
  setSetting(db, "intervalSeconds", 3600);
  const saved = saveSettings(db, { ...settings(db), deliveryMode: "direct" });
  assert.ok(saved.ok);
  assert.equal(saved.settings.hourlyLimit, undefined);
  assert.equal(saved.settings.intervalSeconds, undefined);
  const { messages, options } = mockDelivery();
  const first = campaign({ contactIds });
  assert.ok(planCampaign(db, null, first.id).ok);
  const previousWorker = createDeliveryWorker(db, options);
  await previousWorker.tick();
  await previousWorker.tick();
  await previousWorker.stop();
  assert.equal(campaignMetrics(db, first.id).states.submitted, 2);

  const next = campaign({ contactIds });
  assert.ok(planCampaign(db, null, next.id).ok);
  setSetting(db, "deliveryMode", "public");
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const worker = createDeliveryWorker(db, options);
  worker.start();
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(1);
    await new Promise((resolve) => setImmediate(resolve));
  }
  await worker.stop();
  const metrics = campaignMetrics(db, next.id);
  assert.equal(metrics.hourlyLimit, undefined);
  assert.equal(metrics.campaign.status, "completed");
  assert.deepEqual(metrics.states, { submitted: 2 });
  assert.equal(messages.length, 4);
  assert.equal(new Set(messages.map((mail) => mail.messageId)).size, 4);
});

test("direct scheduling preserves the mode and rechecks consent before each submission", async (t) => {
  const { db, campaign, contact } = fixture(t);
  const one = contact("one@example.test", "One");
  const two = contact("two@example.test", "Two");
  const blocked = contact("blocked@example.test", "Blocked");
  const draft = campaign({ contactIds: [one.id, two.id, blocked.id] });
  const initial = settings(db);
  assert.ok(saveSettings(db, { ...initial, deliveryMode: "direct" }).ok);
  assert.equal(reviewCampaign(db, draft.id).replyTo, "sender@example.test");
  assert.ok(planCampaign(db, null, draft.id, {
    localDate: "2099-01-01T10:00", timezone: "Asia/Kolkata",
  }).ok);
  assert.ok(saveSettings(db, initial).ok);
  const { messages, checks, options } = mockDelivery();
  const worker = createDeliveryWorker(db, options);
  await worker.tick();
  assert.equal(messages.length, 0);
  db.prepare("UPDATE campaigns SET scheduled_at = '2000'").run();
  await worker.tick();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].replyTo, "sender@example.test");
  const suppress = [one, two, blocked].find((item) => item.email !== messages[0].to.address);
  db.prepare("UPDATE contacts SET subscription_status='unsubscribed' WHERE id=?").run(suppress.id);
  await worker.tick();
  await worker.tick();
  assert.deepEqual(checks, []);
  assert.equal(messages.length, 2);
  assert.ok(messages.every((mail) => mail.to.address !== suppress.email));
  assert.deepEqual(campaignMetrics(db, draft.id).states, { skipped: 1, submitted: 2 });
});

test("old public queues stay public until explicitly converted and resumed individually", async (t) => {
  const { db, campaign, contact } = fixture(t);
  const ids = [contact("one@example.test", "One").id, contact("two@example.test", "Two").id];
  const first = campaign({ contactIds: ids });
  const duplicate = campaign({ contactIds: ids });
  for (const { id } of [first, duplicate]) assert.ok(planCampaign(db, null, id).ok);
  db.prepare("UPDATE campaigns SET delivery_config=json_remove(delivery_config, '$.deliveryMode')").run();
  const original = db.prepare("SELECT * FROM campaign_recipients ORDER BY id").all();
  assert.ok(saveSettings(db, {
    ...settings(db), deliveryMode: "direct", publicUrl: "invalid", trackOpen: false,
  }).ok);
  assert.equal(settings(db).publicUrl, "https://public.example.test");
  assert.equal(settings(db).trackOpen, true);
  const { messages, checks, options } = mockDelivery();
  const worker = createDeliveryWorker(db, options);
  for (let i = 0; i < 4; i++) await worker.tick();
  assert.deepEqual(checks, ["https://public.example.test"]);
  assert.equal(messages.length, 0);
  assert.equal(campaignMetrics(db, first.id).canSwitchToDirect, true);
  assert.ok(controlCampaign(db, null, first.id, "switchToDirect").ok);
  assert.equal(getCampaign(db, first.id).campaign.status, "paused");
  assert.equal(getCampaign(db, first.id).campaign.deliveryMode, "direct");
  assert.equal(getCampaign(db, duplicate.id).campaign.deliveryMode, "public");
  assert.deepEqual(db.prepare("SELECT * FROM campaign_recipients ORDER BY id").all(), original);
  await worker.tick();
  assert.equal(messages.length, 0);
  assert.ok(controlCampaign(db, null, first.id, "resume").ok);
  await worker.tick();
  await worker.tick();
  assert.equal(new Set(messages.map((mail) => mail.to.address)).size, 2);
  assert.equal(messages.length, 2);
  assert.equal(campaignMetrics(db, first.id).campaign.status, "completed");
  assert.deepEqual(campaignMetrics(db, duplicate.id).states, { pending: 2 });
  assert.equal(controlCampaign(db, null, first.id, "switchToDirect").ok, false);
});

test("a public check in flight cannot claim a converted campaign using old content", async (t) => {
  const { db, campaign, contact } = fixture(t);
  const draft = campaign({ contactIds: [contact("one@example.test", "One").id] });
  assert.ok(planCampaign(db, null, draft.id).ok);
  const { options, messages } = mockDelivery();
  const check = Promise.withResolvers();
  options.checkPublicService = () => check.promise;
  const worker = createDeliveryWorker(db, options);
  const running = worker.tick();
  assert.ok(controlCampaign(db, null, draft.id, "pause").ok);
  assert.ok(controlCampaign(db, null, draft.id, "switchToDirect").ok);
  assert.ok(controlCampaign(db, null, draft.id, "resume").ok);
  check.resolve(true);
  await running;
  assert.equal(messages.length, 0);
  await worker.tick();
  assert.match(messages[0].headers["List-Unsubscribe"], /mailto:/);
});

test("Direct SMTP keeps delivery validation and rejects unsafe mode changes", async (t) => {
  const { db, campaign, contact } = fixture(t);
  const draft = campaign({ contactIds: [contact("one@example.test", "One").id] });
  const input = { ...settings(db), deliveryMode: "direct" };
  assert.equal(saveSettings(db, { ...input, deliveryMode: "invalid" }).ok, false);
  assert.equal(planCampaign(db, null, draft.id, { deliveryMode: "direct" }).ok, false);
  assert.ok(saveSettings(db, { ...input, businessAddress: "" }).ok);
  assert.match(planCampaign(db, null, draft.id).error, /business address/);
  assert.ok(saveSettings(db, input).ok);
  db.prepare("UPDATE smtp_accounts SET connection_status = 'failed'").run();
  assert.match(planCampaign(db, null, draft.id).error, /SMTP/);
  db.prepare("UPDATE smtp_accounts SET connection_status = 'connected', reply_to_email='info@example.test?bcc=other'").run();
  assert.match(planCampaign(db, null, draft.id).error, /reply-to/);
  db.prepare("UPDATE smtp_accounts SET reply_to_email='support@example.test'").run();
  assert.equal(reviewCampaign(db, draft.id).replyTo, "support@example.test");
  setSetting(db, "deliveryMode", "public");
  assert.ok(planCampaign(db, null, draft.id).ok);
  db.prepare("UPDATE email_queue SET attempts=1").run();
  assert.equal(campaignMetrics(db, draft.id).canSwitchToDirect, false);
  assert.equal(controlCampaign(db, null, draft.id, "switchToDirect").ok, false);
  assert.equal(getCampaign(db, draft.id).campaign.deliveryMode, "public");
});
