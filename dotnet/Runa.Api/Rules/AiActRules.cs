using System.Text.RegularExpressions;

namespace Runa.Api.Rules;

// Suggests an EU AI Act level. A person must confirm it: this is not a legal decision.
public static class AiActRules
{
    // Each rule is: words to look for, and the explanation to show.
    private static readonly (string Words, string Basis)[] Prohibited =
    [
        ("emotion (recognition|detection)|detects? emotions?", "emotion recognition (Art 5)"),
        ("social scor", "social scoring (Art 5)"),
        ("manipulat", "manipulation (Art 5)"),
        ("biometric categori[sz]", "biometric categorisation (Art 5)"),
    ];

    private static readonly (string Words, string Basis)[] HighRisk =
    [
        (@"applicants?|candidates?|recruit|hiring|\bcvs?\b|job profile|shortlist", "screens job applicants (Annex III point 4, employment)"),
        ("performance (review|monitoring|rating)|promotion|task allocation|allocates tasks", "manages workers (Annex III point 4, employment)"),
        ("credit ?worth|credit scor|loan applica", "credit scoring (Annex III point 5(b))"),
        ("(life|health) insurance|insurance (pricing|premium|risk)", "insurance pricing (Annex III point 5(c))"),
        ("benefit eligibility|public benefits|social security", "access to public benefits (Annex III point 5(a))"),
        ("admission|grades? (students|exams)|proctor", "education and exams (Annex III point 3)"),
        ("critical infrastructure|safety component", "critical infrastructure (Annex III point 2)"),
    ];

    // Returns the explanation of the first rule that matches, or null.
    private static string? FirstMatch((string Words, string Basis)[] rules, string text)
    {
        foreach (var rule in rules)
        {
            if (Regex.IsMatch(text, rule.Words, RegexOptions.IgnoreCase))
            {
                return rule.Basis;
            }
        }

        return null;
    }

    // Returns the first tool that writes to people, or null.
    private static string? FindToolThatWritesToPeople(List<Data.Connector> connectors)
    {
        foreach (var connector in connectors)
        {
            foreach (string tool in connector.Tools)
            {
                bool talksToPeople = Regex.IsMatch(tool, "send|reply|publish|post_message|create_post|draft_email|chat", RegexOptions.IgnoreCase);
                string fullName = "mcp__" + connector.Server + "__" + tool;

                if (talksToPeople && ToolRules.ToolClass(fullName) == "external_write")
                {
                    return tool;
                }
            }
        }

        return null;
    }

    public static (string Level, string Basis) Suggest(string? purpose, string? businessProcess, List<Data.Connector> connectors)
    {
        // Join the two descriptions into one text.
        var parts = new List<string>();
        if (!string.IsNullOrEmpty(purpose)) parts.Add(purpose);
        if (!string.IsNullOrEmpty(businessProcess)) parts.Add(businessProcess);
        string text = string.Join(". ", parts);

        // Check from the most serious level to the least serious.
        string? banned = FirstMatch(Prohibited, text);
        if (banned != null)
        {
            return ("unacceptable", "Purpose suggests " + banned + ".");
        }

        string? highRisk = FirstMatch(HighRisk, text);
        if (highRisk != null)
        {
            return ("high", "Purpose: " + highRisk + ".");
        }

        string? peopleTool = FindToolThatWritesToPeople(connectors);
        if (peopleTool != null)
        {
            return ("limited", "Writes to people with " + peopleTool + " (Art 50 transparency).");
        }

        if (Regex.IsMatch(text, @"\b(answers|replies to|sends|publishes|emails)\b", RegexOptions.IgnoreCase))
        {
            return ("limited", "Purpose: talks or writes to people (Art 50 transparency).");
        }

        if (text == "")
        {
            return ("minimal", "No purpose declared: minimal until one is (Art 4 literacy).");
        }

        return ("minimal", "No Annex III use and no output to people found (Art 4 literacy).");
    }
}
