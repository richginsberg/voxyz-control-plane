import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';

/**
 * GET /api/health
 *
 * Health check endpoint for Kubernetes probes
 */
export async function GET() {
  try {
    // Check database connectivity
    const dbResult = await queryOne<{ now: Date }>(
      `SELECT NOW() as now`
    );

    if (!dbResult) {
      return NextResponse.json(
        {
          status: 'unhealthy',
          error: 'Database not responding',
          timestamp: new Date().toISOString(),
        },
        { status: 503 }
      );
    }

    return NextResponse.json(
      {
        status: 'healthy',
        timestamp: new Date().toISOString(),
        database: 'connected',
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Health check failed:', error);
    return NextResponse.json(
      {
        status: 'unhealthy',
        error: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date().toISOString(),
      },
      { status: 503 }
    );
  }
}
