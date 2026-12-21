import type { IncomingMessage, ServerResponse } from 'node:http';
import type { JobRunner } from '../jobs/job_runner.ts';
import { requirePermission, type ActiveSession } from '../security/session_middleware.ts';
import { parsePaginationParams } from '../validation/validator.ts';

export interface JobRouteDeps {
  jobs: JobRunner;
  session: ActiveSession | null;
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void;
  requestId: string;
}

export async function handleJobRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  parsedUrl: URL,
  deps: JobRouteDeps,
): Promise<boolean> {
  if (!pathname.startsWith('/api/jobs')) return false;

  if (method === 'GET' && pathname === '/api/jobs') {
    requirePermission(deps.session, 'jobs');
    const { limit, offset } = parsePaginationParams(parsedUrl.searchParams, 50, 200);
    const status = parsedUrl.searchParams.get('status') ?? undefined;
    deps.sendJson(res, 200, deps.jobs.listJobs(limit, offset, status));
    return true;
  }

  const streamMatch = /^\/api\/jobs\/([^/]+)\/stream$/.exec(pathname);
  if (method === 'GET' && streamMatch) {
    requirePermission(deps.session, 'jobs');
    const jobId = decodeURIComponent(streamMatch[1]);
    const initial = deps.jobs.getJob(jobId);
    if (!initial) {
      deps.sendJson(res, 404, { code: 'JOB_NOT_FOUND', message: `Job ${jobId} not found.`, requestId: deps.requestId });
      return true;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const pushFrame = () => {
      const current = deps.jobs.getJob(jobId);
      if (!current) return true;
      const events = deps.jobs.listEvents(jobId, 30);
      const payload = {
        job: current,
        latestMessage: events.length > 0 ? events[events.length - 1].message : '',
        events,
      };
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
      return current.status === 'completed' || current.status === 'failed' || current.status === 'cancelled';
    };

    const doneNow = pushFrame();
    if (doneNow) {
      res.end();
      return true;
    }

    const timer = setInterval(() => {
      const finished = pushFrame();
      if (finished) {
        clearInterval(timer);
        res.end();
      }
    }, 300);

    req.on('close', () => {
      clearInterval(timer);
    });
    return true;
  }

  const cancelMatch = /^\/api\/jobs\/([^/]+)\/cancel$/.exec(pathname);
  if (method === 'POST' && cancelMatch) {
    requirePermission(deps.session, 'scans');
    const jobId = decodeURIComponent(cancelMatch[1]);
    const cancelled = deps.jobs.cancelJob(jobId);
    if (!cancelled) {
      deps.sendJson(res, 404, { code: 'JOB_NOT_FOUND', message: `Job ${jobId} not found.`, requestId: deps.requestId });
      return true;
    }
    deps.sendJson(res, 200, { job: cancelled });
    return true;
  }

  const detailMatch = /^\/api\/jobs\/([^/]+)$/.exec(pathname);
  if (method === 'GET' && detailMatch) {
    requirePermission(deps.session, 'jobs');
    const jobId = decodeURIComponent(detailMatch[1]);
    const job = deps.jobs.getJob(jobId);
    if (!job) {
      deps.sendJson(res, 404, { code: 'JOB_NOT_FOUND', message: `Job ${jobId} not found.`, requestId: deps.requestId });
      return true;
    }
    deps.sendJson(res, 200, { job, events: deps.jobs.listEvents(jobId, 200) });
    return true;
  }

  return false;
}

