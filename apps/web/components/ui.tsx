import clsx from 'clsx';
import type { ContentStatus } from '@hub/core';
import { STATUS_LABELS } from '@hub/core';

const STATUS_STYLE: Record<ContentStatus, string> = {
  idea: 'bg-slate-100 text-slate-700',
  draft: 'bg-slate-100 text-slate-700',
  in_review: 'bg-amber-100 text-amber-800',
  approved: 'bg-sky-100 text-sky-800',
  scheduled: 'bg-indigo-100 text-indigo-800',
  published: 'bg-emerald-100 text-emerald-800',
  error: 'bg-red-100 text-red-800',
};

export function StatusBadge({ status }: { status: ContentStatus }) {
  return <span className={clsx('rounded-full px-2 py-0.5 text-xs font-medium', STATUS_STYLE[status])}>{STATUS_LABELS[status]}</span>;
}

export function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return <section className={clsx('rounded-xl border border-slate-200 bg-white p-4 shadow-sm', className)}>{children}</section>;
}

export function Button({ children, variant = 'primary', ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'danger' }) {
  return (
    <button
      {...rest}
      className={clsx(
        'rounded-lg px-3 py-1.5 text-sm font-medium disabled:opacity-50',
        variant === 'primary' && 'bg-brand text-white hover:bg-brand-2',
        variant === 'ghost' && 'border border-slate-300 hover:bg-slate-100',
        variant === 'danger' && 'border border-red-300 text-red-700 hover:bg-red-50',
      )}
    >
      {children}
    </button>
  );
}
