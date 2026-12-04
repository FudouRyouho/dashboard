import { z } from 'zod';
import { withResultStatus, type ResultStatus } from './result';
import { integrationPublicSchema } from './integrations';

const mediaReleaseMovieSchema = z.object({
  type: z.literal('movie'),
  id: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  releaseDate: z.string().datetime({ offset: true }).nullable(),
  runtimeMs: z.number().nullable(),
  studio: z.string().nullable(),
  rating: z.number().nullable(),
  genres: z.array(z.string()),
  imageUrls: z.object({
    poster: z.string().url().nullable(),
    backdrop: z.string().url().nullable(),
  }),
  href: z.string().url(),
});

const mediaReleaseEpisodeSchema = z.object({
  type: z.literal('episode'),
  id: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  releaseDate: z.string().datetime({ offset: true }).nullable(),
  seriesTitle: z.string().optional(),
  seriesId: z.string().optional(),
  seasonNumber: z.number().optional(),
  episodeNumber: z.number().optional(),
  runtimeMs: z.number().nullable(),
  genres: z.array(z.string()).default([]),
  imageUrls: z.object({
    poster: z.string().url().nullable(),
    backdrop: z.string().url().nullable(),
  }),
  href: z.string().url(),
});

const mediaReleaseSeriesSchema = z.object({
  type: z.literal('series'),
  id: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  releaseDate: z.string().datetime({ offset: true }).nullable(),
  firstAired: z.string().datetime({ offset: true }).nullable(),
  childCount: z.number().nullable(),
  // NOTE: removed `status: z.string().nullable()` to avoid collision with
  // `withResultStatus` which adds `status: resultStatusSchema` to the group.
  // Series status (continuing/ended/etc.) is not surfaced by the API yet.
  studio: z.string().nullable(),
  rating: z.number().nullable(),
  genres: z.array(z.string()).default([]),
  imageUrls: z.object({
    poster: z.string().url().nullable(),
    backdrop: z.string().url().nullable(),
  }),
  href: z.string().url(),
});

// Main discriminated union
export const mediaReleaseSchema = z.discriminatedUnion('type', [
  mediaReleaseMovieSchema,
  mediaReleaseEpisodeSchema,
  mediaReleaseSeriesSchema,
]);

export const mediaReleasesResponseSchema = z.array(mediaReleaseSchema);

export type MediaReleaseEvent = z.infer<typeof mediaReleaseSchema>;
export type MediaReleasesResponse = z.infer<typeof mediaReleasesResponseSchema>;

/**
 * Un grupo de `mediaReleases.getLatest`: la integración pública, su snapshot `status` y
 * su payload. El cliente tipa contra este schema (la API estructura; el cliente consume).
 */
export const mediaReleasesResultSchema = withResultStatus(
  z.object({
    integration: integrationPublicSchema,
    releases: mediaReleasesResponseSchema,
  }),
);

export const mediaReleasesResultArraySchema = z.array(mediaReleasesResultSchema);

/**
 * Tipado explícito para evitar que Zod infiera `unknown` en el campo `status`.
 * `z.infer` no propaga correctamente el tipo extendido en algunas versiones.
 */
export interface MediaReleasesResult {
  integration: z.infer<typeof integrationPublicSchema>;
  releases: z.infer<typeof mediaReleasesResponseSchema>;
  status: ResultStatus;
}
