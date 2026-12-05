import { passwordProblem, passwordStrength } from '../../../shared/password';
import { cn } from '@/lib/utils';

export function PasswordMeter({ value }: { value: string }) {
  if (!value) return null;
  const strength = passwordStrength(value);
  const problem = passwordProblem(value);
  return (
    <div className="mt-1.5">
      <div className="flex gap-1">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={cn('h-1 flex-1 rounded-full', i < strength.score ? (strength.score >= 3 ? 'bg-good' : strength.score === 2 ? 'bg-warn' : 'bg-bad') : 'bg-surface-3')} />
        ))}
      </div>
      <p className={cn('mt-1 text-2xs', problem ? 'text-ink-3' : 'text-good')}>{problem || `${strength.label}. Long and memorable beats short and clever.`}</p>
    </div>
  );
}
