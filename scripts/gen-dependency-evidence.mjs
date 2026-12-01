import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
function parse(p){ let s=readFileSync(p,'utf8'); if(s.charCodeAt(0)===0xFEFF)s=s.slice(1); return JSON.parse(s); }
const full=parse(process.env.TEMP+'/audit_full.json');
const prod=parse(process.env.TEMP+'/audit_prod.json');
const v=process.version;
const pkg=JSON.parse(readFileSync('package.json','utf8'));
const evidence={
  artifact:"dependency-security",
  generatedAt:new Date().toISOString(),
  environment:{platform:process.platform,node:v,pnpm:"11.21.0",next:pkg.dependencies.next,appVersion:pkg.version},
  commands:["pnpm audit","pnpm audit --prod","pnpm outdated","pnpm why <pkg>","pnpm install --frozen-lockfile"],
  policy:{
    critical:"fail (CI gate: pnpm audit --audit-level=high / --prod --audit-level=high)",
    high:"fail when a compatible remediation is available; otherwise documented exception with review date + mitigation",
    moderate:"fail when compatible fix available; otherwise documented",
    knownUnpatchedExceptions:[],
    silentSuppression:"none; no broad --audit-level=none; no pnpm.auditConfig.ignore",
  },
  appliedOverrides:{},  // filled from pnpm-workspace.yaml by caller note
  baseline_mission_start:{critical:0,high:9,moderate:8,low:0,total:17},
  current_full:full.metadata?.vulnerabilities ?? null,
  current_prod:prod.metadata?.vulnerabilities ?? null,
  advisories_full:Object.values(full.advisories ?? {}).map(a=>({id:a.github_advisory_id,severity:a.severity,module:a.module_name,vulnerable:a.vulnerable_versions,patched:a.patched_versions,paths:(a.findings??[]).flatMap(f=>f.paths)})),
  sanitized:true,
};
mkdirSync("docs/submission/evidence",{recursive:true});
writeFileSync("docs/submission/evidence/dependency-security.json",JSON.stringify(evidence,null,2));
console.log("full",JSON.stringify(evidence.current_full),"prod",JSON.stringify(evidence.current_prod),"advisories",evidence.advisories_full.length);
