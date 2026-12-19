import { useEffect, useRef, useState } from 'react';
import EmailPreviewFrame from './EmailPreview.jsx';
import { MediaLibrary, useMediaImage } from './EmailStudioDialogs.jsx';
import { Modal, PageHeading, formatDate, useToast } from './ui.jsx';
import {
  Action,
  call,
  DataTable,
  ErrorText,
  Field,
  initialActionString,
  localInput,
  QueryState,
  useQuery,
} from './workspace-ui.jsx';

const empty = {
  name: '',
  description: '',
  campaignType: 'marketing',
  listIds: [],
  contactIds: [],
  segmentId: '',
  exclusions: [],
  subject: '',
  senderName: '',
  senderEmail: '',
  replyToEmail: '',
  smtpAccountId: '',
  previewText: '',
  templateId: '',
  customHtml: '',
  footerLogoId: null,
  footerDetails: '',
};
const kinds = [
  'marketing',
  'newsletter',
  'promotion',
  'announcement',
  'customer_update',
  'transactional',
];
const stages = ['Audience', 'Message', 'Review'];
const campaignDialogSize =
  'max-w-4xl max-h-full overflow-y-auto overscroll-contain';
const deliveryLabels = {
  direct: 'Direct SMTP',
  public: 'SMTP with public service',
};
const deletableStatuses = new Set([
  'draft',
  'completed',
  'failed',
  'cancelled',
]);
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const timezones = [
  ...new Set([zone, 'UTC', ...Intl.supportedValuesOf('timeZone')]),
];

export default function Campaigns({
  canEdit,
  canSend,
  initialAction,
  calendar = false,
  navigate,
}) {
  const [rows, setRows] = useState(null);
  const [resources, setResources] = useState(null);
  const [draft, setDraft] = useState(() => {
    if (!canEdit) return null;
    if (initialAction === 'create') return {};
    return initialAction?.templateId ? initialAction : null;
  });
  const [selected, setSelected] = useState(null);
  const initialOpenId = useRef(initialAction?.openId);
  const [search, setSearch] = useState(
    initialActionString(initialAction, 'search'),
  );
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [month, setMonth] = useState(() =>
    new Date().toISOString().slice(0, 7),
  );
  const showToast = useToast();
  const refresh = () => setRevision((value) => value + 1);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const result = await window.bulkMail.campaigns.list(search);
        if (!result.ok) throw new Error(result.error);
        if (active) {
          setRows(result.campaigns);
          setError('');
          if (initialOpenId.current) {
            setSelected(
              result.campaigns.find(
                (row) => row.id === initialOpenId.current,
              ) || null,
            );
            initialOpenId.current = null;
          }
        }
      } catch (cause) {
        if (active) setError(cause.message);
      }
    }
    load();
    const interval = setInterval(load, 3000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [search, revision]);

  useEffect(() => {
    let active = true;
    Promise.all([
      window.bulkMail.contactLists.list(''),
      call('segments'),
      window.bulkMail.emailTemplates.list(),
      window.bulkMail.smtpAccounts.list(),
    ])
      .then(([lists, segments, templates, smtp]) => {
        if (active)
          setResources({
            lists: lists.lists,
            segments: segments.segments.filter((segment) => segment.compatible),
            templates: templates.templates,
            smtp: smtp.accounts.filter((account) => account.isEnabled),
          });
      })
      .catch((cause) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, []);

  async function change(row, action) {
    if (
      ['delete', 'cancel'].includes(action) &&
      !window.confirm(
        action === 'delete'
          ? 'Permanently delete this campaign, its recipients, delivery logs, and reports?'
          : 'Cancel remaining submissions for this campaign?',
      )
    )
      return;
    try {
      const result =
        action === 'duplicate' || action === 'delete'
          ? await window.bulkMail.campaigns[action](row.id)
          : await call('control', { id: row.id, action });
      if (!result.ok) throw new Error(result.error);
      showToast(
        action === 'duplicate'
          ? 'Draft duplicated.'
          : action === 'delete'
            ? 'Campaign and delivery history deleted.'
            : 'Campaign updated.',
      );
      if (action === 'delete' && selected?.id === row.id) setSelected(null);
      refresh();
    } catch (cause) {
      showToast(cause.message, 'error');
    }
  }

  const visible = (rows || []).filter((row) => !calendar || row.scheduledAt);
  const days = new Date(
    Number(month.slice(0, 4)),
    Number(month.slice(5)),
    0,
  ).getDate();
  const offset = new Date(month + '-01T12:00:00').getDay();
  const scheduledDate = (row) =>
    localInput(row.scheduledAt, row.timezone || zone).slice(0, 10);
  return (
    <div className="studio-page">
      <PageHeading
        title={calendar ? 'Campaign calendar' : 'Campaigns'}
        description={
          calendar
            ? 'Review campaign times in their scheduled time zones.'
            : 'Create campaigns, review your audience, and monitor delivery progress.'
        }
        actions={
          <>
            <Action
              onClick={() => navigate(calendar ? 'campaigns' : 'schedule')}
            >
              {calendar ? 'All campaigns' : 'Calendar'}
            </Action>
            {canEdit && !calendar && (
              <Action primary onClick={() => setDraft({})}>
                New campaign
              </Action>
            )}
          </>
        }
      />
      <div className="studio-filters">
        <Field label="Search campaigns">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </Field>
        {calendar && (
          <Field label="Month">
            <input
              type="month"
              value={month}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
            />
          </Field>
        )}
      </div>
      <ErrorText text={error} />
      {calendar && (
        <section className="studio-card studio-calendar">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((name) => (
            <strong key={name}>{name}</strong>
          ))}
          {Array.from({ length: offset }, (_, index) => (
            <div key={'offset-' + index} />
          ))}
          {Array.from({ length: days }, (_, index) => {
            const date = month + '-' + String(index + 1).padStart(2, '0');
            return (
              <div className="studio-calendar-day" key={date}>
                <span>{index + 1}</span>
                {visible
                  .filter((row) => scheduledDate(row) === date)
                  .map((row) => (
                    <button
                      type="button"
                      key={row.id}
                      onClick={() => setSelected(row)}
                    >
                      {localInput(row.scheduledAt, row.timezone).slice(11)}{' '}
                      {row.name}
                    </button>
                  ))}
              </div>
            );
          })}
        </section>
      )}
      <section className="studio-card">
        {!rows && <p className="studio-empty">Loading campaigns…</p>}
        {rows && !visible.length && (
          <p className="studio-empty">No campaigns match this view.</p>
        )}
        {visible.map((row) => (
          <article key={row.id} className="studio-record">
            <div>
              <h2>
                {row.name}{' '}
                <span className={'studio-badge status-' + row.status}>
                  {row.status}
                </span>
              </h2>
              <p>
                {row.subject || 'Subject pending'} · {row.listIds?.length || 0}{' '}
                lists · {row.contactIds?.length || 0} individuals
                {row.segmentId ? ' · 1 segment' : ''}
                {row.deliveryMode && ' · ' + deliveryLabels[row.deliveryMode]}
              </p>
              {row.scheduledAt && (
                <p>
                  {localInput(row.scheduledAt, row.timezone).replace('T', ' ')}{' '}
                  · {row.timezone}
                </p>
              )}
            </div>
            <div className="studio-actions">
              <Action onClick={() => setSelected(row)}>
                {row.status === 'draft' ? 'Review' : 'Statistics'}
              </Action>
              {canEdit && row.status === 'draft' && (
                <Action onClick={() => setDraft(row)}>Edit</Action>
              )}
              {canEdit && deletableStatuses.has(row.status) && (
                <Action danger onClick={() => change(row, 'delete')}>
                  Delete
                </Action>
              )}
              {canEdit && (
                <Action onClick={() => change(row, 'duplicate')}>
                  Duplicate
                </Action>
              )}
              {canSend && ['queued', 'sending'].includes(row.status) && (
                <Action onClick={() => change(row, 'pause')}>Pause</Action>
              )}
              {canSend && row.status === 'paused' && (
                <Action onClick={() => change(row, 'resume')}>Resume</Action>
              )}
              {canSend &&
                ['scheduled', 'queued', 'sending', 'paused'].includes(
                  row.status,
                ) && (
                  <Action danger onClick={() => change(row, 'cancel')}>
                    Cancel
                  </Action>
                )}
            </div>
          </article>
        ))}
      </section>
      {draft && resources && (
        <Draft
          draft={draft}
          resources={resources}
          onClose={() => setDraft(null)}
          onSaved={(campaign) => {
            setDraft(null);
            refresh();
            setSelected(campaign);
          }}
          onEditTemplate={(id) => navigate('builder', id)}
        />
      )}
      {selected && resources && (
        <CampaignDetails
          row={selected}
          resources={resources}
          canEdit={canEdit}
          canSend={canSend}
          onClose={() => setSelected(null)}
          onEdit={() => {
            setSelected(null);
            setDraft(selected);
          }}
          onDelete={() => change(selected, 'delete')}
          onChanged={() => {
            setSelected(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function FooterPreview({ campaign }) {
  const logo = useMediaImage(campaign.footerLogoId);
  if (!campaign.footerLogoId && !campaign.footerDetails?.trim()) return null;
  return (
    <div className="bg-white px-3 pt-4 pb-2 text-center text-sm text-slate-700">
      {logo && (
        <img
          className="mx-auto mb-2 max-h-20 max-w-36 object-contain"
          src={logo}
          alt="Campaign footer logo"
        />
      )}
      <p className="break-words whitespace-pre-line">
        {campaign.footerDetails?.trim()}
      </p>
    </div>
  );
}

function Draft({ draft, resources, onClose, onSaved, onEditTemplate }) {
  const [step, setStep] = useState(0);
  const [choosingLogo, setChoosingLogo] = useState(false);
  const [form, setForm] = useState({
    ...empty,
    ...draft,
    segmentId: draft.segmentId || '',
    templateId: draft.templateId || '',
    smtpAccountId: draft.smtpAccountId || '',
  });
  const [exclusions, setExclusions] = useState(
    (draft.exclusions || []).join('\n'),
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [contactSearch, setContactSearch] = useState('');
  const [contactOptions, setContactOptions] = useState([]);
  const [contactsLoading, setContactsLoading] = useState(false);
  const set = (key, value) =>
    setForm((previous) => {
      const source = resources.templates.find(
        (item) => item.id === previous.templateId,
      );
      if (key === 'templateId') {
        const nextTemplate = resources.templates.find(
          (item) => item.id === value,
        );
        const keepCustomHtml =
          previous.customHtml &&
          previous.customHtml !== draft.customHtml &&
          previous.customHtml !== source?.htmlBody;
        return {
          ...previous,
          templateId: value,
          subject:
            !previous.subject || previous.subject === source?.subject
              ? nextTemplate?.subject || previous.subject
              : previous.subject,
          customHtml: keepCustomHtml
            ? previous.customHtml
            : nextTemplate?.htmlBody || '',
        };
      }
      return { ...previous, [key]: value };
    });
  const text = (key) => ({
    value: form[key],
    onChange: (e) => set(key, e.target.value),
  });
  const template = resources.templates.find(
    (item) => item.id === form.templateId,
  );

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      setContactsLoading(true);
      window.bulkMail.contacts
        .list({
          search: contactSearch,
          status: 'subscribed',
          page: 1,
          pageSize: 30,
          sortBy: 'name',
          sortOrder: 'asc',
        })
        .then((result) => {
          if (!result.ok) throw new Error(result.error);
          if (active) setContactOptions(result.contacts);
        })
        .catch((cause) => {
          if (active) setError(cause.message);
        })
        .finally(() => {
          if (active) setContactsLoading(false);
        });
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [contactSearch]);

  async function save() {
    setError('');
    setBusy(true);
    try {
      const input = {
        ...form,
        name:
          form.name.trim() ||
          (form.subject.trim()
            ? `Campaign: ${form.subject.trim()}`.slice(0, 150)
            : 'Untitled campaign'),
        exclusions: exclusions.split(/[\s,]+/).filter(Boolean),
      };
      const result = draft.id
        ? await window.bulkMail.campaigns.update(draft.id, input)
        : await window.bulkMail.campaigns.create(input);
      if (!result.ok) throw new Error(result.error);
      onSaved(result.campaign);
      return result.campaign;
    } catch (cause) {
      setError(cause.message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  if (choosingLogo)
    return (
      <MediaLibrary
        canEdit
        onClose={() => setChoosingLogo(false)}
        onPick={(image) => {
          set('footerLogoId', image.id);
          setChoosingLogo(false);
        }}
      />
    );

  return (
    <Modal
      title={draft.id ? 'Edit campaign' : 'New campaign'}
      onClose={onClose}
      size={campaignDialogSize}
    >
      <nav className="studio-steps" aria-label="Campaign setup">
        {stages.map((name, index) => (
          <button
            type="button"
            key={name}
            className={step === index ? 'current' : ''}
            aria-current={step === index ? 'step' : undefined}
            onClick={() => setStep(index)}
          >
            {name}
          </button>
        ))}
      </nav>
      <form
        className="studio-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (step < 2) setStep(step + 1);
          else save();
        }}
      >
        {step === 0 && (
          <>
            <fieldset>
              <legend>Contact lists</legend>
              {resources.lists.length ? (
                <>
                  {resources.lists.map((list) => (
                    <label className="studio-check" key={list.id}>
                      <input
                        type="checkbox"
                        checked={form.listIds.includes(list.id)}
                        onChange={(e) =>
                          set(
                            'listIds',
                            e.target.checked
                              ? [...form.listIds, list.id]
                              : form.listIds.filter((id) => id !== list.id),
                          )
                        }
                      />
                      {list.name}
                      <span className="studio-muted">
                        · {list.eligibleCount} eligible
                      </span>
                    </label>
                  ))}
                  <p className="studio-muted">
                    Selecting a list includes all its subscribed, unsuppressed
                    contacts. Pending, unsubscribed, and suppressed contacts are
                    not sent.
                  </p>
                </>
              ) : (
                <p className="studio-empty">
                  Create a contact list to use it here.
                </p>
              )}
            </fieldset>
            <section className="studio-wide">
              <Field label="Add individual subscribed contacts">
                <input
                  type="search"
                  value={contactSearch}
                  onChange={(e) => setContactSearch(e.target.value)}
                  placeholder="Search by name, email, phone, or company"
                />
              </Field>
              <p className="studio-muted">
                {form.contactIds.length} individual contacts selected. Only
                subscribed, unsuppressed contacts are eligible to receive a
                campaign.
              </p>
              {contactsLoading ? (
                <p className="studio-empty">Loading eligible contacts…</p>
              ) : contactOptions.length ? (
                <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 p-2">
                  {contactOptions.map((contact) => (
                    <label className="studio-check" key={contact.id}>
                      <input
                        type="checkbox"
                        checked={form.contactIds.includes(contact.id)}
                        onChange={(e) =>
                          e.target.checked && form.contactIds.length >= 5000
                            ? setError(
                                'Select no more than 5,000 individual contacts.',
                              )
                            : set(
                                'contactIds',
                                e.target.checked
                                  ? [...form.contactIds, contact.id]
                                  : form.contactIds.filter(
                                      (id) => id !== contact.id,
                                    ),
                              )
                        }
                      />
                      {contact.fullName} · {contact.email}
                    </label>
                  ))}
                </div>
              ) : (
                <p className="studio-empty">No subscribed contacts found.</p>
              )}
            </section>
            <details className="studio-wide rounded-lg border border-slate-200 p-3">
              <summary className="cursor-pointer text-sm font-medium text-slate-700">
                Advanced audience and campaign settings
              </summary>
              <div className="studio-form mt-3">
                <Field label="Saved segment">
                  <select {...text('segmentId')}>
                    <option value="">No segment</option>
                    {resources.segments.map((segment) => (
                      <option key={segment.id} value={segment.id}>
                        {segment.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Exclude email addresses" wide>
                  <textarea
                    value={exclusions}
                    onChange={(e) => setExclusions(e.target.value)}
                    placeholder="One address per line"
                  />
                </Field>
                <Field label="Campaign name">
                  <input maxLength={150} {...text('name')} />
                </Field>
                <Field label="Campaign type">
                  <select {...text('campaignType')}>
                    {kinds.map((kind) => (
                      <option key={kind} value={kind}>
                        {kind.replaceAll('_', ' ')}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Description" wide>
                  <textarea maxLength={1000} {...text('description')} />
                </Field>
              </div>
            </details>
          </>
        )}
        {step === 1 && (
          <>
            <Field label="Email template">
              <select {...text('templateId')}>
                <option value="">Choose a template</option>
                {resources.templates.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </Field>
            {template && (
              <div className="studio-wide flex flex-wrap items-center gap-3">
                <Action
                  disabled={busy}
                  onClick={async () => {
                    const saved = await save();
                    if (saved) onEditTemplate(template.id);
                  }}
                >
                  Edit template in Template Studio
                </Action>
                <span className="studio-muted">
                  Your campaign draft is saved before opening the editor.
                </span>
              </div>
            )}
            <Field label="Subject">
              <input required maxLength={200} {...text('subject')} />
            </Field>
            <Field label="SMTP account">
              <select {...text('smtpAccountId')}>
                <option value="">Use default</option>
                {resources.smtp.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {item.connectionStatus}
                  </option>
                ))}
              </select>
            </Field>
            <fieldset className="studio-wide space-y-3 rounded-lg border border-slate-200 p-3">
              <legend className="px-1 text-sm font-semibold">
                Email footer
              </legend>
              <div className="studio-actions">
                <Action onClick={() => setChoosingLogo(true)}>
                  {form.footerLogoId ? 'Change logo' : 'Add logo'}
                </Action>
                {form.footerLogoId && (
                  <Action danger onClick={() => set('footerLogoId', null)}>
                    Remove logo
                  </Action>
                )}
              </div>
              <Field label="Company or contact details (optional)" wide>
                <textarea
                  rows={3}
                  maxLength={500}
                  placeholder="Company name, phone, email or website"
                  {...text('footerDetails')}
                />
              </Field>
              <FooterPreview campaign={form} />
              <p className="studio-muted">
                These appear above the sender address and unsubscribe
                instructions.
              </p>
            </fieldset>
            <details className="studio-wide rounded-lg border border-slate-200 p-3">
              <summary className="cursor-pointer text-sm font-medium text-slate-700">
                Advanced sender and content options
              </summary>
              <div className="studio-form mt-3">
                <Field label="Sender name">
                  <input maxLength={150} {...text('senderName')} />
                </Field>
                <Field label="Sender email">
                  <input
                    type="email"
                    maxLength={254}
                    {...text('senderEmail')}
                  />
                </Field>
                <Field label="Reply-to email">
                  <input
                    type="email"
                    maxLength={254}
                    {...text('replyToEmail')}
                  />
                </Field>
                <Field label="Preview text">
                  <input maxLength={250} {...text('previewText')} />
                </Field>
                <Field label="Import HTML">
                  <input
                    type="file"
                    accept=".html,.htm,text/html"
                    onChange={async (e) => {
                      const file = e.target.files[0];
                      if (file && file.size <= 500000)
                        set('customHtml', await file.text());
                      else if (file) setError('HTML can be up to 500 KB.');
                    }}
                  />
                </Field>
                <Field label="Edit campaign HTML" wide>
                  <textarea
                    rows={7}
                    maxLength={512000}
                    {...text('customHtml')}
                  />
                </Field>
              </div>
            </details>
          </>
        )}
        {step === 2 && (
          <div className="studio-wide">
            <p>
              {form.name || form.subject || 'Campaign'} · {form.listIds.length}{' '}
              lists · {form.contactIds.length} individual contacts
              {form.segmentId && ' · 1 segment'}
            </p>
            <p className="studio-muted">Subject: {form.subject || 'Not set'}</p>
            <p className="studio-muted">
              Review the message, then save it to check eligible recipients and
              send.
            </p>
            {(form.customHtml || template) && (
              <EmailPreviewFrame
                title="Campaign email preview"
                scrollable
                className="studio-email-frame"
                htmlBody={form.customHtml || template.htmlBody}
              >
                <FooterPreview campaign={form} />
              </EmailPreviewFrame>
            )}
          </div>
        )}
        <ErrorText text={error} />
        <div className="studio-actions studio-wide">
          {step > 0 && <Action onClick={() => setStep(step - 1)}>Back</Action>}
          <Action disabled={busy} onClick={save}>
            Save draft
          </Action>
          <Action primary type="submit" disabled={busy}>
            {step === 2 ? 'Save & review' : 'Continue'}
          </Action>
        </div>
      </form>
    </Modal>
  );
}

function CampaignDetails({
  row,
  resources,
  canEdit,
  canSend,
  onClose,
  onEdit,
  onDelete,
  onChanged,
}) {
  const review = useQuery('review', row.id, 0, 3000);
  const metrics = useQuery('metrics', row.id, 0, 3000);
  const [timezone, setTimezone] = useState(
    row.scheduledAt ? row.timezone : zone,
  );
  const [localDate, setLocalDate] = useState(() =>
    localInput(row.scheduledAt, row.timezone || zone),
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const showToast = useToast();
  const template = resources.templates.find(
    (item) => item.id === row.templateId,
  );
  const html = row.customHtml || template?.htmlBody;
  const canPlan = canSend && ['draft', 'scheduled'].includes(row.status);
  const deliveryMode = review.data?.deliveryMode;

  async function run(method, input) {
    setBusy(true);
    setError('');
    try {
      const result = await call(method, input);
      if (!result.ok) return;
      if (method === 'sendTest') showToast('SMTP accepted the test email.');
      if (method === 'plan') {
        showToast(input.localDate ? 'Campaign scheduled.' : 'Campaign queued.');
        onChanged();
      }
      if (method === 'control') {
        showToast('Switched to Direct SMTP. Resume this campaign when ready.');
        onChanged();
      }
      if (method === 'exportReport') showToast('Report exported.');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={row.name} onClose={onClose} size={campaignDialogSize}>
      <div className="studio-page" style={{ marginTop: 20 }}>
        {canEdit && (row.status === 'draft' || deletableStatuses.has(row.status)) && (
          <div className="studio-actions">
            {row.status === 'draft' && (
              <Action disabled={busy} onClick={onEdit}>
                Edit campaign
              </Action>
            )}
            {deletableStatuses.has(row.status) && (
              <Action danger disabled={busy} onClick={onDelete}>
                Delete campaign
              </Action>
            )}
          </div>
        )}
        <p>
          <strong>Subject</strong>{' '}
          {row.subject || template?.subject || 'Pending'}
        </p>
        {canPlan && (
          <>
            <QueryState query={review} />
            <p>{review.data?.count ?? '—'} eligible subscribers</p>
            {deliveryMode && (
              <div className="studio-muted">
                <strong>
                  Send or schedule with {deliveryLabels[deliveryMode]}
                </strong>
                <p>
                  {deliveryMode === 'direct'
                    ? 'Check ' +
                      review.data.replyTo +
                      ' for unsubscribe replies. Open and click tracking are off.'
                    : 'Sending waits for the public service. You can change delivery mode in Settings.'}
                </p>
              </div>
            )}
            {review.data?.issues.map((issue) => (
              <p className="studio-error" key={issue}>
                {issue}
              </p>
            ))}
            <div className="studio-actions">
              <Action
                primary
                disabled={busy || !review.data || review.data.issues.length > 0}
                onClick={() =>
                  window.confirm(
                    'Queue this campaign for ' +
                      review.data.count +
                      ' eligible subscribers?',
                  ) && run('plan', { id: row.id, deliveryMode })
                }
              >
                Send now
              </Action>
            </div>
            <details className="mt-4 rounded-lg border border-slate-200 p-3">
              <summary className="cursor-pointer text-sm font-medium text-slate-700">
                Advanced: send a test or schedule
              </summary>
              <div className="mt-3 space-y-4">
                <div className="studio-filters">
                  <Field label="Scheduled date and time">
                    <input
                      type="datetime-local"
                      value={localDate}
                      onChange={(e) => setLocalDate(e.target.value)}
                    />
                  </Field>
                  <Field label="Time zone">
                    <select
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                    >
                      {timezones.map((item) => (
                        <option key={item}>{item}</option>
                      ))}
                    </select>
                  </Field>
                </div>
                <div className="studio-actions">
                  <Action
                    disabled={busy}
                    onClick={() => run('sendTest', row.id)}
                  >
                    Send test to my email
                  </Action>
                  <Action
                    disabled={
                      busy ||
                      !localDate ||
                      !review.data ||
                      review.data.issues.length > 0
                    }
                    onClick={() =>
                      run('plan', {
                        id: row.id,
                        localDate,
                        timezone,
                        deliveryMode,
                      })
                    }
                  >
                    {row.status === 'scheduled'
                      ? 'Update schedule'
                      : 'Schedule'}
                  </Action>
                </div>
              </div>
            </details>
          </>
        )}
        <ErrorText text={error} />
        {row.status !== 'draft' && (
          <>
            <QueryState query={metrics} />
            {metrics.data?.data && (
              <CampaignProgress
                data={metrics.data.data}
                canSend={canSend}
                busy={busy}
                onSwitch={() =>
                  run('control', { id: row.id, action: 'switchToDirect' })
                }
              />
            )}
            <div>
              <Action
                disabled={busy}
                onClick={() =>
                  run('exportReport', {
                    type: 'campaigns',
                    campaignId: row.id,
                    format: 'csv',
                  })
                }
              >
                Export campaign report
              </Action>
            </div>
          </>
        )}
        {html && (
          <EmailPreviewFrame
            title="Email preview"
            scrollable
            className="studio-email-frame"
            htmlBody={html}
          >
            <FooterPreview campaign={row} />
          </EmailPreviewFrame>
        )}
      </div>
    </Modal>
  );
}

function CampaignProgress({ data, canSend, busy, onSwitch }) {
  const processed = data.total - data.remaining;
  const direct = data.deliveryMode === 'direct';
  return (
    <section className="studio-card">
      <h2>Queue progress</h2>
      {data.deliveryMode && (
        <p>
          <strong>{deliveryLabels[data.deliveryMode]}</strong>
          {direct && ' · Unsubscribe replies go to ' + data.replyTo}
        </p>
      )}
      {data.canSwitchToDirect && canSend && (
        <div className="mt-3 space-y-2 rounded-lg border border-slate-200 p-3">
          <p className="studio-muted">
            This queue requires a working public service. Direct SMTP uses
            unsubscribe replies to {data.replyTo} and turns off open and click
            tracking. Switching pauses this campaign until you resume it.
          </p>
          <Action
            disabled={busy}
            onClick={() =>
              window.confirm(
                'Switch this campaign to Direct SMTP and pause it? Its audience stays the same. Check for duplicates before resuming.',
              ) && onSwitch()
            }
          >
            Switch to Direct SMTP
          </Action>
        </div>
      )}
      <p>
        {processed} of {data.total} processed · {data.states.submitted || 0}{' '}
        submitted · {data.delivered} delivered · {data.states.failed || 0}{' '}
        failed · {data.bounced} bounced · {data.unsubscribed} unsubscribed ·{' '}
        {data.remaining} remaining
      </p>
      <p className="studio-muted">
        Open rate:{' '}
        {data.rates.open === null ? 'not tracked' : data.rates.open + '%'}
        {' · '}
        Click rate:{' '}
        {data.rates.click === null ? 'not tracked' : data.rates.click + '%'}
      </p>
      <progress
        aria-label="Sending progress"
        max={data.total || 1}
        value={processed}
      />
      <p>
        Started {formatDate(data.campaign.started_at)} · Completed{' '}
        {formatDate(data.campaign.completed_at)}
      </p>
      <DataTable
        rows={Object.entries(data.states).map(([state, count]) => ({
          state,
          count,
        }))}
      />
      {direct && (
        <p>Record unsubscribe replies in Reporting → Suppression list.</p>
      )}
      {(!direct || data.events.length > 0) && (
        <DataTable rows={data.events} empty="No tracking events recorded." />
      )}
      {data.logs.length > 0 && (
        <details>
          <summary>Submission log</summary>
          <DataTable rows={data.logs} />
        </details>
      )}
    </section>
  );
}
