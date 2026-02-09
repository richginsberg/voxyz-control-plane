import { query, queryOne, getClient } from './db';
import { emitEvent, EventType } from './events';

export interface Trigger {
  id: string;
  name: string;
  trigger_type: 'insight' | 'metric' | 'scheduled' | 'manual';
  condition: any; // JSON condition object
  action: any; // JSON action object (create proposal, etc.)
  cooldown_seconds: number;
  enabled: boolean;
  created_at: Date;
}

export interface TriggerEvaluation {
  trigger_id: string;
  fired: boolean;
  reason?: string;
  cooldown_remaining_seconds?: number;
}

/**
 * Get all enabled triggers
 */
async function getEnabledTriggers(): Promise<Trigger[]> {
  return query<Trigger>(
    `SELECT * FROM triggers
     WHERE enabled = true
     ORDER BY created_at ASC`
  );
}

/**
 * Check if a trigger is on cooldown
 */
async function isTriggerOnCooldown(triggerId: string, cooldownSeconds: number): Promise<boolean> {
  const lastFired = await queryOne<{ last_fired_at: Date }>(
    `SELECT last_fired_at
     FROM trigger_state
     WHERE trigger_id = $1`,
    [triggerId]
  );

  if (!lastFired?.last_fired_at) return false;

  const cooldownEnd = new Date(lastFired.last_fired_at.getTime() + cooldownSeconds * 1000);
  return new Date() < cooldownEnd;
}

/**
 * Get remaining cooldown seconds for a trigger
 */
async function getCooldownRemainingSeconds(
  triggerId: string,
  cooldownSeconds: number
): Promise<number> {
  const lastFired = await queryOne<{ last_fired_at: Date }>(
    `SELECT last_fired_at
     FROM trigger_state
     WHERE trigger_id = $1`,
    [triggerId]
  );

  if (!lastFired?.last_fired_at) return 0;

  const cooldownEnd = new Date(lastFired.last_fired_at.getTime() + cooldownSeconds * 1000);
  const now = new Date();
  return now < cooldownEnd ? Math.floor((cooldownEnd.getTime() - now.getTime()) / 1000) : 0;
}

/**
 * Update trigger state when fired
 */
async function markTriggerFired(triggerId: string): Promise<void> {
  await query(
    `INSERT INTO trigger_state (trigger_id, last_fired_at, fire_count)
     VALUES ($1, NOW(), 1)
     ON CONFLICT (trigger_id) DO UPDATE
       SET last_fired_at = NOW(),
           fire_count = trigger_state.fire_count + 1`,
    [triggerId]
  );
}

/**
 * Evaluate a single trigger's condition
 */
async function evaluateTriggerCondition(trigger: Trigger): Promise<boolean> {
  const { trigger_type, condition } = trigger;

  switch (trigger_type) {
    case 'insight':
      // Check if there's an insight matching the condition
      return evaluateInsightTrigger(condition);

    case 'metric':
      // Check if metric threshold is met
      return evaluateMetricTrigger(condition);

    case 'scheduled':
      // Check if scheduled time has arrived
      return evaluateScheduledTrigger(condition);

    case 'manual':
      // Manual triggers are always "ready" but don't auto-fire
      return false;

    default:
      return false;
  }
}

/**
 * Evaluate insight-based trigger
 */
async function evaluateInsightTrigger(condition: any): Promise<boolean> {
  const { insight_type, min_confidence, time_window_hours } = condition;

  const result = await queryOne<{ count: number }>(
    `SELECT COUNT(*) as count
     FROM insights
     WHERE insight_type = $1
       AND confidence >= $2
       AND created_at > NOW() - INTERVAL '1 hour' * $3
       AND promoted = false`,
    [insight_type, min_confidence || 0.7, time_window_hours || 24]
  );

  return (result?.count || 0) > 0;
}

/**
 * Evaluate metric-based trigger
 */
async function evaluateMetricTrigger(condition: any): Promise<boolean> {
  const { metric_name, operator, threshold } = condition;

  const value = await queryOne<{ value: number }>(
    `SELECT value
     FROM metrics
     WHERE name = $1
     ORDER BY recorded_at DESC
     LIMIT 1`,
    [metric_name]
  );

  if (!value) return false;

  switch (operator) {
    case 'gt':
      return value.value > threshold;
    case 'gte':
      return value.value >= threshold;
    case 'lt':
      return value.value < threshold;
    case 'lte':
      return value.value <= threshold;
    case 'eq':
      return value.value === threshold;
    default:
      return false;
  }
}

/**
 * Evaluate scheduled trigger
 */
async function evaluateScheduledTrigger(condition: any): Promise<boolean> {
  const { cron_expression, next_run_at } = condition;

  if (next_run_at) {
    const nextRun = new Date(next_run_at);
    return new Date() >= nextRun;
  }

  // For cron expressions, we'd need a cron library
  // For now, return false - implementation would use node-cron
  return false;
}

/**
 * Execute trigger action
 */
async function executeTriggerAction(trigger: Trigger): Promise<void> {
  const { action, id: triggerId } = trigger;

  if (action.type === 'create_proposal') {
    // Create a proposal from the trigger
    const proposalId = crypto.randomUUID();

    await query(
      `INSERT INTO proposals (id, title, description, auto_approve, created_by, status, trigger_id)
       VALUES ($1, $2, $3, $4, $5, 'pending', $6)`,
      [
        proposalId,
        action.title,
        action.description,
        action.auto_approve || false,
        'system',
        triggerId,
      ]
    );

    await emitEvent(EventType.TRIGGER_FIRED, {
      trigger_id: triggerId,
      proposal_id: proposalId,
      action: 'create_proposal',
    });
  } else if (action.type === 'create_mission') {
    // Create a mission directly
    const missionId = crypto.randomUUID();

    await query(
      `INSERT INTO missions (id, title, description, status, created_by, trigger_id)
       VALUES ($1, $2, $3, 'pending', 'system', $4)`,
      [missionId, action.title, action.description, triggerId]
    );

    await emitEvent(EventType.TRIGGER_FIRED, {
      trigger_id: triggerId,
      mission_id: missionId,
      action: 'create_mission',
    });
  }
}

/**
 * Main evaluation function - check all triggers and fire those whose conditions are met
 */
export async function evaluateTriggers(): Promise<TriggerEvaluation[]> {
  console.log('Starting trigger evaluation...');

  const triggers = await getEnabledTriggers();
  const results: TriggerEvaluation[] = [];

  for (const trigger of triggers) {
    // Skip manual triggers
    if (trigger.trigger_type === 'manual') {
      results.push({
        trigger_id: trigger.id,
        fired: false,
        reason: 'Manual trigger - not auto-evaluated',
      });
      continue;
    }

    // Check cooldown
    const isOnCooldown = await isTriggerOnCooldown(trigger.id, trigger.cooldown_seconds);

    if (isOnCooldown) {
      const remaining = await getCooldownRemainingSeconds(trigger.id, trigger.cooldown_seconds);
      results.push({
        trigger_id: trigger.id,
        fired: false,
        reason: 'On cooldown',
        cooldown_remaining_seconds: remaining,
      });
      continue;
    }

    // Evaluate condition
    const conditionMet = await evaluateTriggerCondition(trigger);

    if (conditionMet) {
      // Fire the trigger
      await executeTriggerAction(trigger);
      await markTriggerFired(trigger.id);

      results.push({
        trigger_id: trigger.id,
        fired: true,
        reason: 'Condition met',
      });
    } else {
      results.push({
        trigger_id: trigger.id,
        fired: false,
        reason: 'Condition not met',
      });
    }
  }

  const firedCount = results.filter((r) => r.fired).length;
  console.log(`Trigger evaluation complete: ${firedCount}/${triggers.length} fired`);

  return results;
}
