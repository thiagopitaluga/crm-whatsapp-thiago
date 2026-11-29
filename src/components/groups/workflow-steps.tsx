'use client';
import { Check } from 'lucide-react';
export function WorkflowSteps({
  labels,
  step,
  onBack,
  disabled,
}: {
  labels: string[];
  step: number;
  onBack: (step: number) => void;
  disabled?: boolean;
}) {
  return (
    <ol
      aria-label="Etapas de configuração"
      className={`grid gap-2 ${labels.length === 3 ? 'grid-cols-3' : 'grid-cols-2 sm:grid-cols-4'}`}
    >
      {labels.map((label, index) => (
        <li key={label}>
          <button
            type="button"
            aria-current={step === index + 1 ? 'step' : undefined}
            disabled={disabled || index + 1 > step}
            onClick={() => onBack(index + 1)}
            className={`flex min-h-14 w-full items-center gap-2 rounded-xl border p-2.5 text-left text-xs font-medium transition-colors sm:p-3 ${step === index + 1 ? 'border-primary/50 bg-primary/5 text-primary shadow-sm' : index + 1 < step ? 'border-emerald-500/20 bg-emerald-500/5 text-emerald-600 dark:text-emerald-400' : 'border-border bg-muted/15 text-muted-foreground'}`}
          >
            <span
              className={`flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${step === index + 1 ? 'bg-primary text-primary-foreground' : 'bg-muted'}`}
            >
              {index + 1 < step ? <Check className="size-3.5" /> : index + 1}
            </span>
            <span>{label}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}
