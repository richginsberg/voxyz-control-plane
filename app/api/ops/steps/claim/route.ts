import { NextRequest, NextResponse } from 'next/server';
import { getClient, clientQuery, clientQueryOne } from '@/lib/db';
import { emitEvent, EventType } from '@/lib/events';

export interface ClaimStepRequest {
  worker_id: string;
  worker_kind?: string;
  capabilities?: string[];
}

export interface ClaimedStep {
  id: string;
  mission_id?: string;
  proposal_id?: string;
  step_kind_id: string;
  status: string;
  parameters: any;
  order_index: number;
}

/**
 * POST /api/ops/steps/claim
 *
 * Allow a worker to claim the next available step
 *
 * Body:
 * {
 *   "worker_id": string,
 *   "worker_kind"?: string,
 *   "capabilities"?: string[]
 * }
 */
export async function POST(request: NextRequest) {
  const client = await getClient();

  try {
    await client.query('BEGIN');

    const body = await request.json();

    // Validate required fields
    if (!body.worker_id || typeof body.worker_id !== 'string') {
      await client.query('ROLLBACK');
      return NextResponse.json(
        { error: 'Bad Request: worker_id is required' },
        { status: 400 }
      );
    }

    const workerId = body.worker_id;
    const workerKind = body.worker_kind || 'generic';
    const capabilities = body.capabilities || [];

    // Verify worker exists or create it
    const existingWorker = await clientQueryOne(
      client,
      `SELECT id FROM workers WHERE id = $1`,
      [workerId]
    );

    if (!existingWorker) {
      await client.query(
        `INSERT INTO workers (id, kind, capabilities, last_heartbeat, created_at)
         VALUES ($1, $2, $3, NOW(), NOW())`,
        [workerId, workerKind, JSON.stringify(capabilities)]
      );
    } else {
      // Update worker heartbeat
      await client.query(
        `UPDATE workers
         SET last_heartbeat = NOW(), kind = $2, capabilities = $3
         WHERE id = $1`,
        [workerId, workerKind, JSON.stringify(capabilities)]
      );
    }

    // Find the next queued step
    let stepQuery = `
      SELECT * FROM steps
      WHERE status = 'queued'
    `;

    const queryParams: any[] = [];

    // Filter by capabilities if specified
    if (capabilities.length > 0) {
      const placeholders = capabilities.map((_c: string, i: number) => `$${queryParams.length + 2 + i}`).join(',');
      stepQuery += `
        AND step_kind_id IN (
          SELECT id FROM step_kinds
          WHERE required_capability IS NULL
             OR required_capability IN (${placeholders})
        )
      `;
      queryParams.push(...capabilities);
    }

    stepQuery += `
      ORDER BY priority DESC, created_at ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    `;

    const step = await clientQueryOne(client, stepQuery, queryParams);

    if (!step) {
      await client.query('COMMIT');
      return NextResponse.json(
        {
          success: true,
          data: null,
          message: 'No steps available to claim',
        },
        { status: 200 }
      );
    }

    // Claim the step
    await client.query(
      `UPDATE steps
       SET status = 'running',
           reserved_by = $1,
           reserved_at = NOW(),
           started_at = NOW(),
           last_updated_at = NOW()
       WHERE id = $2`,
      [workerId, step.id]
    );

    // Update worker current_step
    await client.query(
      `UPDATE workers
       SET current_step_id = $1
       WHERE id = $2`,
      [step.id, workerId]
    );

    await client.query('COMMIT');

    // Emit event
    await emitEvent(EventType.STEP_CLAIMED, {
      step_id: step.id,
      worker_id: workerId,
      worker_kind: workerKind,
    });

    console.log(`Step ${step.id} claimed by worker ${workerId}`);

    return NextResponse.json(
      {
        success: true,
        data: {
          id: step.id,
          mission_id: step.mission_id,
          proposal_id: step.proposal_id,
          step_kind_id: step.step_kind_id,
          status: step.status,
          parameters: step.parameters,
          order_index: step.order_index,
          claimed_at: new Date().toISOString(),
        },
      },
      { status: 200 }
    );
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Claim step error:', error);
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
