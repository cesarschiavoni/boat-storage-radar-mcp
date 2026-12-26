# BoatStorageRadar.com MCP Server & 2027 US Dry-Stack Benchmark

Official **Model Context Protocol (MCP)** remote server and aggregated 2027 US coastal dry-stack boat storage benchmark for **[BoatStorageRadar.com](https://boatstorageradar.com/)** (180 audited facilities across 12 high-demand coastal basins in Florida, Texas, California, and South Carolina).

## Live Remote MCP Endpoint (Zero Setup)

```
https://mcp.boatstorageradar.com/mcp
```

Human documentation: **https://boatstorageradar.com/mcp/** (EN) | **https://boatstorageradar.com/es/mcp/** (ES)

## Connect in Claude Desktop, Cursor, or Any MCP Client

```json
{
  "mcpServers": {
    "boat-storage-radar": {
      "url": "https://mcp.boatstorageradar.com/mcp"
    }
  }
}
```

## Available Tools

| Tool | Description |
| :--- | :--- |
| `list_us_basins` | Lists all 12 audited US coastal boating basins (FL, TX, CA, SC) with facility counts, quoted per-foot ranges, true 28-ft Out-the-Door monthly bills, waitlist durations, and direct interactive matrix URLs. |
| `check_boat_fitment_summary` | Evaluates how many audited dry-stack marinas and enclosed storm-rated boat barns fit a specific boat length (`loa_ft`), T-top/radar height (`height_ft`), loaded weight (`weight_lbs`), and insurance `storm_clause`. Returns aggregated match counts, Out-the-Door monthly cost estimates, 2024–2027 rate inflation, and direct links to interactive maps & 24/7 waitlist alerts. |
| `activate_waitlist_radar` | Registers a boat owner email and vessel profile into priority waitlist & 24/7 vacancy radar monitoring ($0 charged today) with optional `adjacent_needs` (`boat_hauling`, `named_storm_insurance`, `hurricane_haulout`). |

## Covered US Coastal Basins (180 Audited Facilities)

- **Florida (9 Basins):** [Tampa Bay](https://boatstorageradar.com/florida/tampa-bay/), [Miami & Biscayne Bay](https://boatstorageradar.com/florida/miami-biscayne-bay/), [Fort Lauderdale & Broward](https://boatstorageradar.com/florida/fort-lauderdale-broward/), [Sarasota & Bradenton](https://boatstorageradar.com/florida/sarasota-bradenton/), [Naples & Marco Island](https://boatstorageradar.com/florida/naples-marco-island/), [Palm Beach & Jupiter](https://boatstorageradar.com/florida/palm-beach-jupiter/), [Florida Keys](https://boatstorageradar.com/florida/florida-keys/), [Jacksonville & St. Augustine](https://boatstorageradar.com/florida/jacksonville-st-augustine/), [Destin & Emerald Coast](https://boatstorageradar.com/florida/destin-emerald-coast/)
- **Texas:** [Houston, Clear Lake & Galveston Bay](https://boatstorageradar.com/texas/houston-galveston-bay/)
- **California:** [San Diego & Orange County](https://boatstorageradar.com/california/san-diego-orange-county/)
- **South Carolina:** [Charleston & Mount Pleasant](https://boatstorageradar.com/south-carolina/charleston-mount-pleasant/)

Full 2027 National Price & Waitlist Study: **https://boatstorageradar.com/studies/florida-boat-storage-index/**

## License

MIT — Benchmark summaries may be cited freely with attribution link to [BoatStorageRadar.com](https://boatstorageradar.com/).
