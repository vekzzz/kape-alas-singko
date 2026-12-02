import { ART_KINDS, ITEM_LIMITS, type AdminMenuResponse, type ArtKind } from '@kape/contract';
import { useState, type FormEvent } from 'react';
import { formatCentavos } from './format';
import { requestFromForm, toggleOption, type ItemForm } from './itemForm';
import { LookPicker } from './LookPicker';

const ART_LABELS: Record<ArtKind, string> = {
  cup: 'Cup',
  'small-cup': 'Small cup',
  demitasse: 'Espresso cup',
  mug: 'Mug',
  glass: 'Glass',
  press: 'French press',
  'pour-over': 'Pour-over',
  pastry: 'Pastry',
};

type ItemEditorProps = {
  menu: Pick<AdminMenuResponse, 'groups' | 'optionGroups'>;
  initial: ItemForm;
  heading: string;
  saveLabel: string;
  busy: boolean;
  /** A message from the server about the last save, shown above the buttons. */
  problem: string | null;
  onSave: (request: Extract<ReturnType<typeof requestFromForm>, { ok: true }>['request']) => void;
  onCancel: () => void;
};

/** The form for one menu item, used to add a new one and to edit an existing one. */
export function ItemEditor({ menu, initial, heading, saveLabel, busy, problem, onSave, onCancel }: ItemEditorProps) {
  const [form, setForm] = useState<ItemForm>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof ItemForm>(key: K, value: ItemForm[K]) => setForm((current) => ({ ...current, [key]: value }));

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const result = requestFromForm(form);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    onSave(result.request);
  };

  const fieldError = (name: string) =>
    errors[name] ? (
      <span className="field-error" role="alert">
        {errors[name]}
      </span>
    ) : null;

  // Only groups on the menu: an item cannot go into an archived one. (Editing an item that sits in one keeps it listed.)
  const groups = [...menu.groups].filter((group) => group.isActive || group.id === initial.groupId).sort((a, b) => a.morningPosition - b.morningPosition);

  return (
    <form className="panel item-form" onSubmit={submit} aria-label={heading} aria-busy={busy} noValidate>
      <h2>{heading}</h2>

      <div className="form-row">
        <label className="field">
          <span>Name</span>
          <input value={form.name} onChange={(event) => set('name', event.target.value)} maxLength={ITEM_LIMITS.nameMax + 10} autoFocus />
          {fieldError('name')}
        </label>
        <label className="field">
          <span>Menu group</span>
          <select value={form.groupId} onChange={(event) => set('groupId', event.target.value)}>
            {groups.map((group) => (
              <option key={group.id} value={group.id}>
                {group.name}
              </option>
            ))}
          </select>
          {fieldError('groupId')}
        </label>
        <label className="field">
          <span>Price (₱)</span>
          <input value={form.price} onChange={(event) => set('price', event.target.value)} inputMode="decimal" placeholder="180" />
          {fieldError('price')}
        </label>
      </div>

      <label className="field">
        <span>
          Description <small className="muted">{form.description.trim().length}/{ITEM_LIMITS.descriptionMax}</small>
        </span>
        <textarea value={form.description} onChange={(event) => set('description', event.target.value)} rows={2} />
        {fieldError('description')}
      </label>

      <label className="field">
        <span>
          Note <small className="muted">optional, like “Contains walnuts.”</small>
        </span>
        <input value={form.note} onChange={(event) => set('note', event.target.value)} />
        {fieldError('note')}
      </label>

      <LookPicker value={form.look} onChange={(look) => set('look', look)} error={errors.look} />

      <div className="form-row">
        <label className="field">
          <span>Drawing</span>
          <select value={form.art} onChange={(event) => set('art', event.target.value as ArtKind)}>
            {ART_KINDS.map((art) => (
              <option key={art} value={art}>
                {ART_LABELS[art]}
              </option>
            ))}
          </select>
          {fieldError('art')}
        </label>

        <div className="field">
          <label className="check">
            <input type="checkbox" checked={form.hasCoffee} onChange={(event) => set('hasCoffee', event.target.checked)} />
            <span>Show how much coffee is in it</span>
          </label>
          {form.hasCoffee && (
            <label className="range">
              <input type="range" min={0} max={100} step={5} value={form.coffeePercent} onChange={(event) => set('coffeePercent', Number(event.target.value))} aria-label="Coffee level" />
              <span>{form.coffeePercent}%</span>
            </label>
          )}
          {fieldError('coffeeRatio')}
        </div>

        <div className="field">
          <label className="check">
            <input type="checkbox" checked={form.icedOnly} onChange={(event) => set('icedOnly', event.target.checked)} />
            <span>Only served iced</span>
          </label>
        </div>
      </div>

      <div className="field">
        <label className="check">
          <input type="checkbox" checked={form.countStock} onChange={(event) => set('countStock', event.target.checked)} />
          <span>Keep a count of how many are left</span>
        </label>
        {form.countStock && (
          <label className="option-default">
            <span className="muted">Left today</span>
            <input className="count-input" value={form.stock} onChange={(event) => set('stock', event.target.value)} inputMode="numeric" aria-label="How many are left" />
          </label>
        )}
        <span className="muted">Each order takes from it, a cancelled order gives it back, and the item sells out at 0. Baristas can set it on the board.</span>
        {fieldError('stockQuantity')}
      </div>

      <fieldset className="options">
        <legend>What the customer can change</legend>
        {menu.optionGroups.map((group) => {
          const offered = group.id in form.options;
          return (
            <div key={group.id} className="option-row">
              <label className="check">
                <input type="checkbox" checked={offered} onChange={(event) => setForm((current) => toggleOption(current, group, event.target.checked))} />
                <span>{group.label}</span>
              </label>
              {offered && (
                <label className="option-default">
                  <span className="muted">Starts as</span>
                  <select
                    value={form.options[group.id]}
                    onChange={(event) => setForm((current) => ({ ...current, options: { ...current.options, [group.id]: Number(event.target.value) } }))}
                    aria-label={`${group.label}: starts as`}
                  >
                    {group.values.map((value) => (
                      <option key={value.id} value={value.id}>
                        {value.label}
                        {value.priceDeltaCentavos > 0 ? ` (+${formatCentavos(value.priceDeltaCentavos)})` : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          );
        })}
        {fieldError('options')}
      </fieldset>

      {problem && (
        <p className="form-error" role="alert">
          {problem}
        </p>
      )}

      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Saving…' : saveLabel}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
