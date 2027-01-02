import { Calendar } from '@mantine/dates';
import { useMemo, useState } from 'react';
import { CalendarDay } from './CalendarDay';
import type { CalendarResult } from '@dashboard/contracts';
import { splitMultiDayEvents, toLocalDay } from '@dashboard/core';
import { integrationIndicatorColor } from './calendar-colors';
import { EmptyState } from '../../components/EmptyState';
import { IconCalendar } from '@tabler/icons-react';
import { useMediaQuery } from '@mantine/hooks';
import { defaultCalendarRange } from '../../api/client';

interface CalendarBaseProps {
  /**
   * Form del response real (calendar.getEvents): eventos agrupados por
   * integracion, cada grupo con su propio `status`.
   */
  groups: CalendarResult[];
  error?: { message: string; reason?: string } | null;
}

export function CalendarBase({ groups, error }: CalendarBaseProps) {
  const normalizedEvents = useMemo(
    () => splitMultiDayEvents(groups.flatMap((g) => g.events)),
    [groups],
  );

  const [month, setMonth] = useState(new Date());
  const short = useMediaQuery('(max-height: 800px)');
  const [openDay, setOpenDay] = useState<string | null>(null);
  const range = defaultCalendarRange();

  const eventsOn = (date: string) =>
    normalizedEvents.filter((event) => toLocalDay(event.startDate) === date);

  if (groups.length === 0) {
    return (
      <EmptyState
        icon={<IconCalendar size={36} />}
        hint="No calendar source connected. Add Sonarr or Radarr in Settings."
        error={error}
      />
    );
  }

  return (
    <Calendar
      size={short ? 'xs' : 'sm'}
      defaultDate={new Date()}
      onPreviousMonth={(month) => setMonth(new Date(month))}
      onNextMonth={(month) => setMonth(new Date(month))}
      highlightToday
      hideWeekdays={false}
      date={month}
      // Other months have no data, and would look empty instead of unknown.
      minDate={new Date(range.start)}
      maxDate={new Date(range.end)}
      maxLevel="month"
      firstDayOfWeek={1}
      fullWidth
      styles={{
        calendarHeaderControl: {
          borderRadius: 'xs',
        },
        weekday: {
          padding: 0,
        },
        // Six weeks must fit the shorter block.
        day: { height: short ? 25 : 31 },
      }}
      ariaLabels={{ previousMonth: 'Previous month', nextMonth: 'Next month' }}
      getDayProps={(date) => {
        const count = eventsOn(date).length;
        if (count === 0) return {};
        return {
          'aria-label': `${date}, ${count} ${count === 1 ? 'event' : 'events'}`,
          onClick: () => setOpenDay((open) => (open === date ? null : date)),
        };
      }}
      renderDay={(tileDate) => {
        const eventsForDate = eventsOn(tileDate);
        const kind =
          groups.find((g) =>
            g.events.some((e: { id: string }) => e.id === eventsForDate[0]?.id),
          )?.integration.kind ?? '';
        return (
          <CalendarDay
            date={tileDate}
            events={eventsForDate}
            kindColor={integrationIndicatorColor(kind)}
            disabled={eventsForDate.length === 0}
            opened={openDay === tileDate}
            onClose={() => setOpenDay(null)}
          />
        );
      }}
    />
  );
}
