import { query, queryOne, getClient, clientQuery, clientQueryOne } from './db';
import { emitEvent, EventType } from './events';

export interface Proposal {
  id: string;
  title: string;
  description: string;
  auto_approve: boolean;
  created_by: string;
  status: 'pending' | 'approved' | 'rejected' | 'started' | 'completed';
  created_at: Date;
  insight_id?: string;
  trigger_id?: string;
}

export interface StepKind {
  id: string;
  name: string;
  gate_limit: number;
  gate_period_seconds: number;
  gate_current: number;
  gate_resets_at?: Date;
}

export interface CreateProposalRequest {
  title: string;
  description: string;
  auto_approve?: boolean;
  insight_id?: string;
  trigger_id?: string;
  created_by?: string;
  steps?: Array<{
    step_kind_id: string;
    parameters?: any;
  }>;
}

/**
 * Get step kind configuration including gate limits
 */
async function getStepKind(stepKindId: string): Promise<StepKind | null> {
  return queryOne<StepKind>(
    `SELECT
       id,
       name,
       gate_limit,
       gate_period_seconds,
       gate_current,
       gate_resets_at
     FROM step_kinds
     WHERE id = $1`,
    [stepKindId]
  );
}

/**
 * Check if a step kind is gated and if the gate has been exceeded
 */
async function checkStepKindGate(stepKindId: string): Promise<boolean> {
  const stepKind = await getStepKind(stepKindId);

  if (!stepKind) {
    // If step kind doesn't exist, allow it
    return true;
  }

  // No gate limit defined
  if (!stepKind.gate_limit || stepKind.gate_limit <= 0) {
    return true;
  }

  // Check if gate needs reset
  if (stepKind.gate_resets_at && new Date() >= stepKind.gate_resets_at) {
    // Reset the gate
    await query(
      `UPDATE step_kinds
       SET gate_current = 0, gate_resets_at = NOW() + INTERVAL '1 second' * gate_period_seconds
       WHERE id = $1`,
      [stepKindId]
    );
    return true;
  }

  // Check if current usage is below limit
  return stepKind.gate_current < stepKind.gate_limit;
}

/**
 * Increment step kind gate counter
 */
async function incrementStepKindGate(stepKindId: string): Promise<void> {
  await query(
    `UPDATE step_kinds
     SET gate_current = gate_current + 1
     WHERE id = $1`,
    [stepKindId]
  );
}

/**
 * Check auto-approval eligibility based on various factors
 */
async function checkAutoApproveEligibility(proposal: any, steps?: Array<any>): Promise<boolean> {
  // If explicitly set, respect it
  if (proposal.auto_approve !== undefined) {
    return proposal.auto_approve;
  }

  // Check if it's from a high-confidence insight
  if (proposal.insight_id) {
    const insight = await queryOne<{ confidence: number }>(
      `SELECT confidence FROM insights WHERE id = $1`,
      [proposal.insight_id]
    );

    if (insight && insight.confidence >= 0.95) {
      return true;
    }
  }

  // Check if all step kinds are within gates
  if (steps && steps.length > 0) {
    for (const step of steps) {
      const withinGate = await checkStepKindGate(step.step_kind_id);
      if (!withinGate) {
        return false;
      }
    }
  }

  // Default: no auto-approve
  return false;
}

/**
 * Create steps for a proposal
 */
async function createProposalSteps(
  proposalId: string,
  steps: Array<{ step_kind_id: string; parameters?: any }>
): Promise<void> {
  const client = await getClient();

  try {
    await client.query('BEGIN');

    // Get the proposal to determine order
    const proposal = await clientQueryOne(
      client,
      `SELECT id FROM proposals WHERE id = $1`,
      [proposalId]
    );

    if (!proposal) {
      throw new Error(`Proposal not found: ${proposalId}`);
    }

    // Create steps in order
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      if (!step) continue;
      const stepId = crypto.randomUUID();

      // Check and increment gate
      const withinGate = await clientQueryOne(
        client,
        `SELECT gate_current, gate_limit, gate_resets_at
         FROM step_kinds
         WHERE id = $1`,
        [step.step_kind_id]
      );

      if (withinGate && withinGate.gate_limit > 0 && withinGate.gate_current >= withinGate.gate_limit) {
        // Check if gate expired
        const needsReset = !withinGate.gate_resets_at || new Date() >= withinGate.gate_resets_at;

        if (!needsReset) {
          throw new Error(`Step kind ${step.step_kind_id} is gated`);
        }
      }

      // Increment gate
      await client.query(
        `UPDATE step_kinds
         SET gate_current = CASE
           WHEN gate_resets_at IS NULL OR NOW() >= gate_resets_at THEN 1
           ELSE gate_current + 1
         END,
         gate_resets_at = CASE
           WHEN gate_resets_at IS NULL OR NOW() >= gate_resets_at THEN NOW() + INTERVAL '1 second' * gate_period_seconds
           ELSE gate_resets_at
         END
         WHERE id = $1`,
        [step.step_kind_id]
      );

      // Create step
      await client.query(
        `INSERT INTO steps (
           id,
           proposal_id,
           step_kind_id,
           status,
           order_index,
           parameters,
           created_at
         ) VALUES ($1, $2, $3, 'queued', $4, $5, NOW())`,
        [
          stepId,
          proposalId,
          step.step_kind_id,
          i,
          JSON.stringify(step.parameters || {}),
        ]
      );
    }

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Main function: Create a proposal and optionally auto-approve it
 */
export async function createProposalAndMaybeAutoApprove(
  request: CreateProposalRequest
): Promise<Proposal> {
  const {
    title,
    description,
    auto_approve,
    insight_id,
    trigger_id,
    created_by = 'api',
    steps = [],
  } = request;

  const client = await getClient();

  try {
    await client.query('BEGIN');

    // Create proposal
    const proposalId = crypto.randomUUID();

    const autoApproveEligible = await checkAutoApproveEligibility({ auto_approve, insight_id }, steps);

    const result = await clientQueryOne<Proposal>(client,
      `INSERT INTO proposals (id, title, description, auto_approve, created_by, status, insight_id, trigger_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        proposalId,
        title,
        description,
        auto_approve || autoApproveEligible,
        created_by,
        autoApproveEligible ? 'approved' : 'pending',
        insight_id,
        trigger_id,
      ]
    );

    await client.query('COMMIT');

    if (!result) {
      throw new Error('Failed to create proposal');
    }

    // Emit event
    await emitEvent(EventType.PROPOSAL_CREATED, {
      proposal_id: proposalId,
      title,
      status: result.status,
      auto_approve: autoApproveEligible,
    });

    if (autoApproveEligible) {
      await emitEvent(EventType.PROPOSAL_APPROVED, {
        proposal_id: proposalId,
        approved_by: 'system',
        auto_approved: true,
      });
    }

    // Create steps if provided
    if (steps.length > 0) {
      await createProposalSteps(proposalId, steps);
    }

    // If auto-approved, create a mission in a separate transaction
    if (autoApproveEligible) {
      const missionClient = await getClient();
      try {
        await missionClient.query('BEGIN');

        // Create record in ops_mission_proposals table for mission reference
        await missionClient.query(
          `INSERT INTO ops_mission_proposals (id, agent_id, title, description, step_kind, status, auto_approved)
           VALUES ($1, $2, $3, $4, $5, 'started', true)`,
          [proposalId, 'api', title, description, 'multi-step']
        );

        const missionId = crypto.randomUUID();

        await missionClient.query(
          `INSERT INTO ops_missions (id, proposal_id, status)
           VALUES ($1, $2, 'pending')`,
          [missionId, proposalId]
        );

        // Update steps to associate with mission
        await missionClient.query(
          `UPDATE steps SET mission_id = $1 WHERE proposal_id = $2`,
          [missionId, proposalId]
        );

        await missionClient.query('COMMIT');
        console.log(`Created mission ${missionId} for proposal ${proposalId}`);
      } catch (error) {
        await missionClient.query('ROLLBACK');
        console.error('Error creating mission:', error);
        throw error;
      } finally {
        missionClient.release();
      }
    }

    console.log(`Created proposal ${proposalId}: ${title} (status: ${result.status})`);

    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error creating proposal:', error);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Approve a pending proposal
 */
export async function approveProposal(
  proposalId: string,
  approvedBy: string = 'api'
): Promise<Proposal> {
  const result = await queryOne<Proposal>(
    `UPDATE proposals
     SET status = 'approved', approved_at = NOW(), approved_by = $1
     WHERE id = $2 AND status = 'pending'
     RETURNING *`,
    [approvedBy, proposalId]
  );

  if (!result) {
    throw new Error(`Proposal not found or not in pending state: ${proposalId}`);
  }

  await emitEvent(EventType.PROPOSAL_APPROVED, {
    proposal_id: proposalId,
    approved_by: approvedBy,
  });

  return result;
}

/**
 * Reject a proposal
 */
export async function rejectProposal(
  proposalId: string,
  rejectedBy: string = 'api',
  reason?: string
): Promise<Proposal> {
  const result = await queryOne<Proposal>(
    `UPDATE proposals
     SET status = 'rejected', rejected_at = NOW(), rejected_by = $1, rejection_reason = $2
     WHERE id = $3 AND status = 'pending'
     RETURNING *`,
    [rejectedBy, reason || '', proposalId]
  );

  if (!result) {
    throw new Error(`Proposal not found or not in pending state: ${proposalId}`);
  }

  await emitEvent(EventType.PROPOSAL_REJECTED, {
    proposal_id: proposalId,
    rejected_by: rejectedBy,
    reason,
  });

  return result;
}
