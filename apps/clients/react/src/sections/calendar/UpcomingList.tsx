import { Box, Group, ScrollArea, Stack, Text } from '@mantine/core';
import type { CalendarResult } from '@dashboard/contracts';

import { upcomingEvents } from '../../data/upcoming';
import { integrationIndicatorColor } from './calendar-colors';

const isoDay = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

function dayLabel(day: string, today: Date) {
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  if (day === isoDay(today)) return 'Today';
  if (day === isoDay(tomorrow)) return 'Tomorrow';
  return new Date(`${day}T00:00:00`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
  });
}

export function UpcomingList({ groups }: { groups: CalendarResult[] }) {
  // No source connected: the calendar already says so.
  if (groups.length === 0) return null;

  const today = new Date();
  const events = upcomingEvents(groups, isoDay(today));

  return (
    <Stack gap={4} h="100%" mih={0}>
      <Text size="xs" fw={700} c="dimmed">
        Upcoming
      </Text>
      {events.length === 0 ? (
        <Text size="xs" c="dimmed">
          Nothing scheduled
        </Text>
      ) : (
        <ScrollArea
          style={{ flex: 1, minHeight: 0 }}
          viewportProps={{ tabIndex: 0, role: 'region', 'aria-label': 'Upcoming' }}
        >
          <Stack gap={6} pr="sm">
            {events.map((event) => (
              <Group key={event.id} gap={8} wrap="nowrap" align="stretch">
                <Box w={3} bg={integrationIndicatorColor(event.kind) ?? 'gray'} style={{ borderRadius: 2 }} />
                <Box style={{ minWidth: 0 }}>
                  <Text size="xs" c="dimmed">
                    {dayLabel(event.day, today)}
                  </Text>
                  <Text size="sm" fw={500} truncate title={event.title}>
                    {event.title}
                  </Text>
                  {event.subtitle && (
                    <Text size="xs" c="dimmed" truncate title={event.subtitle}>
                      {event.subtitle}
                    </Text>
                  )}
                </Box>
              </Group>
            ))}
          </Stack>
        </ScrollArea>
      )}
    </Stack>
  );
}
