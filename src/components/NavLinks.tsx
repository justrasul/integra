'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { isCurrentPath } from '@/app/_lib/nav';

export interface NavLinkItem {
  key: string;
  href: string;
  label: string;
}

/** The main navigation; marks the current section with aria-current (not by colour alone). */
export function NavLinks({ items, label }: { items: NavLinkItem[]; label: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="scroll-focus-room overflow-x-auto">
      <ul className="flex min-w-max gap-1">
        {items.map((item) => {
          const current = isCurrentPath(pathname, item.href);
          return (
            <li key={item.key}>
              <Link
                href={item.href}
                data-testid={`nav-${item.key}`}
                aria-current={current ? 'page' : undefined}
                className="flex min-h-11 items-center rounded-[10px] border-b-[3px] border-transparent px-3 font-semibold text-on-ink-soft no-underline hover:bg-ink-800 hover:text-on-ink aria-[current=page]:border-amber aria-[current=page]:text-on-ink"
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
