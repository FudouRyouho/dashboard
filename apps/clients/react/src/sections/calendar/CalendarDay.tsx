import { Box, Container, Flex, Popover, Text } from '@mantine/core';
import { CalendarEventList } from './CalendarEventList';
import { type CalendarEvent } from '@dashboard/contracts';
import { mediaTypeDefs } from '@dashboard/definitions';

interface CalendarDayProps {
  date: string;
  events: CalendarEvent[];
  /** Brand color of the source integration (resolved in CalendarBase). */
  kindColor?: string;
  disabled: boolean;
  /** The day button around this content toggles it, so the keyboard works too. */
  opened: boolean;
  onClose: () => void;
}

export function CalendarDay({ date, events, kindColor, disabled, opened, onClose }: CalendarDayProps) {

  const dateObj = new Date(date + 'T00:00:00');
  const isWeekend = dateObj.getDay() === 0 || dateObj.getDay() === 6;

  let textColor = 'gray'; // Weekday without events

  if (!isWeekend && !disabled)
    textColor = 'var(--mantine-color-bright)'; // Weekday with events
  else if (isWeekend && !disabled)
    textColor = 'light-dark(var(--mantine-color-lime-9), var(--mantine-color-lime-5))'; // Weekend with events
  else if (isWeekend && disabled) textColor = 'green'; // Weekend without events

  return (
    <Popover
      opened={opened}
      onChange={(next) => !next && onClose()}
      trapFocus
      returnFocus
      disabled={disabled}
      withArrow
      withinPortal
      transitionProps={{ transition: 'pop' }}
    >
      <Popover.Target>
        <Container
          style={{
            cursor: disabled ? 'default' : 'pointer',
            alignContent: 'center',
          }}
          h="100%"
          w="100%"
          p={0}
          pos="relative"
        >
          <Text ta={'center'} style={{ color: textColor }}>
            {date.split('-')[2]}
          </Text>
          <NotificationIndicator events={events} kindColor={kindColor} />
        </Container>
      </Popover.Target>
      <Popover.Dropdown
        maw="calc(100vw - 24px)"
        w={512}
        pe={4}
        pb={0}
        style={{ overflow: 'hidden' }}
      >
        <CalendarEventList events={events} />
      </Popover.Dropdown>
    </Popover>
  );
}

function NotificationIndicator({
  events,
  kindColor,
}: {
  events: CalendarEvent[];
  kindColor?: string;
}) {
  // The bar is split into one segment per color: source app and media types.
  const typeColors = [
    ...new Set(
      events
        .map((event) => mediaTypeDefs[event.metadata.type as keyof typeof mediaTypeDefs]?.color)
        .filter(Boolean),
    ),
  ];
  const colors = [...(kindColor ? [kindColor] : []), ...typeColors];
  if (colors.length === 0) return null;

  return (
    <Flex w="70%" h={4} mx="auto" style={{ borderRadius: 999, overflow: 'hidden' }}>
      {colors.map((color: string) => (
        <Box key={color} bg={color} flex={1} />
      ))}
    </Flex>
  );
}
