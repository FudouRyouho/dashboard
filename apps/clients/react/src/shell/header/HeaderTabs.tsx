import { Tabs, type MantineColor } from '@mantine/core';
import classes from './header.module.css';
import { IconHome, IconSettings } from '@tabler/icons-react';
import type { ReactNode } from 'react';

interface TabProps {
  label: string;
  icon: ReactNode;
  color: MantineColor;
}

export type View = 'Dashboard' | 'Settings';

interface TabEntry extends TabProps {
  label: View;
}

const tabs: TabEntry[] = [
  { label: 'Dashboard', icon: <IconHome />, color: 'blue' },
  { label: 'Settings', icon: <IconSettings />, color: 'teal' },
];

export function HeaderTabs({
  view,
  onViewChange,
}: {
  view: View;
  onViewChange: (view: View) => void;
}) {
  const items = tabs.map(({ label, icon, color }) => (
    <Tabs.Tab
      value={label}
      key={label}
      color={color}
      leftSection={icon}
      rightSection={label}
    ></Tabs.Tab>
  ));

  return (
    <Tabs
      value={view}
      onChange={(value) => value && onViewChange(value as View)}
      variant="default"
      classNames={{
        root: classes.tabs,
        list: classes.tabsList,
        tab: classes.tab,
      }}
    >
      <Tabs.List>{items}</Tabs.List>
    </Tabs>
  );
}
