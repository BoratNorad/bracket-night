// All start.gg GraphQL documents live here so `npm run validate:queries`
// can check every one of them against the live schema.
// Field names were taken from introspection (see scripts/validate-queries.ts).

export const MELEE_VIDEOGAME_ID = 1;

export const TOURNAMENT_QUERY = /* GraphQL */ `
  query Tournament($slug: String!) {
    tournament(slug: $slug) {
      id
      name
      slug
      startAt
      endAt
      timezone
      numAttendees
      city
      addrState
      images { url type }
      streams { id streamName streamSource isOnline }
      events(filter: { videogameId: [1] }) {
        id
        name
        slug
        state
        numEntrants
        startAt
        videogame { id }
        phases {
          id
          name
          bracketType
          state
          phaseOrder
          groupCount
          phaseGroups(query: { page: 1, perPage: 64 }) {
            nodes { id displayIdentifier bracketType state }
          }
        }
      }
    }
  }
`;

export const ENTRANTS_QUERY = /* GraphQL */ `
  query Entrants($eventId: ID!, $page: Int!, $perPage: Int!) {
    event(id: $eventId) {
      id
      entrants(query: { page: $page, perPage: $perPage }) {
        pageInfo { total totalPages }
        nodes {
          id
          name
          initialSeedNum
          isDisqualified
          standing { placement }
          participants {
            id
            prefix
            gamerTag
            player { id gamerTag prefix }
            user {
              id
              slug
              location { city state country }
              images { url type }
              authorizations(types: [TWITCH, TWITTER]) { type externalUsername }
            }
          }
        }
      }
    }
  }
`;
// Object estimate per entrant: entrant 1 + standing 1 + participant 1 + player 1 + user 1
// + location 1 + images ~2 + authorizations ~2 = ~10  → perPage 50 stays well under 1000.
export const ENTRANTS_PER_PAGE = 50;

export const SETS_QUERY = /* GraphQL */ `
  query EventSets($eventId: ID!, $page: Int!, $perPage: Int!, $updatedAfter: Timestamp) {
    event(id: $eventId) {
      id
      state
      sets(page: $page, perPage: $perPage, sortType: STANDARD, filters: { updatedAfter: $updatedAfter }) {
        pageInfo { total totalPages }
        nodes {
          id
          state
          round
          fullRoundText
          identifier
          displayScore
          winnerId
          totalGames
          startAt
          startedAt
          completedAt
          updatedAt
          lPlacement
          wPlacement
          hasPlaceholder
          phaseGroup { id }
          stream { streamName streamSource }
          station { number }
          slots {
            id
            slotIndex
            prereqId
            prereqType
            prereqPlacement
            entrant { id }
            standing { placement stats { score { value } } }
          }
          games {
            orderNum
            winnerId
            stage { name }
            selections { entrant { id } character { id } }
          }
        }
      }
    }
  }
`;
// Object estimate per set: set 1 + phaseGroup 1 + stream 1 + station 1
// + slots 2×(slot, entrant, standing, stats, score = 5) = 10
// + games ≤5×(game 1 + stage 1 + selections 2×(sel, entrant, character = 3)) = 40  → ~55.
// 15 per page ≈ 825 objects, under the 1000-object cap.
export const SETS_PER_PAGE = 15;

// start.gg hides "bye" sets by default, but visible sets can still list them as prereqs
// (e.g. Losers Round 1 in small brackets is fed through hidden bye sets). This lightweight
// query includes byes so we can see through them to the real feeder set.
export const SET_PREREQS_WITH_BYES_QUERY = /* GraphQL */ `
  query SetPrereqsWithByes($eventId: ID!, $page: Int!, $perPage: Int!) {
    event(id: $eventId) {
      id
      sets(page: $page, perPage: $perPage, sortType: STANDARD, filters: { showByes: true }) {
        pageInfo { total totalPages }
        nodes {
          id
          slots { slotIndex prereqId prereqType prereqPlacement }
        }
      }
    }
  }
`;
// set 1 + slots 2 = 3 objects per set
export const SET_PREREQS_PER_PAGE = 100;

export const STREAM_QUEUE_QUERY =/* GraphQL */ `
  query StreamQueue($slug: String!) {
    tournament(slug: $slug) {
      id
      streamQueue {
        id
        stream { id streamName streamSource }
        sets { id }
      }
    }
  }
`;

export const CHARACTERS_QUERY = /* GraphQL */ `
  query Characters {
    videogame(id: 1) {
      id
      characters { id name images { url type } }
    }
  }
`;

// Head-to-head between two start.gg players (player ids, not user ids).
export const H2H_QUERY = /* GraphQL */ `
  query H2H($playerId: ID!, $opponentId: ID!, $page: Int!, $perPage: Int!) {
    player(id: $playerId) {
      id
      sets(page: $page, perPage: $perPage, opponentId: $opponentId) {
        pageInfo { total totalPages }
        nodes {
          id
          completedAt
          displayScore
          winnerId
          fullRoundText
          event { id name isOnline videogame { id } tournament { name slug } }
          slots {
            entrant { id participants { player { id } } }
            standing { stats { score { value } } }
          }
        }
      }
    }
  }
`;
// set 1 + event 1 + videogame 1 + tournament 1 + slots 2×(slot, entrant, participant, player, standing, stats, score = 7) = 18
export const H2H_PER_PAGE = 40;

// Recent history used to build our own local Glicko-2 ratings.
export const PLAYER_HISTORY_QUERY = /* GraphQL */ `
  query PlayerHistory($playerId: ID!, $page: Int!, $perPage: Int!) {
    player(id: $playerId) {
      id
      sets(page: $page, perPage: $perPage) {
        pageInfo { total totalPages }
        nodes {
          id
          completedAt
          winnerId
          event { id startAt isOnline videogame { id } }
          slots {
            entrant { id participants { player { id gamerTag } } }
            standing { stats { score { value } } }
          }
        }
      }
    }
  }
`;
export const HISTORY_PER_PAGE = 40;
export const HISTORY_MAX_PAGES = 4; // ≈ last 160 sets per player

export const ALL_QUERIES: Record<string, string> = {
  TOURNAMENT_QUERY,
  ENTRANTS_QUERY,
  SETS_QUERY,
  SET_PREREQS_WITH_BYES_QUERY,
  STREAM_QUEUE_QUERY,
  CHARACTERS_QUERY,
  H2H_QUERY,
  PLAYER_HISTORY_QUERY,
};
