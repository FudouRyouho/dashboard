import type { ReactNode } from 'react';
import { Group } from '@mantine/core';

import classes from './section-bar.module.css';

interface SectionBarProps {
  /** Herramientas: sólo glyphos con tooltip. Sin texto, cero etiquetas. */
  tools?: ReactNode;
  /** Resumen de estado y/o actividad del sujeto. Único lugar donde va un número. */
  status?: ReactNode;
}

/**
 * Franja única de chrome de la card: primero `tools`, después `status`, en la misma fila.
 */
export function SectionBar({ tools, status }: SectionBarProps) {
  if (!tools && !status) return null;

  return (
    <Group className={classes.bar} gap={8} px={8} py={4} wrap="nowrap" style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}>
      {tools}
      {status}
    </Group>
  );
}
