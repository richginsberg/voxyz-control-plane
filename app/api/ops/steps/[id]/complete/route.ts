import { NextRequest, NextResponse } from 'next/server';
import { query, queryOne, getClient } from '@/lib/db';
import { emitEvent, EventType } from '@/lib/events';

export interface CompleteStepRequest {
  status: 'success' | 'failed';
  result?: any;
  error_message?: string;
  worker_id: string;
}

/**
 * POST /api/ops/steps/[id]/complete
 *
 * Report the result of a step execution
 *
 * Body:
 * {
 *   "status": "success" | "failed",
 *   "result"?: any,
 *   "error_message"?: string,
 *   "worker_id": string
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
    const body = await request.json();

    // Validate required fields
    if (!body.worker_id || typeof body.worker_id !== 'string') {
      await client.query('ROLLBACK');
      return NextResponse.json(
        { error: 'Bad Request: worker_id is required' },
        { status: 400 }
      );
    }

    if (!body.status || !['success', 'failed'].includes(body.status)) {
      await client.query('ROLLBACK');
      return NextResponse.json(
        { error: 'Bad Request: status must be "success" or "failed"' },
        { status: 400 }
      );
    }

    // Get current step state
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

    // Verify step is in running state
    if (step.status !== 'running') {
      await client.query('ROLLBACK');
      return NextResponse.json(
        { error: `Bad Request: Step is in "${step.status}" state, not running` },
        { status: 400 }
      );
    }

    // Verify worker owns this step
    if (step.reserved_by !== body.worker_id) {
      await client.query('ROLLBACK');
      return NextResponse.json(
        { error: 'Forbidden: Step is reserved by another worker' },
        { status: 403 }
      );
    }

    // Update step status
    const newStatus = body.status === 'success' ? 'completed' : 'failed';
    const completedAt = new Date();

    await client.query(
      `UPDATE steps
       SET status = $1,
           result = $2,
           error_message = $3,
           completed_at = $4,
           last_updated_at = $5
       WHERE id = $6`,
      [
        newStatus,
        JSON.stringify(body.result || {}),
        body.error_message || null,
        completedAt,
        completedAt,
        stepId,
      ]
    );

    // Update worker state - clear current step
    await client.query(
      `UPDATE workers
       SET current_step_id = NULL,
           last_heartbeat = NOW(),
           steps_completed = COALESCE(steps_completed, 0) + CASE WHEN $2 = 'completed' THEN 1 ELSE 0 END,
           steps_failed = COALESCE(steps_failed, 0) + CASE WHEN $2 = 'failed' THEN 1 ELSE 0 END
       WHERE id = $1`,
      [body.worker_id, newStatus]
    );

    await client.query('COMMIT');

    // Emit event
    if (newStatus === 'completed') {
      await emitEvent(EventType.STEP_COMPLETED, {
        step_id: stepId,
        worker_id: body.worker_id,
        result: body.result,
        proposal_id: step.proposal_id,
        mission_id: step.mission_id,
      });
    } else {
      await emitEvent(EventType.STEP_FAILED, {
        step_id: stepId,
        worker_id: body.worker_id,
        error_message: body.error_message,
        proposal_id: step.proposal_id,
        mission_id: step.mission_id,
      });
    }

    console.log(`Step ${stepId} ${newStatus} by worker ${body.worker_id}`);

    // Check if this was the last step in a proposal/mission
    const remainingSteps = await queryOne<{ count: number }>(
      `SELECT COUNT(*) as count
       FROM steps
       WHERE proposal_id = $1 AND status IN ('queued', 'running')`,
      [step.proposal_id]
    );

    const allStepsComplete = (remainingSteps?.count || 0) === 0;

    return NextResponse.json(
      {
        success: true,
        data: {
          step_id: stepId,
          status: newStatus,
          completed_at: completedAt.toISOString(),
          proposal_id: step.proposal_id,
          mission_id: step.mission_id,
          all_steps_complete: allStepsComplete,
        },
      },
      { status: 200 }
    );
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Complete step error:', error);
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
