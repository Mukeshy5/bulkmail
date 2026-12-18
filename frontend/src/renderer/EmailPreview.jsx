import { useEffect, useRef, useState } from 'react';

export const sampleRecipient = {
  first_name: 'Alex',
  last_name: 'Morgan',
  full_name: 'Alex Morgan',
  email: 'alex@example.test',
  company: 'Example Company',
  phone: '+1 202 555 0144',
  designation: '',
  country: '',
  city: '',
  unsubscribe_url: '#unsubscribe-preview',
  current_date: new Date().toLocaleDateString('en-CA'),
};
const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        character
      ],
  );

export function previewDocument(
  html,
  showRemoteImages = false,
  recipient = {},
  scrollable = false,
) {
  const values = { ...sampleRecipient, ...recipient };
  const previewHtml = (html || '').replace(
    /\{\{\s*([a-z_]+)(?:\s*\|\s*default:\s*(?:"([^"]*)"|'([^']*)'|&quot;(.+?)&quot;|&#39;(.+?)&#39;))?\s*\}\}/gi,
    (match, key, double, single, encoded, encodedSingle) =>
      Object.hasOwn(values, key.toLowerCase())
        ? escape(
            values[key.toLowerCase()] ||
              double ||
              single ||
              encoded ||
              encodedSingle ||
              '',
          )
        : match,
  );
  const images = showRemoteImages ? 'data: https:' : 'data:';
  return (
    '<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src ' +
    images +
    "; style-src 'unsafe-inline'; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"></head>" +
    (scrollable
      ? '<body inert style="margin:0;display:flow-root;height:auto!important;min-height:0!important">'
      : '<body style="margin:0">') +
    previewHtml +
    '</body></html>'
  );
}

export default function EmailPreviewFrame({
  htmlBody,
  title,
  className = '',
  showRemoteImages = false,
  scrollable = false,
  recipient,
  style,
  loading,
  children,
}) {
  const [local, setLocal] = useState(null);
  const frame = useRef(null);
  useEffect(() => {
    if (!scrollable) return;
    const element = frame.current;
    // Electron can route wheel events to the host instead of the sandboxed
    // document. Measure the email and let a normal, focusable div scroll it.
    function fitMessage() {
      const doc = element.contentDocument;
      if (!doc?.body) return;
      doc.documentElement.style.setProperty('overflow', 'hidden', 'important');
      element.style.width = '100%';
      element.style.height = '1px';
      if (doc.documentElement.scrollWidth > element.clientWidth)
        element.style.width = doc.documentElement.scrollWidth + 'px';
      element.style.height =
        Math.max(doc.documentElement.scrollHeight, doc.body.scrollHeight) +
        'px';
    }
    let width;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === width) return;
      width = entry.contentRect.width;
      fitMessage();
    });
    observer.observe(element.parentElement);
    element.addEventListener('load', fitMessage);
    fitMessage();
    return () => {
      observer.disconnect();
      element.removeEventListener('load', fitMessage);
    };
  }, [scrollable]);
  useEffect(() => {
    if (
      !htmlBody?.includes('cid:bulkmail-media-') ||
      !window.bulkMail?.emailTemplates?.portable
    )
      return;
    let active = true;
    window.bulkMail.emailTemplates
      .portable({ html: htmlBody, preview: true })
      .then((result) => {
        if (active && result.ok)
          setLocal({ original: htmlBody, html: result.html });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [htmlBody]);
  const preview = (
    <iframe
      ref={frame}
      className={
        scrollable
          ? 'email-preview-content'
          : 'pointer-events-none ' + className
      }
      style={scrollable ? undefined : style}
      title={title}
      loading={loading}
      tabIndex={-1}
      sandbox={scrollable ? 'allow-same-origin' : ''}
      srcDoc={previewDocument(
        local?.original === htmlBody ? local.html : htmlBody,
        showRemoteImages,
        recipient,
        scrollable,
      )}
    />
  );
  if (!scrollable) return preview;
  return (
    <div
      role="region"
      aria-label={title}
      tabIndex={0}
      className={'email-preview-scroll ' + className}
      style={style}
    >
      {preview}
      {children}
    </div>
  );
}
