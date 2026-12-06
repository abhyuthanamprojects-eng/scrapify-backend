import { Children, isValidElement, type ReactNode } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

type OptionProps = { value: string | number; disabled?: boolean; children: ReactNode };

/** A themed select that keeps Radix's keyboard and form-validation support. */
export function BookingSelect({ children, value, onChange, required, disabled }: {
  children: ReactNode;
  value: string;
  onChange: (event: { target: { value: string } }) => void;
  required?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const options = Children.toArray(children).filter(isValidElement<OptionProps>);
  const placeholder = options.find(option => String(option.props.value) === '');
  const label = placeholder ? Children.toArray(placeholder.props.children).join('') : 'Choose an option';
  const emptyValue = '__booking_empty__';

  return (
    <Select value={value} onValueChange={next => onChange({ target: { value: next === emptyValue ? '' : next } })} required={required} disabled={disabled}>
      <SelectTrigger aria-label={label} className="mt-1 min-h-12 rounded-xl border-border bg-background px-4 py-3 text-base text-navy shadow-none transition-colors duration-150 hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-primary/30 data-[state=open]:border-primary data-[placeholder]:text-muted-foreground">
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent position="popper" sideOffset={6} className="z-[100] max-h-72 min-w-[var(--radix-select-trigger-width)] rounded-2xl border-border bg-card p-1 text-navy shadow-elegant">
        {placeholder && !required && <SelectItem value={emptyValue} className="min-h-11 cursor-pointer rounded-xl px-4 text-sm text-muted-foreground focus:bg-primary/10 focus:text-primary-deep">{placeholder.props.children}</SelectItem>}
        {options.filter(option => String(option.props.value) !== '').map(option => (
          <SelectItem key={String(option.props.value)} value={String(option.props.value)} disabled={option.props.disabled} className="min-h-11 cursor-pointer rounded-xl px-4 pr-10 text-sm font-medium focus:bg-primary/10 focus:text-primary-deep data-[state=checked]:bg-primary/10 data-[state=checked]:text-primary-deep">
            {option.props.children}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
