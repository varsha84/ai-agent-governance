using Runa.Api.Data;

namespace Runa.Api.Services;

// Everything read from the database that is needed to build the agent list.
public class AgentData
{
    public List<Connector> Connectors { get; set; } = [];
    public List<Evidence> Evidence { get; set; } = [];
    public List<UsageAction> Actions { get; set; } = [];
    public List<UsageSession> Sessions { get; set; } = [];
    public List<AiActDecision> AiActDecisions { get; set; } = [];
    public List<DirectoryImport> Imports { get; set; } = [];
    public List<DirectoryPerson> People { get; set; } = [];
    public Dictionary<string, PolicySetting> Settings { get; set; } = new();
    public Dictionary<string, bool> Testing { get; set; } = new();
}
