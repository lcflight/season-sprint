import type { BadgeSampleInfo } from '@season-sprint/shared'

/** What there is to say about a shared badge picture, for Badge Lab. */
export function badgeFacts(s: BadgeSampleInfo): [name: string, value: string][] {
  const sure = (name: string | null, score: number | null) => `${name}, ${score?.toFixed(2) ?? '?'}`
  return [
    ['Player said', s.userLabel ?? (s.kind === 'prompt' ? 'Skipped the question' : "Wasn't asked")],
    [
      'Tracker thinks',
      s.predictedMetal
        ? sure(s.predictedMetal, s.predictedScore) +
          (s.secondMetal ? ` (then ${sure(s.secondMetal, s.secondScore)})` : '')
        : "Doesn't know any yet",
    ],
    ['Tier digit', s.tierRead ? String(s.tierRead) : "Couldn't be read"],
    ['Score read', `${s.inRank.toLocaleString()} / ${s.required.toLocaleString()}`],
    ...(s.knownLabel ? [['Score says', s.knownLabel] as [string, string]] : []),
    ['Mode', s.mode === 'ranked' ? 'Ranked' : 'World Tour'],
    [
      'From',
      [s.user, new Date(s.createdAt).toLocaleString(), `${s.captureWidth}×${s.captureHeight}`]
        .filter(Boolean)
        .join(', '),
    ],
  ]
}
