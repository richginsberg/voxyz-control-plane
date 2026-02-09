import { query } from './db';

export enum EventType {
  PROPOSAL_CREATED = 'proposal_created',
  PROPOSAL_APPROVED = 'proposal_approved',
  PROPOSAL_REJECTED = 'proposal_rejected',
  PROPOSAL_STARTED = 'proposal_started',
  MISSION_CREATED = 'mission_created',
  MISSION_STARTED = 'mission_started',
  MISSION_COMPLETED = 'mission_completed',
  MISSION_FAILED = 'mission_failed',
  STEP_QUEUED = 'step_queued',
  STEP_CLAIMED = 'step_claimed',
  STEP_COMPLETED = 'step_completed',
  STEP_FAILED = 'step_failed',
  TRIGGER_FIRED = 'trigger_fired',
  INSIGHT_PROMOTED = 'insight_promoted',
  WORKER_REGISTERED = 'worker_registered',
  WORKER_HEARTBEAT = 'worker_heartbeat',
}

export interface EventPayload {
  [key: string]: any;
}

export interface Event {
  id: string;
  event_type: EventType;
  payload: EventPayload;
  created_at: Date;
}

/**
 * Emit an event and store it in the database
 */
export async function emitEvent(
  eventType: EventType,
  payload: EventPayload,
  transactionClient?: { query: typeof query }
): Promise<Event> {
  const id = crypto.randomUUID();

  const queryFn = transactionClient?.query ?? query;
  const rows = await queryFn(
    `INSERT INTO events (id, event_type, payload)
     VALUES ($1, $2, $3)
     RETURNING *`,
    [id, eventType, JSON.stringify(payload)]
  );

  const event = rows[0] as Event;

  console.log('Event emitted:', {
    id: event.id,
    event_type: event.event_type,
    payload: event.payload,
  });

  return event;
}

/**
 * Query events by type
 */
export async function getEventsByType(
  eventType: EventType,
  limit: number = 100,
  offset: number = 0
): Promise<Event[]> {
  return query<Event>(
    `SELECT * FROM events
     WHERE event_type = $1
     ORDER BY created_at DESC
     LIMIT $2 OFFSET $3`,
    [eventType, limit, offset]
  );
}

/**
 * Query events for a specific entity
 */
export async function getEventsByEntity(
  entityType: 'proposal' | 'mission' | 'step' | 'worker',
  entityId: string,
  limit: number = 100
): Promise<Event[]> {
  return query<Event>(
    `SELECT * FROM events
     WHERE payload->>'${entityType}_id' = $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [entityId, limit]
  );
}

/**
 * Get recent events across all types
 */
export async function getRecentEvents(
  limit: number = 100,
  offset: number = 0
): Promise<Event[]> {
  return query<Event>(
    `SELECT * FROM events
     ORDER BY created_at DESC
     LIMIT $1 OFFSET $2`,
    [limit, offset]
  );
}
