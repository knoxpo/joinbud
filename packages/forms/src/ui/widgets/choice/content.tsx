import type { ChoiceOption, ChoiceSlots } from '../../types.js';

export const choiceScope = 'joinbud-choice';

export function ChoiceContent<TData>({
  option,
  slots,
  placement,
}: {
  option: ChoiceOption<TData>;
  slots?: ChoiceSlots<TData>;
  placement: 'list' | 'trigger' | 'chip';
}) {
  const Prefix = slots?.prefix;
  const Suffix = slots?.suffix;
  return (
    <>
      {Prefix && <Prefix option={option} placement={placement} />}
      <span className="jb-choice-text">
        <span>{option.label}</span>
        {placement === 'list' && option.subtitle && (
          <span className="jb-choice-subtitle">{option.subtitle}</span>
        )}
      </span>
      {Suffix && <Suffix option={option} placement={placement} />}
    </>
  );
}

export function ChoiceNotice({
  status,
  message,
  retry,
}: {
  status: 'idle' | 'loading' | 'ready' | 'error';
  message?: string;
  retry?: () => void;
}) {
  if (status === 'idle' || status === 'ready') return null;
  return (
    <div className="jb-choice-notice" data-choice-status={status}>
      <span role="status">{status === 'loading' ? 'Loading choices…' : message}</span>
      {retry && (
        <button className="jb-choice-retry" type="button" onClick={retry}>
          Retry
        </button>
      )}
    </div>
  );
}
