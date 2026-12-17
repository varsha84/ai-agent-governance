using System.Text.Json;
using Runa.Api.Data;

namespace Runa.Api.Rules;

// Which policies are on, what an agent's status is, and which connectors are unused.
public static class PolicyRules
{
    // The order policies are listed in.
    public static readonly List<string> Order = ["INV-1", "OVS-1", "OVS-2", "CFG-1", "INS-1", "ACC-3"];

    // "static" checks look at the setup. "runtime" checks look at what happened.
    private static string TestingTypeOf(string controlId)
    {
        if (controlId == "OVS-1" || controlId == "ACC-3")
        {
            return "runtime";
        }

        return "static";
    }

    public static bool IsOn(string controlId, Dictionary<string, PolicySetting> settings, Dictionary<string, bool> testing)
    {
        // The whole testing type is switched off.
        if (testing.TryGetValue(TestingTypeOf(controlId), out bool typeOn) && !typeOn)
        {
            return false;
        }

        // The team made a choice for this policy.
        if (settings.TryGetValue(controlId, out PolicySetting? setting))
        {
            return setting.Enabled;
        }

        // Default: every policy is on except INS-1.
        return controlId != "INS-1";
    }

    public static string Status(Agent agent, List<Evidence> results)
    {
        if (agent.DecommissionedAt != null) return "retired";
        if (agent.Flagged) return "flagged";
        if (agent.Discovered) return "needs_fixes";

        // Look through the results once.
        bool anyFail = false;
        bool allOk = true;

        foreach (var result in results)
        {
            if (result.Status == "fail")
            {
                anyFail = true;
            }

            if (result.Status != "pass" && result.Status != "not_applicable")
            {
                allOk = false;
            }
        }

        if (agent.ApprovedAt != null)
        {
            return anyFail ? "approved_with_issues" : "approved";
        }

        if (anyFail) return "needs_fixes";
        if (results.Count == 0 || !allOk) return "waiting_for_data";
        return "ready";
    }

    // How many days back ACC-3 looks. Null means "since the agent was registered".
    private static int? UnusedWindowDays(Dictionary<string, PolicySetting> settings)
    {
        if (!settings.TryGetValue("ACC-3", out PolicySetting? setting))
        {
            return null;
        }

        using JsonDocument json = JsonDocument.Parse(setting.Params);

        if (!json.RootElement.TryGetProperty("unused_after_days", out JsonElement value))
        {
            return null;
        }

        if (value.ValueKind == JsonValueKind.Number)
        {
            return value.GetInt32();
        }

        if (int.TryParse(value.GetString(), out int days))
        {
            return days;
        }

        return null;
    }

    // ACC-3: connectors the agent has but never used. Null means "we cannot say yet".
    public static List<string>? UnusedConnectors(
        Agent agent,
        List<Connector> connectors,
        List<UsageSession> sessions,
        Dictionary<string, PolicySetting> settings,
        Dictionary<string, bool> testing)
    {
        if (!IsOn("ACC-3", settings, testing))
        {
            return null;
        }

        // Step 1: the connectors to check (our own connector is ignored).
        var servers = new List<string>();

        foreach (var connector in connectors)
        {
            if (connector.Server != "runa" && connector.Server != "trappetarn")
            {
                servers.Add(connector.Server);
            }
        }

        if (servers.Count == 0)
        {
            return null;
        }

        // Step 2: go through the sessions that are recent enough.
        int? days = UnusedWindowDays(settings);
        var used = new HashSet<string>();
        int counted = 0;
        int finished = 0;

        foreach (var session in sessions)
        {
            if (session.StartedAt == null) continue;
            if (session.StartedAt <= agent.RegisteredAt) continue;
            if (days != null && session.StartedAt < DateTime.UtcNow.AddDays(-days.Value)) continue;

            counted++;

            if (session.Finished)
            {
                finished++;
            }

            foreach (string name in session.Connectors)
            {
                used.Add(name);
            }
        }

        if (counted == 0)
        {
            return null;
        }

        // Step 3: what was never used?
        var unused = new List<string>();

        foreach (string server in servers)
        {
            if (!used.Contains(server))
            {
                unused.Add(server);
            }
        }

        // A running session might still use it, so wait for at least one finished session.
        if (unused.Count > 0 && finished == 0)
        {
            return null;
        }

        return unused;
    }
}
