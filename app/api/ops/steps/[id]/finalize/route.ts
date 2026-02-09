import { NextRequest, NextResponse } from 'next/server';
import { query, queryOne, getClient } from '@/lib/db';
import { emitEvent, EventType } from '@/lib/events';

/**
 * POST /api/ops/steps/[id]/finalize
 *
 * Check if a mission/proposal can be finalized based on step completion status.
 * If all steps are complete, mark the mission as success.
 * If any critical steps failed, mark the mission as failed.
 *
 * Body:
 * {
 *   "worker_id": string (optional - for tracking who triggered finalization)
 * }
 */
export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const client = await getClient();

  try {
    await client.query('BEGIN');

    const stepId = params.id;
    let body: { worker_id?: string } = {};

    try {
      body = await request.json();
    } catch {
      // Body is optional, continue with empty object
    }

    // Get the step to find its proposal/mission
    const step = await client.queryOne(
      `SELECT * FROM steps WHERE id = $1`,
      [stepId]
    );

    if (!step) {
      await client.query('ROLLBACK');
      return NextResponse.json(
        { error: 'Not Found: Step not found' },
        { status: 404 }
      );
    }

    // Get the proposal for this step
    const proposalId = step.proposal_id;

    if (!proposalId) {
      await client.query('ROLLBACK');
      return NextResponse.json(
        { error: 'Bad Request: Step is not associated with a proposal' },
        { status: 400 }
      );
    }

    // Get all steps for this proposal
    const allSteps = await client.query(
      `SELECT
         id,
         step_kind_id,
         status,
         is_critical,
         order_index,
         completed_at,
         error_message
       FROM steps
       WHERE proposal_id = $1
       ORDER BY order_index ASC`,
      [proposalId]
    );

    if (allSteps.rows.length === 0) {
      await client.query('ROLLBACK');
      return NextResponse.json(
        { error: 'Bad Request: No steps found for proposal' },
        { status: 400 }
      );
    }

    // Count step statuses
    const statusCounts = {
      queued: 0,
      running: 0,
      completed: 0,
      failed: 0,
      skipped: 0,
    };

    let criticalFailed = false;
    const failedSteps: string[] = [];

    for (const s of allSteps.rows) {
      statusCounts[s.status as keyof typeof statusCounts]++;

      if (s.status === 'failed') {
        failedSteps.push(s.id);
        if (s.is_critical) {
          criticalFailed = true;
        }
      }
    }

    // Check if proposal can be finalized
    const hasPendingSteps = statusCounts.queued > 0 || statusCounts.running > 0;
    const allComplete = statusCounts.completed + statusCounts.skipped === allSteps.rows.length;
    const anyFailed = statusCounts.failed > 0;

    let proposalStatus: string | null = null;
    let missionStatus: string | null = null;
    let finalizeMessage = '';

    if (hasPendingSteps) {
      // Cannot finalize - steps still pending
      finalizeMessage = 'Cannot finalize: steps are still pending or running';

      await client.query('ROLLBACK');

      return NextResponse.json(
        {
          success: true,
          can_finalize: false,
          reason: finalizeMessage,
          data: {
            proposal_id: proposalId,
            step_counts: statusCounts,
            total_steps: allSteps.rows.length,
          },
        },
        { status: 200 }
      );
    }

    if (criticalFailed) {
      // Critical step failed - mark proposal as failed
      proposalStatus = 'failed';
      missionStatus = 'failed';
      finalizeMessage = 'Mission failed: critical step(s) failed';
    } else if (allComplete) {
      // All steps completed successfully
      proposalStatus = 'completed';
      missionStatus = 'success';
      finalizeMessage = 'Mission completed successfully';
    } else if (anyFailed) {
      // Some non-critical steps failed
      proposalStatus = 'completed_with_errors';
      missionStatus = 'partial_success';
      finalizeMessage = 'Mission completed with some errors (non-critical steps failed)';
    }

    // Update proposal status
    if (proposalStatus) {
      await client.query(
        `UPDATE proposals
         SET status = $1, completed_at = NOW()
         WHERE id = $2`,
        [proposalStatus, proposalId]
      );
    }

    // Update mission status if exists
    const mission = await client.queryOne(
      `SELECT id FROM ops_missions WHERE proposal_id = $1`,
      [proposalId]
    );

    if (mission && missionStatus) {
      await client.query(
        `UPDATE missions
         SET status = $1, completed_at = NOW()
         WHERE id = $2`,
        [missionStatus, mission.id]
      );

      // Emit mission event
      if (missionStatus === 'success') {
        await emitEvent(EventType.MISSION_COMPLETED, {
          mission_id: mission.id,
          proposal_id: proposalId,
          finalized_by: body.worker_id || 'system',
        });
      } else if (missionStatus === 'failed') {
        await emitEvent(EventType.MISSION_FAILED, {
          mission_id: mission.id,
          proposal_id: proposalId,
          reason: finalizeMessage,
          failed_steps: failedSteps,
        });
      }
    }

    // Emit proposal event
    if (proposalStatus === 'completed' || proposalStatus === 'completed_with_errors') {
      await emitEvent(EventType.PROPOSAL_STARTED, {
        proposal_id: proposalId,
        status: proposalStatus,
        mission_id: mission?.id,
      });
    }

    await client.query('COMMIT');

    console.log(`Finalized proposal ${proposalId}: ${proposalStatus} (${finalizeMessage})`);

    return NextResponse.json(
      {
        success: true,
        can_finalize: true,
        finalized: true,
        message: finalizeMessage,
        data: {
          proposal_id: proposalId,
          proposal_status: proposalStatus,
          mission_id: mission?.id,
          mission_status: missionStatus,
          step_counts: statusCounts,
          total_steps: allSteps.rows.length,
          failed_steps: failedSteps,
        },
      },
      { status: 200 }
    );
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Finalize step error:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}
