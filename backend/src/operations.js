import { randomUUID } from 'node:crypto';

const defaults = {
  businessAddress: '',
  deliveryMode: 'public',
  publicUrl: '',
  trackOpen: false,
  trackClick: false,
  desktopNotifications: false,
  backupFolder: '',
  autoBackup: false,
  theme: 'light',
};

export function settings(db) {
  const values = Object.fromEntries(
    db
      .prepare(
        "SELECT key, value FROM application_settings WHERE key NOT IN ('intervalSeconds', 'hourlyLimit')",
      )
      .all()
      .map((row) => [row.key, JSON.parse(row.value)]),
  );
  return { ...defaults, ...values };
}

export function saveSettings(db, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return { ok: false, error: 'Enter valid settings.' };
  const current = settings(db);
  const deliveryMode = input?.deliveryMode ?? current.deliveryMode;
  if (!['public', 'direct'].includes(deliveryMode))
    return { ok: false, error: 'Select a valid delivery mode.' };
  // Direct SMTP hides the public fields. Keep their last saved values for later.
  const direct = deliveryMode === 'direct';
  const publicUrl =
    !direct && typeof input?.publicUrl === 'string'
      ? input.publicUrl.trim().replace(/\/+$/, '')
      : current.publicUrl;
  if (!direct && publicUrl) {
    let url;
    try {
      url = new URL(publicUrl);
    } catch {
      return { ok: false, error: 'Enter a valid HTTPS public URL.' };
    }
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== '/'
    ) {
      return {
        ok: false,
        error: 'Enter the HTTPS origin of the public service, without a path.',
      };
    }
  }
  const businessAddress =
    typeof input?.businessAddress === 'string'
      ? input.businessAddress.trim()
      : '';
  if (businessAddress.length > 500)
    return {
      ok: false,
      error: 'The business address can be up to 500 characters.',
    };
  const next = {
    businessAddress,
    deliveryMode,
    publicUrl,
    trackOpen: direct ? current.trackOpen : input.trackOpen === true,
    trackClick: direct ? current.trackClick : input.trackClick === true,
    desktopNotifications: input.desktopNotifications === true,
    autoBackup: input.autoBackup === true,
    theme: input.theme === 'dark' ? 'dark' : 'light',
  };
  db.transaction(() => {
    for (const [key, value] of Object.entries(next)) setSetting(db, key, value);
  }).immediate();
  return { ok: true, settings: settings(db) };
}

export function setSetting(db, key, value) {
  db.prepare(
    'INSERT INTO application_settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, JSON.stringify(value));
}

export function recordActivity(db, actor, action, type, id, description) {
  db.prepare('INSERT INTO activity_log VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    randomUUID(),
    actor,
    action,
    type,
    id,
    description,
    new Date().toISOString(),
  );
}

export function notify(db, kind, message) {
  db.prepare('INSERT INTO notifications VALUES (?, ?, ?, ?)').run(
    randomUUID(),
    kind,
    message,
    new Date().toISOString(),
  );
}

export function listNotifications(db, userId) {
  return db
    .prepare(
      `SELECT n.*, r.user_id IS NOT NULL AS read
       FROM notifications n
       LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = ?
       WHERE COALESCE(r.deleted, 0) = 0
       ORDER BY n.created_at DESC, n.id DESC LIMIT 250`,
    )
    .all(userId);
}

export function readNotification(db, userId, id) {
  db.prepare(
    'INSERT OR IGNORE INTO notification_reads (notification_id, user_id) SELECT id, ? FROM notifications WHERE id = ?',
  ).run(userId, id);
  return { ok: true };
}

export function deleteNotification(db, userId, id) {
  if (typeof id !== 'string' || !id.trim())
    return { ok: false, error: 'Choose a notification to delete.' };
  const result = db.prepare(
    `INSERT INTO notification_reads (notification_id, user_id, deleted)
     SELECT id, ?, 1 FROM notifications WHERE id = ?
     ON CONFLICT(notification_id, user_id) DO UPDATE SET deleted = 1`,
  ).run(userId, id);
  return result.changes
    ? { ok: true }
    : { ok: false, error: 'Notification not found.' };
}

export function listActivity(db) {
  return db
    .prepare(
      'SELECT a.*, u.full_name AS actor FROM activity_log a LEFT JOIN users u ON a.actor_user_id = u.id ORDER BY a.created_at DESC LIMIT 500',
    )
    .all();
}
