import { Flex } from '@mantine/core';
import classes from './header.module.css';
import { HeaderTabs, type View } from './HeaderTabs';
import ThemeChange from './theme-change/theme-change';

export function Header({
  view,
  onViewChange,
}: {
  view: View;
  onViewChange: (view: View) => void;
}) {
  return (
    <div className={classes.header}>
      <Flex justify="space-between" align="center" mx={24} pt={6}>
        <HeaderTabs view={view} onViewChange={onViewChange} />
        <ThemeChange />
      </Flex>
    </div>
  );
}
