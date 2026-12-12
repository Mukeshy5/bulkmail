import { useState } from 'react';
import { ArrowUpRight, Eye, EyeOff, Mail, ShieldCheck } from 'lucide-react';
import AdminAccountForm from './AdminAccountForm.jsx';

const blank = {
  username: '',
  password: '',
  confirm: '',
  code: '',
  remember: false,
};

export default function AuthScreen({ onAuthenticated }) {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState(blank);
  const [visible, setVisible] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const creating = mode === 'create';
  const reset = mode === 'reset';
  const title = creating
    ? 'Create admin account'
    : reset
      ? 'Reset your password'
      : 'Admin sign in';
  const description = creating
    ? 'Enter the details for your new admin account.'
    : reset
      ? 'Use a recovery code from your account settings or contact your workspace administrator.'
      : 'Enter your admin credentials.';
  const text = (name) => ({
    value: form[name],
    onChange: (e) => setForm({ ...form, [name]: e.target.value }),
  });

  function changeMode(nextMode, nextForm = blank) {
    setMode(nextMode);
    setForm(nextForm);
    setVisible(false);
    setError('');
    setMessage('');
  }

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setError('');
    setMessage('');
    if (reset && form.confirm !== form.password) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const result = await (reset
        ? window.bulkMail.workspace.resetPassword({
            code: form.code,
            password: form.password,
          })
        : window.bulkMail.auth.login(form));
      if (!result.ok) throw new Error(result.error);
      if (!reset) {
        if (!result.user.permissions?.includes('workspace.admin')) {
          await window.bulkMail.auth.logout();
          throw new Error('Sign in with an admin account.');
        }
        onAuthenticated(result.user);
        return;
      }
      changeMode('login');
      setMessage('Password reset. Sign in with your new password.');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveAccount(details) {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      const result = await window.bulkMail.auth.register(details);
      if (!result.ok) throw new Error(result.error);
      changeMode('login', {
        ...blank,
        username: details.username.trim().toLowerCase(),
      });
      setMessage('Admin account created. Sign in to continue.');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-layout">
      <aside className="auth-aside">
        <div className="auth-brand">
          <Mail size={23} /> Bulk Mail Sender Pro
        </div>
        <div>
          <h1>
            Your email campaigns.
            <br />
            One workspace.
          </h1>
          <p>
            Design emails, organize subscribers, and track campaign activity
            from your desktop.
          </p>
        </div>
        <div className="auth-foot">
          <ShieldCheck size={18} /> Local workspace · SQLite
        </div>
      </aside>
      <section
        className={
          creating ? 'auth-content auth-create-content' : 'auth-content'
        }
      >
        <div className="auth-brand auth-small-brand">
          <Mail size={23} /> Bulk Mail Sender Pro
        </div>
        <h2>{title}</h2>
        {description && <p>{description}</p>}
        {creating ? (
          <AdminAccountForm
            busy={busy}
            error={error}
            onCancel={() => changeMode('login')}
            onSave={saveAccount}
          />
        ) : (
          <form className="auth-form" onSubmit={submit}>
            {reset ? (
              <label>
                Recovery code
                <input
                  {...text('code')}
                  required
                  minLength={32}
                  maxLength={32}
                  autoComplete="off"
                />
              </label>
            ) : (
              <label>
                Username or email
                <input
                  {...text('username')}
                  required
                  maxLength={254}
                  autoComplete="username"
                />
              </label>
            )}
            <label>
              {reset ? 'New password' : 'Password'}
              <span className="auth-password">
                <input
                  {...text('password')}
                  type={visible ? 'text' : 'password'}
                  autoComplete={reset ? 'new-password' : 'current-password'}
                  maxLength={128}
                  required
                />
                <button
                  type="button"
                  aria-label={visible ? 'Hide password' : 'Show password'}
                  onClick={() => setVisible(!visible)}
                >
                  {visible ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </span>
            </label>
            {reset && (
              <label>
                Confirm password
                <input
                  {...text('confirm')}
                  type="password"
                  autoComplete="new-password"
                  required
                  maxLength={72}
                />
              </label>
            )}
            {!reset && (
              <div className="auth-options">
                <label>
                  <input
                    type="checkbox"
                    checked={form.remember}
                    onChange={(e) =>
                      setForm({ ...form, remember: e.target.checked })
                    }
                  />{' '}
                  Remember me
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => changeMode('reset')}
                >
                  Forgot password?
                </button>
              </div>
            )}
            {error && (
              <p role="alert" className="studio-error">
                {error}
              </p>
            )}
            {message && <p role="status">{message}</p>}
            <button
              className="studio-button studio-primary auth-submit"
              disabled={busy}
            >
              {busy ? 'Please wait…' : reset ? 'Reset password' : 'Sign in'}{' '}
              <ArrowUpRight size={18} />
            </button>
            <button
              className="studio-button"
              type="button"
              disabled={busy}
              onClick={() => changeMode(mode === 'login' ? 'create' : 'login')}
            >
              {mode === 'login' ? 'Create account' : 'Back to sign in'}
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
