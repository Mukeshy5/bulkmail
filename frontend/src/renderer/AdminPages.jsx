import { useEffect, useState } from 'react';
import AdminAccountForm from './AdminAccountForm.jsx';
import { Modal, PageHeading, formatDate, useToast } from './ui.jsx';
import {
  Action,
  call,
  DataTable,
  ErrorText,
  Field,
  QueryState,
  useQuery,
} from './workspace-ui.jsx';

const userDirectoryQuery = { scope: 'all' };
const userRoleLabels = {
  super_admin: 'Admin',
  administrator: 'Administrator',
  marketing_manager: 'Marketing manager',
  campaign_operator: 'Campaign operator',
  viewer: 'Viewer',
};

export function UserDirectory() {
  const query = useQuery('users', userDirectoryQuery);

  return (
    <div className="studio-page">
      <PageHeading title="User accounts" />
      <QueryState query={query} />
      {query.data && (
        <section className="studio-card">
          <DataTable
            empty="No user accounts found."
            omit={['id']}
            rows={query.data.users.map((account) => ({
              id: account.id,
              Name: account.fullName,
              Username: account.username,
              Email: account.email,
              'Contact number': account.phone || '—',
              Role: userRoleLabels[account.role] ?? account.role,
              Status: account.active ? 'Active' : 'Disabled',
              'Last sign-in': formatDate(account.lastLogin),
            }))}
          />
        </section>
      )}
    </div>
  );
}

export function Admins({ user }) {
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const query = useQuery('users', undefined, revision);
  const toast = useToast();
  async function modify(method, input) {
    setError('');
    setBusy(true);
    try {
      await call(method, input);
      setEditing(null);
      setRevision((value) => value + 1);
      if (method === 'saveUser' && !input.id) toast('Admin account created.');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="studio-page">
      <PageHeading
        title="Admins"
        description="Manage admin accounts and review recent sign-ins."
        actions={
          <Action
            primary
            onClick={() => {
              setError('');
              setEditing({});
            }}
          >
            New admin
          </Action>
        }
      />
      <QueryState query={query} />
      {!editing && <ErrorText text={error} />}
      {query.data && (
        <>
          <section className="studio-card">
            {query.data.users.map((row) => (
              <article className="studio-record" key={row.id}>
                <div>
                  <h2>{row.fullName}</h2>
                  <p>
                    {row.username} · {row.email} ·{' '}
                    {row.active ? 'Active' : 'Disabled'}
                  </p>
                  {row.phone && <p>{row.phone}</p>}
                  <p>Last sign-in {formatDate(row.lastLogin)}</p>
                </div>
                {row.id !== user.id && (
                  <div className="studio-actions">
                    <Action
                      onClick={() => {
                        setError('');
                        setEditing(row);
                      }}
                    >
                      Edit account
                    </Action>
                    <Action
                      danger
                      disabled={busy}
                      onClick={() =>
                        window.confirm('Delete this admin account?') &&
                        modify('deleteUser', row.id)
                      }
                    >
                      Delete
                    </Action>
                  </div>
                )}
              </article>
            ))}
          </section>
          <section className="studio-card">
            <h2>Login history</h2>
            <DataTable
              rows={query.data.logins.map((row) => ({
                username: row.username,
                outcome: row.successful ? 'Signed in' : 'Failed',
                time: formatDate(row.created_at),
              }))}
            />
          </section>
        </>
      )}
      {editing && (
        <Modal
          title={editing.id ? 'Edit admin' : 'Create admin'}
          onClose={() => {
            if (!busy) setEditing(null);
          }}
        >
          <AdminAccountForm
            key={editing.id ?? 'new'}
            account={editing}
            busy={busy}
            error={error}
            onCancel={() => setEditing(null)}
            onSave={(details) => modify('saveUser', details)}
          />
        </Modal>
      )}
    </div>
  );
}

export function Notifications({ query, onChanged }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  async function updateNotification(method, id) {
    const deleting = method === 'deleteNotification';
    if (
      deleting &&
      !window.confirm('Delete this notification from your account?')
    )
      return;
    setError('');
    setBusy(true);
    try {
      await call(method, id);
      onChanged();
      if (deleting) toast('Notification deleted.');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="studio-page">
      <PageHeading title="Notifications" />
      <QueryState query={query} />
      <ErrorText text={error} />
      {query.data && (
        <section className="studio-card">
          {!query.data.rows.length && (
            <p className="studio-empty">You have no notifications yet.</p>
          )}
          {query.data.rows.map((row) => (
            <article className="studio-record" key={row.id}>
              <div>
                <h2>{row.kind.replaceAll('.', ' ')}</h2>
                <p>{row.message}</p>
                <p>{formatDate(row.created_at)}</p>
              </div>
              <div className="studio-actions">
                {!row.read && (
                  <Action
                    disabled={busy}
                    onClick={() =>
                      updateNotification('readNotification', row.id)
                    }
                  >
                    Mark as read
                  </Action>
                )}
                <Action
                  danger
                  disabled={busy}
                  onClick={() =>
                    updateNotification('deleteNotification', row.id)
                  }
                >
                  Delete
                </Action>
              </div>
            </article>
          ))}
        </section>
      )}
    </div>
  );
}

export function Activity() {
  const query = useQuery('activity');
  return (
    <div className="studio-page">
      <PageHeading title="Activity logs" />
      <QueryState query={query} />
      {query.data && (
        <section className="studio-card">
          <DataTable
            rows={query.data.rows.map(
              ({ actor, action, entity_type, description, created_at }) => ({
                actor,
                action,
                entity_type,
                description,
                time: formatDate(created_at),
              }),
            )}
          />
        </section>
      )}
    </div>
  );
}

export function Settings({ onSignOut, theme, toggleTheme }) {
  return (
    <div className="studio-page">
      <PageHeading title="Settings" />
      <section className="studio-card studio-record">
        <div>
          <h2>Appearance</h2>
          <p>{theme === 'dark' ? 'Dark theme' : 'Light theme'}</p>
        </div>
        <Action onClick={toggleTheme}>Switch theme</Action>
      </section>
      <AccountSecurity onSignOut={onSignOut} />
      <SystemSettings onSignOut={onSignOut} />
    </div>
  );
}

function AccountSecurity({ onSignOut }) {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  async function recover() {
    if (
      !window.confirm(
        'Generate a new recovery code? This replaces any previous code.',
      )
    )
      return;
    try {
      const result = await call('newRecoveryCode');
      setCode(result.code);
    } catch (cause) {
      setError(cause.message);
    }
  }
  async function change(event) {
    event.preventDefault();
    setError('');
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await call('changePassword', { current, password });
      await onSignOut();
      toast('Password changed. Sign in again.');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="studio-card">
      <h2>Account security</h2>
      <form className="studio-form" onSubmit={change}>
        <Field label="Current password">
          <input
            required
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </Field>
        <Field label="New password">
          <input
            required
            type="password"
            maxLength={72}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Field label="Confirm new password">
          <input
            required
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </Field>
        <div className="studio-actions studio-wide">
          <Action primary type="submit" disabled={busy}>
            Change password
          </Action>
          <Action onClick={recover}>Generate recovery code</Action>
        </div>
      </form>
      {code && (
        <p className="studio-recovery">
          <strong>Save this one-time recovery code somewhere secure.</strong>{' '}
          <code>{code}</code>
        </p>
      )}
      <ErrorText text={error} />
    </section>
  );
}

function SystemSettings({ onSignOut }) {
  const [revision, setRevision] = useState(0);
  const query = useQuery('settings', undefined, revision);
  const [form, setForm] = useState(null);
  const direct = form?.deliveryMode === 'direct';
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => {
    if (query.data) setForm(query.data.settings);
  }, [query.data]);
  const update = (key, value) =>
    setForm((current) => ({ ...current, [key]: value }));
  async function run(method, input, label) {
    setBusy(true);
    setError('');
    try {
      const result = await call(method, input);
      if (result.ok) {
        if (method === 'restore') await onSignOut();
        else if (method !== 'checkPublic') setRevision(revision + 1);
        if (label) toast(label);
      }
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <QueryState query={query} />
      <ErrorText text={error} />
      {form && (
        <section className="studio-card">
          <h2>Campaign delivery</h2>
          <form
            className="studio-form"
            onSubmit={(e) => {
              e.preventDefault();
              run('saveSettings', form, 'Settings saved.');
            }}
          >
            <Field label="Delivery mode" wide>
              <select
                value={form.deliveryMode ?? 'public'}
                onChange={(e) => update('deliveryMode', e.target.value)}
                disabled={!form.deliveryMode}
              >
                <option value="direct">Direct SMTP</option>
                <option value="public">SMTP with public service</option>
              </select>
            </Field>
            {!form.deliveryMode && (
              <p className="studio-wide studio-error">
                Restart the updated backend to enable Direct SMTP.
              </p>
            )}
            <div className="studio-muted studio-wide">
              <p>
                {direct
                  ? 'Send without a website. Monitor the reply inbox and add unsubscribe requests to Reporting → Suppression list. Open and click tracking are off.'
                  : 'Use your public HTTPS service for automatic unsubscribe links and optional tracking.'}
              </p>
              <p>
                Queued and scheduled campaigns keep their saved mode. To switch
                an unstarted queue, open Campaigns → Statistics.
              </p>
            </div>
            <Field label="Business address" wide>
              <textarea
                value={form.businessAddress}
                maxLength={500}
                onChange={(e) => update('businessAddress', e.target.value)}
              />
            </Field>
            {!direct && (
              <Field label="Public HTTPS origin" wide>
                <input
                  type="url"
                  placeholder="https://mail.example.com"
                  value={form.publicUrl}
                  onChange={(e) => update('publicUrl', e.target.value)}
                />
              </Field>
            )}
            {[
              ...(!direct
                ? [
                    ['trackOpen', 'Track opens'],
                    ['trackClick', 'Track clicks'],
                  ]
                : []),
              ['desktopNotifications', 'Desktop notifications'],
              ['autoBackup', 'Daily automatic backups'],
            ].map(([key, label]) => (
              <label className="studio-check" key={key}>
                <input
                  type="checkbox"
                  checked={form[key]}
                  onChange={(e) => update(key, e.target.checked)}
                />{' '}
                {label}
              </label>
            ))}
            <div className="studio-actions studio-wide">
              <Action primary type="submit" disabled={busy}>
                Save settings
              </Action>
              {!direct && (
                <Action
                  disabled={busy}
                  onClick={() =>
                    run(
                      'checkPublic',
                      undefined,
                      'Public service connected to this workspace.',
                    )
                  }
                >
                  Test public service
                </Action>
              )}
            </div>
          </form>
        </section>
      )}
      {query.data && (
        <section className="studio-card">
          <h2>Database and backups</h2>
          <p className="studio-muted studio-path">{query.data.path}</p>
          <p className="studio-muted studio-path">
            Backup folder{' '}
            {query.data.settings.backupFolder ||
              'Choose a folder for automatic backups.'}
          </p>
          <div className="studio-actions">
            <Action disabled={busy} onClick={() => run('chooseBackupFolder')}>
              Choose folder
            </Action>
            <Action
              disabled={busy}
              primary
              onClick={() => run('backup', undefined, 'Backup created.')}
            >
              Back up now
            </Action>
            <Action
              danger
              disabled={busy}
              onClick={() => run('restore', undefined, 'Database restored.')}
            >
              Restore database
            </Action>
          </div>
          <DataTable
            rows={query.data.backups}
            omit={['id']}
            empty="No backups recorded."
          />
        </section>
      )}
    </>
  );
}
