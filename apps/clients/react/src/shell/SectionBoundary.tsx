import { Component, type ReactNode } from 'react';
import { Center, Text } from '@mantine/core';

interface SectionBoundaryProps {
  /** A new value gives a failed block another chance to render. */
  resetKey: unknown;
  children: ReactNode;
}

/** Keeps one block that fails to render from blanking the whole page. */
export class SectionBoundary extends Component<SectionBoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(previous: SectionBoundaryProps) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) {
      this.setState({ failed: false });
    }
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Center h="100%" mih={80}>
        <Text size="sm" c="red" role="alert">
          This block could not be displayed.
        </Text>
      </Center>
    );
  }
}
