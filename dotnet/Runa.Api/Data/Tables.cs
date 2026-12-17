using System.ComponentModel.DataAnnotations.Schema;

namespace Runa.Api.Data;

// One class per database table. [Column] is the column name in PostgreSQL.

[Table("agents")]
public class Agent
{
    [Column("id")] public Guid Id { get; set; }
    [Column("name")] public string Name { get; set; } = "";
    [Column("owner_name")] public string? OwnerName { get; set; }
    [Column("purpose")] public string? Purpose { get; set; }
    [Column("business_process")] public string? BusinessProcess { get; set; }
    [Column("team_label")] public string TeamLabel { get; set; } = "";
    [Column("platform")] public string Platform { get; set; } = "";
    [Column("source")] public string Source { get; set; } = "";
    [Column("registered_at")] public DateTime RegisteredAt { get; set; }
    [Column("last_seen_at")] public DateTime? LastSeenAt { get; set; }
    [Column("approved_at")] public DateTime? ApprovedAt { get; set; }
    [Column("flagged")] public bool Flagged { get; set; }
    [Column("discovered")] public bool Discovered { get; set; }
    [Column("decommissioned_at")] public DateTime? DecommissionedAt { get; set; }
    [Column("created_at")] public DateTime CreatedAt { get; set; }
}

[Table("agent_connectors")]
public class Connector
{
    [Column("agent_id")] public Guid AgentId { get; set; }
    [Column("server")] public string Server { get; set; } = "";
    [Column("tools")] public string[] Tools { get; set; } = [];
}

[Table("evidence")]
public class Evidence
{
    [Column("id")] public Guid Id { get; set; }
    [Column("agent_id")] public Guid AgentId { get; set; }
    [Column("control_id")] public string ControlId { get; set; } = "";
    [Column("status")] public string Status { get; set; } = "";
    [Column("reason")] public string Reason { get; set; } = "";
    [Column("sources")] public string[] Sources { get; set; } = [];
    [Column("evaluated_at")] public DateTime EvaluatedAt { get; set; }
}

[Table("events")]
public class AgentEvent
{
    [Column("id")] public Guid Id { get; set; }
    [Column("agent_id")] public Guid AgentId { get; set; }
    [Column("session_id")] public string SessionId { get; set; } = "";
    [Column("type")] public string Type { get; set; } = "";
    [Column("tool_name")] public string? ToolName { get; set; }
    [Column("connector")] public string? Connector { get; set; }
    [Column("tool_class")] public string? ToolClass { get; set; }
    [Column("approval")] public string? Approval { get; set; }
    [Column("programs")] public string[] Programs { get; set; } = [];
    [Column("reported_by")] public string ReportedBy { get; set; } = "";
    [Column("occurred_at")] public DateTime OccurredAt { get; set; }
}

[Table("exceptions")]
public class ToolException
{
    [Column("id")] public Guid Id { get; set; }
    [Column("agent_id")] public Guid AgentId { get; set; }
    [Column("tool_name")] public string ToolName { get; set; } = "";
    [Column("granted_at")] public DateTime GrantedAt { get; set; }
}

[Table("policy_settings")]
public class PolicySetting
{
    [Column("id")] public Guid Id { get; set; }
    [Column("control_id")] public string ControlId { get; set; } = "";
    [Column("enabled")] public bool Enabled { get; set; }
    [Column("params", TypeName = "jsonb")] public string Params { get; set; } = "";
    [Column("changed_at")] public DateTime ChangedAt { get; set; }
}

[Table("testing_settings")]
public class TestingSetting
{
    [Column("id")] public Guid Id { get; set; }
    [Column("testing_type")] public string TestingType { get; set; } = "";
    [Column("enabled")] public bool Enabled { get; set; }
    [Column("changed_at")] public DateTime ChangedAt { get; set; }
}

[Table("action_levels")]
public class ActionLevel
{
    [Column("id")] public Guid Id { get; set; }
    [Column("pattern")] public string Pattern { get; set; } = "";
    [Column("level")] public string Level { get; set; } = "";
    [Column("changed_at")] public DateTime ChangedAt { get; set; }
}

[Table("directory_imports")]
public class DirectoryImport
{
    [Column("id")] public Guid Id { get; set; }
    [Column("source")] public string Source { get; set; } = "";
    [Column("file_name")] public string? FileName { get; set; }
    [Column("imported_by")] public string ImportedBy { get; set; } = "";
    [Column("imported_at")] public DateTime ImportedAt { get; set; }
    [Column("people_count")] public int PeopleCount { get; set; }
}

[Table("directory_people")]
public class DirectoryPerson
{
    [Column("id")] public Guid Id { get; set; }
    [Column("import_id")] public Guid ImportId { get; set; }
    [Column("full_name")] public string FullName { get; set; } = "";
    [Column("name_key")] public string NameKey { get; set; } = "";
    [Column("email")] public string? Email { get; set; }
    [Column("chat_handle")] public string? ChatHandle { get; set; }
    [Column("department")] public string? Department { get; set; }
    [Column("team")] public string? Team { get; set; }
    [Column("manager_name")] public string? ManagerName { get; set; }
    [Column("employment_status")] public string EmploymentStatus { get; set; } = "";
}

[Table("ai_act_classifications")]
public class AiActDecision
{
    [Column("id")] public Guid Id { get; set; }
    [Column("agent_id")] public Guid AgentId { get; set; }
    [Column("level")] public string Level { get; set; } = "";
    [Column("suggested_level")] public string SuggestedLevel { get; set; } = "";
    [Column("reason")] public string Reason { get; set; } = "";
    [Column("decided_by")] public string DecidedBy { get; set; } = "";
    [Column("decided_at")] public DateTime DecidedAt { get; set; }
}

[Table("agent_usage_actions")]
public class UsageAction
{
    [Column("agent_id")] public Guid AgentId { get; set; }
    [Column("kind")] public string Kind { get; set; } = "";
    [Column("name")] public string Name { get; set; } = "";
}

[Table("agent_usage_sessions")]
public class UsageSession
{
    [Column("agent_id")] public Guid AgentId { get; set; }
    [Column("session_id")] public string SessionId { get; set; } = "";
    [Column("started_at")] public DateTime? StartedAt { get; set; }
    [Column("finished")] public bool Finished { get; set; }
    [Column("connectors")] public string[] Connectors { get; set; } = [];
}
