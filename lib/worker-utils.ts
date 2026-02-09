import { query, queryOne, getClient } from './db';

export interface StaleStep {
  id: string;
  mission_id: string;
  step_kind: string;
  status: string;
  reserved_by: string;
  reserved_at: Date;
  running_duration_seconds: number;
}

export interface StaleStepRecoveryResult {
  steps_recovered: number;
  steps_details: StaleStep[];
}

const STALE_THRESHOLD_SECONDS = 30 * 60; // 30 minutes

/**
 * Find steps that are running but haven't been updated for too long
 */
async function findStaleSteps(thresholdSeconds: number = STALE_THRESHOLD_SECONDS): Promise<StaleStep[]> {
  return query<StaleStep>(
    `SELECT
       s.id,
       s.mission_id,
       s.step_kind,
       s.status,
       s.reserved_by,
       s.reserved_at,
       EXTRACT(EPOCH FROM (NOW() - s.reserved_at)) as running_duration_seconds
     FROM steps s
     WHERE s.status = 'running'
       AND s.reserved_at < NOW() - INTERVAL '1 second' * $1
     ORDER BY s.reserved_at ASC`,
    [thresholdSeconds]
  );
}

/**
 * Recover a single stale step by resetting it to queued state
 */
async function recoverStaleStep(stepId: string, reason: string): Promise<void> {
  const client = await getClient();

  try {
    await client.query('BEGIN');

    // Get the current step state
    const step = await client.queryOne(
      `SELECT * FROM steps WHERE id = $1`,
      [stepId]
    );

    if (!step) {
      throw new Error(`Step not found: ${stepId}`);
    }

    // Only recover if still in running state (avoid race conditions)
    if (step.status !== 'running') {
      await client.query('ROLLBACK');
      console.log(`Step ${stepId} already recovered (status: ${step.status})`);
      return;
    }

    // Reset to queued state
    await client.query(
      `UPDATE steps
       SET status = 'queued',
           reserved_by = NULL,
           reserved_at = NULL,
           started_at = NULL,
           completed_at = NULL,
           error_message = $1,
           retry_count = retry_count + 1,
           last_updated_at = NOW()
       WHERE id = $2`,
      [reason, stepId]
    );

    // Add a comment about the recovery
    const commentId = crypto.randomUUID();
    await client.query(
      `INSERT INTO comments (id, target_type, target_id, content, author, created_at)
       VALUES ($1, $2, $3, $4, $5, NOW())`,
      [
        commentId,
        'step',
        stepId,
        `Step automatically recovered: ${reason}`,
        'system',
      ]
    );

    await client.query('COMMIT');

    console.log(`Recovered stale step ${stepId}: ${reason}`);
  } catch (error) {
    await client.query('ROLLBACK');
    console.error(`Failed to recover step ${stepId}:`, error);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Main recovery function - find and recover all stale steps
 */
export async function recoverStaleSteps(
  thresholdSeconds: number = STALE_THRESHOLD_SECONDS
): Promise<StaleStepRecoveryResult> {
  console.log(`Checking for stale steps (threshold: ${thresholdSeconds}s)...`);

  const staleSteps = await findStaleSteps(thresholdSeconds);

  if (staleSteps.length === 0) {
    console.log('No stale steps found');
    return {
      steps_recovered: 0,
      steps_details: [],
    };
  }

  console.log(`Found ${staleSteps.length} stale steps`);

  for (const step of staleSteps) {
    const reason = `Stale: running for ${Math.floor(step.running_duration_seconds / 60)} minutes without update`;
    await recoverStaleStep(step.id, reason);
  }

  return {
    steps_recovered: staleSteps.length,
    steps_details: staleSteps,
  };
}

/**
 * Promote insights to proposals
 */
export async function promoteInsights(): Promise<{ promoted: number }> {
  console.log('Promoting high-confidence insights...');

  const result = await queryOne<{ count: number }>(
    `SELECT COUNT(*) as count
     FROM insights
     WHERE promoted = false
       AND confidence >= 0.9
       AND created_at > NOW() - INTERVAL '24 hours'`
  );

  const count = result?.count || 0;

  if (count === 0) {
    return { promoted: 0 };
  }

  // Get insights to promote
  const insights = await query<{ id: string }>(
    `SELECT id
     FROM insights
     WHERE promoted = false
       AND confidence >= 0.9
       AND created_at > NOW() - INTERVAL '24 hours'
     ORDER BY confidence DESC
     LIMIT 10`
  );

  const client = await getClient();

  try {
    for (const insight of insights) {
      await promoteInsightToProposal(client, insight.id);
    }

    return { promoted: insights.length };
  } catch (error) {
    console.error('Error promoting insights:', error);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Promote a single insight to a proposal
 */
async function promoteInsightToProposal(client: any, insightId: string): Promise<void> {
  try {
    await client.query('BEGIN');

    // Get the insight
    const insight = await client.queryOne(
      `SELECT * FROM insights WHERE id = $1`,
      [insightId]
    );

    if (!insight) {
      throw new Error(`Insight not found: ${insightId}`);
    }

    // Create proposal
    const proposalId = crypto.randomUUID();

    await client.query(
      `INSERT INTO proposals (id, title, description, auto_approve, created_by, status, insight_id)
       VALUES ($1, $2, $3, false, 'system', 'pending', $4)`,
      [
        proposalId,
        `Insight: ${insight.insight_type}`,
        insight.content,
        insightId,
      ]
    );

    // Mark as promoted
    await client.query(
      `UPDATE insights SET promoted = true, promoted_at = NOW() WHERE id = $1`,
      [insightId]
    );

    await client.query('COMMIT');

    console.log(`Promoted insight ${insightId} to proposal ${proposalId}`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}
