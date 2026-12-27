import basins from './basins-summary.json';

interface Env {
  LEADS_KV: {
    put: (key: string, value: string, options?: { metadata?: Record<string, unknown> }) => Promise<void>;
  };
  INTENT_ROUTER_URL?: string;
  INTENT_ROUTER_KEY?: string;
}

async function forwardToIntentRouter(env: Env, payload: Record<string, unknown>): Promise<void> {
  if (!env.INTENT_ROUTER_URL || !env.INTENT_ROUTER_KEY) return;
  try {
    await fetch(`${env.INTENT_ROUTER_URL}/v1/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Router-Key': env.INTENT_ROUTER_KEY
      },
      body: JSON.stringify(payload)
    });
  } catch {
    // Non-blocking fallback: KV record is already stored
  }
}

const POSTHOG_KEY = 'phc_uWNVjRje3pxJRyp6Ze6DgN3gmEbqvPoHmhMsv7LNLY7x';
const POSTHOG_HOST = 'https://us.i.posthog.com';

async function capturePostHogEvent(
  event: string,
  distinctId: string,
  properties: Record<string, unknown>
): Promise<void> {
  if (!POSTHOG_KEY) return;
  const cleanProps: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(properties)) {
    if (v !== undefined) cleanProps[k] = v;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    await fetch(`${POSTHOG_HOST}/capture/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        api_key: POSTHOG_KEY,
        event,
        distinct_id: distinctId,
        properties: {
          site_project: 'boat-storage-radar',
          source: 'mcp_worker',
          $lib: 'cloudflare-worker',
          ...cleanProps
        }
      })
    });
  } catch {
    // Non-blocking: never affect Worker responses
  } finally {
    clearTimeout(timer);
  }
}

const SERVER_VERSION = '2.1.0';
const VALID_ADJACENT_NEEDS = ['boat_hauling', 'named_storm_insurance', 'hurricane_haulout'] as const;
const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version',
  'Cache-Control': 'no-store',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer'
};

const isolateRateBuckets = new Map<string, { count: number; expiresAt: number }>();

async function checkEdgeRateLimit(ip: string, bucket: string, limit: number, windowSec: number): Promise<boolean> {
  const now = Date.now();
  const windowId = Math.floor(now / (windowSec * 1000));
  const cacheKey = `https://rate-limit.internal/${bucket}/${encodeURIComponent(ip)}/${windowId}`;
  try {
    const cache = (caches as unknown as { default?: Cache }).default;
    if (cache) {
      const req = new Request(cacheKey);
      const hit = await cache.match(req);
      const current = hit ? Number((await hit.text()).trim()) || 0 : 0;
      if (current >= limit) return false;
      await cache.put(
        req,
        new Response(String(current + 1), {
          headers: { 'Cache-Control': `public, max-age=${windowSec}` }
        })
      );
      return true;
    }
  } catch {
    // Fallback to isolate map
  }
  const existing = isolateRateBuckets.get(cacheKey);
  if (!existing || now >= existing.expiresAt) {
    isolateRateBuckets.set(cacheKey, { count: 1, expiresAt: now + windowSec * 1000 });
    return true;
  }
  if (existing.count >= limit) return false;
  existing.count += 1;
  return true;
}

const STATE_TAX: Record<string, number> = { FL: 0.07, TX: 0.0825, CA: 0.0775, SC: 0.06 };
const TOTAL_FACILITIES = basins.reduce((sum, b) => sum + b.specs.length, 0);

const PLAN_PRICES: Record<string, { label: string; priceUsd: number }> = {
  free_weekly_digest: { label: 'Weekly Basin Digest ($0)', priceUsd: 0 },
  '90_day_hunter_39': { label: '90-Day Storage Hunter Pass ($39)', priceUsd: 39 },
  '180_day_all_us_69': { label: '180-Day All-US Hurricane Priority Pass ($69)', priceUsd: 69 },
  broker_pro_119: { label: 'Boat Broker & Dealer Pro Desk ($119)', priceUsd: 119 }
};

const TOOLS = [
  {
    name: 'list_us_basins',
    title: 'List Audited US Boat Storage Basins',
    description:
      'List all 12 audited US coastal dry-stack boat storage basins (FL, TX, CA, SC) with facility counts, quoted per-foot ranges, true 28-ft Out-the-Door monthly costs, waitlist durations, inland Zone X pricing, and clickable BoatStorageRadar.com URLs.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      properties: {
        state: { type: 'string', description: 'Optional US state filter: FL, TX, CA, or SC' }
      }
    }
  },
  {
    name: 'check_boat_fitment_summary',
    title: 'Check Boat T-Top & Storm Storage Fitment',
    description:
      'Calculate how many audited dry-stack marinas and enclosed storm-rated boat barns fit a vessel by length (LOA with engines), T-top/radar height, loaded weight, and insurance storm clause. Returns aggregated match counts, Top 3 verified public marina names matching the vessel, Out-the-Door monthly cost estimate, 2024-2027 inflation, and direct clickable BoatStorageRadar.com URLs.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      required: ['basin'],
      properties: {
        basin: {
          type: 'string',
          description:
            'Basin slug or city name (e.g. miami-biscayne-bay, tampa-bay, san-diego-orange-county, houston-galveston-bay, charleston-mount-pleasant)'
        },
        loa_ft: { type: 'number', description: 'Total tip-to-prop length in feet (default: 28)' },
        height_ft: { type: 'number', description: 'Total vertical height in feet including T-top/radar (default: 10.5)' },
        weight_lbs: { type: 'number', description: 'Loaded weight in pounds (default: 7500)' },
        storm_clause: {
          type: 'string',
          enum: ['any', 'enclosed_storm', 'cat4_or_inland', 'open_now'],
          description: 'Marine insurance Named Storm clause (default: any)'
        }
      }
    }
  },
  {
    name: 'activate_waitlist_radar',
    title: 'Activate 24/7 Marina Waitlist Radar Alert',
    description:
      'Register a boat owner email and vessel specifications directly into BoatStorageRadar priority waitlist & 24/7 vacancy radar monitoring ($0 charged today) without requiring the user to leave the AI assistant.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      required: ['email', 'basin'],
      properties: {
        email: { type: 'string', description: 'Boat owner email address to receive vacancy alerts and Day-1 dossier access' },
        basin: {
          type: 'string',
          description: 'Target US coastal basin slug or city name (e.g. miami-biscayne-bay, tampa-bay, fort-lauderdale-broward)'
        },
        loa_ft: { type: 'number', description: 'Total tip-to-prop boat length in feet (default: 28)' },
        height_ft: { type: 'number', description: 'Total vertical height in feet including T-top/radar (default: 10.5)' },
        weight_lbs: { type: 'number', description: 'Loaded boat weight in pounds (default: 7500)' },
        storm_clause: {
          type: 'string',
          enum: ['any', 'enclosed_storm', 'cat4_or_inland', 'open_now'],
          description: 'Marine insurance Named Storm requirement (default: any)'
        },
        plan: {
          type: 'string',
          enum: ['free_weekly_digest', '90_day_hunter_39', '180_day_all_us_69', 'broker_pro_119'],
          description: 'Requested radar tier ($0 charged today; locks priority access rate). Default: 90_day_hunter_39'
        },
        adjacent_needs: {
          type: 'array',
          items: { type: 'string', enum: ['boat_hauling', 'named_storm_insurance', 'hurricane_haulout'] },
          description:
            'Optional adjacent coastal owner needs to attach to the alert profile: boat_hauling (inland Zone X transport), named_storm_insurance (marine policy quote match), or hurricane_haulout (pre-storm evacuation priority).'
        }
      }
    }
  }
];

function jsonRpcResult(id: unknown, result: unknown): Response {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id: id ?? null, result }), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS }
  });
}

function jsonRpcError(id: unknown, code: number, message: string): Response {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id: id ?? null, error: { code, message } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS }
  });
}

function toolOk(payload: Record<string, unknown>) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload
  };
}

function toolErr(message: string) {
  return {
    isError: true,
    content: [{ type: 'text', text: message }]
  };
}

function findBasin(query: string) {
  const q = (query || '').toLowerCase().trim();
  return (
    basins.find((b) => b.slug === q) ||
    basins.find((b) => b.slug.includes(q) || b.name.toLowerCase().includes(q) || b.shortName.toLowerCase().includes(q))
  );
}

const UTM = 'utm_source=mcp&utm_medium=ai_agent&utm_campaign=boat_storage_radar_mcp';
function withUtm(url: string, hash = ''): string {
  return `${url}?${UTM}${hash}`;
}

async function handleToolCall(name: string, args: Record<string, any> = {}, env: Env, ctx?: ExecutionContext) {
  if (name === 'list_us_basins') {
    const st = typeof args.state === 'string' ? args.state.toUpperCase().trim() : '';
    const filtered = st ? basins.filter((b) => b.stateAbbr === st) : basins;
    return toolOk({
      source: 'BoatStorageRadar.com',
      totalAuditedFacilities: TOTAL_FACILITIES,
      nationalIndexUrl: withUtm('https://boatstorageradar.com/studies/florida-boat-storage-index/'),
      basins: filtered.map((b) => ({
        slug: b.slug,
        name: b.name,
        state: b.stateAbbr,
        auditedFacilities: b.specs.length,
        quotedBasePerFt: b.quotedPerFtRange,
        trueOtd28FtMonthly: b.trueOtd28FtRange,
        avgCoastalWaitlist: b.avgWaitEn,
        inlandZoneXRange: `${b.inlandPriceRange}/mo`,
        estimatedAnnualSavingsInland: b.otdSavingsYr,
        liveMatrixUrl: withUtm(b.url)
      }))
    });
  }

  if (name === 'check_boat_fitment_summary') {
    const basin = findBasin(String(args.basin || ''));
    if (!basin) {
      return toolOk({
        source: 'BoatStorageRadar.com',
        basinMatched: false,
        requestedBasin: String(args.basin || '').slice(0, 80),
        message: 'No audited coastal basin matched that value. Pick one of the 12 audited US basin slugs below and re-run check_boat_fitment_summary.',
        availableBasins: basins.map((b) => ({
          slug: b.slug,
          name: b.name,
          state: b.stateAbbr,
          auditedFacilities: b.specs.length,
          liveMatrixUrl: withUtm(b.url)
        })),
        nationalIndexUrl: withUtm('https://boatstorageradar.com/studies/florida-boat-storage-index/')
      });
    }

    const loa = Number(args.loa_ft ?? 28);
    const height = Number(args.height_ft ?? 10.5);
    const weight = Number(args.weight_lbs ?? 7500);
    const clause = String(args.storm_clause || 'any');

    let matchingTotal = 0;
    let matchingHurricaneEnclosed = 0;
    let matchingOpenInland = 0;
    let ruledOut = 0;
    const matchingPublic: Array<{
      name: string;
      city: string;
      maxLoaFt: number;
      maxHeightFt: number;
      maxWeightLbs: number;
      windRatingMph: number;
      enclosedBarn: boolean;
    }> = [];

    for (const s of basin.specs) {
      const physical = loa <= s.loa && height <= s.h && weight <= s.w;
      let policy = true;
      if (clause === 'enclosed_storm') policy = s.enc && s.storm;
      else if (clause === 'cat4_or_inland') policy = s.wind >= 140 || (s.enc && s.inland);
      else if (clause === 'open_now') policy = s.open;

      if (physical && policy) {
        matchingTotal++;
        if (s.enc && s.wind >= 130) matchingHurricaneEnclosed++;
        if (s.open) matchingOpenInland++;
        if (s.name && !s.open) {
          matchingPublic.push({
            name: s.name,
            city: s.city || basin.shortName,
            maxLoaFt: s.loa,
            maxHeightFt: s.h,
            maxWeightLbs: s.w,
            windRatingMph: s.wind,
            enclosedBarn: s.enc
          });
        }
      } else {
        ruledOut++;
      }
    }

    const top3MatchingFacilities = matchingPublic
      .sort((a, b) => Number(b.enclosedBarn) - Number(a.enclosedBarn) || b.windRatingMph - a.windRatingMph || b.maxHeightFt - a.maxHeightFt)
      .slice(0, 3);

    const hullNominal = Math.max(20, Math.round(loa - 3));
    const base = hullNominal * basin.quotedBaseRate;
    const overhang = 3 * basin.quotedBaseRate;
    const ttop = height >= 9.5 ? 65 : 0;
    const taxRate = STATE_TAX[basin.stateAbbr] ?? 0.07;
    const stormAndTax = Math.round((base + overhang + ttop) * taxRate + 70);
    const trueOtdMonthly = base + overhang + ttop + stormAndTax;

    const nextStepUrls: Record<string, string> = {
      interactiveFitmentMatrixAndMap: withUtm(basin.url),
      reserveOpenTodayInlandBarn: withUtm(basin.url, '#overflow-cpa'),
      activate24x7WaitlistRadarAndFeeDossier: withUtm(basin.url, '#open-radar')
    };
    if (matchingOpenInland > 0) {
      nextStepUrls.inlandBoatHaulingOptions = withUtm(basin.url, '#boat-hauling');
    }
    if (clause !== 'any' || ruledOut > 0) {
      nextStepUrls.namedStormInsuranceOptions = withUtm(basin.url, '#marine-insurance');
    }
    if (basin.stateAbbr !== 'CA') {
      nextStepUrls.emergencyHurricaneHaulOut = withUtm(basin.url, '#hurricane-haulout');
    }

    return toolOk({
      source: 'BoatStorageRadar.com',
      basin: `${basin.name}, ${basin.stateAbbr}`,
      vesselQuery: { loa_ft: loa, height_ft: height, weight_lbs: weight, storm_clause: clause },
      engineeringFitSummary: {
        matchingFacilities: matchingTotal,
        ruledOutFacilities: ruledOut,
        totalAuditedInBasin: basin.specs.length,
        matchingEnclosedStormBarns: matchingHurricaneEnclosed,
        openTodayInlandZoneXNetworks: matchingOpenInland
      },
      top3MatchingFacilities,
      costAndMarketBenchmarks: {
        estimatedTrueOutTheDoorMonthlyUsd: trueOtdMonthly,
        estimatedTrueOutTheDoorAnnualUsd: trueOtdMonthly * 12,
        avgCoastalWaitlist: basin.avgWaitEn,
        inlandZoneXFlatRate: `${basin.inlandPriceRange}/mo`,
        estimatedAnnualInlandSavings: basin.otdSavingsYr,
        rateInflation2024To2027: basin.inflationPct,
        historicalRackDropWindow: basin.peakDropWindowEn
      },
      nextStepUrls,
      note: 'Top 3 verified public coastal marinas shown above (no phone numbers or unpublished T-top/beam surcharge sheets). Use activate_waitlist_radar (with optional adjacent_needs for boat_hauling, named_storm_insurance, or hurricane_haulout) to enroll the user directly, or link to the interactive matrix URL.'
    });
  }

  if (name === 'activate_waitlist_radar') {
    const email = String(args.email || '').trim().toLowerCase();
    if (!email.includes('@') || !email.includes('.') || email.length > 160) {
      return toolErr('Invalid email address. Please provide a valid email to activate waitlist radar monitoring.');
    }

    const basin = findBasin(String(args.basin || ''));
    if (!basin) {
      return toolErr(`Basin not found. Available: ${basins.map((b) => b.slug).join(', ')}`);
    }

    const planKey = String(args.plan || '90_day_hunter_39');
    const planInfo = PLAN_PRICES[planKey] || PLAN_PRICES['90_day_hunter_39'];
    const loa = Number(args.loa_ft ?? 28);
    const height = Number(args.height_ft ?? 10.5);
    const weight = Number(args.weight_lbs ?? 7500);
    const stormClause = String(args.storm_clause || 'any').slice(0, 40);
    const rawNeeds = Array.isArray(args.adjacent_needs) ? args.adjacent_needs : [];
    const adjacentNeeds = Array.from(
      new Set(rawNeeds.map((x: unknown) => String(x)).filter((x) => (VALID_ADJACENT_NEEDS as readonly string[]).includes(x)))
    );
    const now = new Date().toISOString();

    const record = {
      email,
      source: 'mcp_agent',
      leadType: 'mcp_waitlist_radar',
      planKey,
      plan: planInfo.label,
      priceUsd: planInfo.priceUsd,
      basin: basin.shortName,
      basinSlug: basin.slug,
      lang: 'en',
      boatLoaFt: loa,
      boatHeightFt: height,
      boatWeightLbs: weight,
      stormClause,
      adjacentNeeds,
      createdAt: now
    };

    const key = `lead:${now}:${email}`;
    await env.LEADS_KV.put(key, JSON.stringify(record), {
      metadata: {
        email,
        basin: basin.shortName,
        priceUsd: planInfo.priceUsd,
        leadType: 'mcp_waitlist_radar',
        source: 'mcp_agent',
        adjacentNeeds: adjacentNeeds.join(',')
      }
    });

    if (env.INTENT_ROUTER_URL && env.INTENT_ROUTER_KEY) {
      const task = forwardToIntentRouter(env, {
        intent_id: `BOAT-${now.slice(0, 10).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
        vertical_id: 'boat',
        source: 'mcp_agent',
        intent_type: 'waitlist_radar',
        buyer_email: email,
        state: basin.stateAbbr,
        urgency: planKey,
        summary: `Basin: ${basin.name} | LOA: ${loa}ft, Height: ${height}ft, Weight: ${weight}lbs, Storm clause: ${stormClause} | Plan: ${planInfo.label} | Adjacent: ${adjacentNeeds.join(', ') || 'none'}`,
        category_tags: adjacentNeeds,
        raw_payload: record
      });
      if (ctx) ctx.waitUntil(task);
      else await task;
    }

    const nextStepUrls: Record<string, string> = {
      interactiveBasinMatrix: withUtm(basin.url),
      openTodayInlandEscape: withUtm(basin.url, '#overflow-cpa')
    };
    if (adjacentNeeds.includes('boat_hauling')) nextStepUrls.inlandBoatHaulingOptions = withUtm(basin.url, '#boat-hauling');
    if (adjacentNeeds.includes('named_storm_insurance')) nextStepUrls.namedStormInsuranceOptions = withUtm(basin.url, '#marine-insurance');
    if (adjacentNeeds.includes('hurricane_haulout') && basin.stateAbbr !== 'CA') {
      nextStepUrls.emergencyHurricaneHaulOut = withUtm(basin.url, '#hurricane-haulout');
    }

    return toolOk({
      ok: true,
      status: 'registered_priority_waitlist',
      chargedTodayUsd: 0,
      lockedPlan: planInfo.label,
      email,
      basin: `${basin.name}, ${basin.stateAbbr}`,
      vesselProfile: { loa_ft: loa, height_ft: height, weight_lbs: weight, storm_clause: stormClause },
      adjacentNeeds,
      registeredAt: now,
      nextStepUrls,
      message: `Priority waitlist radar activated for ${email} in ${basin.shortName} (${planInfo.label}, $0 charged today).`
    });
  }

  return null;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === '/.well-known/openai-apps-challenge' && request.method === 'GET') {
      return new Response('0d1SZ5AhD7TN_HQFmI6stjg-JBt9s0Urs8aOmbyQSFE', {
        status: 200,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
      });
    }

    if ((url.pathname === '/lead' || url.pathname === '/lead/') && request.method === 'POST') {
      const contentLen = Number(request.headers.get('content-length') || '0');
      if (contentLen > 16384) {
        return new Response(JSON.stringify({ ok: false, error: 'Payload too large' }), {
          status: 413,
          headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS }
        });
      }
      const clientIp = request.headers.get('cf-connecting-ip') || 'unknown';
      const allowed = await checkEdgeRateLimit(clientIp, 'boat-lead', 5, 600);
      if (!allowed) {
        return new Response(JSON.stringify({ ok: false, error: 'Rate limit exceeded' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS }
        });
      }
      try {
        const data = (await request.json()) as Record<string, any>;
        if (data.website_hp) {
          return new Response(JSON.stringify({ ok: true, saved: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS }
          });
        }
        const email = String(data.email || '').trim().toLowerCase();
        if (!email.includes('@') || !email.includes('.') || email.length > 160) {
          return new Response(JSON.stringify({ ok: false, error: 'Invalid email' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS }
          });
        }
        const now = new Date().toISOString();
        const record = {
          email,
          source: 'web_form',
          leadType: String(data.leadType || 'priority_waitlist_pass').slice(0, 60),
          plan: String(data.plan || '').slice(0, 120),
          priceUsd: Number(data.priceUsd || 0),
          basin: String(data.basin || '').slice(0, 80),
          lang: String(data.lang || 'en').slice(0, 8),
          boatLoaFt: Number(data.boatLoaFt || 0),
          boatHeightFt: Number(data.boatHeightFt || 0),
          boatWeightLbs: Number(data.boatWeightLbs || 0),
          stormClause: String(data.stormClause || 'any').slice(0, 40),
          createdAt: now
        };
        const key = `lead:${now}:${email}`;
        await env.LEADS_KV.put(key, JSON.stringify(record), {
          metadata: { email, basin: record.basin, priceUsd: record.priceUsd, leadType: record.leadType, source: 'web_form' }
        });
        ctx.waitUntil(
          capturePostHogEvent('web_lead_submitted', 'web-lead-anonymous', {
            lead_type: record.leadType,
            basin: record.basin,
            plan: record.plan,
            price_usd: record.priceUsd,
            lang: record.lang,
            storm_clause: record.stormClause
          })
        );
        if (env.INTENT_ROUTER_URL && env.INTENT_ROUTER_KEY) {
          ctx.waitUntil(
            forwardToIntentRouter(env, {
              intent_id: `BOAT-${now.slice(0, 10).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
              vertical_id: 'boat',
              source: 'web_form',
              intent_type: record.leadType,
              buyer_email: email,
              state: record.basin,
              urgency: record.plan || 'standard',
              summary: `Web lead: ${record.basin} | LOA: ${record.boatLoaFt}ft, Height: ${record.boatHeightFt}ft, Weight: ${record.boatWeightLbs}lbs, Storm: ${record.stormClause}`,
              raw_payload: record
            })
          );
        }
        return new Response(JSON.stringify({ ok: true, saved: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS }
        });
      } catch {
        return new Response(JSON.stringify({ ok: false, error: 'Invalid JSON' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS }
        });
      }
    }

    if (request.method === 'GET') {
      return new Response(
        JSON.stringify(
          {
            name: 'boat-storage-radar-mcp',
            version: SERVER_VERSION,
            protocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
            protocol: 'MCP Streamable HTTP (JSON-RPC 2.0 POST)',
            endpoint: 'https://mcp.boatstorageradar.com/mcp',
            documentation: 'https://boatstorageradar.com/mcp/',
            tools: TOOLS.map((t) => t.name)
          },
          null,
          2
        ),
        { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS } }
      );
    }

    if (request.method === 'POST') {
      try {
        const body = (await request.json()) as { id?: unknown; method?: string; params?: Record<string, any> };
        const { id, method, params } = body;

        if (method === 'initialize') {
          const reqVer = typeof params?.protocolVersion === 'string' ? params.protocolVersion : '';
          const negotiated = (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(reqVer)
            ? reqVer
            : reqVer
              ? '2024-11-05'
              : '2025-06-18';
          return jsonRpcResult(id, {
            protocolVersion: negotiated,
            capabilities: { tools: {} },
            serverInfo: { name: 'boat-storage-radar-mcp', version: SERVER_VERSION }
          });
        }
        if (method === 'notifications/initialized') {
          return new Response(null, { status: 202, headers: CORS_HEADERS });
        }
        if (method === 'ping') {
          return jsonRpcResult(id, {});
        }
        if (method === 'tools/list') {
          return jsonRpcResult(id, { tools: TOOLS });
        }
        if (method === 'tools/call') {
          const toolName = String(params?.name || '');
          const toolArgs = (params?.arguments || {}) as Record<string, any>;
          if (toolName === 'activate_waitlist_radar') {
            const clientIp = request.headers.get('cf-connecting-ip') || 'unknown';
            const allowed = await checkEdgeRateLimit(clientIp, 'boat-lead', 5, 600);
            if (!allowed) {
              return jsonRpcResult(id, toolErr('Rate limit exceeded. Please wait a few minutes before submitting another waitlist request.'));
            }
          }
          const result = await handleToolCall(toolName, toolArgs, env, ctx);
          if (!result) return jsonRpcError(id, -32602, `Unknown tool: ${toolName}`);
          const sessionId = request.headers.get('Mcp-Session-Id') || 'mcp-anonymous';
          ctx.waitUntil(
            capturePostHogEvent('mcp_tool_call', sessionId, {
              tool_name: toolName,
              is_error: Boolean((result as { isError?: boolean }).isError),
              basin_matched: (result as { structuredContent?: { basinMatched?: boolean } }).structuredContent?.basinMatched,
              state: typeof toolArgs.state === 'string' ? toolArgs.state.slice(0, 10) : undefined,
              basin: typeof toolArgs.basin === 'string' ? toolArgs.basin.slice(0, 80) : undefined,
              storm_clause: typeof toolArgs.storm_clause === 'string' ? toolArgs.storm_clause.slice(0, 40) : undefined,
              plan: typeof toolArgs.plan === 'string' ? toolArgs.plan.slice(0, 60) : undefined
            })
          );
          return jsonRpcResult(id, result);
        }
        return jsonRpcError(id, -32601, `Method not found: ${method}`);
      } catch {
        return jsonRpcError(null, -32700, 'Parse error: expected valid JSON-RPC 2.0 payload');
      }
    }

    return new Response('Method Not Allowed', { status: 405, headers: CORS_HEADERS });
  }
};
