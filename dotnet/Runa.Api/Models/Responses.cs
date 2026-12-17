using System.Text.Json.Serialization;

namespace Runa.Api.Models;

// The shapes of the data the React screens expect.

public class AgentListResponse
{
    public InventorySummary Summary { get; set; } = new();
    public List<AgentListItem> Agents { get; set; } = [];
    public List<RetiredAgent> Retired { get; set; } = [];
    public List<DirectoryImportView> Directories { get; set; } = [];
}

public class InventorySummary
{
    public int AgentsTotal { get; set; }
    public int AgentsWithFailingPolicies { get; set; }
    public string? MostCommonFailingControl { get; set; }
    public Dictionary<string, int> AgentsByPlatform { get; set; } = new();
}

public class AgentListItem
{
    public Guid Id { get; set; }
    public string Name { get; set; } = "";
    public string? OwnerName { get; set; }
    public string TeamLabel { get; set; } = "";
    public string? Purpose { get; set; }
    public string Platform { get; set; } = "";
    public string Source { get; set; } = "";
    public string Status { get; set; } = "";
    public string RiskTier { get; set; } = "";
    public string AiActLevel { get; set; } = "";
    public string AiActSuggested { get; set; } = "";
    public string AiActBasis { get; set; } = "";
    public AiActConfirmation? AiActConfirmed { get; set; }
    public bool AiActReview { get; set; }
    public int ConnectorsConfigured { get; set; }
    public List<string> ConnectorNames { get; set; } = [];
    public List<string> PermissionTypes { get; set; } = [];
    public int ConnectorsUsed { get; set; }
    public List<string>? ConnectorsUnused { get; set; }
    public int PoliciesPassing { get; set; }
    public int PoliciesTotal { get; set; }
    public int PoliciesWaiting { get; set; }
    public List<string> FailingControls { get; set; } = [];
    public string? LastSeenAt { get; set; }

    [JsonPropertyName("sessions_30d")]
    public int Sessions30d { get; set; }

    public bool Discovered { get; set; }
    public DirectoryPersonView? OwnerDirectory { get; set; }
}

public class AiActConfirmation
{
    public string Level { get; set; } = "";
    public string SuggestedLevel { get; set; } = "";
    public string Reason { get; set; } = "";
    public string DecidedBy { get; set; } = "";
    public string DecidedAt { get; set; } = "";
}

public class RetiredAgent
{
    public Guid Id { get; set; }
    public string Name { get; set; } = "";
    public string? OwnerName { get; set; }
    public string TeamLabel { get; set; } = "";
    public string Platform { get; set; } = "";
    public string Source { get; set; } = "";
    public string DecommissionedAt { get; set; } = "";
}

public class DirectoryPersonView
{
    public string FullName { get; set; } = "";
    public string? Email { get; set; }
    public string? ChatHandle { get; set; }
    public string? Department { get; set; }
    public string? Team { get; set; }
    public string? ManagerName { get; set; }
    public string EmploymentStatus { get; set; } = "";
}

public class DirectoryImportView
{
    public Guid Id { get; set; }
    public string Source { get; set; } = "";
    public string? FileName { get; set; }
    public string ImportedBy { get; set; } = "";
    public string ImportedAt { get; set; } = "";
    public int PeopleCount { get; set; }
}

public class ToolRunView
{
    public Guid Id { get; set; }
    public string SessionId { get; set; } = "";
    public string ToolName { get; set; } = "";
    public string? Connector { get; set; }
    public string ToolClass { get; set; } = "";
    public string Approval { get; set; } = "";
    public string[] Programs { get; set; } = [];
    public string Level { get; set; } = "";
    public bool CoveredByException { get; set; }
    public string ReportedBy { get; set; } = "";
    public string OccurredAt { get; set; } = "";
}

public class EvidenceView
{
    public Guid Id { get; set; }
    public string ControlId { get; set; } = "";
    public string Status { get; set; } = "";
    public string Reason { get; set; } = "";
    public string[] Sources { get; set; } = [];
    public string EvaluatedAt { get; set; } = "";
}
