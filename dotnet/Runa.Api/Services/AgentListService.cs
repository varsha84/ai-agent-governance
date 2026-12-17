using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Runa.Api.Data;
using Runa.Api.Models;
using Runa.Api.Rules;

namespace Runa.Api.Services;

// Builds the list of agents shown on the Overview, Agents and Lifecycle tabs.
public class AgentListService
{
    private readonly RunaDb _db;

    public AgentListService(RunaDb db)
    {
        _db = db;
    }

    public async Task<AgentListResponse> GetAgentList(bool includeSamples)
    {
        // Step 1: read the agents. "fixture" means sample data.
        List<Agent> allAgents = await _db.Agents
            .Where(agent => includeSamples || agent.Source != "fixture")
            .OrderBy(agent => agent.CreatedAt)
            .ToListAsync();

        // Step 2: split them into active and retired.
        var activeAgents = new List<Agent>();
        var retiredAgents = new List<Agent>();

        foreach (var agent in allAgents)
        {
            if (agent.DecommissionedAt == null)
            {
                activeAgents.Add(agent);
            }
            else
            {
                retiredAgents.Add(agent);
            }
        }

        // Step 3: read everything else we need about the active agents.
        AgentData data = await LoadData(activeAgents);

        // Step 4: build one row per agent.
        var items = new List<AgentListItem>();

        foreach (var agent in activeAgents)
        {
            items.Add(BuildItem(agent, data));
        }

        items.Sort(CompareItems);

        // Step 5: put the answer together.
        var response = new AgentListResponse();
        response.Agents = items;
        response.Summary = BuildSummary(items);
        response.Retired = BuildRetired(retiredAgents);
        response.Directories = BuildDirectories(data.Imports);
        return response;
    }

    private async Task<AgentData> LoadData(List<Agent> agents)
    {
        var ids = new List<Guid>();
        var sources = new List<string>();

        foreach (var agent in agents)
        {
            ids.Add(agent.Id);

            string source = DirectorySource(agent);

            if (!sources.Contains(source))
            {
                sources.Add(source);
            }
        }

        var data = new AgentData();

        data.Connectors = await _db.Connectors.Where(row => ids.Contains(row.AgentId)).OrderBy(row => row.Server).ToListAsync();
        data.Actions = await _db.UsageActions.Where(row => ids.Contains(row.AgentId)).OrderBy(row => row.Name).ToListAsync();
        data.Sessions = await _db.UsageSessions.Where(row => ids.Contains(row.AgentId) && row.StartedAt != null).ToListAsync();
        data.AiActDecisions = await _db.AiActDecisions.Where(row => ids.Contains(row.AgentId)).OrderByDescending(row => row.DecidedAt).ToListAsync();

        // Evidence is a history. We only want the newest result for each agent and policy.
        List<Evidence> history = await _db.EvidenceRows
            .Where(row => ids.Contains(row.AgentId))
            .OrderByDescending(row => row.EvaluatedAt)
            .ThenByDescending(row => row.Id)
            .ToListAsync();

        var seen = new HashSet<(Guid, string)>();

        foreach (var row in history)
        {
            // Add() returns false when we already have a newer row.
            if (seen.Add((row.AgentId, row.ControlId)))
            {
                data.Evidence.Add(row);
            }
        }

        // The newest setting wins: read oldest first and overwrite.
        foreach (var setting in await _db.PolicySettings.OrderBy(row => row.ChangedAt).ToListAsync())
        {
            data.Settings[setting.ControlId] = setting;
        }

        foreach (var setting in await _db.TestingSettings.OrderBy(row => row.ChangedAt).ToListAsync())
        {
            data.Testing[setting.TestingType] = setting.Enabled;
        }

        // The newest directory of each kind (uploaded, or sample).
        List<DirectoryImport> imports = await _db.DirectoryImports
            .Where(row => sources.Contains(row.Source))
            .OrderByDescending(row => row.ImportedAt)
            .ToListAsync();

        foreach (string source in sources.Order())
        {
            foreach (var import in imports)
            {
                if (import.Source == source)
                {
                    data.Imports.Add(import);
                    break;
                }
            }
        }

        var importIds = new List<Guid>();

        foreach (var import in data.Imports)
        {
            importIds.Add(import.Id);
        }

        data.People = await _db.DirectoryPersons.Where(row => importIds.Contains(row.ImportId)).ToListAsync();

        return data;
    }

    private AgentListItem BuildItem(Agent agent, AgentData data)
    {
        // Pick out this agent's rows.
        var connectors = new List<Connector>();
        foreach (var row in data.Connectors)
        {
            if (row.AgentId == agent.Id) connectors.Add(row);
        }

        var usedTools = new List<string>();
        var usedConnectors = new HashSet<string>();
        foreach (var row in data.Actions)
        {
            if (row.AgentId != agent.Id) continue;
            if (row.Kind == "tool") usedTools.Add(row.Name);
            if (row.Kind == "connector") usedConnectors.Add(row.Name);
        }

        var sessions = new List<UsageSession>();
        foreach (var row in data.Sessions)
        {
            if (row.AgentId == agent.Id) sessions.Add(row);
        }

        // Results of the policies that are switched on, in the normal order.
        var results = new List<Evidence>();
        foreach (var row in data.Evidence)
        {
            if (row.AgentId == agent.Id && PolicyRules.IsOn(row.ControlId, data.Settings, data.Testing))
            {
                results.Add(row);
            }
        }
        results.Sort((a, b) => PolicyRules.Order.IndexOf(a.ControlId).CompareTo(PolicyRules.Order.IndexOf(b.ControlId)));

        // Copy the simple fields.
        var item = new AgentListItem();
        item.Id = agent.Id;
        item.Name = agent.Name;
        item.OwnerName = agent.OwnerName;
        item.TeamLabel = agent.TeamLabel;
        item.Purpose = agent.Purpose;
        item.Platform = agent.Platform;
        item.Source = agent.Source;
        item.Discovered = agent.Discovered;
        item.LastSeenAt = agent.LastSeenAt == null ? null : Format.Date(agent.LastSeenAt.Value);

        // Work out the rest with the rules.
        item.Status = PolicyRules.Status(agent, results);
        item.RiskTier = ToolRules.RiskTier(connectors, usedTools);
        item.PermissionTypes = ToolRules.PermissionTypes(connectors);
        item.ConnectorsUnused = PolicyRules.UnusedConnectors(agent, connectors, sessions, data.Settings, data.Testing);

        FillAiAct(item, agent, connectors, data.AiActDecisions);
        FillConnectors(item, connectors, usedConnectors);
        FillPolicyCounts(item, results);
        FillOwner(item, agent, data);

        // Sessions in the last 30 days.
        DateTime monthAgo = DateTime.UtcNow.AddDays(-30);
        foreach (var session in sessions)
        {
            if (session.StartedAt >= monthAgo) item.Sessions30d++;
        }

        return item;
    }

    private static void FillAiAct(AgentListItem item, Agent agent, List<Connector> connectors, List<AiActDecision> decisions)
    {
        var suggestion = AiActRules.Suggest(agent.Purpose, agent.BusinessProcess, connectors);

        item.AiActLevel = suggestion.Level;
        item.AiActSuggested = suggestion.Level;
        item.AiActBasis = suggestion.Basis;

        // The list is newest first, so the first match is the latest decision.
        foreach (var decision in decisions)
        {
            if (decision.AgentId != agent.Id) continue;

            item.AiActConfirmed = new AiActConfirmation
            {
                Level = decision.Level,
                SuggestedLevel = decision.SuggestedLevel,
                Reason = decision.Reason,
                DecidedBy = decision.DecidedBy,
                DecidedAt = Format.Date(decision.DecidedAt),
            };

            // A person's decision wins over the suggestion.
            item.AiActLevel = decision.Level;
            item.AiActReview = decision.SuggestedLevel != suggestion.Level;
            break;
        }
    }

    private static void FillConnectors(AgentListItem item, List<Connector> connectors, HashSet<string> usedConnectors)
    {
        item.ConnectorsConfigured = connectors.Count;

        foreach (var connector in connectors)
        {
            item.ConnectorNames.Add(connector.Server);

            if (usedConnectors.Contains(connector.Server))
            {
                item.ConnectorsUsed++;
            }
        }
    }

    private static void FillPolicyCounts(AgentListItem item, List<Evidence> results)
    {
        foreach (var result in results)
        {
            if (result.Status == "pass") item.PoliciesPassing++;
            if (result.Status != "not_applicable") item.PoliciesTotal++;
            if (result.Status == "no_data") item.PoliciesWaiting++;
            if (result.Status == "fail") item.FailingControls.Add(result.ControlId);
        }
    }

    // Sample agents only match the sample directory, real agents only the uploaded one.
    private static string DirectorySource(Agent agent)
    {
        return agent.Source == "fixture" ? "fixture" : "upload";
    }

    private static void FillOwner(AgentListItem item, Agent agent, AgentData data)
    {
        var people = new List<DirectoryPerson>();

        foreach (var import in data.Imports)
        {
            if (import.Source != DirectorySource(agent)) continue;

            foreach (var person in data.People)
            {
                if (person.ImportId == import.Id) people.Add(person);
            }
        }

        DirectoryPerson? owner = DirectoryRules.FindOwner(agent.OwnerName, people);

        if (owner == null)
        {
            return;
        }

        item.OwnerDirectory = new DirectoryPersonView
        {
            FullName = owner.FullName,
            Email = owner.Email,
            ChatHandle = owner.ChatHandle,
            Department = owner.Department,
            Team = owner.Team,
            ManagerName = owner.ManagerName,
            EmploymentStatus = owner.EmploymentStatus,
        };
    }

    // Order: high risk first, then most failing policies, then name.
    private static int CompareItems(AgentListItem a, AgentListItem b)
    {
        if (a.RiskTier != b.RiskTier)
        {
            return a.RiskTier == "high" ? -1 : 1;
        }

        if (a.FailingControls.Count != b.FailingControls.Count)
        {
            return b.FailingControls.Count - a.FailingControls.Count;
        }

        return string.Compare(a.Name, b.Name, CultureInfo.InvariantCulture, CompareOptions.None);
    }

    private static InventorySummary BuildSummary(List<AgentListItem> items)
    {
        var summary = new InventorySummary();
        summary.AgentsTotal = items.Count;

        var controls = new List<string>(); // keeps the order we first saw them
        var failCounts = new Dictionary<string, int>();

        foreach (var item in items)
        {
            if (item.FailingControls.Count > 0)
            {
                summary.AgentsWithFailingPolicies++;
            }

            foreach (string control in item.FailingControls)
            {
                if (!failCounts.ContainsKey(control))
                {
                    failCounts[control] = 0;
                    controls.Add(control);
                }

                failCounts[control]++;
            }

            if (!summary.AgentsByPlatform.ContainsKey(item.Platform))
            {
                summary.AgentsByPlatform[item.Platform] = 0;
            }

            summary.AgentsByPlatform[item.Platform]++;
        }

        int highest = 0;

        foreach (string control in controls)
        {
            if (failCounts[control] > highest)
            {
                highest = failCounts[control];
                summary.MostCommonFailingControl = control;
            }
        }

        return summary;
    }

    private static List<RetiredAgent> BuildRetired(List<Agent> agents)
    {
        var result = new List<RetiredAgent>();

        foreach (var agent in agents)
        {
            result.Add(new RetiredAgent
            {
                Id = agent.Id,
                Name = agent.Name,
                OwnerName = agent.OwnerName,
                TeamLabel = agent.TeamLabel,
                Platform = agent.Platform,
                Source = agent.Source,
                DecommissionedAt = Format.Date(agent.DecommissionedAt!.Value),
            });
        }

        return result;
    }

    private static List<DirectoryImportView> BuildDirectories(List<DirectoryImport> imports)
    {
        var result = new List<DirectoryImportView>();

        foreach (var import in imports)
        {
            result.Add(new DirectoryImportView
            {
                Id = import.Id,
                Source = import.Source,
                FileName = import.FileName,
                ImportedBy = import.ImportedBy,
                ImportedAt = Format.Date(import.ImportedAt),
                PeopleCount = import.PeopleCount,
            });
        }

        return result;
    }
}
