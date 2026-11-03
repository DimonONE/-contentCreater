/**
 * Допустимые переходы стейт-машин (ТЗ 5). Используются функцией transition()
 * в packages/db для оптимистичной блокировки UPDATE … WHERE status = :from.
 */
import {
  ClipStatus,
  ClipVariantStatus,
  PublicationStatus,
  SourceStatus,
} from './enums.js';

export type TransitionMap<T extends string> = Record<T, readonly T[]>;

export const SOURCE_TRANSITIONS: TransitionMap<SourceStatus> = {
  [SourceStatus.DISCOVERED]: [SourceStatus.APPROVED, SourceStatus.REJECTED, SourceStatus.FAILED],
  [SourceStatus.APPROVED]: [SourceStatus.DOWNLOADING, SourceStatus.REJECTED, SourceStatus.FAILED],
  [SourceStatus.DOWNLOADING]: [SourceStatus.DOWNLOADED, SourceStatus.FAILED],
  [SourceStatus.DOWNLOADED]: [SourceStatus.TRANSCRIBING, SourceStatus.FAILED],
  [SourceStatus.TRANSCRIBING]: [SourceStatus.ANALYZING, SourceStatus.FAILED],
  [SourceStatus.ANALYZING]: [SourceStatus.CLIPS_PROPOSED, SourceStatus.FAILED],
  [SourceStatus.CLIPS_PROPOSED]: [SourceStatus.FAILED],
  [SourceStatus.REJECTED]: [SourceStatus.APPROVED],
  // Из FAILED — Retry на последний успешный шаг (вычисляется отдельно).
  [SourceStatus.FAILED]: [
    SourceStatus.APPROVED,
    SourceStatus.DOWNLOADING,
    SourceStatus.DOWNLOADED,
    SourceStatus.TRANSCRIBING,
    SourceStatus.ANALYZING,
  ],
};

export const CLIP_TRANSITIONS: TransitionMap<ClipStatus> = {
  [ClipStatus.PROPOSED]: [ClipStatus.APPROVED, ClipStatus.DISCARDED, ClipStatus.FAILED],
  [ClipStatus.APPROVED]: [ClipStatus.CUTTING, ClipStatus.DISCARDED, ClipStatus.FAILED],
  [ClipStatus.CUTTING]: [ClipStatus.DUBBING, ClipStatus.FAILED],
  [ClipStatus.DUBBING]: [ClipStatus.RENDERING, ClipStatus.FAILED],
  [ClipStatus.RENDERING]: [ClipStatus.READY, ClipStatus.FAILED],
  [ClipStatus.READY]: [ClipStatus.CUTTING, ClipStatus.FAILED], // rerender
  [ClipStatus.DISCARDED]: [ClipStatus.PROPOSED],
  [ClipStatus.FAILED]: [
    ClipStatus.APPROVED,
    ClipStatus.CUTTING,
    ClipStatus.DUBBING,
    ClipStatus.RENDERING,
  ],
};

export const CLIP_VARIANT_TRANSITIONS: TransitionMap<ClipVariantStatus> = {
  [ClipVariantStatus.PENDING]: [ClipVariantStatus.DUBBING, ClipVariantStatus.FAILED],
  [ClipVariantStatus.DUBBING]: [ClipVariantStatus.RENDERING, ClipVariantStatus.FAILED],
  [ClipVariantStatus.RENDERING]: [ClipVariantStatus.READY, ClipVariantStatus.FAILED],
  [ClipVariantStatus.READY]: [ClipVariantStatus.RENDERING, ClipVariantStatus.FAILED],
  [ClipVariantStatus.FAILED]: [
    ClipVariantStatus.DUBBING,
    ClipVariantStatus.RENDERING,
  ],
};

export const PUBLICATION_TRANSITIONS: TransitionMap<PublicationStatus> = {
  [PublicationStatus.DRAFT]: [PublicationStatus.SCHEDULED, PublicationStatus.CANCELLED],
  [PublicationStatus.SCHEDULED]: [
    PublicationStatus.QUEUED,
    PublicationStatus.DRAFT,
    PublicationStatus.CANCELLED,
  ],
  [PublicationStatus.QUEUED]: [PublicationStatus.UPLOADING, PublicationStatus.FAILED],
  [PublicationStatus.UPLOADING]: [PublicationStatus.PROCESSING, PublicationStatus.FAILED],
  [PublicationStatus.PROCESSING]: [PublicationStatus.PUBLISHED, PublicationStatus.FAILED],
  [PublicationStatus.PUBLISHED]: [],
  [PublicationStatus.CANCELLED]: [PublicationStatus.SCHEDULED],
  [PublicationStatus.FAILED]: [PublicationStatus.SCHEDULED, PublicationStatus.QUEUED],
};

export function canTransition<T extends string>(
  map: TransitionMap<T>,
  from: T,
  to: T,
): boolean {
  return map[from]?.includes(to) ?? false;
}
