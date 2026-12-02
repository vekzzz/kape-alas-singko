import { ITEM_LOOKS, type ItemLook } from '@kape/contract';

type LookPickerProps = {
  value: ItemLook | '';
  onChange: (look: ItemLook) => void;
  error?: string;
};

/** The colour sets an item can have, as swatches: the page colour, the product colour, and the text on the page. */
export function LookPicker({ value, onChange, error }: LookPickerProps) {
  return (
    <fieldset className="looks">
      <legend>Colour set</legend>
      <div className="look-grid">
        {ITEM_LOOKS.map((look) => (
          <label key={look.id} className={value === look.id ? 'look look-on' : 'look'} style={{ background: look.stageBackground, color: look.stageInk }}>
            <input type="radio" name="look" value={look.id} checked={value === look.id} onChange={() => onChange(look.id)} />
            <span className="look-dot" style={{ background: look.tone }} aria-hidden="true" />
            <span className="look-name">{look.label}</span>
          </label>
        ))}
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}
