import path from 'node:path';
import { sanitizeEmailMarkup } from './email-design.js';
import { portableHtml } from './email-media-service.js';
import { stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { exportReport } from './export-service.js';
import {
  listSegments,
  saveSegment,
  deleteSegment,
  resolveAudience,
} from './audience-service.js';
import {
  reviewCampaign,
  planCampaign,
  controlCampaign,
  sendCampaignTest,
} from './delivery-service.js';
import {
  analytics,
  campaignMetrics,
  listSuppressions,
  report,
} from './report-service.js';
import {
  listActivity,
  listNotifications,
  readNotification,
  deleteNotification,
  recordActivity,
  saveSettings,
  setSetting,
  settings,
} from './operations.js';
import { listForms, saveForm, deleteForm } from './forms-service.js';
import {
  listUsers,
  saveUser,
  deleteUser,
  listLoginHistory,
  createRecoveryCode,
  changePassword,
} from './admin-service.js';
import {
  backupHistory,
  createBackup,
  restoreBackup,
} from './backup-service.js';

const failed = (error) => ({ ok: false, error });
const isDatabasePath = (value) =>
  typeof value === 'string' &&
  path.isAbsolute(value) &&
  /\.(?:sqlite|sqlite3|db)$/i.test(value);

export function registerWorkspaceRoutes(
  register,
  { db, decrypt, restoreWithWorker },
) {
  const handle = (name, action) => register('workspace:' + name, action);
  handle('segments', () => ({ ok: true, segments: listSegments(db) }));
  handle('saveSegment', (input, user) =>
    db
      .transaction(() => {
        const result = saveSegment(db, input);
        if (result.ok)
          recordActivity(
            db,
            user.id,
            'segment.saved',
            'segment',
            input.id || null,
            input.name,
          );
        return result;
      })
      .immediate(),
  );
  handle('deleteSegment', (id, user) =>
    db
      .transaction(() => {
        const result = deleteSegment(db, id);
        if (result.ok)
          recordActivity(
            db,
            user.id,
            'segment.deleted',
            'segment',
            id,
            'Segment deleted.',
          );
        return result;
      })
      .immediate(),
  );
  handle('segmentCount', (id) => ({
    ok: true,
    count: resolveAudience(db, { segmentId: id }).length,
  }));
  handle('review', (id) => reviewCampaign(db, id));
  handle('sendTest', (id, user) => {
    const since = new Date(Date.now() - 60000).toISOString();
    if (
      db
        .prepare(
          "SELECT 1 FROM activity_log WHERE actor_user_id = ? AND action IN ('campaign.test','template.test') AND created_at >= ?",
        )
        .get(user.id, since)
    ) {
      return failed('Wait one minute before sending another test email.');
    }
    recordActivity(
      db,
      user.id,
      'campaign.test',
      'campaign',
      id,
      'Test email requested by the signed-in user.',
    );
    return sendCampaignTest(db, id, user.email, { decrypt });
  });
  handle('plan', (input, user) =>
    planCampaign(db, user.id, input.id, input),
  );
  handle('control', (input, user) =>
    controlCampaign(db, user.id, input.id, input.action),
  );
  handle('metrics', (id) => ({
    ok: true,
    data: campaignMetrics(db, id),
  }));
  handle('analytics', (input) => analytics(db, input));
  handle('report', (input) => report(db, input));
  handle('exportReport', (input) => exportReport(db, input));
  handle('suppressions', () => ({
    ok: true,
    rows: listSuppressions(db),
  }));
  handle('suppress', (input, user) => {
    const email =
      typeof input?.email === 'string' ? input.email.trim().toLowerCase() : '';
    const reason = input?.reason;
    if (
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ||
      !['blocked', 'bounced', 'unsubscribed'].includes(reason)
    )
      return failed('Enter a valid email and reason.');
    db.transaction(() => {
      const now = new Date().toISOString();
      db.prepare(
        'INSERT OR IGNORE INTO suppression_list VALUES (?, ?, ?, ?)',
      ).run(email, reason, 'manual', now);
      if (reason === 'unsubscribed')
        db.prepare(
          'INSERT OR IGNORE INTO unsubscribe_list VALUES (?, ?, ?)',
        ).run(email, 'manual', now);
      db.prepare(
        'UPDATE contacts SET subscription_status = ?, updated_at = ? WHERE email = ?',
      ).run(reason, now, email);
      recordActivity(db, user.id, 'contact.suppressed', 'contact', null, email);
    }).immediate();
    return { ok: true };
  });
  handle('saveSuppression', (input, user) => {
    const email =
      typeof input?.email === 'string' ? input.email.trim().toLowerCase() : '';
    const reason = input?.reason;
    const source = typeof input?.source === 'string' ? input.source.trim() : '';
    if (
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ||
      !['blocked', 'bounced', 'unsubscribed'].includes(reason) ||
      !source ||
      source.length > 120
    )
      return failed('Enter a valid email, reason, and source.');
    const existing = db
      .prepare('SELECT created_at FROM suppression_list WHERE email = ?')
      .get(email);
    if (!existing) return failed('This suppression record no longer exists.');
    db.transaction(() => {
      db.prepare(
        'UPDATE suppression_list SET reason = ?, source = ? WHERE email = ?',
      ).run(reason, source, email);
      if (reason === 'unsubscribed')
        db.prepare(
          'INSERT OR IGNORE INTO unsubscribe_list VALUES (?, ?, ?)',
        ).run(email, source, existing.created_at);
      db.prepare(
        'UPDATE contacts SET subscription_status = ?, updated_at = ? WHERE email = ?',
      ).run(reason, new Date().toISOString(), email);
      recordActivity(db, user.id, 'suppression.updated', 'suppression', email, reason);
    }).immediate();
    return { ok: true };
  });
  handle('deleteSuppression', (email, user) => {
    const result = db
      .prepare('DELETE FROM suppression_list WHERE email = ?')
      .run(email);
    if (result.changes)
      recordActivity(
        db,
        user.id,
        'suppression.deleted',
        'suppression',
        email,
        'Suppression record removed; contact subscription status was preserved.',
      );
    return result.changes ? { ok: true } : failed('Suppression record not found.');
  });
  handle('saveReportRecord', (input, user) => {
    const id = typeof input?.id === 'string' ? input.id : '';
    const type = input?.type;
    if (!id || id.length > 200)
      return failed('Choose a valid report record.');
    let result;
    if (type === 'unsubscribes') {
      const source = typeof input.source === 'string' ? input.source.trim() : '';
      if (!source || source.length > 120)
        return failed('Enter a source up to 120 characters.');
      result = db
        .prepare('UPDATE unsubscribe_list SET source = ? WHERE email = ?')
        .run(source, id);
      if (result.changes)
        db.prepare(
          "UPDATE suppression_list SET source = ? WHERE email = ? AND reason = 'unsubscribed'",
        ).run(source, id);
    } else if (type === 'bounces') {
      const category =
        typeof input.category === 'string' ? input.category.trim() : '';
      const provider =
        typeof input.provider === 'string' ? input.provider.trim() : '';
      if (!category || category.length > 80 || !provider || provider.length > 120)
        return failed('Enter a bounce category and provider.');
      result = db
        .prepare('UPDATE bounce_logs SET category = ?, provider = ? WHERE id = ?')
        .run(category, provider, id);
      if (result.changes)
        db.prepare('UPDATE tracking_events SET detail = ? WHERE id = ?').run(
          category,
          id,
        );
    } else if (type === 'complaints') {
      const detail =
        typeof input.detail === 'string' ? input.detail.trim() : '';
      if (detail.length > 500)
        return failed('Complaint details must be 500 characters or fewer.');
      result = db
        .prepare("UPDATE tracking_events SET detail = ? WHERE id = ? AND kind = 'complaint'")
        .run(detail, id);
    } else return failed('This report record cannot be edited.');
    if (!result.changes) return failed('Report record not found.');
    recordActivity(db, user.id, 'report.record.updated', type, id, 'Report record updated.');
    return { ok: true };
  });
  handle('deleteReportRecord', (input, user) => {
    const id = typeof input?.id === 'string' ? input.id : '';
    const type = input?.type;
    if (!id || id.length > 200) return failed('Choose a valid report record.');
    let changes = 0;
    if (type === 'unsubscribes') {
      const result = db.transaction(() => {
        const removed = db
          .prepare('DELETE FROM unsubscribe_list WHERE email = ?')
          .run(id);
        db.prepare(
          "DELETE FROM tracking_events WHERE kind = 'unsubscribe' AND recipient_id IN (SELECT id FROM campaign_recipients WHERE email = ?)",
        ).run(id);
        return removed.changes;
      }).immediate();
      changes = result;
    } else if (type === 'bounces' || type === 'complaints') {
      const kind = type === 'bounces' ? 'bounce' : 'complaint';
      changes = db
        .prepare('DELETE FROM tracking_events WHERE id = ? AND kind = ?')
        .run(id, kind).changes;
    } else return failed('This report record cannot be deleted.');
    if (!changes) return failed('Report record not found.');
    recordActivity(db, user.id, 'report.record.deleted', type, id, 'Report record deleted.');
    return { ok: true };
  });
  handle('forms', () => ({ ok: true, forms: listForms(db) }));
  handle('saveForm', (input, user) => saveForm(db, user.id, input));
  handle('deleteForm', (id, user) => deleteForm(db, user.id, id));
  handle('activity', () => ({ ok: true, rows: listActivity(db) }));
  handle('notifications', (_input, user) => ({
    ok: true,
    rows: listNotifications(db, user.id),
  }));
  handle('readNotification', (id, user) =>
    readNotification(db, user.id, id),
  );
  handle('deleteNotification', (id, user) =>
    deleteNotification(db, user.id, id),
  );
  handle('users', (input) => {
    const includeAll = input?.scope === 'all';
    const users = listUsers(db, { includeAll });
    return includeAll
      ? { ok: true, users }
      : { ok: true, users, logins: listLoginHistory(db) };
  });
  handle('saveUser', (input, user) => saveUser(db, user, input));
  handle('deleteUser', (id, user) => deleteUser(db, user, id));
  handle('newRecoveryCode', (_input, user) =>
    createRecoveryCode(db, user),
  );
  handle('changePassword', (input, user) =>
    changePassword(db, user, input),
  );
  handle('preferences', () => ({ ok: true, theme: settings(db).theme }));
  handle('theme', (input) => {
    setSetting(db, 'theme', input === 'dark' ? 'dark' : 'light');
    return { ok: true };
  });
  handle('settings', () => ({
    ok: true,
    settings: settings(db),
    path: db.name,
    backups: backupHistory(db),
  }));
  handle('saveSettings', (input, user) => {
    const result = saveSettings(db, input);
    if (!result.ok) return result;
    if (!settings(db).publicInstance)
      setSetting(db, 'publicInstance', randomUUID());
    recordActivity(
      db,
      user.id,
      'settings.updated',
      'settings',
      null,
      'Application settings saved.',
    );
    return result;
  });
  handle('checkPublic', async () => {
    const { publicUrl, publicInstance } = settings(db);
    if (!publicUrl || !publicInstance)
      return failed('Save the public HTTPS URL first.');
    try {
      const response = await fetch(publicUrl + '/api/ready', {
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      });
      if (response.ok && (await response.json()).instance === publicInstance)
        return { ok: true };
    } catch {
      /* An unavailable service is reported below. */
    }
    return failed(
      'The public service did not respond with this workspace’s identifier.',
    );
  });
  handle('desktopNotifications', (input, user) => {
    const since =
      typeof input === 'string' &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(input)
        ? input
        : new Date().toISOString();
    const enabled = settings(db).desktopNotifications;
    const rows = enabled
      ? db
          .prepare(
            `SELECT n.id, n.message, n.created_at FROM notifications n
             LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = ?
             WHERE n.created_at > ? AND COALESCE(r.deleted, 0) = 0
             ORDER BY n.created_at, n.id LIMIT 2000`,
          )
          .all(user.id, since)
      : [];
    return { ok: true, enabled, rows };
  });
  handle('chooseBackupFolder', async (folder) => {
    if (
      typeof folder !== 'string' ||
      !path.isAbsolute(folder) ||
      !(await stat(folder).catch(() => null))?.isDirectory()
    ) {
      return failed('Choose an existing folder accessible to the backend.');
    }
    setSetting(db, 'backupFolder', folder);
    return { ok: true };
  });
  handle('backup', async (filename) => {
    if (!isDatabasePath(filename))
      return failed('Choose a SQLite backup file.');
    const [destination, original] = await Promise.all([
      stat(filename).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      }),
      stat(db.name),
    ]);
    if (
      destination &&
      (!destination.isFile() ||
        (destination.ino === original.ino && destination.dev === original.dev))
    ) {
      return failed('Choose a different file from the live database.');
    }
    return createBackup(db, filename);
  });
  handle('restore', async (filename) => {
    if (!isDatabasePath(filename))
      return failed('Choose a SQLite backup file.');
    return restoreWithWorker(() => restoreBackup(db, filename));
  });
  handle('exportTemplate', async (id) => {
    const template = db
      .prepare('SELECT name, html_body FROM email_templates WHERE id = ?')
      .get(id);
    if (!template) return failed('Template not found.');
    let html;
    try {
      html = await portableHtml(db, sanitizeEmailMarkup(template.html_body));
    } catch {
      return failed(
        'An embedded image is missing or the email contains more than 12 MB of images.',
      );
    }
    return {
      ok: true,
      file: {
        name: template.name.replace(/[^a-z0-9-]/gi, '-') + '.html',
        format: 'html',
        text: html,
      },
    };
  });
  handle('openForm', (id) => {
    const form = listForms(db).find(
      (item) => item.id === id && item.published && item.url,
    );
    if (!form) return failed('Publish the form first.');
    return { ok: true, url: form.url };
  });
}
