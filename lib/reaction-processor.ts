import { query, queryOne, getClient } from './db';
import { emitEvent, EventType } from './events';

export interface Reaction {
  id: string;
  reaction_type: string;
  target_type: 'insight' | 'proposal' | 'step' | 'mission';
  target_id: string;
  emoji: string;
  probability: number; // 0.0 - 1.0
  pending: boolean;
  created_at: Date;
}

export interface ReactionProcessingResult {
  total_queued: number;
  processed: number;
  triggered_actions: any[];
}

/**
 * Get all pending reactions from the queue
 */
async function getPendingReactions(): Promise<Reaction[]> {
  return query<Reaction>(
    `SELECT * FROM reactions
     WHERE pending = true
     ORDER BY created_at ASC`
  );
}

/**
 * Process a single reaction based on probability
 */
async function processReaction(reaction: Reaction): Promise<boolean> {
  const { id, probability, reaction_type, target_type, target_id, emoji } = reaction;

  // Roll the dice
  const roll = Math.random();
  const triggered = roll < probability;

  if (triggered) {
    // Execute the reaction action
    await executeReactionAction(reaction);

    // Mark as processed
    await query(
      `UPDATE reactions
       SET pending = false, processed = true, processed_at = NOW()
       WHERE id = $1`,
      [id]
    );

    console.log(`Reaction ${id} triggered (${emoji}, ${reaction_type} on ${target_type}:${target_id})`);

    return true;
  } else {
    // Mark as not triggered
    await query(
      `UPDATE reactions
       SET pending = false, processed = false, processed_at = NOW()
       WHERE id = $1`,
      [id]
    );

    return false;
  }
}

/**
 * Execute the action associated with a reaction
 */
async function executeReactionAction(reaction: Reaction): Promise<void> {
  const { reaction_type, target_type, target_id } = reaction;

  switch (reaction_type) {
    case 'promote_insight':
      if (target_type === 'insight') {
        await promoteInsight(target_id);
      }
      break;

    case 'approve_proposal':
      if (target_type === 'proposal') {
        await approveProposal(target_id);
      }
      break;

    case 'retry_step':
      if (target_type === 'step') {
        await retryStep(target_id);
      }
      break;

    case 'escalate_mission':
      if (target_type === 'mission') {
        await escalateMission(target_id);
      }
      break;

    case 'pause_mission':
      if (target_type === 'mission') {
        await pauseMission(target_id);
      }
      break;

    case 'create_comment':
      await createCommentOnTarget(target_type, target_id, reaction);
      break;

    default:
      console.warn(`Unknown reaction type: ${reaction_type}`);
  }
}

/**
 * Promote an insight to a proposal
 */
async function promoteInsight(insightId: string): Promise<void> {
  const client = await getClient();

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

    // Create a proposal from the insight
    const proposalId = crypto.randomUUID();

    await client.query(
      `INSERT INTO proposals (id, title, description, auto_approve, created_by, status, insight_id)
       VALUES ($1, $2, $3, $4, $5, 'pending', $6)`,
      [
        proposalId,
        `Insight: ${insight.insight_type}`,
        insight.content,
        false,
        'system',
        insightId,
      ]
    );

    // Mark insight as promoted
    await client.query(
      `UPDATE insights SET promoted = true, promoted_at = NOW() WHERE id = $1`,
      [insightId]
    );

    await client.query('COMMIT');

    await emitEvent(EventType.INSIGHT_PROMOTED, {
      insight_id: insightId,
      proposal_id: proposalId,
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Approve a proposal
 */
async function approveProposal(proposalId: string): Promise<void> {
  await query(
    `UPDATE proposals
     SET status = 'approved', approved_at = NOW(), approved_by = 'system'
     WHERE id = $1 AND status = 'pending'`,
    [proposalId]
  );

  await emitEvent(EventType.PROPOSAL_APPROVED, {
    proposal_id: proposalId,
    approved_by: 'system',
  });
}

/**
 * Retry a failed step
 */
async function retryStep(stepId: string): Promise<void> {
  await query(
    `UPDATE steps
     SET status = 'queued', reserved_by = NULL, reserved_at = NULL,
         started_at = NULL, completed_at = NULL, error_message = NULL,
         retry_count = retry_count + 1
     WHERE id = $1 AND status = 'failed'`,
    [stepId]
  );
}

/**
 * Escalate a mission (mark for human review)
 */
async function escalateMission(missionId: string): Promise<void> {
  await query(
    `UPDATE missions
     SET status = 'escalated', escalated_at = NOW()
     WHERE id = $1`,
    [missionId]
  );
}

/**
 * Pause a mission
 */
async function pauseMission(missionId: string): Promise<void> {
  await query(
    `UPDATE missions
     SET status = 'paused', paused_at = NOW()
     WHERE id = $1 AND status IN ('running', 'pending')`,
    [missionId]
  );
}

/**
 * Create a comment on a target
 */
async function createCommentOnTarget(
  targetType: string,
  targetId: string,
  reaction: Reaction
): Promise<void> {
  const commentId = crypto.randomUUID();

  await query(
    `INSERT INTO comments (id, target_type, target_id, content, author, created_at)
     VALUES ($1, $2, $3, $4, $5, NOW())`,
    [
      commentId,
      targetType,
      targetId,
      `Reaction: ${reaction.emoji} (${reaction.reaction_type})`,
      'system',
    ]
  );
}

/**
 * Main processing function - process all queued reactions
 */
export async function processReactionQueue(): Promise<ReactionProcessingResult> {
  console.log('Starting reaction queue processing...');

  const pendingReactions = await getPendingReactions();
  const processed: any[] = [];

  for (const reaction of pendingReactions) {
    const triggered = await processReaction(reaction);

    if (triggered) {
      processed.push({
        reaction_id: reaction.id,
        type: reaction.reaction_type,
        target: `${reaction.target_type}:${reaction.target_id}`,
        emoji: reaction.emoji,
      });
    }
  }

  console.log(`Reaction queue processing complete: ${processed.length}/${pendingReactions.length} triggered`);

  return {
    total_queued: pendingReactions.length,
    processed: processed.length,
    triggered_actions: processed,
  };
}
