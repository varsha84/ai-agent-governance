using System.Text.RegularExpressions;

namespace Runa.Api.Rules;

// What a tool can do, how risky it is, and how much control it needs.
public static class ToolRules
{
    // Tools that change files on the computer.
    private static readonly string[] LocalWriteTools = ["Bash", "Write", "Edit", "NotebookEdit", "MultiEdit"];

    // The order in which permissions are shown on screen.
    private static readonly string[] PermissionOrder = ["read", "write", "send", "approve", "delete", "full"];

    // Does the tool name start with one of these words?
    // "send_email" and "sendEmail" start with "send", but "sender" does not.
    private static bool StartsWithVerb(string tool, string verbs)
    {
        Match match = Regex.Match(tool, "^(" + verbs + ")", RegexOptions.IgnoreCase);

        if (!match.Success)
        {
            return false;
        }

        if (match.Length == tool.Length)
        {
            return true;
        }

        char next = tool[match.Length];
        bool isSmallLetter = next >= 'a' && next <= 'z';
        return !isSmallLetter;
    }

    public static bool IsReadTool(string tool)
    {
        return StartsWithVerb(tool, "get|list|search|read|fetch|find|query");
    }

    // A connector tool is named "mcp__<server>__<tool>". Split it into its two parts.
    public static (string Server, string? Tool)? SplitName(string name)
    {
        if (!name.StartsWith("mcp__"))
        {
            return null;
        }

        string rest = name.Substring("mcp__".Length);

        if (rest == "")
        {
            return null;
        }

        int cut = rest.LastIndexOf("__", StringComparison.Ordinal);

        if (cut <= 0)
        {
            return (rest, null);
        }

        string server = rest.Substring(0, cut);
        string tool = rest.Substring(cut + 2);
        return (server, tool == "" ? null : tool);
    }

    // external_write, external_read, local_write or internal.
    public static string ToolClass(string toolName)
    {
        var parts = SplitName(toolName);

        if (parts != null)
        {
            string? tool = parts.Value.Tool;

            if (tool != null && tool != "*" && IsReadTool(tool))
            {
                return "external_read";
            }

            return "external_write";
        }

        if (LocalWriteTools.Contains(toolName))
        {
            return "local_write";
        }

        return "internal";
    }

    // "high" if the agent can write anywhere, otherwise "low".
    public static string RiskTier(List<Data.Connector> connectors, List<string> usedTools)
    {
        // Loop 1: the tools the agent is set up with.
        foreach (var connector in connectors)
        {
            foreach (string tool in connector.Tools)
            {
                string fullName = "mcp__" + connector.Server + "__" + tool;

                if (ToolClass(fullName) == "external_write")
                {
                    return "high";
                }
            }
        }

        // Loop 2: the tools the agent has really used.
        foreach (string name in usedTools)
        {
            string toolClass = ToolClass(name);

            if (toolClass == "external_write" || toolClass == "local_write")
            {
                return "high";
            }
        }

        return "low";
    }

    public static string PermissionOf(string tool)
    {
        if (tool == "*")
        {
            return "full";
        }

        if (IsReadTool(tool))
        {
            return "read";
        }

        if (StartsWithVerb(tool, "delete|remove|trash|purge|destroy|drop|erase|wipe|disable|deactivate|revoke|terminate|cancel"))
        {
            return "delete";
        }

        if (StartsWithVerb(tool, "send|post|reply|share|publish|forward|email|notify|message|invite|tweet"))
        {
            return "send";
        }

        if (StartsWithVerb(tool, "approve|reject|sign|pay|transfer|refund|grant|authorise|authorize"))
        {
            return "approve";
        }

        return "write";
    }

    // Every permission the agent has, without repeats.
    public static List<string> PermissionTypes(List<Data.Connector> connectors)
    {
        var found = new HashSet<string>();

        foreach (var connector in connectors)
        {
            foreach (string tool in connector.Tools)
            {
                found.Add(PermissionOf(tool));
            }
        }

        var result = new List<string>();

        foreach (string permission in PermissionOrder)
        {
            if (found.Contains(permission))
            {
                result.Add(permission);
            }
        }

        return result;
    }

    // ---------- Action levels: low, medium, high ----------

    private static int Rank(string level)
    {
        if (level == "high") return 2;
        if (level == "medium") return 1;
        return 0;
    }

    private static string DefaultLevel(string toolClass)
    {
        if (toolClass == "external_write") return "high";
        if (toolClass == "local_write") return "medium";
        return "low";
    }

    // "overrides" are the levels the governance team chose. They win over the defaults.
    public static string ActionLevel(string toolName, string[] programs, Dictionary<string, string> overrides, string? toolClass)
    {
        // A terminal command can run several programs. Take the highest level.
        if (toolName == "Bash" && programs.Length > 0)
        {
            string? highest = null;

            foreach (string program in programs)
            {
                if (overrides.TryGetValue("Bash:" + program, out string? level))
                {
                    if (highest == null || Rank(level) > Rank(highest))
                    {
                        highest = level;
                    }
                }
            }

            if (highest != null)
            {
                return highest;
            }
        }

        // A level set for exactly this tool.
        if (overrides.TryGetValue(toolName, out string? exact))
        {
            return exact;
        }

        // A level set for the whole server.
        var parts = SplitName(toolName);

        if (parts != null && overrides.TryGetValue("mcp__" + parts.Value.Server + "__*", out string? serverLevel))
        {
            return serverLevel;
        }

        return DefaultLevel(toolClass ?? ToolClass(toolName));
    }
}
