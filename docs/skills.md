# Reusable Skills Registry

Implemented in [src/lib/server/skills.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/skills.ts) and exposed via `/api/skills`.

## Registered Skills (8 Manifests)

| ID | Name | Category | Tools |
| --- | --- | --- | --- |
| `market-research` | Market Research | intelligence | `web_intel_fetch`, `web_search`, `read_page`, `memory_add` |
| `competitor-analysis` | Competitor Analysis | intelligence | `web_intel_fetch`, `web_search`, `read_page` |
| `financial-modelling` | Financial Modelling | finance | `spreadsheet_analyze`, `execute_typescript` |
| `presentation-creation` | Presentation Creation | communications | `memory_add` |
| `email-drafting` | Email Drafting | communications | `memory_add` |
| `code-review` | Code Review | engineering | `github_inspect`, `github_file`, `github_create_issue` |
| `data-analysis` | Data Analysis | analytics | `spreadsheet_analyze` |
| `lead-generation` | Lead Generation | growth | `web_intel_fetch`, `web_search`, `memory_add` |

## Dynamic Discovery & Injection
- Each `SkillManifest` defines `requiredCapabilities`, `inputs`, `outputSchema`, `tools`, `instructions`, `permissions`, and `validationRules`.
- `discoverSkillsForTask(description, bot, explicitSkillIds)` matches task requirements and agent skill profiles, injecting only relevant skill instructions into `systemPrompt()` and workflow task prompts (plus `load_skill` tool for on-demand inspection).
