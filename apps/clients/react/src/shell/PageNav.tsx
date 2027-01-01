import { useEffect, useState, type RefObject } from 'react';
import { Indicator, Text, UnstyledButton } from '@mantine/core';
import { IconBrandDocker, IconCalendar, IconDownload, IconHeart } from '@tabler/icons-react';

import classes from './shell.module.css';

const PAGES = [
  { id: 'overview', label: 'Overview', icon: IconCalendar },
  { id: 'downloads', label: 'Downloads', icon: IconDownload },
  { id: 'containers', label: 'Containers', icon: IconBrandDocker },
  { id: 'health', label: 'Health', icon: IconHeart },
] as const;

export type PageId = (typeof PAGES)[number]['id'];

interface PageNavProps {
  /** The scroll-snap grid; each page starts at the element carrying `data-page`. */
  grid: RefObject<HTMLDivElement | null>;
  /** Number of problems per page, announced with the page name. */
  problems: Partial<Record<PageId, number>>;
}

/** Page switcher for the layouts where only one section fits. */
export function PageNav({ grid, problems }: PageNavProps) {
  const [current, setCurrent] = useState<PageId>('overview');

  const pageStart = (element: HTMLDivElement, id: PageId) =>
    element.querySelector<HTMLElement>(`[data-page="${id}"]`)?.offsetLeft ?? 0;

  useEffect(() => {
    const element = grid.current;
    if (!element) return;
    const onScroll = () => {
      // The last page whose start is past the middle of the view wins.
      const middle = element.scrollLeft + element.clientWidth / 2;
      const passed = PAGES.filter((page) => pageStart(element, page.id) < middle);
      setCurrent(passed.at(-1)?.id ?? 'overview');
    };
    element.addEventListener('scroll', onScroll, { passive: true });
    return () => element.removeEventListener('scroll', onScroll);
  }, [grid]);

  const go = (id: PageId) => {
    const element = grid.current;
    if (!element) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    element.scrollTo({ left: pageStart(element, id), behavior: reduced ? 'auto' : 'smooth' });
  };

  return (
    <nav className={classes.pages} aria-label="Sections">
      {PAGES.map(({ id, label, icon: Icon }) => {
        const count = problems[id] ?? 0;
        return (
          <UnstyledButton
            key={id}
            className={classes.page}
            aria-current={current === id}
            aria-label={count > 0 ? `${label}, ${count} with problems` : label}
            onClick={() => go(id)}
          >
            <Indicator color="red" size={14} label={count} disabled={count === 0}>
              <Icon size={18} />
            </Indicator>
            <Text size="xs">{label}</Text>
          </UnstyledButton>
        );
      })}
    </nav>
  );
}
