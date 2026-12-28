import clsx from 'clsx';
import type { ReactNode } from 'react';

export function Section({ id, eyebrow, title, children, className = '' }: { id: string; eyebrow?: string; title: string; children: ReactNode; className?: string }) {
  return (
    <section id={id} className={clsx('section-pad', className)}>
      <div className="container-app">
        <div className="mb-5 max-w-3xl">
          {eyebrow && <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-brand-primary">{eyebrow}</p>}
          <h2 className="text-2xl text-slate-950 dark:text-white md:text-3xl">{title}</h2>
        </div>
        {children}
      </div>
    </section>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={clsx('min-w-0 rounded-app border border-slate-200 bg-white p-4 sm:p-5 shadow-app dark:border-slate-800 dark:bg-slate-950', className)}>{children}</div>;
}

export function ButtonLink({ href, children, variant = 'primary' }: { href: string; children: ReactNode; variant?: 'primary' | 'light' }) {
  return (
    <a href={href} className={clsx('focus-ring inline-flex items-center justify-center rounded-full px-4 py-2.5 text-sm font-semibold transition hover:-translate-y-0.5', variant === 'primary' ? 'bg-brand-primary text-white shadow-lg shadow-teal-900/15' : 'bg-white text-slate-900 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-white dark:ring-slate-700')}>
      {children}
    </a>
  );
}

export function EmptyState({ label }: { label: string }) {
  return <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500">{label}</div>;
}
