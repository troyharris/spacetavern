import {
  actResponse,
  advanceResponse,
  beatPollResponse,
  getGameResponse,
  journalDayResponse,
  listGamesResponse,
  newGameResponse,
  personnelResponse,
  okResponse,
  setupResponse,
  type ActResponse,
  type AdvanceResponse,
  type BeatPollResponse,
  type GetGameResponse,
  type JournalDayResponse,
  type ListGamesResponse,
  type NewGameResponse,
  type OkResponse,
  type PersonnelResponse,
  type SetupResponse,
} from '../shared/api';

// ui/ imports src/shared only — no game rules duplicated client-side (docs/11). Every response
// is re-validated with the same zod schemas the server used, so the boundary is checked twice.

interface Schema<T> {
  parse: (value: unknown) => T;
}

async function extractError(res: Response): Promise<string> {
  try {
    const body: unknown = await res.json();
    if (
      body &&
      typeof body === 'object' &&
      'error' in body &&
      typeof (body as { error: unknown }).error === 'string'
    ) {
      return (body as { error: string }).error;
    }
  } catch {
    // fall through
  }
  return `request failed: ${res.status}`;
}

async function getJson<T>(url: string, schema: Schema<T>): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(await extractError(res));
  return schema.parse(await res.json());
}

async function postJson<T>(url: string, body: unknown, schema: Schema<T>): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await extractError(res));
  return schema.parse(await res.json());
}

async function putJson<T>(url: string, body: unknown, schema: Schema<T>): Promise<T> {
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await extractError(res));
  return schema.parse(await res.json());
}

export function listGames(): Promise<ListGamesResponse> {
  return getJson('/api/games', listGamesResponse);
}

export function createGame(input: {
  gameName?: string;
  playerName: string;
  backstory: string;
}): Promise<NewGameResponse> {
  return postJson('/api/games', input, newGameResponse);
}

export function getGame(id: number): Promise<GetGameResponse> {
  return getJson(`/api/games/${id}`, getGameResponse);
}

export function advanceGame(id: number): Promise<AdvanceResponse> {
  return postJson(`/api/games/${id}/advance`, {}, advanceResponse);
}

export function pollBeat(id: number): Promise<BeatPollResponse> {
  return getJson(`/api/games/${id}/beat`, beatPollResponse);
}

export function respondToBeat(id: number, text: string): Promise<OkResponse> {
  return postJson(`/api/games/${id}/respond`, { text }, okResponse);
}

export function actUnprompted(id: number, text: string): Promise<ActResponse> {
  return postJson(`/api/games/${id}/act`, { text }, actResponse);
}

export function withdrawAction(id: number): Promise<OkResponse> {
  return postJson(`/api/games/${id}/withdraw`, {}, okResponse);
}

export function retryBeat(id: number): Promise<OkResponse> {
  return postJson(`/api/games/${id}/retry-beat`, {}, okResponse);
}

export function passBeat(id: number): Promise<OkResponse> {
  return postJson(`/api/games/${id}/pass`, {}, okResponse);
}

export function closeDay(id: number): Promise<OkResponse> {
  return postJson(`/api/games/${id}/close-day`, {}, okResponse);
}

export function openDay(id: number): Promise<OkResponse> {
  return postJson(`/api/games/${id}/open-day`, {}, okResponse);
}

export function saveManagementPlan(
  id: number,
  items: { itemKey: string; price: number; restockQuantity: number }[],
): Promise<OkResponse> {
  return putJson(`/api/games/${id}/management`, { items }, okResponse);
}

export function getSetup(id: number): Promise<SetupResponse> {
  return getJson(`/api/games/${id}/setup`, setupResponse);
}

export function retrySetup(id: number): Promise<OkResponse> {
  return postJson(`/api/games/${id}/setup/retry`, {}, okResponse);
}

export function getPersonnel(id: number): Promise<PersonnelResponse> {
  return getJson(`/api/games/${id}/personnel`, personnelResponse);
}

export function getJournalDay(id: number, day: number): Promise<JournalDayResponse> {
  return getJson(`/api/games/${id}/journal?day=${day}`, journalDayResponse);
}
