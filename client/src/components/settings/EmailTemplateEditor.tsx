import { useEffect, useRef, useState } from 'react';
import { ArrowLeftIcon, RotateCcwIcon, Trash2Icon } from 'lucide-react';
import { emailApi, EmailTemplate } from '../../services/api';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { confirm as confirmDialog } from '../../lib/confirm';
import { toastSuccess, reportError } from '../../lib/toast';

const FIELD = 'w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md shadow-sm py-2 px-3 text-sm';

interface Props {
  /** The template being edited, or null for a new custom one. */
  template: EmailTemplate | null;
  /** What a new custom template starts with, and the placeholders it may use. */
  starter: EmailTemplate;
  onBack: () => void;
  onChanged: () => void;
}

/** Edits one email: its subject and message with {{placeholders}}, next to a preview of how guests will see it. */
const EmailTemplateEditor = ({ template, starter, onBack, onChanged }: Props) => {
  const source = template ?? starter;
  const isNew = !template;
  const custom = source.kind === 'custom';
  const [name, setName] = useState(isNew ? '' : source.name);
  const [subject, setSubject] = useState(source.subject);
  const [body, setBody] = useState(source.body);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ subject: string; html: string } | null>(null);
  const [problem, setProblem] = useState('');
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const lastField = useRef<'subject' | 'body'>('body');

  const typed = useDebouncedValue({ subject, body }, 450);
  useEffect(() => {
    let current = true;
    emailApi.preview(source.key, typed)
      .then((p) => { if (current) { setPreview(p); setProblem(''); } })
      .catch((err) => { if (current) setProblem(err instanceof Error ? err.message : 'Could not build the preview.'); });
    return () => { current = false; };
  }, [typed, source.key]);

  const insert = (text: string) => {
    const el = lastField.current === 'subject' ? subjectRef.current : bodyRef.current;
    const value = lastField.current === 'subject' ? subject : body;
    const set = lastField.current === 'subject' ? setSubject : setBody;
    const at = el?.selectionStart ?? value.length, to = el?.selectionEnd ?? at;
    set(value.slice(0, at) + text + value.slice(to));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + text.length, at + text.length); });
  };

  const dirty = isNew || subject !== source.subject || body !== source.body || (custom && name !== source.name);

  const save = async () => {
    setBusy(true);
    try {
      if (isNew) await emailApi.create({ name, subject, body });
      else await emailApi.save(source.key, { ...(custom ? { name } : {}), subject, body, enabled: source.enabled });
      toastSuccess(isNew ? `Added "${name.trim()}".` : 'Saved. New emails will use this wording.');
      onChanged(); onBack();
    } catch (err) { reportError(err); } finally { setBusy(false); }
  };

  const reset = async () => {
    if (!(await confirmDialog(`Go back to the original wording of "${source.name}"? Your changes to it will be lost.`, { title: 'Reset email', confirmLabel: 'Reset', danger: true }))) return;
    setBusy(true);
    try { await emailApi.remove(source.key); toastSuccess('Back to the original wording.'); onChanged(); onBack(); } catch (err) { reportError(err); } finally { setBusy(false); }
  };

  const remove = async () => {
    if (!(await confirmDialog(`Delete the template "${source.name}"? This cannot be undone.`, { title: 'Delete template', confirmLabel: 'Delete', danger: true }))) return;
    setBusy(true);
    try { await emailApi.remove(source.key); toastSuccess('Template deleted.'); onChanged(); onBack(); } catch (err) { reportError(err); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-sm text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white">
          <ArrowLeftIcon className="h-4 w-4" aria-hidden />All emails
        </button>
        <div className="flex items-center gap-2">
          {!isNew && !custom && source.customized && (
            <button type="button" onClick={reset} disabled={busy} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-60">
              <RotateCcwIcon className="h-3.5 w-3.5" aria-hidden />Reset to default
            </button>
          )}
          {!isNew && custom && (
            <button type="button" onClick={remove} disabled={busy} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm border border-red-300 dark:border-red-800 rounded-md text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 disabled:opacity-60">
              <Trash2Icon className="h-3.5 w-3.5" aria-hidden />Delete
            </button>
          )}
          <button type="button" onClick={save} disabled={busy || !dirty || (custom && !name.trim()) || Boolean(problem)} className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-medium disabled:opacity-60">
            {busy ? 'Saving…' : isNew ? 'Add template' : 'Save changes'}
          </button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4 min-w-0">
          <div>
            <h4 className="text-sm font-semibold text-gray-800 dark:text-white">{isNew ? 'New template' : source.name}</h4>
            <p className="text-xs text-gray-600 dark:text-gray-400">{custom ? 'Sent by staff from a reservation.' : source.when + '.'}</p>
          </div>

          {custom && (
            <div>
              <label htmlFor="tpl-name" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Template name</label>
              <input id="tpl-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="e.g. Pre-arrival information" className={FIELD} />
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Only staff see this. Guests see the subject.</p>
            </div>
          )}

          <div>
            <label htmlFor="tpl-subject" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Subject</label>
            <input id="tpl-subject" ref={subjectRef} value={subject} maxLength={200} onFocus={() => { lastField.current = 'subject'; }} onChange={(e) => setSubject(e.target.value)} className={FIELD} />
          </div>

          <div>
            <label htmlFor="tpl-body" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Message</label>
            <textarea id="tpl-body" ref={bodyRef} value={body} rows={14} maxLength={5000} onFocus={() => { lastField.current = 'body'; }} onChange={(e) => setBody(e.target.value)} className={`${FIELD} font-mono leading-relaxed`} spellCheck />
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">A blank line starts a new paragraph. Put **two asterisks** around words to make them bold.</p>
          </div>

          <div>
            <p className="text-xs font-semibold text-gray-600 dark:text-gray-400 uppercase tracking-wider mb-1.5">Insert a detail</p>
            <div className="flex flex-wrap gap-1.5">
              {source.tokens.map((t) => (
                <button key={t.token} type="button" title={t.description} onClick={() => insert(`{{${t.token}}}`)}
                  className="px-2 py-0.5 rounded-full text-xs font-mono bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-blue-100 hover:text-blue-800 dark:hover:bg-blue-900/50 dark:hover:text-blue-200">
                  {t.token}
                </button>
              ))}
            </div>
            {source.blocks.length > 0 && (
              <>
                <p className="text-xs font-semibold text-gray-600 dark:text-gray-400 uppercase tracking-wider mt-3 mb-1.5">Insert a ready-made section</p>
                <div className="flex flex-wrap gap-1.5">
                  {source.blocks.map((b) => (
                    <button key={b} type="button" onClick={() => { lastField.current = 'body'; insert(`\n\n{{${b}}}\n\n`); }}
                      className="px-2 py-0.5 rounded-md text-xs font-mono border border-dashed border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700">
                      {b}
                    </button>
                  ))}
                </div>
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Sections such as the booking details table are filled in for each guest. Keep each on its own line.</p>
              </>
            )}
          </div>
        </div>

        <div className="min-w-0">
          <p className="text-xs font-semibold text-gray-600 dark:text-gray-400 uppercase tracking-wider mb-1.5">Preview with sample details</p>
          {problem ? (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900 rounded-md px-3 py-2">{problem}</p>
          ) : preview ? (
            <div className="border border-gray-200 dark:border-gray-700 rounded-md overflow-hidden">
              <p className="px-3 py-2 text-sm bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200"><span className="text-gray-500 dark:text-gray-400">Subject: </span>{preview.subject}</p>
              <iframe title="Email preview" sandbox="" srcDoc={preview.html} className="w-full h-[34rem] bg-white" />
            </div>
          ) : <p className="text-sm text-gray-500 dark:text-gray-400">Building the preview…</p>}
        </div>
      </div>
    </div>
  );
};

export default EmailTemplateEditor;
