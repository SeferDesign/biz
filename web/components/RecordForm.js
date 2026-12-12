'use client';

import { Fragment, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Plus, Save, Send, Trash2 } from 'lucide-react';
import { Button } from './ui/button.js';
import { Input } from './ui/input.js';
import { Textarea } from './ui/textarea.js';
import { Combobox } from './ui/combobox.js';
import { DatePicker } from './ui/date-picker.js';
import { browserApiBaseUrl, formatMoney, nowInBusinessZone } from '../lib/api.js';
import { expandInvoiceTemplate } from '../lib/invoice-template.js';
import { formatDuration, parseDuration } from '../lib/duration.js';
import { formatEmails, parseEmails } from '../lib/emails.js';
import { blankKeyPerson, isBlankKeyPerson, keyPeopleError, keyPeoplePayload, keyPeopleRows, keyPersonProblem, maxKeyPeople } from '../lib/key-people.js';
import { toast } from 'sonner';
import { Alert, AlertDescription } from './ui/alert.js';
import { Skeleton } from './ui/skeleton.js';
import { Spinner } from './ui/spinner.js';

const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const formTitlePrefixPattern = /^(New|Edit)\s+/i;
const recordPlaceholderPattern = /:(id|year)\b/g;

function initialValue(field, initialValues) {
  const value = initialValues[field.name] ?? field.defaultValue ?? (field.type === 'checkbox' ? false : '');
  if (field.type === 'duration') return formatDuration(value);
  if (field.type === 'people') return keyPeopleRows(initialValues[field.name]);
  if (field.type === 'emails') return formatEmails(field.targets.map((target) => initialValues[target]));
  return field.multiplier && value !== '' ? Number(value) * field.multiplier : value;
}

export default function RecordForm({ title, description, fields, initialValues = {}, endpoint, method = 'POST', returnTo, createdRecordHref, submitLabel, submitOptions = [], scheduling = false, lineItemsEnabled = false, lineItemsInPayload = false, expandTemplates = true, initialLines = [], lineItemsEndpoint, emailEndpoint }) {
  const router = useRouter();
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((field) => [field.name, initialValue(field, initialValues)])));
  const [lineItems, setLineItems] = useState(() => initialLines.map((line) => ({
    description: line.description || '',
    hours: line.hours ?? '',
    rate: line.rate ?? '',
    total: line.total ?? line.amount ?? ''
  })));
  const [saveEndpoint, setSaveEndpoint] = useState(endpoint);
  const [saveMethod, setSaveMethod] = useState(method);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [activeOption, setActiveOption] = useState(null);
  const [invoiceTemplates, setInvoiceTemplates] = useState([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [templateLoading, setTemplateLoading] = useState(false);
  const [templateError, setTemplateError] = useState('');
  const descriptionRef = useRef(null);

  useEffect(() => {
    setSelectedTemplateId('');
    setInvoiceTemplates([]);
    setTemplateError('');
    if (!lineItemsEnabled || !values.client_id) return undefined;
    let active = true;
    setTemplateLoading(true);
    fetch(`${browserApiBaseUrl}/invoice-templates?client_id=${encodeURIComponent(values.client_id)}`, { credentials: 'include' })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error || `Could not load templates (${response.status})`);
        if (active) setInvoiceTemplates(body);
      })
      .catch((cause) => {
        if (active) setTemplateError(cause.message);
      })
      .finally(() => {
        if (active) setTemplateLoading(false);
      });
    return () => { active = false; };
  }, [lineItemsEnabled, values.client_id]);

  function setField(name, value) {
    setValues((current) => {
      const next = { ...current, [name]: value };
      // A field can take its starting value from another one (field.dependsOn, field.defaultsByValue), e.g. a
      // client's own setting; changing the other field starts it over from the new choice.
      for (const field of fields) {
        const defaults = field.dependsOn === name ? field.defaultsByValue : null;
        if (defaults && Object.hasOwn(defaults, String(value))) next[field.name] = defaults[String(value)];
      }
      return next;
    });
  }

  function insertInvoiceTemplate() {
    const template = invoiceTemplates.find((item) => String(item.id) === selectedTemplateId);
    if (!template) return;
    const textarea = descriptionRef.current;
    const current = String(values.description || '');
    const hasFocus = textarea && document.activeElement === textarea;
    const start = hasFocus ? textarea.selectionStart : current.length;
    const end = hasFocus ? textarea.selectionEnd : current.length;
    const before = current.slice(0, start);
    const after = current.slice(end);
    const description = expandTemplates ? expandInvoiceTemplate(template.description) : template.description;
    const prefix = before && !before.endsWith('\n') ? '\n' : '';
    const suffix = after && !description.endsWith('\n') ? '\n' : '';
    const next = `${before}${prefix}${description}${suffix}${after}`;
    const cursor = before.length + prefix.length + description.length + suffix.length;
    setField('description', next);
    requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(cursor, cursor);
    });
  }

  function updateLineItem(index, field, value) {
    setLineItems((current) => current.map((item, itemIndex) => {
      if (itemIndex !== index) return item;
      const updated = { ...item, [field]: value };
      const hasHours = String(updated.hours ?? '').trim() !== '';
      const hasRate = String(updated.rate ?? '').trim() !== '';
      if (['hours', 'rate', 'total'].includes(field) && hasHours && hasRate) {
        const total = Number(updated.hours) * Number(updated.rate);
        updated.total = Number.isFinite(total) ? String(total) : '';
      }
      return updated;
    }));
  }

  function getLinePayload() {
    return lineItems
      .filter((line) => [line.description, line.hours, line.rate, line.total].some((value) => String(value ?? '').trim() !== ''))
      .map((line) => {
        const hours = line.hours === '' ? null : Number(line.hours);
        const rate = line.rate === '' ? null : Number(line.rate);
        return {
          description: line.description.trim() || null,
          hours,
          rate,
          total: line.total !== '' ? Number(line.total) : hours !== null && rate !== null ? hours * rate : lineItemsInPayload ? null : 0
        };
      });
  }

  function getPayload(lines) {
    const entry = (field) => {
      const value = values[field.name];
      if (lineItemsEnabled && field.name === 'cost') {
        return [field.name, lines.reduce((total, line) => total + (line.total ?? 0), 0)];
      }
      if (field.type === 'checkbox') return [field.name, Boolean(value)];
      if (field.type === 'months') return [field.name, value.map(Number)];
      if (field.type === 'people') return [field.name, keyPeoplePayload(value)];
      if (field.type === 'duration') return [field.name, parseDuration(value)];
      if (field.type === 'number') return [field.name, value === '' ? null : Number(value) / (field.multiplier || 1)];
      if (field.type === 'relation') return [field.name, value === '' ? null : Number(value)];
      if (field.type === 'date') return [field.name, value || null];
      return [field.name, value];
    };
    // One field can fill several columns (field.targets): the first address is the first column, and so on, and the
    // columns it does not use are cleared.
    const emailEntries = (field) => field.targets.map((target, index) => [target, parseEmails(values[field.name], field.targets.length).emails[index] ?? null]);
    return Object.fromEntries(fields.flatMap((field) => (field.type === 'emails' ? emailEntries(field) : [entry(field)])));
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    const missingOption = fields.find((field) => (
      field.required
      && ['select', 'relation'].includes(field.type)
      && String(values[field.name] ?? '').trim() === ''
    ));
    if (missingOption) {
      setError(`${missingOption.label} is required.`);
      return;
    }
    for (const field of fields.filter((item) => item.type === 'emails')) {
      const { error: emailError } = parseEmails(values[field.name], field.targets.length);
      if (emailError) {
        setError(`${field.label}: ${emailError}`);
        return;
      }
    }
    for (const field of fields.filter((item) => item.type === 'people')) {
      const peopleError = keyPeopleError(values[field.name]);
      if (peopleError) {
        setError(`${field.label}: ${peopleError}`);
        return;
      }
    }
    const badDuration = fields.find((field) => field.type === 'duration' && parseDuration(values[field.name]) === null);
    if (badDuration) {
      setError(`${badDuration.label} must look like 90, 1.5h, or 1h30m, and be at most 24 hours.`);
      return;
    }
    const optionIndex = Number(event.nativeEvent?.submitter?.value);
    const option = submitOptions[optionIndex];
    const scheduleOverrides = !scheduling ? {} : isScheduled && option?.scheduledLabel
      ? { status: 'draft', scheduled_date: values.date, scheduled_time: values.scheduled_time }
      : { scheduled_date: null, scheduled_time: null };
    const overrides = { ...(option?.values || {}), ...scheduleOverrides };
    setActiveOption(Number.isInteger(optionIndex) ? optionIndex : null);
    if (scheduling && isScheduled && !values.scheduled_time) {
      setError('Add a send time for an invoice dated in the future.');
      return;
    }
    setSaving(true);
    try {
      const lines = lineItemsEnabled ? getLinePayload() : [];
      const response = await fetch(saveEndpoint, {
        method: saveMethod,
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(lineItemsInPayload ? { ...getPayload(lines), line_items: lines } : getPayload(lines)), ...overrides })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        setError(body?.error || `Could not save record (${response.status})`);
        setSaving(false);
        return;
      }
      const invoiceId = body?.id ?? initialValues.id;
      if (lineItemsEnabled && !lineItemsInPayload) {
        if (saveMethod === 'POST' && invoiceId) {
          setSaveEndpoint(`${endpoint}/${invoiceId}`);
          setSaveMethod('PATCH');
        }
        const linesResponse = await fetch(lineItemsEndpoint.replace(':id', encodeURIComponent(invoiceId)), {
          method: 'PUT',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(lines)
        });
        const linesBody = await linesResponse.json().catch(() => null);
        if (!linesResponse.ok) {
          setError(linesBody?.error || 'Invoice saved, but its line items could not be saved. Try again.');
          setSaving(false);
          return;
        }
      }
      if (emailEndpoint && (overrides.status ?? values.status) === 'sent' && initialValues.status !== 'sent') {
        let emailResponse;
        try {
          emailResponse = await fetch(emailEndpoint.replace(':id', encodeURIComponent(invoiceId)), { method: 'POST', credentials: 'include' });
        } catch {
          setError('Invoice saved, but email delivery could not be reached. Try saving again.');
          setSaving(false);
          return;
        }
        const emailBody = await emailResponse.json().catch(() => null);
        if (!emailResponse.ok) {
          setError(emailBody?.error || 'Invoice saved, but the email could not be sent. Try saving again.');
          setSaving(false);
          return;
        }
      }
      const resourceLabel = title.replace(formTitlePrefixPattern, '');
      if (saveMethod === 'POST') {
        const recordName = String(body?.name ?? values.name ?? '').trim()
          || (values.year ? String(values.year) : '')
          || (body?.display_id_number != null ? `${resourceLabel} ${body.display_id_number}` : '')
          || (body?.display_id ? `${resourceLabel} ${body.display_id}` : '')
          || `${resourceLabel}${body?.id != null ? ` #${body.id}` : ''}`;
        const recordHref = createdRecordHref && body?.id != null
          ? createdRecordHref.replace(recordPlaceholderPattern, (placeholder, key) => encodeURIComponent(String(body[key])))
          : null;
        toast.success(recordName, {
          description: `${resourceLabel} created`,
          ...(recordHref ? { action: { label: 'Open', onClick: () => router.push(recordHref) } } : {})
        });
      } else {
        toast.success(`${resourceLabel} updated`);
      }
      router.push(returnTo);
      router.refresh();
    } catch {
      setError('Could not reach the API. Check the API URL, CORS_ALLOWED_ORIGINS, and browser TLS trust.');
      setSaving(false);
    }
  }

  // A future date needs a send time; a future date and time schedules the send.
  const businessNow = scheduling ? nowInBusinessZone() : null;
  const hasFutureDate = Boolean(scheduling && values.date && values.date > businessNow.date);
  const isScheduled = Boolean(scheduling && values.date &&
    (hasFutureDate || (values.date === businessNow.date && values.scheduled_time && values.scheduled_time > businessNow.time)));
  const isFieldRequired = (field) => Boolean(field.required || (field.name === 'scheduled_time' && hasFutureDate));
  const visibleOptions = submitOptions.map((option, index) => ({ ...option, index }))
    .filter((option) => !(isScheduled && option.hideWhenScheduled));
  const linePayload = lineItemsEnabled ? getLinePayload() : [];
  const lineItemsTotal = linePayload.reduce((total, line) => total + (line.total ?? 0), 0);
  const selectedClientRate = fields
    .find((field) => field.name === 'client_id')?.options
    ?.find((option) => String(option.value) === String(values.client_id))?.rate;
  const selectedClientName = fields
    .find((field) => field.name === 'client_id')?.options
    ?.find((option) => String(option.value) === String(values.client_id))?.label;
  const globalInvoiceTemplates = invoiceTemplates.filter((template) => template.client_id == null);
  const clientInvoiceTemplates = invoiceTemplates.filter((template) => template.client_id != null);
  const globalTemplateSelected = globalInvoiceTemplates.some((template) => String(template.id) === selectedTemplateId);
  const clientTemplateSelected = clientInvoiceTemplates.some((template) => String(template.id) === selectedTemplateId);

  // A field can word its help text by what another field is set to (field.dependsOn, field.helpTextByValue).
  const helpTextFor = (field) => field.helpTextByValue?.[String(values[field.dependsOn] ?? '')] ?? field.helpText;
  const visibleFields = fields.filter((field) => !(lineItemsEnabled && field.name === 'cost'));
  const hasDescriptionField = fields.some((field) => field.name === 'description');
  function formatTotal(amount, currency) {
    try {
      return formatMoney(amount, String(currency || 'USD').toUpperCase());
    } catch {
      return Number(amount).toFixed(2);
    }
  }

  const lineItemsSection = lineItemsEnabled ? (
      <section className="invoice-line-editor form-field-wide" aria-labelledby="invoice-lines-heading">
        <div className="invoice-line-heading">
          <h2 id="invoice-lines-heading">Line items</h2>
          <span>{linePayload.length} {linePayload.length === 1 ? 'item' : 'items'}</span>
        </div>
        {lineItems.map((line, index) => (
          <div className="invoice-line-row" key={index}>
            <label><span>Description</span><Input value={line.description} onChange={(event) => updateLineItem(index, 'description', event.target.value)} /></label>
            <label><span>Hours</span><Input type="number" min="0" step="0.01" value={line.hours} onChange={(event) => updateLineItem(index, 'hours', event.target.value)} /></label>
            <label><span>Rate</span><Input type="number" min="0" step="0.01" placeholder={selectedClientRate == null ? '' : String(selectedClientRate)} value={line.rate} onChange={(event) => updateLineItem(index, 'rate', event.target.value)} /></label>
            <label><span>Amount</span><Input type="number" min="0" step="0.01" value={line.total === '' && line.hours !== '' && line.rate !== '' ? Number(line.hours) * Number(line.rate) : line.total} readOnly={line.hours !== '' && line.rate !== ''} onChange={(event) => updateLineItem(index, 'total', event.target.value)} /></label>
            <Button className="invoice-line-remove md:w-10 md:px-0" variant="outline" type="button" aria-label={`Remove line item ${index + 1}`} title="Remove line item" onClick={() => setLineItems((current) => current.filter((_, itemIndex) => itemIndex !== index))}><Trash2 className="size-4" aria-hidden="true" /><span className="md:sr-only">Remove</span></Button>
          </div>
        ))}
        <Button className="invoice-line-add md:justify-self-end" variant="secondary" type="button" onClick={() => setLineItems((current) => [...current, { description: '', hours: '', rate: '', total: '' }])}><Plus className="size-4" aria-hidden="true" />Add line item</Button>
        <div className="invoice-line-total" aria-live="polite">
          <span className="invoice-line-total-label">Total</span>
          <span className="invoice-line-total-amount">{formatTotal(lineItemsTotal, values.currency)}</span>
        </div>
      </section>
  ) : null;

  return (
    <section className="mx-auto w-full max-w-4xl space-y-6">
      <header className="space-y-2 border-b border-border pb-5">
        <h1 className="text-2xl font-semibold leading-none">{title}</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">{description}</p>
      </header>
      <form className="record-form" onSubmit={submit}>
        {visibleFields.map((field, index) => (
          <Fragment key={field.name}>
          {field.section && field.section !== visibleFields[index - 1]?.section && <h2 className="form-section">{field.section}</h2>}
          {lineItemsEnabled && field.name === 'description' ? (
          <div className="form-field form-field-wide" key={field.name}>
            <span className="form-label" id="invoice-description-label">{field.label}</span>
            <div className="invoice-template-toolbar">
              <div className={`invoice-template-insert${globalInvoiceTemplates.length && clientInvoiceTemplates.length ? ' invoice-template-insert-split' : ''}`}>
                {globalInvoiceTemplates.length > 0 && (
                  <div className="invoice-template-choice">
                    <select
                      aria-label="Global invoice description template"
                      className="invoice-template-select"
                      value={globalTemplateSelected ? selectedTemplateId : ''}
                      onChange={(event) => setSelectedTemplateId(event.target.value)}
                    >
                      <option value="">Global templates</option>
                      {globalInvoiceTemplates.map((template) => (
                        <option key={template.id} value={template.id}>{template.name}</option>
                      ))}
                    </select>
                    <Button type="button" variant="outline" size="icon" aria-label="Insert global template" title="Insert global template" disabled={!globalTemplateSelected} onClick={insertInvoiceTemplate}>
                      <Plus aria-hidden="true" />
                    </Button>
                  </div>
                )}
                {clientInvoiceTemplates.length > 0 && (
                  <div className="invoice-template-choice">
                    <select
                      aria-label={`${selectedClientName || 'Client'} invoice description template`}
                      className="invoice-template-select"
                      value={clientTemplateSelected ? selectedTemplateId : ''}
                      onChange={(event) => setSelectedTemplateId(event.target.value)}
                    >
                      <option value="">{selectedClientName || 'Client'} templates</option>
                      {clientInvoiceTemplates.map((template) => (
                        <option key={template.id} value={template.id}>{template.name}</option>
                      ))}
                    </select>
                    <Button type="button" variant="outline" size="icon" aria-label={`Insert ${selectedClientName || 'client'} template`} title={`Insert ${selectedClientName || 'client'} template`} disabled={!clientTemplateSelected} onClick={insertInvoiceTemplate}>
                      <Plus aria-hidden="true" />
                    </Button>
                  </div>
                )}
                {templateLoading && (
                  <div className="grid min-w-0 grid-cols-2 gap-2" role="status" aria-label="Loading invoice templates">
                    <Skeleton className="h-10" />
                    <Skeleton className="h-10" />
                    <span className="sr-only">Loading invoice templates</span>
                  </div>
                )}
              </div>
              <Link href="/settings/templates">Manage templates</Link>
            </div>
            {templateError && <Alert className="mt-2" variant="destructive"><AlertDescription>{templateError}</AlertDescription></Alert>}
            <Textarea
              ref={descriptionRef}
              id="invoice-description"
              name={field.name}
              aria-labelledby="invoice-description-label"
              rows={field.rows || 3}
              value={values[field.name]}
              required={field.required}
              onChange={(event) => setField(field.name, event.target.value)}
            />
            {field.helpText && <span className="form-help">{field.helpText}</span>}
          </div>
        ) : field.type === 'people' ? (
          <fieldset className="form-field form-field-wide key-people-editor" key={field.name}>
            <legend className="form-label">{field.label}</legend>
            {values[field.name].map((person, personIndex) => {
              const problem = isBlankKeyPerson(person) ? null : keyPersonProblem(person);
              const update = (changes) => setField(field.name, values[field.name].map((item, itemIndex) => (itemIndex === personIndex ? { ...item, ...changes } : item)));
              return (
                <div className="key-person-row" key={personIndex}>
                  <label><span>Name</span><Input value={person.name} onChange={(event) => update({ name: event.target.value })} /></label>
                  <label><span>Email (optional)</span><Input type="email" value={person.email} onChange={(event) => update({ email: event.target.value })} /></label>
                  <label className="checkbox-control key-person-include"><input type="checkbox" checked={person.include_on_invoices} onChange={(event) => update({ include_on_invoices: event.target.checked })} /><span>Include on invoice emails</span></label>
                  <Button className="md:w-10 md:px-0" variant="outline" type="button" aria-label={`Remove key person ${personIndex + 1}`} title="Remove key person" onClick={() => setField(field.name, values[field.name].filter((_, itemIndex) => itemIndex !== personIndex))}><Trash2 className="size-4" aria-hidden="true" /><span className="md:sr-only">Remove</span></Button>
                  {problem && <p className="key-person-problem" role="alert">{problem}</p>}
                </div>
              );
            })}
            {values[field.name].length < maxKeyPeople && (
              <Button className="md:justify-self-start" variant="secondary" type="button" onClick={() => setField(field.name, [...values[field.name], blankKeyPerson()])}><Plus className="size-4" aria-hidden="true" />Add person</Button>
            )}
            {field.helpText && <span className="form-help">{field.helpText}</span>}
          </fieldset>
        ) : (
          <label className={`form-field${field.wide ? ' form-field-wide' : ''}`} key={field.name}>
            <span className="form-label">{field.label}{isFieldRequired(field) && <span className="required-mark"> *</span>}</span>
            {field.type === 'textarea' ? (
              <Textarea name={field.name} rows={field.rows || 3} value={values[field.name]} required={field.required} onChange={(event) => setField(field.name, event.target.value)} />
            ) : field.type === 'select' || field.type === 'relation' ? (
              <Combobox
                name={field.name}
                required={field.required}
                aria-label={field.label}
                value={String(values[field.name] ?? '')}
                onValueChange={(value) => setField(field.name, value)}
                placeholder="None"
                options={[
                  ...(!field.required ? [{ value: '', label: 'None' }] : []),
                  ...(field.options || [])
                ]}
              />
            ) : field.type === 'date' ? (
              <DatePicker
                name={field.name}
                label={field.label}
                required={field.required}
                min={field.min}
                max={field.max}
                value={values[field.name] || ''}
                onChange={(value) => setField(field.name, value)}
              />
            ) : field.type === 'months' ? (
              <div className="month-goal-grid">
                {monthNames.map((month, index) => (
                  <span className="month-goal-field" key={month}>
                    <span>{month.slice(0, 3)}</span>
                    <Input
                      aria-label={`${month} goal`}
                      type="number"
                      min="0"
                      step="0.01"
                      value={values[field.name]?.[index] ?? 0}
                      onChange={(event) => {
                        const goals = [...values[field.name]];
                        goals[index] = event.target.value;
                        setField(field.name, goals);
                      }}
                    />
                  </span>
                ))}
              </div>
            ) : field.type === 'checkbox' ? (
              <span className="checkbox-control"><input name={field.name} type="checkbox" checked={Boolean(values[field.name])} onChange={(event) => setField(field.name, event.target.checked)} /><span>{helpTextFor(field) || 'Enabled'}</span></span>
            ) : (
              <Input
                name={field.name}
                type={['duration', 'emails'].includes(field.type) ? 'text' : field.type || 'text'}
                placeholder={field.placeholder}
                min={field.min}
                max={field.max}
                step={field.step}
                required={isFieldRequired(field)}
                value={lineItemsEnabled && field.name === 'cost' ? lineItemsTotal : values[field.name]}
                readOnly={lineItemsEnabled && field.name === 'cost'}
                onChange={(event) => setField(field.name, event.target.value)}
              />
            )}
            {field.helpText && field.type !== 'checkbox' && <span className="form-help">{field.helpText}</span>}
          </label>
          )}
          {lineItemsEnabled && field.name === 'description' && lineItemsSection}
          </Fragment>
        ))}
        {lineItemsEnabled && !hasDescriptionField && lineItemsSection}
        {error && <Alert className="form-field-wide" variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        <div className="form-actions">
          {submitOptions.length > 0 ? visibleOptions.map((option, position) => {
            const busy = saving && activeOption === option.index;
            return (
              <Button key={option.label} aria-busy={busy} disabled={saving} type="submit" name="intent" value={option.index} variant={position === 0 ? 'default' : 'outline'}>
                {busy ? <Spinner /> : option.icon === 'send' ? <Send className="size-4" aria-hidden="true" /> : <Save className="size-4" aria-hidden="true" />}
                {busy ? 'Saving...' : isScheduled && option.scheduledLabel ? option.scheduledLabel : option.label}
              </Button>
            );
          }) : <Button aria-busy={saving} disabled={saving} type="submit">{saving ? <Spinner /> : saveMethod === 'POST' ? <Plus className="size-4" aria-hidden="true" /> : <Save className="size-4" aria-hidden="true" />}{saving ? 'Saving...' : submitLabel || 'Save record'}</Button>}
          <Button asChild variant="link"><Link href={returnTo}>Cancel</Link></Button>
        </div>
      </form>
    </section>
  );
}
