import { NextRequest, NextResponse } from 'next/server';
import { evaluateTriggers } from '@/lib/trigger-evaluator';
import { processReactionQueue } from '@/lib/reaction-processor';
import { promoteInsights, recoverStaleSteps } from '@/lib/worker-utils';
import { queryOne } from '@/lib/db';

/**
 * POST /api/ops/heartbeat
 *
 * Heartbeat endpoint that runs periodic operations:
 * - Evaluate triggers
 * - Process reaction queue
 * - Promote insights
 * - Recover stale steps
 *
 * Requires Bearer token authentication
 */
export async function POST(request: NextRequest) {
  try {
    // Verify Bearer token
    const authHeader = request.headers.get('authorization');
    const expectedToken = process.env.HEARTBEAT_TOKEN;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return NextResponse.json(
        { error: 'Unauthorized: Missing Bearer token' },
        { status: 401 }
      );
    }

    const token = authHeader.substring(7); // Remove 'Bearer ' prefix

    if (!expectedToken || token !== expectedToken) {
      return NextResponse.json(
        { error: 'Unauthorized: Invalid token' },
        { status: 401 }
      );
    }

    console.log('Heartbeat received - running periodic operations...');

    const startTime = Date.now();

    // 1. Evaluate triggers
    const triggerResults = await evaluateTriggers();
    const triggersFired = triggerResults.filter((r) => r.fired).length;

    // 2. Process reaction queue
    const reactionResults = await processReactionQueue();

    // 3. Promote insights
    const insightResults = await promoteInsights();

    // 4. Recover stale steps
    const staleStepResults = await recoverStaleSteps();

    const duration = Date.now() - startTime;

    // Get system health metrics
    const workerCount = await queryOne<{ count: number }>(
      `SELECT COUNT(*) as count FROM workers WHERE last_heartbeat > NOW() - INTERVAL '5 minutes'`
    );

    const pendingSteps = await queryOne<{ count: number }>(
      `SELECT COUNT(*) as count FROM steps WHERE status = 'queued'`
    );

    const runningSteps = await queryOne<{ count: number }>(
      `SELECT COUNT(*) as count FROM steps WHERE status = 'running'`
    );

    const pendingProposals = await queryOne<{ count: number }>(
      `SELECT COUNT(*) as count FROM proposals WHERE status = 'pending'`
    );

    return NextResponse.json(
      {
        success: true,
        timestamp: new Date().toISOString(),
        duration_ms: duration,

        // Trigger evaluation results
        triggers: {
          evaluated: triggerResults.length,
          fired: triggersFired,
          details: triggerResults,
        },

        // Reaction queue results
        reactions: {
          total_queued: reactionResults.total_queued,
          processed: reactionResults.processed,
          triggered_actions: reactionResults.triggered_actions,
        },

        // Insight promotion results
        insights: {
          promoted: insightResults.promoted,
        },

        // Stale step recovery results
        stale_steps: {
          recovered: staleStepResults.steps_recovered,
          details: staleStepResults.steps_details,
        },

        // System health
        system: {
          active_workers: workerCount?.count || 0,
          pending_steps: pendingSteps?.count || 0,
          running_steps: runningSteps?.count || 0,
          pending_proposals: pendingProposals?.count || 0,
        },
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Heartbeat error:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date().toISOString(),
      },
      { status: 500 }
    );
  }
}
