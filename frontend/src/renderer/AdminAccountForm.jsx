import { useState } from 'react';
import { ArrowUpRight, Eye, EyeOff } from 'lucide-react';
import { Field } from './workspace-ui.jsx';

export default function AdminAccountForm({
  account,
  busy,
  error,
  onCancel,
  onSave,
}) {
  const editing = Boolean(account?.id);
  const [details, setDetails] = useState(() => ({
    fullName: account?.fullName ?? '',
    username: account?.username ?? '',
    email: account?.email ?? '',
    phone: account?.phone ?? '',
    password: '',
    confirmPassword: '',
    active: account?.active ?? true,
  }));
  const [visible, setVisible] = useState(false);
  const [validationError, setValidationError] = useState('');
  const text = (key) => ({
    name: key,
    value: details[key],
    onChange: (e) => {
      setDetails({ ...details, [key]: e.target.value });
      setValidationError('');
    },
  });

  function submit(e) {
    e.preventDefault();
    if (busy) return;
    if (details.password !== details.confirmPassword) {
      setValidationError('Passwords do not match.');
      return;
    }
    onSave(editing ? { ...details, id: account.id } : details);
  }

  return (
    <form className="admin-account-form" onSubmit={submit}>
      <div className="admin-account-fields">
        <Field label="Username">
          <input
            {...text('username')}
            required
            minLength={3}
            maxLength={30}
            autoComplete="username"
            placeholder="e.g. priya.sharma"
          />
        </Field>
        <Field label="Gmail or email address">
          <input
            {...text('email')}
            type="email"
            required
            maxLength={254}
            autoComplete="email"
            placeholder="name@gmail.com"
          />
        </Field>
        <Field label="Full name">
          <input
            {...text('fullName')}
            required
            minLength={2}
            maxLength={100}
            autoComplete="name"
            placeholder="Your full name"
          />
        </Field>
        <Field label="Contact number">
          <input
            {...text('phone')}
            type="tel"
            required={!editing}
            maxLength={32}
            autoComplete="tel"
            placeholder="+91 98765 43210"
          />
        </Field>
        <Field label={editing ? 'New password (optional)' : 'Password'}>
          <span className="auth-password">
            <input
              {...text('password')}
              type={visible ? 'text' : 'password'}
              required={!editing}
              maxLength={72}
              autoComplete="new-password"
            />
            <button
              type="button"
              aria-label={visible ? 'Hide passwords' : 'Show passwords'}
              onClick={() => setVisible(!visible)}
            >
              {visible ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </span>
        </Field>
        <Field label="Confirm password">
          <input
            {...text('confirmPassword')}
            type={visible ? 'text' : 'password'}
            required={!editing || Boolean(details.password)}
            maxLength={72}
            autoComplete="new-password"
          />
        </Field>
        {account && (
          <label className="studio-check studio-wide">
            <input
              type="checkbox"
              checked={details.active}
              onChange={(e) =>
                setDetails({ ...details, active: e.target.checked })
              }
            />{' '}
            Account active
          </label>
        )}
      </div>
      {(validationError || error) && (
        <p role="alert" className="studio-error">
          {validationError || error}
        </p>
      )}
      <div className="admin-account-actions">
        <button
          type="button"
          className="studio-button"
          disabled={busy}
          onClick={onCancel}
        >
          {account ? 'Cancel' : 'Back to sign in'}
        </button>
        <button
          type="submit"
          className="studio-button studio-primary"
          disabled={busy}
        >
          {busy ? 'Saving…' : editing ? 'Save changes' : 'Create account'}
          <ArrowUpRight size={16} />
        </button>
      </div>
    </form>
  );
}
