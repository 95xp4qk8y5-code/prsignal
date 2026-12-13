import { RULE_CATALOG } from "../catalog.js";
import type { Severity, SignalReport } from "../types.js";

function toSarifLevel(sev: Severity): "error" | "warning" | "note" {
  if (sev === "critical" || sev === "high") return "error";
  if (sev === "warn") return "warning";
  return "note";
}

export function formatSarif(report: SignalReport): string {
  const sarif = {
    $schema:
      "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "prsignal",
            version: report.version,
            informationUri: "https://github.com/95xp4qk8y5-code/prsignal",
            rules: RULE_CATALOG.map((r) => ({
              id: r.id,
              shortDescription: { text: r.description },
              defaultConfiguration: {
                level: toSarifLevel(r.defaultSeverity),
              },
              properties: {
                category: r.category,
              },
            })),
          },
        },
        results: report.findings.map((f) => ({
          ruleId: f.ruleId,
          level: toSarifLevel(f.severity),
          message: {
            text: f.evidence ? `${f.message} Evidence: ${f.evidence}` : f.message,
          },
          locations: f.file
            ? [
                {
                  physicalLocation: {
                    artifactLocation: { uri: f.file },
                    ...(f.line
                      ? { region: { startLine: Math.max(1, f.line) } }
                      : {}),
                  },
                },
              ]
            : [],
        })),
      },
    ],
  };
  return JSON.stringify(sarif, null, 2);
}
