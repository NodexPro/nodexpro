/**
 * Recorded production topology. Not a purchase. Not a region move.
 * Web edge, API host, Supabase pooler, and R2 are observed from live traffic
 * and existing first-party config. API compute region is unknown until Render
 * is confirmed; do not invent it.
 */
export const PLATFORM_TOPOLOGY = {
  web_edge: 'fra1',
  api_host: 'nodexpro.onrender.com',
  api_compute_region: 'unconfirmed',
  supabase_pooler: 'aws-0-eu-central-1',
  object_storage: 'eu',
  backup_cron: 'frankfurt',
  monthly_budget_usd: 55,
  target_cloud: 'aws',
  latency_cause: 'sequential_render_supabase_rtt',
} as const;

export type PlatformTopology = typeof PLATFORM_TOPOLOGY;

export function awsColocationPlan(topology: PlatformTopology = PLATFORM_TOPOLOGY): {
  keep: string[];
  colocate: string[];
  monthly_budget_usd: number;
  requires_agreement: true;
} {
  return {
    keep: [topology.web_edge, topology.object_storage, topology.supabase_pooler],
    colocate: ['api_compute', topology.supabase_pooler],
    monthly_budget_usd: topology.monthly_budget_usd,
    requires_agreement: true,
  };
}
