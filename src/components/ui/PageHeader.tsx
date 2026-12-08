import type { ReactNode } from 'react';
import styles from './PageHeader.module.scss';

interface PageHeaderProps {
  title: ReactNode;
  /** One plain sentence or a short summary such as "9 accounts · 4 need attention". */
  description?: ReactNode;
  /** Page-level actions. Keep to one primary button plus at most two quiet ones. */
  actions?: ReactNode;
  /** Optional row under the title, such as provider tabs. */
  children?: ReactNode;
  className?: string;
}

/**
 * The one page header every route uses: a 24px title, an optional grey description in the body
 * font, and actions on the right. No eyebrows, rules or monospace summaries.
 */
export function PageHeader({ title, description, actions, children, className }: PageHeaderProps) {
  return (
    <header className={className ? `${styles.header} ${className}` : styles.header}>
      <div className={styles.row}>
        <div className={styles.text}>
          <h1 className={styles.title}>{title}</h1>
          {description ? <p className={styles.description}>{description}</p> : null}
        </div>
        {actions ? <div className={styles.actions}>{actions}</div> : null}
      </div>
      {children}
    </header>
  );
}
