using Microsoft.EntityFrameworkCore;
using Runa.Api.Data;
using Runa.Api.Models;
using Runa.Api.Rules;

namespace Runa.Api.Services;

// The activity and evidence shown on one agent's page.
public class AgentHistoryService
{
    private readonly RunaDb _db;
    private readonly string _publicBaseUrl;

    public AgentHistoryService(RunaDb db, IConfiguration configuration)
    {
        _db = db;
        _publicBaseUrl = configuration["PublicBaseUrl"] ?? "http://localhost:3000";
    }

    // Returns the agent's id if it exists, otherwise null.
    private async Task<Guid?> FindAgent(string id)
    {
        if (!Guid.TryParse(id, out Guid agentId))
        {
            return null;
        }

        bool exists = await _db.Agents.AnyAsync(agent => agent.Id == agentId);
        return exists ? agentId : null;
    }

    public async Task<List<ToolRunView>?> GetRuns(string id, string? limitText)
    {
        Guid? agentId = await FindAgent(id);

        if (agentId == null)
        {
            return null;
        }

        // Show 50 runs unless asked otherwise, and never more than 500.
        int limit = 50;

        if (int.TryParse(limitText, out int requested) && requested > 0)
        {
            limit = Math.Min(requested, 500);
        }

        List<AgentEvent> events = await _db.AgentEvents
            .Where(row => row.AgentId == agentId && row.Type == "tool_run")
            .OrderByDescending(row => row.OccurredAt)
            .ThenByDescending(row => row.Id)
            .Take(limit)
            .ToListAsync();

        List<ToolException> exceptions = await _db.ToolExceptions.Where(row => row.AgentId == agentId).ToListAsync();

        // The levels chosen by the team. Newest wins.
        var overrides = new Dictionary<string, string>();

        foreach (var setting in await _db.ActionLevels.OrderBy(row => row.ChangedAt).ToListAsync())
        {
            if (setting.Level == "default")
            {
                overrides.Remove(setting.Pattern);
            }
            else
            {
                overrides[setting.Pattern] = setting.Level;
            }
        }

        var runs = new List<ToolRunView>();

        foreach (var row in events)
        {
            // Was this tool allowed by an exception at the time it ran?
            bool covered = false;

            foreach (var exception in exceptions)
            {
                if (exception.ToolName == row.ToolName && exception.GrantedAt <= row.OccurredAt)
                {
                    covered = true;
                }
            }

            runs.Add(new ToolRunView
            {
                Id = row.Id,
                SessionId = row.SessionId,
                ToolName = row.ToolName ?? "",
                Connector = row.Connector,
                ToolClass = row.ToolClass ?? "internal",
                Approval = row.Approval ?? "autonomous",
                Programs = row.Programs,
                Level = ToolRules.ActionLevel(row.ToolName ?? "", row.Programs, overrides, row.ToolClass),
                CoveredByException = covered,
                ReportedBy = row.ReportedBy,
                OccurredAt = Format.Date(row.OccurredAt),
            });
        }

        return runs;
    }

    public async Task<List<EvidenceView>?> GetEvidence(string id)
    {
        Guid? agentId = await FindAgent(id);

        if (agentId == null)
        {
            return null;
        }

        List<Evidence> rows = await _db.EvidenceRows
            .Where(row => row.AgentId == agentId)
            .OrderByDescending(row => row.EvaluatedAt)
            .ThenByDescending(row => row.Id)
            .ToListAsync();

        var result = new List<EvidenceView>();

        foreach (var row in rows)
        {
            result.Add(new EvidenceView
            {
                Id = row.Id,
                ControlId = row.ControlId,
                Status = row.Status,
                Reason = Format.WithRealHost(row.Reason, _publicBaseUrl),
                Sources = row.Sources,
                EvaluatedAt = Format.Date(row.EvaluatedAt),
            });
        }

        return result;
    }
}
