import { useState } from 'react';
import { AppShell } from '@mantine/core';
import { Header } from './shell/header/Header';
import type { View } from './shell/header/HeaderTabs';
import { MainBody } from './shell/MainBody';

function App() {
  const [view, setView] = useState<View>('Dashboard');

  return (
    <div style={{ height: '100dvh', display: 'flex', flexDirection: 'column' }}>
      <AppShell header={{ height: 40 }} padding="sm" style={{ flex: 1, minHeight: 0 }}
        styles={{ main: { height: '100dvh', minHeight: 0 } }}>
        <AppShell.Header>
          <Header view={view} onViewChange={setView} />
        </AppShell.Header>
        <AppShell.Main>
          <MainBody view={view} />
        </AppShell.Main>
      </AppShell>
    </div>
  );
}

export default App;