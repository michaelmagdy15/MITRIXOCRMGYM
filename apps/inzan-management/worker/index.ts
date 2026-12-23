import { authenticateRequest } from './auth';
import { ApiError, jsonError, jsonOk, type Env, type RequestContext } from './env';
import { syncDriveWorkspace } from './driveSync';
import { generateAndStoreExecutiveBrief } from './executiveBrief';
import { runDailyDigestSweep, runEscalationSweep, runMonthlyBullySweep } from './notifications';
import { runOpsWorkspaceDailySweep } from './opsCron';
import { runRenewalFollowupSweep } from './renewalEngine';
import { handleApprovalRoutes } from './routes/approvals';
import { handleAuthMode, handleBootstrapRoutes } from './routes/bootstrap';
import { handleCoordinationRoutes } from './routes/coordination';
import { handleDocumentRoutes } from './routes/documents';
import { handleDriveVaultRoutes } from './routes/driveVault';
import { handleMasterDashboardRoutes } from './routes/masterDashboard';
import { handleMeetingRoutes } from './routes/meetings';
import { handleMilestoneRoutes } from './routes/milestones';
import { handleMonthlyCycleRoutes } from './routes/monthlyCycles';
import { handleNotificationRoutes } from './routes/notifications';
import { handleOpsModuleRoutes } from './routes/opsModules';
import { handleOpsWorkspaceStateRoutes } from './routes/opsWorkspaceState';
import { handlePresenceRoutes } from './routes/presence';
import { handleStaffRoutes } from './routes/staff';
import { handleTaskRoutes } from './routes/tasks';
import { handleWorkspaceModuleRoutes } from './routes/workspaceModules';

function resolveAllowedOrigin(origin: string | null): string | null {
  if (!origin) return null;
  if (
    origin === 'https://app.inzanathletics.com' ||
    origin === 'https://inzanathletics.com' ||
    origin === 'https://ops.inzanathletics.com' ||
    origin.endsWith('.inzanathletics.com') ||
    /^http:\/\/localhost:\d+$/.test(origin) ||
    /^http:\/\/127\.0\.0\.1:\d+$/.test(origin)
  ) {
    return origin;
  }
  return null;
}

function withCors(response: Response, origin: string | null): Response {
  const allowed = resolveAllowedOrigin(origin);
  if (!allowed) return response;
  const headers = new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin', allowed);
  headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Dev-Staff-Email');
  headers.set('Vary', 'Origin');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

type RouteHandler = (
  request: Request,
  path: string,
  ctx: RequestContext
) => Promise<Response | null>;

const ROUTE_HANDLERS: RouteHandler[] = [
  handleBootstrapRoutes,
  handleMasterDashboardRoutes,
  handleOpsModuleRoutes,
  handleOpsWorkspaceStateRoutes,
  handleDriveVaultRoutes,
  handleWorkspaceModuleRoutes,
  handleStaffRoutes,
  handleDocumentRoutes,
  handleApprovalRoutes,
  handleTaskRoutes,
  handleMilestoneRoutes,
  handleMonthlyCycleRoutes,
  handlePresenceRoutes,
  handleMeetingRoutes,
  handleCoordinationRoutes,
  handleNotificationRoutes,
];

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const origin = request.headers.get('Origin');

    if (!path.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    if (request.method === 'OPTIONS') {
      return withCors(new Response(null, { status: 204 }), origin);
    }

    try {
      if (path === '/api/health' && request.method === 'GET') {
        return withCors(
          jsonOk({ ok: true, service: 'inzan-management-os', timestamp: new Date().toISOString() }),
          origin
        );
      }

      if (path === '/api/auth/mode' && request.method === 'GET') {
        return withCors(await handleAuthMode(env), origin);
      }

      const auth = await authenticateRequest(request, env);
      const ctx: RequestContext = {
        env,
        user: auth.user,
        isDevMode: auth.isDevMode,
      };

      for (const handler of ROUTE_HANDLERS) {
        const res = await handler(request, path, ctx);
        if (res) return withCors(res, origin);
      }

      return withCors(jsonError(404, `API endpoint not found: ${request.method} ${path}`), origin);
    } catch (err) {
      if (err instanceof ApiError) {
        return withCors(jsonError(err.status, err.message), origin);
      }
      console.error('[API]', request.method, path, err);
      const msg = err instanceof Error ? err.message : 'Internal server error';
      return withCors(jsonError(500, msg), origin);
    }
  },

  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (controller.cron === '0 6 * * *') {
      ctx.waitUntil(
        Promise.all([
          runEscalationSweep(env),
          runDailyDigestSweep(env),
          runMonthlyBullySweep(env),
          runRenewalFollowupSweep(env),
          runOpsWorkspaceDailySweep(env),
          generateAndStoreExecutiveBrief(env, true),
        ]).then(
          ([esc, digest, bully, renewals, opsDaily, brief]) => {
            console.log(
              '[Cron][Daily]',
              JSON.stringify({ esc, digest, bully, renewalsCreated: renewals.tasksCreated, opsDaily, briefId: brief.id })
            );
          },
          (err) => {
            console.error('[Cron][Daily] Failed', err);
          }
        )
      );
      return;
    }

    ctx.waitUntil(
      Promise.all([runEscalationSweep(env), runMonthlyBullySweep(env), syncDriveWorkspace(env)]).then(
        ([esc, bully, drive]) => {
          console.log('[Cron][30m]', JSON.stringify({ esc, bully, drive }));
        },
        (err) => {
          console.error('[Cron][30m] Failed', err);
        }
      )
    );
  },
};
