// Zod schemas for raw start.gg responses (edge validation). Lenient on nullability,
// strict on the fields we actually read. Unknown extra fields are stripped.
import { z } from 'zod';

const id = z.union([z.string(), z.number()]).transform((v) => String(v));
const nid = id.nullable().optional();
const n = z.number().nullable().optional();
const s = z.string().nullable().optional();
const image = z.object({ url: s, type: s });

export const RawTournament = z.object({
  tournament: z
    .object({
      id,
      name: z.string(),
      slug: z.string(),
      startAt: n,
      endAt: n,
      timezone: s,
      numAttendees: n,
      city: s,
      addrState: s,
      images: z.array(image).nullable().optional(),
      streams: z.array(z.object({ id: nid, streamName: s, streamSource: s, isOnline: z.boolean().nullable().optional() }).nullable()).nullable().optional(),
      events: z
        .array(
          z.object({
            id,
            name: z.string(),
            slug: s,
            state: s,
            numEntrants: n,
            startAt: n,
            videogame: z.object({ id }).nullable().optional(),
            phases: z
              .array(
                z.object({
                  id,
                  name: z.string(),
                  bracketType: s,
                  state: s,
                  phaseOrder: n,
                  groupCount: n,
                  phaseGroups: z
                    .object({ nodes: z.array(z.object({ id, displayIdentifier: s, bracketType: s, state: n.or(s) })).nullable().optional() })
                    .nullable()
                    .optional(),
                }),
              )
              .nullable()
              .optional(),
          }),
        )
        .nullable()
        .optional(),
    })
    .nullable(),
});
export type RawTournament = z.infer<typeof RawTournament>;

const pageInfo = z.object({ total: n, totalPages: n }).nullable().optional();

export const RawEntrants = z.object({
  event: z
    .object({
      id,
      entrants: z.object({
        pageInfo,
        nodes: z.array(
          z.object({
            id,
            name: z.string().nullable().optional(),
            initialSeedNum: n,
            isDisqualified: z.boolean().nullable().optional(),
            standing: z.object({ placement: n }).nullable().optional(),
            participants: z
              .array(
                z.object({
                  id: nid,
                  prefix: s,
                  gamerTag: s,
                  player: z.object({ id, gamerTag: s, prefix: s }).nullable().optional(),
                  user: z
                    .object({
                      id,
                      slug: s,
                      location: z.object({ city: s, state: s, country: s }).nullable().optional(),
                      images: z.array(image).nullable().optional(),
                      authorizations: z.array(z.object({ type: s, externalUsername: s }).nullable()).nullable().optional(),
                    })
                    .nullable()
                    .optional(),
                }),
              )
              .nullable()
              .optional(),
          }),
        ),
      }),
    })
    .nullable(),
});
export type RawEntrants = z.infer<typeof RawEntrants>;

export const RawSet = z.object({
  id,
  state: n,
  round: n,
  fullRoundText: s,
  identifier: s,
  displayScore: s,
  winnerId: nid,
  totalGames: n,
  startAt: n,
  startedAt: n,
  completedAt: n,
  updatedAt: n,
  lPlacement: n,
  wPlacement: n,
  hasPlaceholder: z.boolean().nullable().optional(),
  phaseGroup: z.object({ id }).nullable().optional(),
  stream: z.object({ streamName: s, streamSource: s }).nullable().optional(),
  station: z.object({ number: n }).nullable().optional(),
  slots: z
    .array(
      z.object({
        id: nid,
        slotIndex: n,
        prereqId: nid,
        prereqType: s,
        prereqPlacement: n,
        entrant: z.object({ id }).nullable().optional(),
        standing: z
          .object({ placement: n, stats: z.object({ score: z.object({ value: n }).nullable().optional() }).nullable().optional() })
          .nullable()
          .optional(),
      }),
    )
    .nullable()
    .optional(),
  games: z
    .array(
      z.object({
        orderNum: n,
        winnerId: nid,
        stage: z.object({ name: s }).nullable().optional(),
        selections: z
          .array(z.object({ entrant: z.object({ id }).nullable().optional(), character: z.object({ id: z.number() }).nullable().optional() }))
          .nullable()
          .optional(),
      }),
    )
    .nullable()
    .optional(),
});
export type RawSet = z.infer<typeof RawSet>;

export const RawSets = z.object({
  event: z
    .object({
      id,
      state: s,
      sets: z.object({ pageInfo, nodes: z.array(RawSet).nullable() }),
    })
    .nullable(),
});
export type RawSets = z.infer<typeof RawSets>;

export const RawSetPrereqs = z.object({
  event: z
    .object({
      id,
      sets: z.object({
        pageInfo,
        nodes: z
          .array(z.object({ id, slots: z.array(z.object({ slotIndex: n, prereqId: nid, prereqType: s, prereqPlacement: n })).nullable().optional() }))
          .nullable(),
      }),
    })
    .nullable(),
});
export type RawSetPrereqs = z.infer<typeof RawSetPrereqs>;

export const RawStreamQueue =z.object({
  tournament: z
    .object({
      id,
      streamQueue: z
        .array(z.object({ id: nid, stream: z.object({ id: nid, streamName: s, streamSource: s }).nullable().optional(), sets: z.array(z.object({ id })).nullable().optional() }))
        .nullable()
        .optional(),
    })
    .nullable(),
});
export type RawStreamQueue = z.infer<typeof RawStreamQueue>;

export const RawCharacters = z.object({
  videogame: z
    .object({ id, characters: z.array(z.object({ id: z.number(), name: z.string(), images: z.array(image).nullable().optional() })).nullable() })
    .nullable(),
});

const h2hSlot = z.object({
  entrant: z.object({ id, participants: z.array(z.object({ player: z.object({ id }).nullable().optional() })).nullable().optional() }).nullable().optional(),
  standing: z.object({ stats: z.object({ score: z.object({ value: n }).nullable().optional() }).nullable().optional() }).nullable().optional(),
});

export const RawPlayerSets = z.object({
  player: z
    .object({
      id,
      sets: z
        .object({
          pageInfo,
          nodes: z
            .array(
              z.object({
                id,
                completedAt: n,
                displayScore: s,
                winnerId: nid,
                fullRoundText: s,
                event: z
                  .object({
                    id,
                    name: s,
                    startAt: n,
                    isOnline: z.boolean().nullable().optional(),
                    videogame: z.object({ id }).nullable().optional(),
                    tournament: z.object({ name: s, slug: s }).nullable().optional(),
                  })
                  .nullable()
                  .optional(),
                slots: z.array(h2hSlot).nullable().optional(),
              }),
            )
            .nullable(),
        })
        .nullable(),
    })
    .nullable(),
});
export type RawPlayerSets = z.infer<typeof RawPlayerSets>;
