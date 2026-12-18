import basins from './basins-summary.json';

interface Env {
  LEADS_KV: {
    put: (key: string, value: string, options?: { metadata?: Record<string, unknown> }) => Promise<void>;
  };
}

const SERVER_VERSION = '2.1.0';
const VALID_ADJACENT_NEEDS = ['boat_hauling', 'named_storm_insurance', 'hurricane_haulout'] as const;
const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version',
  'Cache-Control': 'no-store'
};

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

async function handleToolCall(name: string, args: Record<string, any> = {}, env: Env) {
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
      return toolErr(`Basin not found. Available: ${basins.map((b) => b.slug).join(', ')}`);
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
  async fetch(request: Request, env: Env): Promise<Response> {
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
      try {
        const data = (await request.json()) as Record<string, any>;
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
          const result = await handleToolCall(toolName, toolArgs, env);
          if (!result) return jsonRpcError(id, -32602, `Unknown tool: ${toolName}`);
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
